/**
 * The PARTY's cards — what the group does together, between fights and on the
 * road — as the lines they write. The popup gathers the choices; these turn
 * them into Lonelog, its tags carrying every change to the sheets:
 *
 *   @(Party) Short rest
 *   @(Kowyn) Spends a hit die
 *   d: Healing | 1d8+2=
 *   => They patched up by the fire. [Kowyn/Hit Dice-1] [Time: +1h]
 *
 * Each card has ONE outcome line — how it went, in words — and every change
 * rides on it as tags.
 *
 * Rests follow Tales of the Valiant ("Resting"): a short rest is an hour and
 * hit dice (each its die + CON); a long rest is 8 hours — all hit points back,
 * half the hit dice (at least one), what recharges on a long rest — and only
 * for those with at least 1 HP.
 */

import type { TerrainId, WeatherId } from "../hexmap/terrain";
import {
  DIFFICULTY,
  ENCOUNTERS_LEFT,
  journeyBlockEnd,
  preparationLines,
  preparationsPending,
  type PreparationPick,
} from "./journey";
import type { Health } from "./health";

/** One of the party, as the cards see them now. */
export interface PartyMember {
  /** As the log names them (`Talon`). */
  name: string;
  hp?: Health;
  /** CON modifier — each hit die adds it. */
  con?: number;
  /** Hit dice by size: how many are left, of how many. */
  hitDice: Array<{ die: string; left: number; max: number }>;
  /** Features with uses: spent now, and when they come back (`on long rest`). */
  uses: Array<{ name: string; spent: number; max?: number; recovery?: string }>;
  /** Spell slots spent now, by circle. */
  slots: Array<{ circle: number; spent: number }>;
  exhaustion?: number;
}

const ordinal = (n: number) =>
  `${n}${n % 100 >= 11 && n % 100 <= 13 ? "th" : (["th", "st", "nd", "rd"][n % 10] ?? "th")}`;
const slotName = (circle: number) => `${ordinal(circle)}-Circle Slot`;
const signed = (n: number) => (n < 0 ? `${n}` : `+${n}`);

/** Uses that come back on a short rest — `short rest` in their recovery (a long one gives them back too). */
const onShortRest = (recovery?: string) => /\bshort\b/i.test(recovery ?? "");
const onLongRest = (recovery?: string) => /\b(short|long)\b/i.test(recovery ?? "");

/** One member's short rest: the hit dice spent (by size), each rolled + CON. */
export interface ShortRestChoice {
  member: PartyMember;
  dice: Record<string, number>;
}

export function shortRest(choices: ShortRestChoice[], hours = 1, onTheRoad = false): string {
  const lines = [onTheRoad ? "@(Party) Short rest on the road" : "@(Party) Short rest"];
  const tags: string[] = [];
  for (const { member, dice } of choices) {
    const spent = Object.entries(dice).filter(([, n]) => n > 0);
    const total = spent.reduce((n, [, k]) => n + k, 0);
    // Each member's hit dice, rolled as their own entry.
    if (total > 0) {
      lines.push(`@(${member.name}) Spends ${total === 1 ? "a hit die" : `${total} hit dice`}`);
      const con = member.con ?? 0;
      const roll = spent.map(([die, n]) => `${n}${die}`).join("+");
      lines.push(`d: Healing | ${roll}${con ? signed(con * total) : ""}=`);
      tags.push(`[${member.name}/Hit Dice-${total}]`);
    }
    // What recharges on a short rest comes back all the same.
    for (const u of member.uses)
      if (u.spent > 0 && onShortRest(u.recovery)) tags.push(`[${member.name}/${u.name}+${u.spent}]`);
  }
  // How it went — and every change, and the time it took, on the one outcome line.
  const tail = [...tags, `[Time: +${hours}h]`, ...(onTheRoad ? [`[${ENCOUNTERS_LEFT}+1]`] : [])];
  lines.push(`=> {{outcome?}} ${tail.join(" ")}`);
  return lines.join("\n");
}

