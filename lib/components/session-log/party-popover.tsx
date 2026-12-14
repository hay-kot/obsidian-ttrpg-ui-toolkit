/**
 * The PARTY's cards, before they write: a form for what the group does
 * together — a rest, a loot, a stage on the road, the weather, a group check,
 * Luck handed out, a trade, the session's end. Its choices become the card's
 * lines (`party-cards.ts`), which then play as any card: previewed, rolled, an
 * outcome to add.
 */

import * as React from "react";
import { useEffect, useMemo, useState } from "react";
import type { SessionFeatureCard } from "../../domains/session-log/card-types";
import { resolveDialOps } from "../../domains/lonelog/dial-ops";
import { parseLonelog } from "../../domains/lonelog/parser";
import { groupIntoProse } from "../../domains/session-log/prose-grouper";
import {
  buildSidebarItems,
  withActorRefs,
  withCheckResults,
  type SidebarItem,
} from "../../domains/session-log/prose-model";
import { resolveWithContext } from "../../domains/session-log/template-resolver";
import { appendKeyedScene, nextSceneNumber } from "../../domains/session-log/keyed-scene";
import { KeyedSceneSection, type KeyedSceneState } from "./keyed-scene-section";
import {
  endSession,
  groupCheck,
  longRest,
  loot,
  luck,
  shop,
  shortRest,
  travelPlan,
  weather,
  lootPaths,
  type ItemPrice,
  type LootRow,
  BASE_ENCOUNTERS,
  ENCOUNTERS_LEFT,
  JOURNEY_LENGTHS,
  JOURNEY_TERRAIN,
  JOURNEY_WEATHER,
  journeyDifficulty,
  TERRAIN_DIFFICULTY,
  WEATHER_DIFFICULTY,
  lengthOfMiles,
  PACE_MILES_PER_DAY,
  type JourneyLength,
  type LootTarget,
  type PartyMember,
  type ShopRow,
  type TravelRole,
} from "../../domains/session-log/party-cards";
import type { LootDestination } from "../../domains/session-log/loot-destinations";
import { TERRAIN_RULES, WEATHER as WEATHER_EFFECTS } from "../../domains/hexmap/terrain";
import type { PartyTerrain } from "./placeholder-popover";
import {
  bestOption,
  checksHint,
  fitSkill,
  optionOf,
  optionPick,
  optionPicks,
  splitPick,
  roleRule,
  ROLES_NOTE,
  TRAVEL_CHECK_NOTE,
} from "../../domains/session-log/travel-roles";
import {
  arriveText,
  bestCheck,
  ENCOUNTER_TYPES,
  encounterGroupText,
  encounterLeadText,
  encounterOf,
  groupOf,
  leadEffect,
  PREPARATIONS,
  preparationOf,
  refOf,
  type JourneyOutcome,
  type JourneyState,
  type Preparation,
} from "../../domains/session-log/journey";
import { Lucide } from "lib/ui/primitives/Lucide";
import { useCardShell } from "./card-shell";
import { NoteCombobox, type NoteOption } from "./note-combobox";
import { RoleLink, RuleLink } from "./rule-link";
import { SidebarEntry } from "./sidebar-entry";
import { usePreviewRolls } from "./use-preview-rolls";

export type PartyCardKind =
  | "short-rest"
  | "long-rest"
  | "loot"
  | "travel"
  | "weather"
  | "group-check"
  | "luck"
  | "shop"
  | "end-session"
  | "encounter"
  | "arrive";

/** What the last fight left to take: its fallen's gear, and the party's spent ammunition. */
export interface LootSource {
  items: Array<{ name: string; link: boolean; from: string; qty?: number }>;
  ammo: Array<{ who: string; item: string; link: boolean; fired: number }>;
}

export interface PartyPopoverProps {
  card: SessionFeatureCard;
  kind: PartyCardKind;
  members: PartyMember[];
  /** Where loot can go: each member, and the containers they carry. */
  destinations: LootDestination[];
  /** Whether a thing found can hold things (a Pouch) — so loot can go in it. */
  holdsThings?: (name: string) => boolean;
  lootSource?: LootSource;
  /** The vault's item notes, to find as you type. */
  itemNotes?: () => NoteOption[];
  /** An item note's price in gp — to fill a shop row with. */
  itemCost?: (name: string) => Promise<ItemPrice | undefined>;
  /** Hours since the party's last long rest, when it had one in this log. */
  sinceLongRest?: number;
  /** The clock now (`Day 2, 08:00`). */
  clock?: string;
  /** Where the party stands (the travel map's ground, its region's population, the weather): a
   *  stage on the road starts on its terrain and navigation DC. */
  ground?: PartyTerrain;
  /** Where a journey stands in the log: roles, difficulty, encounters left, the encounter rolled. */
  journey?: JourneyState;
  /** A member's modifier for a skill or ability (`Insight`, `CON`), to pick each one's best check. */
  modifierOf?: (actor: string, name: string) => number | undefined;
  /** The note the log lives in: links in the preview resolve from it, and a journey's roles are remembered by it. */
  sourcePath?: string;
  /** The scene open in the log (`S03`), so a Keyed Scene starts on the next number. */
  scene?: string;
  /** Writes the card's lines to the log: its dice rolled (those left unrolled are rolled then), its checks judged. */
  onResolve: (text: string) => void;
  onCancel: () => void;
}

const SKILLS = [
  "Acrobatics",
  "Animal Handling",
  "Arcana",
  "Athletics",
  "Deception",
  "History",
  "Insight",
  "Intimidation",
  "Investigation",
  "Medicine",
  "Nature",
  "Perception",
  "Performance",
  "Persuasion",
  "Religion",
  "Sleight of Hand",
  "Stealth",
  "Survival",
];

const WEATHER = {
  season: ["Spring", "Summer", "Autumn", "Winter"],
  temperature: ["freezing", "cold", "cool", "mild", "warm", "hot"],
  wind: ["calm", "breezy", "windy", "strong winds", "gale"],
  sky: ["clear", "cloudy", "overcast", "fog", "rain", "heavy rain", "storm", "snow"],
} as const;

/** A journey's roles, and the check each makes by default. */
const DEFAULT_ROLES: TravelRole[] = [
  { role: "Leader", who: "", skill: "Persuasion", option: "Outward Confidence" },
  { role: "Outrider", who: "", skill: "Survival", option: "Blaze the Trail" },
  { role: "Quartermaster", who: "", skill: "Athletics", option: "Share the Load" },
  { role: "Sentry", who: "", skill: "Perception", option: "First Watch" },
];

/** A role's remembered pick: who took it, the book's option and the check they made. */
interface RolePick {
  who?: string;
  skill?: string;
  option?: string;
}

/** The last journey's picks in a log, by role (browser storage: a convenience, empty when it fails). An older
 *  entry kept only who. */
function readRoles(key: string): Record<string, RolePick> {
  try {
    const raw = window.localStorage.getItem(key);
    const parsed: unknown = raw ? JSON.parse(raw) : {};
    if (!parsed || typeof parsed !== "object") return {};
    return Object.fromEntries(
      Object.entries(parsed as Record<string, unknown>).map(([role, v]) => [
        role,
        typeof v === "string" ? { who: v } : v && typeof v === "object" ? (v as RolePick) : {},
      ])
    );
  } catch {
    return {};
  }
}