/** What a long rest gives each member — and why one gets nothing. */
export function longRest(
  members: PartyMember[],
  opts: { fed?: boolean; interrupted?: boolean; hours?: number } = {}
): { text: string; skipped: Array<{ name: string; why: string }> } {
  const hours = opts.hours ?? 8;
  const lines = ["@(Party) Long rest"];
  const skipped: Array<{ name: string; why: string }> = [];
  if (opts.interrupted) {
    lines.push(`=> {{outcome?}} Interrupted — no benefit; the rest must begin again. [Time: +${hours}h]`);
    return { text: lines.join("\n"), skipped: members.map((m) => ({ name: m.name, why: "the rest was interrupted" })) };
  }
  const all: string[] = [];
  for (const m of members) {
    // A long rest needs at least 1 HP to begin.
    if (m.hp && m.hp.current <= 0) {
      skipped.push({ name: m.name, why: "at 0 HP — a long rest needs at least 1" });
      continue;
    }
    const tags: string[] = [];
    if (m.hp && m.hp.current < m.hp.max) tags.push(`[PC:${m.name}|HP ${m.hp.max}]`);
    // Half its hit dice back (at least one), up to what it's missing.
    const totalMax = m.hitDice.reduce((n, d) => n + d.max, 0);
    let regain = Math.max(1, Math.floor(totalMax / 2));
    let back = 0;
    for (const d of [...m.hitDice].sort((a, b) => parseInt(b.die.slice(1), 10) - parseInt(a.die.slice(1), 10))) {
      const take = Math.min(regain, d.max - d.left);
      back += take;
      regain -= take;
    }
    if (back > 0) tags.push(`[${m.name}/Hit Dice+${back}]`);
    for (const u of m.uses) if (u.spent > 0 && onLongRest(u.recovery)) tags.push(`[${m.name}/${u.name}+${u.spent}]`);
    for (const s of m.slots) if (s.spent > 0) tags.push(`[${m.name}/${slotName(s.circle)}+${s.spent}]`);
    if (opts.fed !== false && (m.exhaustion ?? 0) > 0) tags.push(`[${m.name}/Exhaustion-1]`);
    all.push(...tags);
  }
  lines.push(`=> {{outcome?}} ${[...all, `[Time: +${hours}h]`].join(" ")}`);
  return { text: lines.join("\n"), skipped };
}

/** One thing found: its name, a note to link when there is one, how many. */
export interface LootRow {
  name: string;
  link?: boolean;
  qty: number;
}

/** Where a found thing goes: a destination's address, or another thing found
 *  (a Pouch) — `found:` and its row. Nowhere: it's left behind. */
export type LootTarget = { to: "dest"; path: string[] } | { to: "found"; row: number };

const asItem = (r: LootRow) => (r.link ? `[[${r.name}]]` : r.name);

/**
 * Each row's address — its destination's, or the found container's own after
 * where THAT goes (`Kowyn's Bag/[[Pouch]]`). Undefined when it goes nowhere,
 * or into something itself going nowhere (or into itself, round and round).
 */
export function lootPaths(rows: LootRow[], targets: Array<LootTarget | undefined>): Array<string[] | undefined> {
  const resolve = (i: number, seen: Set<number>): string[] | undefined => {
    const t = targets[i];
    if (!t || seen.has(i)) return undefined;
    if (t.to === "dest") return t.path;
    const outer = resolve(t.row, new Set([...seen, i]));
    return outer && rows[t.row] ? [...outer, asItem(rows[t.row])] : undefined;
  };
  return rows.map((_, i) => resolve(i, new Set()));
}

/**
 * What the party takes from the fallen — each thing into its own place (a
 * member, a container one carries, or a container found with it) — and coins,
 * to one member or split evenly among some.
 */
export function loot(opts: {
  items: Array<LootRow & { path?: string[] }>;
  coins?: Record<string, number>;
  coinsTo?: string;
  split?: string[];
  note?: string;
}): string {
  const items = opts.items.filter((i) => i.qty > 0 && i.name.trim() && i.path && i.path.length > 0);
  const tags = items.map((i) => `[Inv:${i.path!.join("/")}/${asItem(i)}+${i.qty}]`);
  const coins = Object.entries(opts.coins ?? {}).filter(([, n]) => n > 0);
  const who = opts.split && opts.split.length > 0 ? opts.split : opts.coinsTo ? [opts.coinsTo] : [];
  for (const w of who) {
    for (const [cur, n] of coins) {
      const each = Math.floor(n / who.length);
      if (each > 0) tags.push(`[${w}/${cur.toUpperCase()}+${each}]`);
    }
  }
  return [
    "@(Party) Loots the fallen",
    `=> ${opts.note?.trim() || "{{outcome?}}"}${tags.length ? ` ${tags.join(" ")}` : ""}`,
  ].join("\n");
}

/** A journey's role: who takes it, and the check it rolls. */
export interface TravelRole {
  role: string;
  who: string;
  skill: string;
  /** The book's option the check is made for (`A Song in Your Heart`), named on the line. */
  option?: string;
  /** With more than four in the party, a second member shares the role: one rolls, with advantage. */
  also?: string;
}

/** Miles a day by pace (Player's Guide); a stage's hours follow from its distance. */
export const PACE_MILES_PER_DAY: Record<string, number> = { fast: 30, normal: 24, slow: 18 };

/** A journey's length, as Uncharted Journeys measures it ("Distance"). */
export type JourneyLength = "Short" | "Medium" | "Long" | "Very Long";
export const JOURNEY_LENGTHS: JourneyLength[] = ["Short", "Medium", "Long", "Very Long"];

/** Encounters a journey of each length has before the Group Travel Check ("Base Encounters"). */
export const BASE_ENCOUNTERS: Record<JourneyLength, number> = { Short: 1, Medium: 2, Long: 3, "Very Long": 4 };

/** A journey's length by its miles ("Distance": Short to 150, Medium to 500, Long to 1,000, Very Long beyond);
 *  shorter stages count as Short. */
export function lengthOfMiles(miles?: number): JourneyLength {
  if (!miles || miles < 150) return "Short";
  if (miles < 500) return "Medium";
  if (miles < 1000) return "Long";
  return "Very Long";
}

/**
 * The Journey Difficulty (Uncharted Journeys, "Set the Route"): 10 + a value for the weather + a value for the
 * terrain, each 1 to 10 by the book's examples. It is the DC of every check on the journey.
 */
export const JOURNEY_WEATHER: Record<number, string> = {
  1: "Perfectly clear, comfortable",
  2: "Light drizzles here and there",
  3: "Occasional rain, snow or wind",
  4: "Infrequent gales and thunderstorms",
  5: "Frequent rain and snow, thick fog",
  6: "Frequent storms with high winds",
  7: "Heavy snow or sweltering heat",
  8: "Ice-slick ground, perpetual rain, sandstorms",
  9: "Howling wind, biting cold, deep snow, floods",
  10: "Constant storms of mud, rain and hail",
};
export const JOURNEY_TERRAIN: Record<number, string> = {
  1: "A well-kept path",
  2: "An overgrown or poorly kept path",
  3: "The broken remains of an old road",
  4: "Open range, rare obstacles",
  5: "Rugged, rocky terrain; barren expanses",
  6: "Dense forest; steep hills",
  7: "Leech-filled swamps; deep, muddy ravines",
  8: "Steep cliffs; high mountains, poor passes",
  9: "Sharp rocks and precipices; bramble woods",
  10: "Volcanic and seismic activity",
};

export function journeyDifficulty(weather: number, terrain: number): number {
  return 10 + weather + terrain;
}

/** The book's weather value nearest a day's weather on the map (the Campaign Builder's kinds). */
export const WEATHER_DIFFICULTY: Record<WeatherId, number> = {
  ideal: 1,
  nice: 1,
  agreeable: 2,
  unpleasant: 3,
  inclement: 6,
  extreme: 9,
  catastrophic: 10,
};

/** The book's terrain value nearest a kind of ground off the road. */
export const TERRAIN_DIFFICULTY: Record<TerrainId, number> = {
  urban: 1,
  farmland: 2,
  ruins: 3,
  grassland: 4,
  coastal: 4,
  water: 4,
  desert: 5,
  badlands: 5,
  arctic: 5,
  forest: 6,
  hills: 6,
  swamp: 7,
  underground: 7,
  jungle: 8,
  mountain: 8,
};