function writeRoles(key: string, roles: TravelRole[]): void {
  try {
    window.localStorage.setItem(
      key,
      JSON.stringify(Object.fromEntries(roles.map((r) => [r.role, { who: r.who, skill: r.skill, option: r.option }])))
    );
  } catch {
    // Storage refused: the picks are just not remembered.
  }
}

/** What a Preparation does, for the line under its pick. */
function preparationSays(p: Preparation): string {
  const moves = [
    p.success ? `success ${p.success > 0 ? "+" : "−"}${Math.abs(p.success)} difficulty` : "",
    p.by5 ? `by 5 or more ${p.by5 > 0 ? "+" : "−"}${Math.abs(p.by5)} difficulty` : "",
    p.failure ? `failure ${p.failure > 0 ? "+" : "−"}${Math.abs(p.failure)}` : "",
  ].filter(Boolean);
  return `DC 13. ${moves.length ? `${moves.join(", ")}. ` : ""}${p.benefit ? `${p.benefit[0].toUpperCase()}${p.benefit.slice(1)}.` : ""}`;
}

/** The Journey Difficulty table's rows as choices: `+3 · Occasional rain, snow or wind`. */
const difficultyOption = (value: number, table: Record<number, string>) => `+${value} · ${table[value]}`;
const difficultyOptions = (table: Record<number, string>) =>
  Object.keys(table).map((k) => difficultyOption(Number(k), table));

const pick = <T,>(list: readonly T[]) => list[Math.floor(Math.random() * list.length)];

/** A member's check box, for cards that ask who's in. */
function Members({
  names,
  picked,
  onChange,
}: {
  names: string[];
  picked: Set<string>;
  onChange: (next: Set<string>) => void;
}) {
  return (
    <fieldset className="placeholder-party-members">
      <legend className="placeholder-label">Who</legend>
      {names.map((n) => (
        <label key={n} className="placeholder-rider">
          <input
            type="checkbox"
            checked={picked.has(n)}
            onChange={(e) => {
              const next = new Set(picked);
              if (e.target.checked) next.add(n);
              else next.delete(n);
              onChange(next);
            }}
          />
          <span className="placeholder-rider-name">{n}</span>
        </label>
      ))}
    </fieldset>
  );
}

const num = (v: string, fallback = 0) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
};

export function PartyPopover({
  card,
  kind,
  members,
  destinations,
  holdsThings,
  lootSource,
  itemNotes,
  itemCost,
  sinceLongRest,
  clock,
  ground,
  sourcePath = "",
  scene,
  journey,
  modifierOf,
  onResolve,
  onCancel,
}: PartyPopoverProps) {
  const shell = useCardShell(onCancel, "is-party");
  const items = useMemo(() => itemNotes?.() ?? [], [itemNotes]);
  const names = members.map((m) => m.name);
  const [picked, setPicked] = useState<Set<string>>(() => new Set(names));
  const chosen = members.filter((m) => picked.has(m.name));

  // Short rest: hit dice to spend, by member and size.
  const [dice, setDice] = useState<Record<string, Record<string, number>>>({});
  const [hours, setHours] = useState(kind === "long-rest" ? "8" : "1");
  // Long rest.
  const [fed, setFed] = useState(true);
  const [interrupted, setInterrupted] = useState(false);
  // Loot.
  // Each row goes somewhere of its own — `d:` a destination, `f:` a container
  // found with it, blank: left behind. Spent ammunition goes back to whoever
  // shot it; the rest to the party's shared container, when one is carried
  // (Kowyn's Bag), else the first member.
  const destIndex = (who: string) => destinations.findIndex((d) => d.path.length === 1 && d.path[0] === who);
  const shared = destinations.findIndex((d) => d.path.length === 1 && !names.includes(d.path[0]));
  const fallback = shared >= 0 ? `d:${shared}` : destinations.length > 0 ? "d:0" : undefined;
  // A row put inside a container found (`inside`: that row's id) goes where
  // the container goes; `holds` flags one the vault doesn't know holds things.
  type FoundRow = LootRow & { id: number; to?: string; from?: string; inside?: number; holds?: boolean };
  const nextId = React.useRef(0);
  const newId = () => nextId.current++;
  const [lootRows, setLootRows] = useState<FoundRow[]>(() => [
    ...(lootSource?.items ?? []).map((i) => ({
      id: newId(),
      name: i.name,
      link: i.link,
      qty: i.qty ?? 1,
      to: fallback,
      from: i.from,
    })),
    ...(lootSource?.ammo ?? [])
      .filter((a) => a.fired > 1)
      .map((a) => ({
        id: newId(),
        name: a.item,
        link: a.link,
        qty: Math.floor(a.fired / 2),
        to: destIndex(a.who) >= 0 ? `d:${destIndex(a.who)}` : fallback,
        from: `${a.who}'s spent ammunition`,
      })),
  ]);
  const [coinsTo, setCoinsTo] = useState(names[0] ?? "");
  const [coins, setCoins] = useState<Record<string, string>>({ gp: "", sp: "", cp: "" });
  const [split, setSplit] = useState(false);
  // (How it went is the card's outcome, asked once it plays.)
  const note = "";
  // Travel.
  const [destination, setDestination] = useState("");
  const [miles, setMiles] = useState("");
  const [terrain, setTerrain] = useState(() => (ground?.id ? TERRAIN_RULES[ground.id].name.toLowerCase() : ""));
  const [pace, setPace] = useState<"fast" | "normal" | "slow">("normal");
  // The Journey Difficulty (10 + weather + terrain, Uncharted Journeys), each value from where the party stands
  // until picked; the DC follows it until it's typed over.
  const [weatherValue, setWeatherValue] = useState(() => (ground?.weather ? WEATHER_DIFFICULTY[ground.weather] : 2));
  const [terrainValue, setTerrainValue] = useState(() => (ground?.id ? TERRAIN_DIFFICULTY[ground.id] : 1));
  const journeyDc = journeyDifficulty(weatherValue, terrainValue);
  const [dc, setDc] = useState("14");
  const [dcTyped, setDcTyped] = useState(false);
  const travelDc = dcTyped ? dc : String(journeyDc);
  // No one is in a role until picked (the party's order guessed wrong); the last journey's picks in this log
  // come back, for those still in the party.
  const rolesKey = `rpg-ui:travel-roles:${sourcePath}`;
  const [roles, setRoles] = useState<TravelRole[]>(() => {
    const last = readRoles(rolesKey);
    return DEFAULT_ROLES.map((r) => {
      const { who, skill, option } = last[r.role] ?? {};
      // A remembered check the role may not make (Survival for a Quartermaster) goes back to the role's own.
      const check = fitSkill(r.role, skill ?? r.skill);
      const fits = option && optionPicks(r.role)?.includes(optionPick(option, check));
      return {
        ...r,
        who: who && names.includes(who) ? who : "",
        skill: check,
        ...(fits || optionOf(r.role, check) ? { option: fits ? option : optionOf(r.role, check) } : {}),
      };
    });
  });
  useEffect(() => {
    if (kind === "travel") writeRoles(rolesKey, roles);
  }, [kind, rolesKey, roles]);
  // The journey's length (its base encounters): read from the miles until one is picked.
  const [lengthPick, setLengthPick] = useState<JourneyLength | null>(null);
  const journeyLength = lengthPick ?? lengthOfMiles(num(miles) || undefined);
  // Each member's Preparation before setting out (none until picked), and the check they make it with.
  const [preps, setPreps] = useState<Record<string, { name: string; check: string }>>({});
  const prepPicks = names.flatMap((who) => {
    const p = preps[who];
    return p?.name ? [{ who, name: p.name, check: p.check }] : [];
  });

  // An Encounter: the type the region's Journey card rolled, its lead step first when it has one, at the
  // journey's difficulty, each member's best allowed check.
  const [encounterName, setEncounterName] = useState(
    () => (journey?.encounter && encounterOf(journey.encounter)?.name) || ENCOUNTER_TYPES[0].name
  );
  const encounterType = encounterOf(encounterName) ?? ENCOUNTER_TYPES[0];
  const [variant, setVariant] = useState("Track");
  const leadDone = !!journey?.lead && journey.lead.type === encounterType.name;
  const [stepPick, setStepPick] = useState<"lead" | "group" | null>(null);
  const step: "lead" | "group" = stepPick ?? (encounterType.lead && !leadDone ? "lead" : "group");
  const [encounterDcTyped, setEncounterDcTyped] = useState<string | null>(null);
  const baseDc = journey?.difficulty ?? 15;
  const leadNow = encounterType.lead && leadDone ? leadEffect(encounterType.lead, journey!.lead!.result) : undefined;
  const autoDc = step === "group" ? baseDc + (leadNow?.dc ?? 0) : baseDc;
  const encounterDc = encounterDcTyped ?? String(autoDc);
  const encGroup = groupOf(encounterType, encounterType.variants ? variant : undefined);
  const groupChecks = encGroup.anyCheck
    ? [...encGroup.checks, ...SKILLS.filter((x) => !encGroup.checks.includes(x))]
    : encGroup.checks;
  const leadChecks = encounterType.lead?.anyCheck
    ? [...encounterType.lead.checks, ...SKILLS.filter((x) => !encounterType.lead!.checks.includes(x))]
    : (encounterType.lead?.checks ?? []);
  const [leadWho, setLeadWho] = useState<string | null>(null);
  const leadHolder =
    leadWho ?? (encounterType.lead ? journey?.roles[encounterType.lead.role] : undefined) ?? names[0] ?? "";
  const [leadCheck, setLeadCheck] = useState<string | null>(null);
  const [groupPicks, setGroupPicks] = useState<Record<string, string>>({});
  const groupCheckOf = (who: string) =>
    groupPicks[who] && groupChecks.includes(groupPicks[who])
      ? groupPicks[who]
      : bestCheck(who, encGroup.checks, modifierOf);

  // Journey's End: how it ends, everyone's save with the Quartermaster's help, the Sentry's arrival dice.
  const [outcome, setOutcome] = useState<JourneyOutcome>("arrive");
  const [qmWho, setQmWho] = useState<string | null>(null);
  const [sentryWho, setSentryWho] = useState<string | null>(null);
  const quartermaster = qmWho ?? journey?.roles.Quartermaster ?? "";
  const sentry = sentryWho ?? journey?.roles.Sentry ?? "";
  const qmMod = quartermaster
    ? Math.max(modifierOf?.(quartermaster, "STR") ?? 0, modifierOf?.(quartermaster, "INT") ?? 0)
    : 0;
  const sentryWis = sentry ? (modifierOf?.(sentry, "WIS") ?? 1) : 1;
  // A short rest on the road, once a journey: one more encounter.
  const [onTheRoad, setOnTheRoad] = useState(() => !!journey?.inProgress && !journey.restedOnTheRoad);
  // Weather.
  const [sky, setSky] = useState<Record<keyof typeof WEATHER, string>>({
    season: "Autumn",
    temperature: "mild",
    wind: "calm",
    sky: "clear",
  });
  // Group check.
  const [what, setWhat] = useState("");
  const [skill, setSkill] = useState("Stealth");
  // Luck, end of session.
  const [amount, setAmount] = useState(kind === "end-session" ? "" : "1");
  // Shop.
  const [buyer, setBuyer] = useState(names[0] ?? "");
  const [at, setAt] = useState("");
  const [shopRows, setShopRows] = useState<ShopRow[]>([{ item: "", qty: 1, price: 0 }]);

  // A row's target, from its `d:`/`f:` value.
  const targetOf = (to?: string): LootTarget | undefined => {
    const m = to?.match(/^([df]):(\d+)$/);
    if (!m) return undefined;
    const n = Number(m[2]);
    if (m[1] === "f") return { to: "found", row: n };
    return destinations[n] ? { to: "dest", path: destinations[n].path } : undefined;
  };
  // Whether a found thing holds others: its note says so (a Pouch), or it's flagged.
  const isHolder = (r: FoundRow) => !!r.name.trim() && (!!r.holds || !!holdsThings?.(r.name));
  const setRow = (id: number, patch: Partial<FoundRow>) =>
    setLootRows((all) => all.map((x) => (x.id === id ? { ...x, ...patch } : x)));
  // Gone, with whatever was put inside it.
  const dropRow = (id: number) => setLootRows((all) => all.filter((x) => x.id !== id && x.inside !== id));
  const putInside = (id: number) =>
    setLootRows((all) => [...all, { id: newId(), name: "", qty: 1, link: true, inside: id }]);

  // A find's count, its name (found as you type), and a way to drop it.
  const findLine = (r: FoundRow) => (
    <>
      <input
        type="number"
        min={0}
        className="placeholder-input placeholder-party-qty"
        value={r.qty}
        aria-label={`How many ${r.name || ""}`}
        onChange={(e) => setRow(r.id, { qty: num(e.target.value) })}
      />
      <NoteCombobox
        value={r.name}
        options={items}
        placeholder="Find an item…"
        // Linked when it's a note's name; kept as typed when not.
        onChange={(name, note) => setRow(r.id, { name, link: !!note })}
      />
      <button
        type="button"
        className="placeholder-party-drop"
        aria-label={`Drop ${r.name || "this row"}`}
        onClick={() => dropRow(r.id)}
      >
        ×
      </button>
    </>
  );

  // What the card writes, and what the preview says of it (`notes`): the time a stage takes, the roles it skips.
  const compose = (): { text: string; summary?: string; notes?: string[] } | undefined => {
    switch (kind) {
      case "short-rest": {
        // On a journey the rest costs time on the road: the GM rolls one more encounter.
        const roadRest = onTheRoad && !!journey?.inProgress;
        const text = shortRest(
          chosen.map((m) => ({ member: m, dice: dice[m.name] ?? {} })),
          num(hours, 1),
          roadRest
        );
        return roadRest ? { text, notes: ["On the road: a short rest adds one encounter, once a journey."] } : { text };
      }
      case "long-rest": {
        const { text, skipped } = longRest(chosen, { fed, interrupted, hours: num(hours, 8) });
        return {
          text,
          ...(skipped.length
            ? { summary: `No benefit for ${skipped.map((s) => `${s.name} (${s.why})`).join(", ")}.` }
            : {}),
        };
      }
      case "loot": {
        // What's inside a container found goes where it goes; a row inside one
        // no longer holding things goes nowhere.
        const paths = lootPaths(
          lootRows,
          lootRows.map((r): LootTarget | undefined => {
            if (r.inside == null) return targetOf(r.to);
            const at = lootRows.findIndex((x) => x.id === r.inside);
            return at >= 0 && isHolder(lootRows[at]) ? { to: "found", row: at } : undefined;
          })
        );
        return {
          text: loot({
            items: lootRows.map((r, i) => ({ ...r, ...(paths[i] ? { path: paths[i] } : {}) })),
            coins: Object.fromEntries(Object.entries(coins).map(([k, v]) => [k, num(v)])),
            coinsTo,
            ...(split ? { split: chosen.map((m) => m.name) } : {}),
            note,
          }),
        };
      }
      case "travel": {
        const timeFactor = ground?.weather ? WEATHER_EFFECTS[ground.weather].time : undefined;
        const plan = travelPlan({
          destination: destination || "the next stop",
          ...(miles ? { miles: num(miles) } : {}),
          ...(terrain ? { terrain } : {}),
          pace,
          dc: num(travelDc, journeyDc),
          ...(timeFactor ? { timeFactor } : {}),
          roles,
          length: journeyLength,
          preparations: prepPicks,
        });
        const base = BASE_ENCOUNTERS[journeyLength];
        const inRoles = roles.filter((r) => r.who).length;
        const notes = [
          plan.hours
            ? `[Time: +${plan.hours}h]: ${miles} miles at a ${pace} pace (${PACE_MILES_PER_DAY[pace]} a day)${timeFactor && timeFactor !== 1 ? `, ×${timeFactor} for the weather` : ""}.`
            : "No miles: no time passes.",
          plan.skipped.length > 0 ? `No check for ${plan.skipped.join(", ")}: no one in the role.` : "",
          inRoles < names.length
            ? `The rules have every party member make a check: ${inRoles} of ${names.length} have a role.`
            : "",
          prepPicks.length
            ? `Preparations at DC 13 come first: their results move the Journey Difficulty (never below 10), and the role checks are judged against it.`
            : "",
          `Group Travel Check: a ${journeyLength} journey${lengthPick ? "" : " (by its miles)"} has ${base} ${base === 1 ? "encounter" : "encounters"}. Once the checks are rolled: all succeed −1 (at least 1), more than half +0, half or more fail +1, all fail +2. The count goes to Encounters left, and each region's Journey card takes one off.`,
        ].filter(Boolean);
        return { text: plan.text, notes };
      }
      case "encounter": {
        const dc = num(encounterDc, autoDc);
        if (step === "lead" && encounterType.lead) {
          const lead = encounterType.lead;
          const effects = (["by5", "success", "failure"] as const)
            .map((r) => leadEffect(lead, r))
            .map((e, i) => `${["by 5 or more", "a success", "a failure"][i]}: ${e.text}`);
          return {
            text: encounterLeadText({ type: encounterType, who: leadHolder, check: leadCheck ?? lead.checks[0], dc }),
            notes: [
              `First the ${lead.role}'s check. ${lead.effect === "dc" ? effects.slice(1).join("; ") : effects.join("; ")}.`,
              "Then play Encounter again for the party's check, with that already applied.",
            ],
          };
        }
        const replacer = encGroup.replacer ? journey?.roles[encGroup.replacer] : undefined;
        const tiers = encGroup.individual
          ? [`each who fails ${encGroup.individual.failure.text}`]
          : (["all", "most", "few", "none"] as const).flatMap((t) =>
              encGroup.tiers[t]
                ? [
                    `${{ all: "all", most: "more than half", few: "half or fewer", none: "none" }[t]}: ${encGroup.tiers[t]!.text}`,
                  ]
                : []
            );
        return {
          text: encounterGroupText({
            type: encounterType,
            ...(encounterType.variants ? { variant } : {}),
            picks: names.map((who) => ({ who, check: groupCheckOf(who) })),
            dc,
            dice: leadNow?.dice ?? "d20",
            ...(replacer ? { replacer } : {}),
          }),
          notes: [
            leadNow ? `After the ${encounterType.lead!.role}'s check: ${leadNow.text}.` : "",
            replacer
              ? `The ${encGroup.replacer} (${replacer}) may stand in for one failed result: used by itself when it lifts the outcome.`
              : "",
            `If ${tiers.join("; ")}.`,
          ].filter(Boolean),
        };
      }
      case "arrive":
        return {
          text: arriveText({
            outcome,
            members: names,
            dc: num(encounterDc, baseDc),
            quartermaster: qmMod,
            ...(sentry ? { sentry, sentryWis } : {}),
          }),
          notes:
            outcome === "catastrophe"
              ? ["The party is broken: each gains a level of exhaustion. No saves, no arrival roll."]
              : [
                  `Each makes a CON save at DC ${num(encounterDc, baseDc)}, adding the Quartermaster's ${qmMod >= 0 ? "+" : ""}${qmMod} (${quartermaster || "no one"}, the better of STR and INT).`,
                  outcome === "arrive"
                    ? "Success: temporary hit points equal to their level. Failure: a level of exhaustion. Everyone succeeds: Luck for each; no one does: each loses Luck."
                    : "Failure: a level of exhaustion. No one succeeds: each loses their remaining Hit Dice.",
                  sentry
                    ? `${sentry}, the Sentry, rolls ${Math.max(1, sentryWis)}d12 and keeps the highest: 1–2 Unforeseen Danger, 3–5 Immediate Danger, 6–7 Imminent Danger, 8–9 Unsafe, 10–11 Relative Safety, 12 Safety.`
                    : "No Sentry: no arrival roll.",
                ],
        };
      case "weather":
        return { text: weather({ ...sky, note }) };
      case "group-check":
        return { text: groupCheck({ what, skill, dc: num(dc, 10), members: chosen.map((m) => m.name) }) };
      case "luck":
        return { text: luck({ members: chosen.map((m) => m.name), amount: num(amount, 1), why: note }) };
      case "shop":
        return { text: shop({ who: buyer, at, rows: shopRows }) };
      case "end-session":
        return { text: endSession({ members: chosen.map((m) => m.name), xp: num(amount), why: note }) };
    }
  };

  const field = (label: string, input: React.ReactNode, hint?: string) => (
    <label className="placeholder-field">
      <span className="placeholder-label">{label}</span>
      {input}
      {hint && <small className="placeholder-hint">{hint}</small>}
    </label>
  );
  const text = (value: string, set: (v: string) => void, placeholder = "", type = "text") => (
    <input
      type={type}
      className="placeholder-input"
      value={value}
      placeholder={placeholder}
      onChange={(e) => set(e.target.value)}
    />
  );
  // A dropdown; with one choice it is just that choice, as text, and with `none` a first option for no one.
  const select = (
    value: string,
    options: readonly string[],
    set: (v: string) => void,
    opts: { none?: string; label?: string; modOf?: (option: string) => number | undefined } = {}
  ) =>
    options.length === 1 && !opts.none ? (
      <span className="placeholder-static" aria-label={opts.label}>
        {options[0]}
      </span>
    ) : (
      <select
        className={`placeholder-select${opts.none && !value ? " is-unset" : ""}`}
        value={value}
        aria-label={opts.label}
        onChange={(e) => set(e.target.value)}
      >
        {opts.none !== undefined && <option value="">{opts.none}</option>}
        {options.map((o) => {
          const mod = opts.modOf?.(o);
          return (
            <option key={o} value={o}>
              {mod == null ? o : `${o} (${mod >= 0 ? "+" : ""}${mod})`}
            </option>
          );
        })}
      </select>
    );

  // What the map says of the ground and the day, for the Travel card: speed and time, not the DC.
  const groundNote = [
    ground?.id
      ? `${TERRAIN_RULES[ground.id].name}${TERRAIN_RULES[ground.id].difficult ? ": difficult, half speed off a road" : ""}.`
      : null,
    ground?.weather && ground.weather !== "agreeable"
      ? `${WEATHER_EFFECTS[ground.weather].name} weather${WEATHER_EFFECTS[ground.weather].time === null ? ": no travel without magic" : WEATHER_EFFECTS[ground.weather].time !== 1 ? `: time ×${WEATHER_EFFECTS[ground.weather].time}` : ""}.`
      : null,
  ]
    .filter(Boolean)
    .join(" ");

  const restWarnings: string[] = [];
  if (kind === "long-rest") {
    if (sinceLongRest != null && sinceLongRest < 24)
      restWarnings.push(`The last long rest was ${Math.round(sinceLongRest)} hours ago — one a day.`);
    for (const m of chosen)
      if (m.hp && m.hp.current <= 0) restWarnings.push(`${m.name} is at 0 HP — a long rest needs at least 1.`);
  }

  const out = compose();
  // The lines it will write, drawn as the Log draws them: each member's modifiers read from their sheet, the
  // dice rolled here (a click, or Roll all), the checks judged and a journey's rules worked out as they land.
  const [said, setSaid] = useState("");
  const [keyedScene, setKeyedScene] = useState<KeyedSceneState>(() => ({
    enabled: false,
    number: nextSceneNumber(scene),
    title: "",
    cf: "+1",
    trigger: "",
  }));
  const defaultTrigger = kind === "encounter" ? `Encounter · ${encounterType.name}` : card.name;
  const withKeyedScene = (text: string) =>
    keyedScene.enabled
      ? appendKeyedScene(text, { ...keyedScene, trigger: keyedScene.trigger?.trim() || defaultTrigger })
      : text;
  const previewDials = useMemo(
    () => ({
      [ENCOUNTERS_LEFT]: { key: ENCOUNTERS_LEFT, name: "Encounters left", default: 0, min: 0, max: 6 },
      JD: { key: "JD", name: "Journey Difficulty", default: 0, min: 0, max: 40 },
    }),
    []
  );
  const memberLevels = useMemo(
    () =>
      Object.fromEntries(
        members.map((m) => [m.name, m.hitDice.reduce((s, d) => s + d.max, 0)] as const).filter(([, lvl]) => lvl > 0)
      ),
    [members]
  );
  const readLog = (t: string): SidebarItem[] => {
    const entries = parseLonelog(t);
    const built = buildSidebarItems(groupIntoProse(entries), resolveDialOps(entries, previewDials));
    return withCheckResults(modifierOf ? withActorRefs(built, modifierOf) : built);
  };
  const rolls = usePreviewRolls(readLog, undefined, { levels: memberLevels });
  const baseResolved = out
    ? resolveWithContext(out.text, { actor: "Party", name: card.name, entities: [] }, { outcome: said })
    : "";
  const resolved = baseResolved ? withKeyedScene(baseResolved) : "";
  const written = (more?: Record<string, string>) => (out ? rolls.withRolls(resolved, more) : undefined);
  const rolled = written();
  const previewItems = rolled ? rolled.items : [];
  const unrolled = out ? rolls.unrolled(resolved) : 0;
  const asksOutcome = !!out && /\{\{outcome\?\}\}/.test(out.text);

  const popover = (
    <div ref={shell.rootRef} {...shell.rootProps} aria-label={`Play ${card.name}`}>
      {shell.handle}
      <form
        className="placeholder-form"
        onSubmit={(e) => {
          e.preventDefault();
          // Whatever is left unrolled is rolled now, so the lines go in judged.
          const final = out ? written(rolls.freshRolls(resolved)) : undefined;
          if (final) onResolve(final.text);
        }}
      >
        <header className="placeholder-head">
          <strong className="placeholder-title">{card.name}</strong>
          <button type="button" className="placeholder-close" aria-label="Close" title="Close (Esc)" onClick={onCancel}>
            ×
          </button>
          {card.summary && <p className="placeholder-summary">{card.summary}</p>}
          {clock && <p className="placeholder-hint placeholder-clock">{clock}</p>}
        </header>

        {/* The choices at the left; at the right, what they add to the log and the buttons (one column when narrow). */}
        <div className="placeholder-fields">
          {(kind === "short-rest" ||
            kind === "long-rest" ||
            kind === "group-check" ||
            kind === "luck" ||
            kind === "end-session" ||
            (kind === "loot" && split)) && <Members names={names} picked={picked} onChange={setPicked} />}

          {kind === "short-rest" && (
            <fieldset className="placeholder-party-rows">
              <legend className="placeholder-label">Hit dice to spend</legend>
              {chosen.map((m) => (
                <div key={m.name} className="placeholder-party-row">
                  <span className="placeholder-strike-name">{m.name}</span>
                  <small className="placeholder-hint">
                    {m.hp ? `${m.hp.current}/${m.hp.max} HP` : ""}
                    {m.con != null ? ` · CON ${m.con >= 0 ? "+" : ""}${m.con}` : ""}
                  </small>
                  {m.hitDice.map((d) => (
                    <label key={d.die} className="placeholder-party-die">
                      <input
                        type="number"
                        min={0}
                        max={d.left}
                        className="placeholder-input"
                        value={dice[m.name]?.[d.die] ?? 0}
                        onChange={(e) =>
                          setDice((all) => ({
                            ...all,
                            [m.name]: {
                              ...(all[m.name] ?? {}),
                              [d.die]: Math.max(0, Math.min(d.left, num(e.target.value))),
                            },
                          }))
                        }
                      />
                      <span>
                        {d.die} · {d.left} of {d.max} left
                      </span>
                    </label>
                  ))}
                  {m.hitDice.length === 0 && <small className="placeholder-hint">no hit dice known</small>}
                </div>
              ))}
              {field("hours", text(hours, setHours, "1", "number"))}
              {journey?.inProgress && (
                <label className="placeholder-rider">
                  <input type="checkbox" checked={onTheRoad} onChange={(e) => setOnTheRoad(e.target.checked)} />
                  <span className="placeholder-rider-name">On the road</span>
                  <small className="placeholder-hint">
                    {journey.restedOnTheRoad
                      ? "already rested on this journey: the rules allow one"
                      : "once a journey: one more encounter"}
                  </small>
                </label>
              )}
            </fieldset>
          )}

          {kind === "long-rest" && (
            <>
              <label className="placeholder-rider">
                <input type="checkbox" checked={fed} onChange={(e) => setFed(e.target.checked)} />
                <span className="placeholder-rider-name">Had food and drink</span>
                <small className="placeholder-hint">a level of exhaustion goes</small>
              </label>
              <label className="placeholder-rider">
                <input type="checkbox" checked={interrupted} onChange={(e) => setInterrupted(e.target.checked)} />
                <span className="placeholder-rider-name">Interrupted</span>
                <small className="placeholder-hint">an hour of fighting or walking — no benefit</small>
              </label>
              {field("hours", text(hours, setHours, "8", "number"))}
              {restWarnings.map((w) => (
                <p key={w} className="placeholder-warn">
                  {w}
                </p>
              ))}
            </>
          )}

          {kind === "loot" && (
            <>
              <fieldset className="placeholder-party-rows">
                <legend className="placeholder-label">Found</legend>
                {lootRows
                  .filter((r) => r.inside == null)
                  .map((r) => {
                    const inside = lootRows.filter((x) => x.inside === r.id);
                    const holder = isHolder(r);
                    return (
                      <div key={r.id} className="placeholder-party-row placeholder-party-find">
                        {findLine(r)}
                        {/* Where it came from: the fallen it's taken off, whose ammunition. */}
                        {r.from && <small className="placeholder-hint placeholder-party-from">{r.from}</small>}
                        {/* A container found, and what's in it — stowed with it. */}
                        {holder && (
                          <div className="placeholder-party-inside">
                            <small className="placeholder-hint">Holding</small>
                            {inside.map((x) => (
                              <div key={x.id} className="placeholder-party-row">
                                {findLine(x)}
                              </div>
                            ))}
                            <button type="button" className="placeholder-party-add" onClick={() => putInside(r.id)}>
                              + put something in the {r.name}
                            </button>
                          </div>
                        )}
                        {!holder && r.name.trim() && (
                          <button
                            type="button"
                            className="placeholder-party-flag"
                            onClick={() => setRow(r.id, { holds: true })}
                          >
                            it holds things
                          </button>
                        )}
                        {/* Where it goes: a member, or a container one carries — or nowhere. */}
                        <label className="placeholder-party-to">
                          <span>→</span>
                          <select
                            className={`placeholder-select${r.to ? "" : " is-left"}`}
                            value={r.to ?? ""}
                            aria-label={`Where ${r.name || "it"} goes`}
                            onChange={(e) => setRow(r.id, { to: e.target.value || undefined })}
                          >
                            {[...new Set(destinations.map((d) => d.carrier))].map((carrier) => (
                              <optgroup key={carrier} label={`Carried by ${carrier}`}>
                                {destinations.map((d, k) =>
                                  d.carrier === carrier ? (
                                    <option key={k} value={`d:${k}`}>
                                      {d.label}
                                    </option>
                                  ) : null
                                )}
                              </optgroup>
                            ))}
                            <option value="">Leave behind</option>
                          </select>
                        </label>
                      </div>
                    );
                  })}
                <button
                  type="button"
                  className="placeholder-party-add"
                  onClick={() =>
                    setLootRows((all) => [
                      ...all,
                      { id: newId(), name: "", qty: 1, link: true, ...(fallback ? { to: fallback } : {}) },
                    ])
                  }
                >
                  + something else
                </button>
              </fieldset>
              <fieldset className="placeholder-party-coins">
                <legend className="placeholder-label">Coins</legend>
                {(["gp", "sp", "cp"] as const).map((c) => (
                  <label key={c} className="placeholder-party-die">
                    <input
                      type="number"
                      min={0}
                      className="placeholder-input"
                      value={coins[c]}
                      onChange={(e) => setCoins((all) => ({ ...all, [c]: e.target.value }))}
                    />
                    <span>{c}</span>
                  </label>
                ))}
                {/* Whose purse: one member's, or split evenly among those ticked. */}
                <div className="placeholder-party-coins-to">
                  {!split && (
                    <label className="placeholder-party-die">
                      <span>to</span>
                      {select(coinsTo, names, setCoinsTo)}
                    </label>
                  )}
                  <label className="placeholder-rider">
                    <input type="checkbox" checked={split} onChange={(e) => setSplit(e.target.checked)} />
                    <span className="placeholder-rider-name">Split evenly</span>
                  </label>
                </div>
              </fieldset>
            </>
          )}

          {kind === "travel" && (
            <>
              {field("to", text(destination, setDestination, "Wisdom's Path"))}
              <div className="placeholder-party-inline">
                {field("miles", text(miles, setMiles, "12", "number"))}
                {field("terrain", text(terrain, setTerrain, "forest, hills"))}
                {field(
                  "pace",
                  select(pace, ["fast", "normal", "slow"], (v) => setPace(v as "fast" | "normal" | "slow"))
                )}
                {/* The Uncharted Journeys length: its base encounters (Short under 150 miles, Medium to 500, Long to
                    1,000, Very Long beyond). */}
                <label className="placeholder-field placeholder-party-length">
                  <span className="placeholder-label">length</span>
                  {select(journeyLength, JOURNEY_LENGTHS, (v) => setLengthPick(v as JourneyLength), {
                    label: "The journey's length",
                  })}
                </label>
              </div>
              {/* The Journey Difficulty: the DC of every role's check (Uncharted Journeys, "Set the Route"). */}
              <fieldset className="placeholder-party-difficulty">
                <legend className="placeholder-label">Journey Difficulty</legend>
                <div className="placeholder-party-inline">
                  {field(
                    "weather",
                    select(difficultyOption(weatherValue, JOURNEY_WEATHER), difficultyOptions(JOURNEY_WEATHER), (v) =>
                      setWeatherValue(parseInt(v.slice(1), 10))
                    )
                  )}
                  {field(
                    "terrain",
                    select(difficultyOption(terrainValue, JOURNEY_TERRAIN), difficultyOptions(JOURNEY_TERRAIN), (v) =>
                      setTerrainValue(parseInt(v.slice(1), 10))
                    )
                  )}
                  {field(
                    "DC",
                    text(
                      travelDc,
                      (v: string) => {
                        setDc(v);
                        setDcTyped(true);
                      },
                      String(journeyDc),
                      "number"
                    )
                  )}
                </div>
                <p className="placeholder-hint">
                  {dcTyped && num(travelDc, journeyDc) !== journeyDc ? (
                    <>
                      DC typed over: the table gives {journeyDc} (10 + {weatherValue} weather + {terrainValue} terrain).{" "}
                      <button type="button" className="placeholder-party-flag" onClick={() => setDcTyped(false)}>
                        use {journeyDc}
                      </button>
                    </>
                  ) : (
                    `DC ${journeyDc} = 10 + ${weatherValue} weather + ${terrainValue} terrain.`
                  )}
                  {groundNote ? ` ${groundNote}` : ""}
                </p>
              </fieldset>
              <fieldset className="placeholder-party-rows placeholder-party-roles">
                <legend className="placeholder-label">Roles</legend>
                <div className="placeholder-party-roles-head" aria-hidden="true">
                  <span>Role</span>
                  <span>Who</span>
                  <span>Check</span>
                </div>
                {roles.map((r, i) => {
                  const rule = roleRule(r.role);
                  const setRole = (patch: Partial<TravelRole>) =>
                    setRoles((all) => all.map((x, j) => (j === i ? { ...x, ...patch } : x)));
                  return (
                    <React.Fragment key={i}>
                      <div className="placeholder-party-role">
                        {/* The role's name is its label; it can be renamed in place. A new name the rules give other checks
            puts the check back to its first. */}
                        <input
                          className="placeholder-party-role-name"
                          value={r.role}
                          aria-label={`Rename the ${r.role || "role"}`}
                          title="Rename"
                          onChange={(e) => {
                            const skill = fitSkill(e.target.value, r.skill);
                            const option = optionOf(e.target.value, skill);
                            setRole({ role: e.target.value, skill, option });
                          }}
                        />
                        {/* Who takes it: their best of the book's options, by their sheet, until one is picked. */}
                        {select(
                          r.who,
                          names,
                          (v) => setRole({ who: v, ...(bestOption(r.role, v, modifierOf) ?? {}) }),
                          {
                            none: "— who —",
                            label: `Who is ${r.role || "in the role"}`,
                          }
                        )}
                        {optionPicks(r.role)
                          ? select(
                              optionPick(r.option ?? optionOf(r.role, r.skill) ?? "", r.skill),
                              optionPicks(r.role)!,
                              (v) => {
                                const { option, check } = splitPick(v);
                                setRole({ skill: check, option });
                              },
                              {
                                label: `${r.role || "The role"}'s check`,
                                modOf: r.who ? (pick) => modifierOf?.(r.who, splitPick(pick).check) : undefined,
                              }
                            )
                          : select(r.skill, SKILLS, (v) => setRole({ skill: v, option: undefined }), {
                              label: `${r.role || "The role"}'s check`,
                            })}
                      </div>
                      {/* What the rules allow it, and its Role Ability: guidance, set apart from the fields. */}
                      {rule && (
                        <p className="placeholder-party-role-rule">
                          <RoleLink
                            role={rule.role}
                            note={ROLES_NOTE}
                            sourcePath={sourcePath}
                            fallback={checksHint(rule)}
                          >
                            The {rule.role}
                          </RoleLink>{" "}
                          — {checksHint(rule)}
                        </p>
                      )}
                    </React.Fragment>
                  );
                })}
                <p className="placeholder-party-rules">
                  <span>Rules:</span>
                  <RuleLink note={ROLES_NOTE} sourcePath={sourcePath}>
                    Roles
                  </RuleLink>
                  <span aria-hidden="true">·</span>
                  <RuleLink note={TRAVEL_CHECK_NOTE} sourcePath={sourcePath}>
                    Group Travel Check
                  </RuleLink>
                </p>
              </fieldset>
              {/* Each member's Preparation, before setting out (DC 13): some move the Journey Difficulty. */}
              <fieldset className="placeholder-party-rows placeholder-party-roles placeholder-party-preps">
                <legend className="placeholder-label">Preparations</legend>
                {names.map((who) => {
                  const pick = preps[who];
                  const prep = pick?.name ? preparationOf(pick.name) : undefined;
                  return (
                    <div key={who} className="placeholder-party-role">
                      <span className="placeholder-party-prep-who">{who}</span>
                      {select(
                        pick?.name ?? "",
                        PREPARATIONS.map((x) => x.name),
                        (v) =>
                          setPreps((all) => ({
                            ...all,
                            [who]: { name: v, check: v ? bestCheck(who, preparationOf(v)!.checks, modifierOf) : "" },
                          })),
                        { none: "— none —", label: `${who}'s Preparation` }
                      )}
                      {prep ? (
                        select(
                          pick!.check,
                          prep.checks,
                          (v) => setPreps((all) => ({ ...all, [who]: { ...all[who], check: v } })),
                          { label: `${who}'s check for ${prep.name}` }
                        )
                      ) : (
                        <span />
                      )}
                      {prep && <p className="placeholder-party-role-rule">{preparationSays(prep)}</p>}
                    </div>
                  );
                })}
              </fieldset>
            </>
          )}

          {kind === "encounter" && (
            <>
              <div className="placeholder-party-inline">
                {field(
                  "encounter",
                  select(
                    encounterType.name,
                    ENCOUNTER_TYPES.map((t) => t.name),
                    (v) => {
                      setEncounterName(v);
                      setStepPick(null);
                      setEncounterDcTyped(null);
                      setLeadCheck(null);
                      setGroupPicks({});
                    }
                  )
                )}
                {encounterType.variants &&
                  field(
                    "the party",
                    select(variant, Object.keys(encounterType.variants), (v) => setVariant(v))
                  )}
                {field(
                  "DC",
                  text(encounterDc, (v: string) => setEncounterDcTyped(v), String(autoDc), "number")
                )}
              </div>
              <p className="placeholder-hint">
                {journey?.encounter === encounterType.name ? "Rolled by the region's Journey card. " : ""}
                DC {autoDc}: the Journey Difficulty
                {journey?.difficulty == null ? " (none in the log yet: 15)" : ` ${baseDc}`}
                {leadNow && step === "group" && leadNow.dc
                  ? `, ${leadNow.dc > 0 ? "+" : ""}${leadNow.dc} after the ${encounterType.lead!.role}'s check`
                  : ""}
                .
              </p>
              {encounterType.lead && (
                <div className="placeholder-party-steps" role="group" aria-label="Which check">
                  {(["lead", "group"] as const).map((v) => (
                    <button
                      key={v}
                      type="button"
                      className={`placeholder-party-step${step === v ? " is-on" : ""}`}
                      aria-pressed={step === v}
                      onClick={() => {
                        setStepPick(v);
                        setEncounterDcTyped(null);
                      }}
                    >
                      {v === "lead"
                        ? `${encounterType.lead!.role}'s check${leadDone ? " ✓" : ""}`
                        : "The party's check"}
                    </button>
                  ))}
                </div>
              )}
              {step === "lead" && encounterType.lead ? (
                <div className="placeholder-party-inline">
                  {field(
                    encounterType.lead.role.toLowerCase(),
                    select(leadHolder, names, (v) => setLeadWho(v), { label: `Who is the ${encounterType.lead.role}` })
                  )}
                  {field(
                    "check",
                    select(leadCheck ?? encounterType.lead.checks[0], leadChecks, (v) => setLeadCheck(v))
                  )}
                </div>
              ) : leadNow?.skip ? (
                <p className="placeholder-warn">
                  The {encounterType.lead!.role} missed it: ambushed. No party check: start the fight, the party
                  surprised.
                </p>
              ) : (
                <fieldset className="placeholder-party-rows placeholder-party-roles">
                  <legend className="placeholder-label">Each one's check</legend>
                  {names.map((who) => (
                    <div key={who} className="placeholder-party-role">
                      <span className="placeholder-party-prep-who">
                        {who}
                        {encGroup.replacer && journey?.roles[encGroup.replacer] === who
                          ? ` · ${encGroup.replacer}`
                          : ""}
                      </span>
                      {select(groupCheckOf(who), groupChecks, (v) => setGroupPicks((all) => ({ ...all, [who]: v })), {
                        label: `${who}'s check`,
                      })}
                      <span className="placeholder-hint placeholder-party-mod">
                        {modifierOf?.(who, refOf(groupCheckOf(who))) != null
                          ? `${(modifierOf(who, refOf(groupCheckOf(who))) ?? 0) >= 0 ? "+" : ""}${modifierOf(who, refOf(groupCheckOf(who)))}`
                          : ""}
                      </span>
                    </div>
                  ))}
                </fieldset>
              )}
            </>
          )}

          {kind === "arrive" && (
            <>
              <div className="placeholder-party-inline">
                {field(
                  "how it ends",
                  select(
                    { arrive: "Arrive", abandon: "Abandon", catastrophe: "Catastrophe" }[outcome],
                    ["Arrive", "Abandon", "Catastrophe"],
                    (v) =>
                      setOutcome(
                        ({ Arrive: "arrive", Abandon: "abandon", Catastrophe: "catastrophe" } as const)[v as "Arrive"]
                      )
                  )
                )}
                {outcome !== "catastrophe" &&
                  field(
                    "DC",
                    text(encounterDc, (v: string) => setEncounterDcTyped(v), String(baseDc), "number")
                  )}
              </div>
              {outcome !== "catastrophe" && (
                <div className="placeholder-party-inline">
                  {field(
                    "quartermaster",
                    select(quartermaster, names, (v) => setQmWho(v), {
                      none: "— no one —",
                      label: "The Quartermaster",
                    }),
                    quartermaster ? `adds ${qmMod >= 0 ? "+" : ""}${qmMod} to every save` : undefined
                  )}
                  {field(
                    "sentry",
                    select(sentry, names, (v) => setSentryWho(v), { none: "— no one —", label: "The Sentry" }),
                    sentry ? `rolls ${Math.max(1, sentryWis)}d12, keeps the highest` : undefined
                  )}
                </div>
              )}
            </>
          )}

          {kind === "weather" && (
            <>
              <div className="placeholder-party-inline">
                {(Object.keys(WEATHER) as Array<keyof typeof WEATHER>).map((k) => (
                  <React.Fragment key={k}>
                    {field(
                      k,
                      select(sky[k], WEATHER[k], (v) => setSky((all) => ({ ...all, [k]: v })))
                    )}
                  </React.Fragment>
                ))}
              </div>
              <button
                type="button"
                className="placeholder-party-add"
                onClick={() =>
                  setSky({
                    season: sky.season,
                    temperature: pick(WEATHER.temperature),
                    wind: pick(WEATHER.wind),
                    sky: pick(WEATHER.sky),
                  })
                }
              >
                🎲 roll the day's weather
              </button>
            </>
          )}

          {kind === "group-check" && (
            <>
              {field("what", text(what, setWhat, "Sneak past the camp"))}
              <div className="placeholder-party-inline">
                {field("skill", select(skill, SKILLS, setSkill))}
                {field("DC", text(dc, setDc, "10", "number"))}
              </div>
              <small className="placeholder-hint">Half the group or more succeeding, the group does.</small>
            </>
          )}

          {kind === "luck" && <>{field("each gets", text(amount, setAmount, "1", "number"))}</>}

          {kind === "shop" && (
            <>
              <div className="placeholder-party-inline">
                {field("who", select(buyer, names, setBuyer))}
                {field("where", text(at, setAt, "the market"))}
              </div>
              <fieldset className="placeholder-party-rows">
                <legend className="placeholder-label">Buys and sells</legend>
                {shopRows.map((r, i) => (
                  <div key={i} className="placeholder-party-row">
                    <NoteCombobox
                      value={r.item}
                      options={items}
                      placeholder="Find an item…"
                      onChange={(item, note) => {
                        setShopRows((all) => all.map((x, j) => (j === i ? { ...x, item, link: !!note } : x)));
                        // A note picked brings its price.
                        if (note && itemCost)
                          void itemCost(note.name).then((cost) => {
                            if (cost == null) return;
                            setShopRows((all) =>
                              all.map((x, j) =>
                                j === i && x.item === item
                                  ? {
                                      ...x,
                                      price: cost.price,
                                      ...(cost.bundle ? { bundle: cost.bundle } : { bundle: undefined }),
                                    }
                                  : x
                              )
                            );
                          });
                      }}
                    />
                    <input
                      type="number"
                      min={0}
                      className="placeholder-input placeholder-party-qty"
                      value={r.qty}
                      onChange={(e) =>
                        setShopRows((all) => all.map((x, j) => (j === i ? { ...x, qty: num(e.target.value) } : x)))
                      }
                    />
                    <input
                      type="number"
                      min={0}
                      step="0.01"
                      className="placeholder-input placeholder-party-qty"
                      value={r.price}
                      title={r.bundle ? `price of a bundle of ${r.bundle}, in gp` : "price each, in gp"}
                      onChange={(e) =>
                        setShopRows((all) => all.map((x, j) => (j === i ? { ...x, price: num(e.target.value) } : x)))
                      }
                    />
                    <label className="placeholder-rider">
                      <input
                        type="checkbox"
                        checked={!!r.sell}
                        onChange={(e) =>
                          setShopRows((all) => all.map((x, j) => (j === i ? { ...x, sell: e.target.checked } : x)))
                        }
                      />
                      <span>sells</span>
                    </label>
                    {r.bundle && (
                      <small className="placeholder-hint placeholder-party-from">
                        bundles of {r.bundle} — writes {r.qty * r.bundle} pieces
                      </small>
                    )}
                  </div>
                ))}
                <button
                  type="button"
                  className="placeholder-party-add"
                  onClick={() => setShopRows((all) => [...all, { item: "", qty: 1, price: 0 }])}
                >
                  + another
                </button>
              </fieldset>
            </>
          )}

          {kind === "end-session" && (
            <>
              {field("XP each", text(amount, setAmount, "0", "number"), "a milestone, a great moment — blank for none")}
            </>
          )}
          <KeyedSceneSection value={keyedScene} defaultTrigger={defaultTrigger} onChange={setKeyedScene} />
        </div>
        <div className="placeholder-result">
          {previewItems.length > 0 && (
            <section className="placeholder-preview" aria-label="Preview" aria-live="polite">
              <span className="placeholder-preview-label">
                Adds to the log <span className="placeholder-preview-next">— the next entry</span>
                {unrolled > 0 && (
                  <button
                    type="button"
                    className="placeholder-roll-all"
                    onClick={() => rolls.rollAll(resolved)}
                    title="Roll every die not rolled yet"
                  >
                    <Lucide.Dices size={14} aria-hidden="true" />
                    Roll all
                  </button>
                )}
              </span>
              <div className="lonelog-entries placeholder-preview-entries">
                {previewItems.map((item) => (
                  <SidebarEntry key={item.id} item={item} sourcePath={sourcePath} edit={rolls.editFor(previewItems)} />
                ))}
              </div>
              {out?.notes?.map((n) => (
                <p key={n} className="placeholder-preview-hint">
                  {n}
                </p>
              ))}
              {out?.summary && <p className="placeholder-preview-hint">{out.summary}</p>}
              {unrolled > 0 && (
                <p className="placeholder-preview-hint">
                  Click a die to roll it, or type what you rolled. Append rolls the {unrolled === 1 ? "die" : "dice"}{" "}
                  left.
                </p>
              )}
              {asksOutcome && (
                <label className="placeholder-field placeholder-outcome">
                  <span className="placeholder-label">
                    Outcome<span className="placeholder-optional"> (optional)</span>
                  </span>
                  <input
                    type="text"
                    className="placeholder-input"
                    value={said}
                    onChange={(e) => setSaid(e.target.value)}
                    placeholder="what came of it, in a few words"
                  />
                </label>
              )}
              <details className="placeholder-preview-raw">
                <summary>Lonelog</summary>
                <pre>{rolled?.text}</pre>
              </details>
            </section>
          )}
          <div className="placeholder-buttons">
            <button type="submit" className="placeholder-submit">
              {unrolled > 0 ? "Roll and append" : "Append"}
            </button>
            <button type="button" onClick={onCancel} className="placeholder-cancel">
              Cancel
            </button>
          </div>
        </div>
      </form>
    </div>
  );
  return shell.present(popover);
}