/** What the Group Travel Check comes to: how it went, and the encounters it leaves ("Group Travel Check" table). */
export interface GroupTravelOutcome {
  succeeded: number;
  checks: number;
  /** The table's row, in words. */
  outcome: string;
  /** What it does to the base: -1, 0, +1 or +2. */
  change: number;
  encounters: number;
}

export function groupTravelOutcome(results: boolean[], length: JourneyLength): GroupTravelOutcome {
  const base = BASE_ENCOUNTERS[length];
  const checks = results.length;
  const succeeded = results.filter(Boolean).length;
  const [outcome, change] =
    checks === 0
      ? ["no one made a check", 0]
      : succeeded === checks
        ? ["the whole party succeeded", -1]
        : succeeded === 0
          ? ["the whole party failed", 2]
          : succeeded > checks / 2
            ? ["more than half the party succeeded", 0]
            : ["half or more of the party failed", 1];
  return { succeeded, checks, outcome, change, encounters: Math.max(1, base + change) };
}

/** What a stage on the road comes to: its lines, the hours it takes, and the roles skipped for want of someone in them. */
export interface TravelPlan {
  text: string;
  /** Hours on the road (from the miles, the pace and the weather), when the miles are known. */
  hours?: number;
  /** Roles no one takes: they write no check. */
  skipped: string[];
}

export interface TravelOptions {
  destination: string;
  miles?: number;
  terrain?: string;
  pace: "fast" | "normal" | "slow";
  /** The Journey Difficulty: every role's check is made against it. */
  dc: number;
  roles: TravelRole[];
  /** The journey's length: its base encounters, before the Group Travel Check. */
  length: JourneyLength;
  /** The weather's effect on time (Campaign Builder: ×2 in unpleasant weather and worse, ×½ ideal). */
  timeFactor?: number;
  /** Each member's Preparation (DC 13); their results move the DC before the role checks are judged. */
  preparations?: PreparationPick[];
}

/**
 * The session resource that counts the encounters a journey still owes ("Encounters left"): the Travel card
 * sets it (`[JE=3]`), each region's Journey card takes one off (`[JE-1]`). The vault declares it (On the
 * Road's `resources`); without that declaration the tag is inert and the note still says the count.
 */
export { ENCOUNTERS_LEFT } from "./journey";

const GROUP_TRAVEL_NOTE =
  /^\(rule: Group Travel Check · (Short|Medium|Long|Very Long) journey, \d+ encounters? before the checks\)$/;

/** Read a journey stage's length from its header line (explicit `medium journey`, else miles, else Short). */
export function journeyLengthOf(header: string): JourneyLength {
  const explicit = header.match(/\b(very long|short|medium|long)\s+journey\b/i)?.[1]?.toLowerCase();
  if (explicit === "very long") return "Very Long";
  if (explicit === "long") return "Long";
  if (explicit === "medium") return "Medium";
  if (explicit === "short") return "Short";
  const miles = header.match(/\b(\d+)\s+miles?\b/i)?.[1];
  return lengthOfMiles(miles ? Number(miles) : undefined);
}

/**
 * One stage of a journey: where to, how far, the ground, the pace, and the Group Travel Check (Uncharted
 * Journeys, "Make the Journey"): each role's check against the Journey Difficulty, then the encounters its
 * results leave, which `withGroupTravel` works out once the checks are rolled.
 */
export function travelPlan(opts: TravelOptions): TravelPlan {
  const perHour = PACE_MILES_PER_DAY[opts.pace] / 8;
  const hours = opts.miles ? Math.max(1, Math.round((opts.miles / perHour) * (opts.timeFactor ?? 1))) : undefined;
  const lengthLabel =
    !opts.miles || opts.length !== lengthOfMiles(opts.miles) ? `${opts.length.toLowerCase()} journey` : "";
  const what = [opts.miles ? `${opts.miles} miles` : "", lengthLabel, opts.terrain ?? "", `${opts.pace} pace`]
    .filter(Boolean)
    .join(", ");
  const lines = [`@(Party) Travels to ${opts.destination} — ${what}`];
  const skipped: string[] = [];
  const preps = opts.preparations ?? [];
  lines.push(...preparationLines(preps));
  // A member in two roles (fewer than four in the party) rolls their second with disadvantage; two sharing a
  // role (more than four) roll once, with advantage.
  const seen = new Set<string>();
  for (const r of opts.roles) {
    if (!r.who) {
      if (r.role.trim()) skipped.push(r.role.trim());
      continue;
    }
    const second = seen.has(r.who);
    seen.add(r.who);
    const shared = !!r.also && r.also !== r.who;
    const dice = shared && !second ? "2d20kh1" : second && !shared ? "2d20kl1" : "d20";
    const label = `${r.role}${r.option ? ` · ${r.option}` : ""}${second ? " (second role)" : ""}${shared ? `, with ${r.also}` : ""}`;
    lines.push(`d(${r.who}): ${label} | ${dice}+[[${r.skill}]]= vs DC ${opts.dc} ->`);
  }
  // The outcome closes the stage's entry with `[Time]`, `[JD]` and `[JE]`; Reading View derives the breakdown.
  lines.push(
    `=> {{outcome?}}${hours ? ` [Time: +${hours}h]` : ""} [${DIFFICULTY}=${opts.dc}] [${ENCOUNTERS_LEFT}=${BASE_ENCOUNTERS[opts.length]}]`
  );
  return { text: lines.join("\n"), ...(hours ? { hours } : {}), skipped };
}

/** A stage's lines (see `travelPlan`). */
export function travel(opts: TravelOptions): string {
  return travelPlan(opts).text;
}

/**
 * A stage's Group Travel Check worked out: once every role check of the stage has its result (written after
 * `->`, or given by `resultOf` for a line the Log has judged), the outcome's `[JE=n]` is updated directly
 * and any bare `->` role checks receive their result. Cleans up any legacy pending `(rule: …)` sentinel.
 */
export function withGroupTravel(
  text: string,
  resultOf: (line: string) => string | undefined = () => undefined
): string {
  const lines = text.split("\n");
  const set = new RegExp(`\\[${ENCOUNTERS_LEFT}=\\d+\\]`);
  for (let start = 0; start < lines.length; start++) {
    if (!/^@\(Party\) Travels to\b/.test(lines[start].trim())) continue;
    const end = journeyBlockEnd(lines, start);
    // Its checks wait for the Preparations, which move their DC.
    if (preparationsPending(lines.slice(start, end).join("\n"))) continue;

    let legacyIdx = -1;
    let legacyLength: JourneyLength | undefined;
    const checks: Array<{ idx: number; ok: boolean; bare: boolean }> = [];
    let unrolled = false;
    for (let j = start + 1; j < end; j++) {
      const t = lines[j].trim();
      const note = t.match(GROUP_TRAVEL_NOTE);
      if (note) {
        legacyIdx = j;
        legacyLength = note[1] as JourneyLength;
        continue;
      }
      if (!/^d\([^)]+\):/.test(t) || /^d\([^)]+\):\s*Prepare · /.test(t)) continue;
      const written = t.match(/(?:->|→)\s*(\S.*)$/)?.[1];
      const result = (written ?? resultOf(t) ?? "").trim();
      if (/^success/i.test(result)) checks.push({ idx: j, ok: true, bare: !written });
      else if (/^fail/i.test(result)) checks.push({ idx: j, ok: false, bare: !written });
      else unrolled = true;
    }
    if (unrolled || checks.length === 0) continue;

    const length = legacyLength ?? journeyLengthOf(lines[start]);
    const g = groupTravelOutcome(
      checks.map((c) => c.ok),
      length
    );
    for (const c of checks) {
      if (c.bare) {
        lines[c.idx] = /\s*(?:->|→)\s*$/.test(lines[c.idx])
          ? lines[c.idx].replace(/\s*(?:->|→)\s*$/, ` -> ${c.ok ? "Success" : "Failure"}`)
          : `${lines[c.idx].trimEnd()} -> ${c.ok ? "Success" : "Failure"}`;
      }
    }
    for (let j = start + 1; j < end; j++) {
      if (set.test(lines[j])) {
        lines[j] = lines[j].replace(set, `[${ENCOUNTERS_LEFT}=${g.encounters}]`);
        break;
      }
    }
    if (legacyIdx >= 0) lines.splice(legacyIdx, 1);
  }
  return lines.join("\n");
}

/** The weather now: season, temperature, wind, sky — a running tag. */
export function weather(opts: {
  season?: string;
  temperature?: string;
  wind?: string;
  sky?: string;
  note?: string;
}): string {
  const parts = [opts.season, opts.temperature, opts.wind, opts.sky].map((p) => p?.trim()).filter(Boolean);
  return `=> ${opts.note?.trim() || "{{outcome?}}"} [Weather: ${parts.join(" · ")}]`;
}

/** A check the whole group makes — half or more succeeding, the group does. */
export function groupCheck(opts: { what: string; skill: string; dc: number; members: string[] }): string {
  const lines = [`@(Party) ${opts.what.trim() || `${opts.skill} as a group`}`];
  for (const m of opts.members) lines.push(`d(${m}): ${opts.skill} | d20+[[${opts.skill}]]= vs DC ${opts.dc} ->`);
  lines.push("=> {{outcome?}}");
  return lines.join("\n");
}

/** Luck handed out — after a hard fight survived, a great moment. */
export function luck(opts: { members: string[]; amount?: number; why?: string }): string {
  const n = opts.amount ?? 1;
  return [
    `@(Party) Earns Luck`,
    `=> ${opts.why?.trim() || "{{outcome?}}"} ${opts.members.map((m) => `[${m}/Luck+${n}]`).join(" ")}`,
  ].join("\n");
}

/** An item's price in gp; for one sold in bundles (20 Arrows), the bundle's, and how many in it. */
export interface ItemPrice {
  price: number;
  bundle?: number;
}

/** One buy or sale: the item, how many (bundles, when it comes in them), the
 *  price of each (in gp), and which way. */
export interface ShopRow {
  item: string;
  link?: boolean;
  qty: number;
  price: number;
  /** Pieces in a bundle (Arrows' 20): `qty` counts bundles, the tag pieces. */
  bundle?: number;
  sell?: boolean;
}

/** A trip to a shop: what one member buys or sells, and what it costs them. */
export function shop(opts: { who: string; at?: string; rows: ShopRow[] }): string {
  const rows = opts.rows.filter((r) => r.item.trim() && r.qty > 0);
  const lines = [`@(${opts.who}) ${opts.at?.trim() ? `Trades at ${opts.at.trim()}` : "Trades"}`];
  // Ammunition is counted in pieces: a bundle of 20 Arrows bought is +20.
  const items = rows.map(
    (r) => `[Inv:${opts.who}/${r.link ? `[[${r.item}]]` : r.item}${r.sell ? "-" : "+"}${r.qty * (r.bundle ?? 1)}]`
  );
  // Coins: in copper, so silver and copper prices add up — then back to gp, sp, cp.
  const cp = Math.round(rows.reduce((n, r) => n + (r.sell ? 1 : -1) * r.price * r.qty * 100, 0));
  const sign = cp < 0 ? "-" : "+";
  const abs = Math.abs(cp);
  const coins = (
    [
      ["GP", Math.floor(abs / 100)],
      ["SP", Math.floor((abs % 100) / 10)],
      ["CP", abs % 10],
    ] as const
  )
    .filter(([, n]) => n > 0)
    .map(([cur, n]) => `[${opts.who}/${cur}${sign}${n}]`);
  lines.push(`=> {{outcome?}} ${[...items, ...coins].join(" ")}`);
  return lines.join("\n");
}

/** The session's end: its XP — a milestone, a great moment — for each. */
export function endSession(opts: { members: string[]; xp: number; why?: string }): string {
  const tags = opts.xp > 0 ? ` ${opts.members.map((m) => `[${m}/XP+${opts.xp}]`).join(" ")}` : "";
  return [`@(Party) Ends the session`, `=> ${opts.why?.trim() || "{{outcome?}}"}${tags}`].join("\n");
}
