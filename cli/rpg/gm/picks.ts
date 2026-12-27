/**
 * `rpg gm picks <session> camp|turn|ask` — a page of choices for the player:
 * one card a PC with every option the rules and their sheet allow, party-wide
 * questions, and a "Copy picks" button whose text the player pastes back.
 *
 * The owner asks for the same few pages again and again (a round's actions in
 * a fight, what each PC does while the party rests, questions a scene leaves
 * open); this builds them from the vault instead of by hand:
 *
 * - `camp`: the long rest's light activities (the vault's Long Rest rule),
 *   every Campcraft activity found under a "Campcraft Activities" folder (one
 *   a long rest), its check worked out with the PC's own bonus and marked when
 *   the PC lacks what it requires (a tool, a settlement, a Contact), the PC's
 *   ritual spells, and the sheet's features that offer a choice on a long rest.
 * - `turn`: a round in a fight: movement, the action (attacks, prepared spells,
 *   the basic actions), a target from the log's foes, the bonus action, the
 *   reaction (from `rpg gm reactions`), words said, notes.
 * - `ask`: nothing but what `--spec` gives.
 *
 * `--spec <file.json>` lays a hand-written overlay on any of them: questions
 * for the scene, fields for a PC, notes, reference cards (`PicksOverlay`).
 * `--json` prints the spec instead of the page, to read or to start an overlay.
 */

import {
  ABILITY_KEYS,
  eggSpecForType,
  needsGrooming,
  parseTamingInfo,
  trainingDrillRule,
} from "lib/domains/statblocks/companion";
import type { Ctx } from "../app";
import { characterSheet, type CharacterSheet } from "../commands/character";
import { logState, type LogState } from "../commands/log";
import { companionsForCharacter } from "../companions";
import { fencesOf } from "../fences";
import { partyInventory, type PartyInventory } from "./inventory";
import {
  beastFormDetail,
  druidLevelOf,
  drawPowerBlocked,
  formHpTableOf,
  formTraits,
  hasDrawPower,
  isBonusActionText,
  knownForms,
  loadForm,
  slotCirclesSpent,
  weaponOptionText,
  wildShapeBlocked,
  wildShapeUses,
} from "./picks-forms";
import { partyReactions } from "./reactions";
import { parse as parseYaml } from "yaml";

export type PicksKind = "camp" | "turn" | "ask";

export interface PickOption {
  label: string;
  /** What it does, in a line or two. `**bold**` is kept. */
  detail?: string;
  /** Why it cannot be chosen now ("needs Cook's Utensils"): shown greyed, still pickable. */
  blocked?: string;
  recommended?: boolean;
  /** Why it is recommended (shown under it, and recommended options are listed first). */
  why?: string;
}

export interface PickField {
  id: string;
  label: string;
  /** The label in what Copy picks writes, when the label is long. */
  short?: string;
  /** one: a single choice; many: any of them; text: words. */
  kind: "one" | "many" | "text";
  options?: PickOption[];
  /** Offer "Other" with words of the player's own (one and many). */
  free?: boolean;
  help?: string;
  placeholder?: string;
  /** The option picked (or text written) before the player touches it; for `many`, options joined by "|". */
  default?: string;
}

export interface PickPc {
  id: string;
  name: string;
  /** A line of numbers (HP, AC, slots…). `**bold**` is kept. */
  stats?: string;
  tip?: string;
  fields: PickField[];
}

export interface PickSection {
  title: string;
  note?: string;
  items: Array<{ name: string; detail?: string; tag?: string }>;
}

export interface PicksSpec {
  kind: PicksKind;
  title: string;
  subtitle?: string;
  intro?: string[];
  pcs: PickPc[];
  questions: PickField[];
  sections: PickSection[];
  /** The first line of what Copy picks writes. */
  copyHeader: string;
}

/** What `--spec` may lay on a built spec. */
export interface PicksOverlay {
  title?: string;
  subtitle?: string;
  intro?: string[];
  /** Added after the built ones (a section of the same title is replaced). */
  sections?: PickSection[];
  /** Added before the built ones (a question of the same id is replaced where it stands). */
  questions?: PickField[];
  /** Changes to built options, by field id then option label, for every PC (a PC's own `tweak` wins). */
  tweak?: Record<string, Record<string, Partial<PickOption>>>;
  /** Built party questions to leave out, by id (camp: food, fire). */
  dropQuestions?: string[];
  /** By PC name (any case): fields replaced by id or added at the top of the card; `drop` removes built fields by id. */
  pcs?: Record<
    string,
    {
      stats?: string;
      tip?: string;
      fields?: PickField[];
      drop?: string[];
      tweak?: Record<string, Record<string, Partial<PickOption>>>;
      /** Replaces the odds-only recommendations of a field: the labels to recommend, each with its reason. */
      recommend?: Record<string, Array<{ label: string; why: string }>>;
    }
  >;
  copyHeader?: string;
}

/** `[[path|Shown]]` → `Shown`, `[[a/b/Name]]` → `Name`: a log's names as a page shows them. */
export function plainName(s: string): string {
  return s
    .replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g, "$2")
    .replace(/\[\[([^\]]+)\]\]/g, (_, p: string) => p.split("/").pop()!.replace(/\.md$/, ""))
    .trim();
}

// ---------------------------------------------------------------- Campcraft

export interface CampActivity {
  name: string;
  source: string;
  summary: string;
  /** The book's own **Requirement:** line, when it has one. */
  requirement?: string;
  /** Everything it needs, from that line, the prose ("you will need…"), the tools its checks use, and what it works on. */
  requirements: string[];
  /** `dc` is absent when a table or the GM sets it (Hunt, Pray for a Sign). */
  checks: Array<{ dc?: number; ability: string; skill?: string }>;
}

/** What an activity works on, said in its prose rather than in a requirement line. */
const CUES: Array<[RegExp, string]> = [
  [/animals? (under your care|companions?)/i, "animals with the party to care for"],
  [/\bvehicle\b/i, "a vehicle"],
  [/in front of an audience/i, "an audience"],
  [/Gaming Sets?/, "a gaming set"],
  [/burying the dead|the deceased/i, "someone dead to mourn, and their body or grave"],
  [/leaving someone important behind|loved ones/i, "someone to write to, and a way to send the letter"],
  [/praying to your god|any deity/i, "a god to pray to"],
  [/hunting with a bow, trapping, or fishing/i, "a bow, traps or fishing gear, and game nearby"],
  [/using an appropriate set of tools/i, "a set of tools fit for the art"],
  [/using appropriate tools/i, "tools fit for the repair"],
  [/creating a ramshackle version of Adventuring Gear/i, "scrap to build from"],
  [/a Tool that you are proficient in/i, "a tool you are proficient with"],
  [/When you create a piece of art/i, "a piece of art you made (Artistic Expression)"],
  [
    /assist such an unfortunate individual/i,
    "someone suffering a curse, disease, exhaustion, poison or another lasting effect",
  ],
  [/update a journal/i, "a journal and something to write with"],
  [/consult your tomes, visit a library/i, "books, locals or buildings to learn from"],
  [/hunt while travelling/i, "done while travelling through wilderness, not during the rest (with the GM's approval)"],
  [/a party member or ally willing to learn/i, "someone willing to learn"],
];

/** The needs that come from the situation (what the activity works on), not from the PC's sheet. */
export const situational = (r: string) =>
  CUES.some(([, need]) => need === r && !/journal|tool you are proficient/.test(need));

/** The needs of an activity, in short phrases, without repeats. */
export function requirementsOf(prose: string, explicit: string | undefined, checks: CampActivity["checks"]): string[] {
  const out: string[] = [];
  const add = (r: string) => {
    const t = r.replace(/\s+/g, " ").replace(/\.$/, "").trim();
    if (t && !out.some((x) => x.toLowerCase() === t.toLowerCase())) out.push(t);
  };
  if (explicit) explicit.split(/,\s*(?=\d|[A-Z])/).forEach(add);
  for (const s of sentences(prose.replace(/\*+/g, ""))) {
    let m = s.match(/you will need (?:two things: )?(.+?)\.?$/i) ?? s.match(/^you need (.+?)\.?$/i);
    if (m) {
      m[1].split(/,\s*|\s+and\s+(?=the |\d|[A-Z])/).forEach((x) => add(x.replace(/^(the )?equivalent of /, "")));
      continue;
    }
    m = s.match(/cannot undertake this (?:Campcraft )?Activity until you have ([^,.]+)/i);
    if (m) add(m[1]);
  }
  const tools = checks.map((c) => c.skill ?? "").filter((t) => TOOLISH.test(t));
  // The tools its checks use, unless the requirement line already names tools.
  if (!(explicit && TOOLISH.test(explicit))) {
    if (tools.length && tools.length === checks.length) add([...new Set(tools)].join(" or "));
    else if (tools.length) add(`for some ways of doing it: ${[...new Set(tools)].join(", ")}`);
  }
  for (const [re, need] of CUES) if (re.test(prose)) add(need);
  // A line that names a tool already listed by a check says it again.
  return out.filter(
    (r, i) => !out.some((o, j) => j !== i && o.length > r.length && o.toLowerCase().includes(r.toLowerCase()))
  );
}

const ABILITY: Record<string, string> = {
  strength: "STR",
  dexterity: "DEX",
  constitution: "CON",
  intelligence: "INT",
  wisdom: "WIS",
  charisma: "CHA",
};

const titleCase = (s: string) => s.replace(/(^|\s)([a-z])/g, (_, sp: string, c: string) => sp + c.toUpperCase());

const sentences = (s: string) => s.split(/(?<=[.!?])\s+(?=[A-Z*_])/);

/** Prose of a note with its tables, pictures, properties and block headers taken out. */
function proseOf(text: string): string {
  const out: string[] = [];
  let skip = false;
  let header = false;
  for (const line of text.replace(/^---\n[\s\S]*?\n---\n/, "").split("\n")) {
    const fence = line.match(/^(`{3,})\s*(.*)$/);
    if (fence) {
      if (skip) skip = false;
      else if (/^rpg (table|stat|item|spell|feature|map)/.test(fence[2])) skip = true;
      header = /^rpg rule\./.test(fence[2]);
      continue;
    }
    if (skip) continue;
    if (header) {
      if (line.trim() === "---") header = false;
      if (/^[\w-]+:/.test(line) || line.trim() === "---") continue;
      header = false;
    }
    if (/^\s*(\||!\[\[|`@)/.test(line)) continue;
    out.push(line);
  }
  return out.join("\n");
}

/** The Campcraft activities a note describes, one a heading with prose under it. */
export function campActivitiesOf(text: string, source: string): CampActivity[] {
  const found: CampActivity[] = [];
  const chunks = proseOf(text)
    .split(/^#{1,4} /m)
    .slice(1);
  for (const chunk of chunks) {
    const [head, ...rest] = chunk.split("\n");
    const body = rest.join(" ").replace(/\s+/g, " ").trim();
    const name = titleCase(head.trim().replace(/^\d+\.\s*/, ""));
    if (body.length < 80 || /^the gm\b/i.test(body)) continue;
    const req = body.match(/\*\*Requirements?:?\*\*:?\s*([^.]*\.)/i)?.[1]?.trim();
    const prose = body
      .replace(/\*\*Requirements?:?\*\*:?\s*[^.]*\.\s*/i, "")
      // A DC broken over two lines: "**DC** **14 Charisma**".
      .replace(/\*\*DC\*\*\s*\*\*(\d+)/g, "**DC $1");
    const checks: CampActivity["checks"] = [];
    for (const m of prose.matchAll(
      /\*\*(?:DC (\d+) )?(Strength|Dexterity|Constitution|Intelligence|Wisdom|Charisma)\b(?:\*\*)?(?: or \*\*(\w+))?\s*\(?([^)*]*)/g
    )) {
      // "**Intelligence** or **Wisdom (Religion)**": the first is a lead-in to the second.
      if (!m[1] && !m[4].trim()) continue;
      const before = prose.slice(Math.max(0, m.index! - 40), m.index);
      // The other side of an opposed check ("…Test against the other players' Wisdom (Insight)").
      if (!m[1] && /against\b[^.]*$/i.test(before)) continue;
      const skill = m[4].replace(/\*\*/g, "").split(",")[0].trim();
      // "**DC 14 Wisdom (Survival)** or **Intelligence (Nature)**": the second shares the DC.
      const shared = !m[1] && /(?:,|\bor)\s*$/.test(before) ? checks[checks.length - 1]?.dc : undefined;
      const dc = m[1] ? Number(m[1]) : shared;
      // "Intelligence or **Wisdom (Religion)": either ability with that skill.
      const abilities = [m[2], m[3]].filter((a): a is string => !!a && !!ABILITY[a.toLowerCase()]);
      for (const a of abilities) {
        const c = {
          ...(dc !== undefined ? { dc } : {}),
          ability: ABILITY[a.toLowerCase()],
          ...(skill ? { skill } : {}),
        };
        if (!checks.some((x) => x.dc === c.dc && x.ability === c.ability && x.skill === c.skill)) checks.push(c);
      }
    }
    const summary = sentences(prose.replace(/\*+|(?<!\w)_|_(?!\w)/g, ""))
      .slice(0, 3)
      .join(" ");
    found.push({
      name,
      source,
      summary: summary.length > 340 ? `${summary.slice(0, 339)}…` : summary,
      ...(req ? { requirement: req } : {}),
      requirements: requirementsOf(prose, req, checks),
      checks,
    });
  }
  return found;
}

/** Every Campcraft activity under a folder named "… Campcraft Activities" in the session's system. */
export function campActivities(ctx: Ctx, under: string): CampActivity[] {
  const files = ctx.vault
    .getMarkdownFiles()
    .filter((f) => f.path.startsWith(`${under}/`) && /campcraft activities\//i.test(f.path))
    .sort((a, b) => a.path.localeCompare(b.path));
  const all: CampActivity[] = [];
  for (const f of files)
    for (const a of campActivitiesOf(ctx.vault.readSync(f), f.path))
      if (!all.some((x) => x.name.toLowerCase() === a.name.toLowerCase())) all.push(a);
  return all.sort((a, b) => a.name.localeCompare(b.name));
}

const toolKey = (s: string) =>
  s
    .toLowerCase()
    .replace(/\[\[|\]\]/g, "")
    .replace(/[’']s\b/g, "")
    .replace(/\b(tools?|supplies|utensils|kit|set)\b/g, "")
    .replace(/[^a-z ]/g, " ")
    .trim()
    .split(/\s+/)[0] ?? "";

const TOOLISH = /(tools?|supplies|utensils|kit|gaming set|instrument)\b/i;

/** Where the party carries a tool: "carried" by this PC, "in Kowyn's Bag (Lilith)", "with Talon"; undefined when nobody does. */
export type ToolFinder = (tool: string) => string | undefined;

export function toolFinder(inv: PartyInventory, pc: string): ToolFinder {
  const spots: Array<{ key: string; where: string }> = [];
  for (const h of inv.holders) {
    const mine = h.name === pc || h.carriedBy === pc;
    for (const r of h.rows)
      if (TOOLISH.test(r.name) && !r.qty?.toString().startsWith("0"))
        spots.push({
          key: toolKey(r.name),
          where: mine
            ? h.name === pc
              ? "carried"
              : `in ${h.name}, which you carry`
            : h.carriedBy
              ? `in ${h.name} (${h.carriedBy} carries it)`
              : `with ${h.name}`,
        });
  }
  for (const c of inv.changes)
    if (TOOLISH.test(c.name) && !c.onNote && !c.depleted && (c.delta ?? 1) > 0)
      spots.push({ key: toolKey(c.name), where: c.where[0] === pc ? "carried" : `with ${c.where[0]}` });
  return (tool) => {
    const k = toolKey(tool);
    const hit = spots.filter((x) => x.key === k);
    return hit.find((x) => x.where === "carried")?.where ?? hit[0]?.where;
  };
}

/** A tool in words for a PC: proficient or not, and where the party carries one. */
export function toolStatus(tool: string, tools: string[], find?: ToolFinder): string {
  const name = tool.replace(/\[\[|\]\]/g, "");
  const prof = tools.map(toolKey).includes(toolKey(tool)) ? "proficient" : "not proficient";
  if (!find) return `${name}: ${prof}`;
  const at = find(tool);
  return `${name}: ${prof}, ${at ?? "none in the party's gear"}`;
}

/** Why a PC cannot take an activity now, or undefined. */
export function blockedFor(
  a: CampActivity,
  tools: string[],
  where: "wild" | "settlement",
  find?: ToolFinder
): string | undefined {
  const req = a.requirement ?? "";
  const all = a.requirements.join("; ");
  if (/settlement|village|town|city/i.test(req) && where !== "settlement") return "needs a settlement";
  if (/\bcontact\b/i.test(req)) return "needs a Contact you can reach";
  const proficient = (t: string) => tools.map(toolKey).includes(toolKey(t));
  const unheld = (ts: string[]) => `${ts.join(" or ")}: proficient, but none in the party's gear`;
  const named = neededTools(a);
  if (named.length) {
    if (!named.some(proficient)) return `needs ${named.join(" or ")}`;
    if (find && !named.some((t) => proficient(t) && find(t))) return unheld(named.filter(proficient));
  }
  // Every way of doing it is a check with a tool the PC is not proficient with, or that nobody carries.
  const toolChecks = [...new Set(a.checks.map((c) => c.skill ?? "").filter((t) => TOOLISH.test(t)))];
  if (toolChecks.length && toolChecks.length === new Set(a.checks.map((c) => c.skill ?? "")).size) {
    if (!toolChecks.some(proficient)) return `needs ${toolChecks.join(" or ")}`;
    if (find && !toolChecks.some((t) => proficient(t) && find(t))) return unheld(toolChecks.filter(proficient));
  }
  // "A tool you are proficient with" (Hone Tools): one of them, in hand.
  if (/tool you are proficient/i.test(all)) {
    const kits = tools.filter((t) => TOOLISH.test(t));
    if (!kits.length) return "needs a tool you are proficient with";
    if (find && !kits.some((t) => find(t))) return "no tool you are proficient with is in the party's gear";
  }
  if (/\bingredients\b/i.test(all) && /until you have/i.test(a.summary + all)) return "needs ingredients first";
  return undefined;
}

/** The tools an activity's requirement line names for proficiency ("Proficiency with Cook's Utensils"). */
export function neededTools(a: CampActivity): string[] {
  const req = a.requirement ?? "";
  if (!/proficien/i.test(req)) return [];
  return req
    .replace(/^.*?proficiency (with|in)\s+/i, "")
    .split(/,\s*|\s+or\s+|\s+and\s+/)
    .map((t) => t.replace(/[.,]$/, "").trim())
    .filter((t) => TOOLISH.test(t) && /^[A-Z]/.test(t));
}

const signed = (n: number) => (n >= 0 ? `+${n}` : `${n}`);

/** The ability each skill is usually tested with, to move a skill's bonus onto another ability. */
const SKILL_ABILITY: Record<string, string> = {
  acrobatics: "DEX",
  "animal handling": "WIS",
  arcana: "INT",
  athletics: "STR",
  deception: "CHA",
  history: "INT",
  insight: "WIS",
  intimidation: "CHA",
  investigation: "INT",
  medicine: "WIS",
  nature: "INT",
  perception: "WIS",
  performance: "CHA",
  persuasion: "CHA",
  religion: "INT",
  "sleight of hand": "DEX",
  stealth: "DEX",
  survival: "WIS",
};

/** A check's bonus for a PC, and how to name it ("WIS (Survival)", "INT (Tinker's Tools), not proficient"). */
export function bonusFor(c: CampActivity["checks"][number], sheet: CharacterSheet): { bonus?: number; tag: string } {
  const ab = sheet.abilities.find((a) => a.ability.toUpperCase().startsWith(c.ability));
  let bonus = ab?.modifier;
  let tag = c.skill ? `${c.ability} (${c.skill})` : c.ability;
  if (c.skill) {
    const sk = sheet.skills.find((s) => s.skill.toLowerCase() === c.skill!.toLowerCase());
    if (sk?.modifier !== undefined) {
      // "Wisdom (Religion)": the skill's proficiency on another ability's modifier.
      const usual = SKILL_ABILITY[c.skill.toLowerCase()];
      const usualMod = sheet.abilities.find((a) => a.ability.toUpperCase().startsWith(usual ?? "?"))?.modifier;
      bonus =
        usual && usual !== c.ability && usualMod !== undefined && ab?.modifier !== undefined
          ? sk.modifier - usualMod + ab.modifier
          : sk.modifier;
    } else if (TOOLISH.test(c.skill)) {
      const has = (sheet.traits["Tools"] ?? []).map(toolKey).includes(toolKey(c.skill));
      if (has && bonus !== undefined) bonus += sheet.proficiencyBonus ?? 0;
      if (!has) tag += ", not proficient";
    }
  }
  return { bonus, tag };
}

/** A check in words with the PC's bonus: "DC 14 WIS (Survival), you +6". */
export function checkFor(c: CampActivity["checks"][number], sheet: CharacterSheet): string {
  const { bonus, tag } = bonusFor(c, sheet);
  return `${c.dc !== undefined ? `DC ${c.dc}` : "DC by table or GM,"} ${tag}${bonus !== undefined ? `, you ${signed(bonus)}` : ""}`;
}

/** The chance a d20 + bonus meets the DC (a 1 and a 20 are not automatic on a check). */
export const chanceOf = (dc: number, bonus: number) => Math.min(1, Math.max(0, (21 - (dc - bonus)) / 20));

/** The PC's best odds on an activity: the check (of its ways of doing it) most likely to succeed. */
export function bestOdds(a: CampActivity, sheet: CharacterSheet): { chance: number; check: string } | undefined {
  let best: { chance: number; check: string } | undefined;
  for (const c of a.checks) {
    const { bonus } = bonusFor(c, sheet);
    if (c.dc === undefined || bonus === undefined) continue;
    const chance = chanceOf(c.dc, bonus);
    if (!best || chance > best.chance) best = { chance, check: checkFor(c, sheet) };
  }
  return best;
}

// ---------------------------------------------------------------- sheets

/** The sentences of a feature that offer a choice on a long rest (Amalgam's swap, a changed spell list). */
export function longRestChoices(text: string): string[] {
  return (
    sentences(text.replace(/#+\s+/g, ". ").replace(/\*\*/g, "").replace(/\s+/g, " "))
      .filter((s) => /long rest/i.test(s))
      .filter((s) => /\b(you can|you may|choose|switch|swap|replace|change)\b/i.test(s))
      // A use that comes back on a rest is a recovery, not a choice made while resting.
      .filter(
        (s) =>
          !/\b(regain|recover|can't|cannot|once per|once until|until you finish|before you can use|between rests|must (complete|finish))\b/i.test(
            s
          )
      )
      .map((s) =>
        s
          .replace(/^[.\s]+/, "")
          .replace(/(\.\s*)+$/, ".")
          .trim()
      )
  );
}

function spellYaml(ctx: Ctx, name: string, from: string): Record<string, unknown> | null {
  const note = ctx.vault.resolveLink(name, from);
  if (!note) return null;
  const body = fencesOf(ctx.vault.readSync(note), "spell")[0];
  if (body === undefined) return null;
  try {
    return (parseYaml(body.split(/\n---\n/)[0]) ?? {}) as Record<string, unknown>;
  } catch {
    return null;
  }
}

/** The PC's ritual spells: the ritual book's, and prepared spells whose note says ritual. */
function ritualsOf(ctx: Ctx, sheet: CharacterSheet): PickOption[] {
  const out: PickOption[] = [];
  for (const list of sheet.spells) {
    for (const names of Object.values(list.rituals))
      for (const n of names) out.push({ label: n, detail: "from the ritual book" });
    for (const names of Object.values(list.prepared))
      for (const n of names) {
        const y = spellYaml(ctx, n, sheet.note);
        if (y && (y.ritual === true || /ritual/i.test(String(y.casting ?? "")) || /ritual/i.test(String(y.tags ?? ""))))
          out.push({ label: n, detail: "prepared, cast as a ritual (10 minutes more)" });
      }
  }
  return out.filter((o, i) => out.findIndex((x) => x.label === o.label) === i);
}

function statsLine(sheet: CharacterSheet, p: LogState["party"][number] | undefined): string {
  const hp = p?.hp ?? sheet.hitPoints;
  const bits = [`AC **${sheet.armorClass ?? "?"}**`, hp ? `HP **${hp.current}/${hp.max}**` : ""];
  for (const c of sheet.casters) {
    const open = c.slots.map((n, i) => (n ? `${n}×${i + 1}` : "")).filter(Boolean);
    if (open.length) bits.push(`slots at full: ${open.join(" ")}`);
  }
  const spent = (p?.spent ?? []).filter((s) => s.change < 0);
  if (spent.length) bits.push(`spent this log: ${spent.map((s) => `${s.resource} ${s.change}`).join(", ")}`);
  if (p?.conditions.length) bits.push(`**${p.conditions.join(", ")}**`);
  return bits.filter(Boolean).join(" · ");
}

const idOf = (name: string) =>
  name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");

// ---------------------------------------------------------------- camp

export async function campSpec(ctx: Ctx, ref: string, o: { where?: "wild" | "settlement" } = {}): Promise<PicksSpec> {
  const file = ctx.note(ref);
  const state = await logState(ctx, ref, Number.MAX_SAFE_INTEGER);
  const root = file.path.split("/")[0];
  const activities = campActivities(ctx, root);
  const where = o.where ?? "wild";
  const inv = await partyInventory(ctx, ref);
  const pcs: PickPc[] = [];
  for (const p of state.party) {
    const sheet = await characterSheet(ctx, p.note);
    const tools = sheet.traits["Tools"] ?? [];
    const find = toolFinder(inv, p.name);
    const odds = new Map(activities.map((a) => [a.name, bestOdds(a, sheet)]));
    const campcraft: PickOption[] = activities.map((a) => {
      const blocked = blockedFor(a, tools, where, find);
      const checks = a.checks.map((c) => checkFor(c, sheet));
      // Each tool it names or tests with: does this PC know it, and does the party have one?
      const named = [
        ...new Set([...neededTools(a), ...a.checks.map((c) => c.skill ?? "").filter((t) => TOOLISH.test(t))]),
      ];
      const own = /tool you are proficient/i.test(a.requirements.join(";")) ? tools.filter((t) => TOOLISH.test(t)) : [];
      const you = [...named, ...own.filter((t) => !named.some((n) => toolKey(n) === toolKey(t)))].map((t) =>
        toolStatus(t, tools, find)
      );
      return {
        label: a.name,
        detail: [
          `**Requires:** ${a.requirements.length ? a.requirements.join("; ") : "nothing beyond the rest"}.`,
          ...(you.length ? [`**Your tools:** ${you.join("; ")}.`] : []),
          checks.length ? `**Check:** ${checks.join("; ")}.` : "**Check:** none.",
          a.summary,
        ].join(" "),
        ...(blocked ? { blocked } : {}),
      };
    });
    // By the odds alone: the two open activities this PC is likeliest to pull off. The GM's
    // overlay gives the reasons that come from the scene, and replaces these where it says.
    const byOdds = campcraft
      .filter((o) => !o.blocked && odds.get(o.label))
      // Odds alone can't tell whether there is a vehicle to mend or a grave to tend: leave those to the GM.
      .filter((o) => !activities.find((a) => a.name === o.label)!.requirements.some(situational))
      .sort((x, y) => odds.get(y.label)!.chance - odds.get(x.label)!.chance)
      .filter((o) => odds.get(o.label)!.chance >= 0.5)
      .slice(0, 2);
    for (const o of byOdds) {
      const b = odds.get(o.label)!;
      o.recommended = true;
      o.why = `Your best odds: ${b.check} (${Math.round(b.chance * 100)}%).`;
    }
    const choices = sheet.features.flatMap((src) =>
      src.features.flatMap((f) =>
        longRestChoices(f.text ?? "").map((s) => ({ label: f.name.replace(/^__auto_\d+$/, src.source), detail: s }))
      )
    );
    const rituals = ritualsOf(ctx, sheet);
    const companions = await companionsForCharacter(ctx, p.note);
    const handlerIntMod = sheet.abilities.find((a) => a.ability === "Intelligence")?.modifier ?? 0;
    const companionCare: PickOption[] = [];
    for (const c of companions) {
      const ev = c.evaluated;
      if (ev.stage === "egg") {
        const eggSpec = eggSpecForType(c.block.type);
        const egg = c.block.egg ?? { days: 0, targetDays: eggSpec.defaultDays };
        companionCare.push({
          label: `Incubate ${c.name} (${egg.days}/${egg.targetDays} d)`,
          detail: `Keep warm (1+ hr gentle heat) and moist (8+ hr, 1 pint water/wk) toward ${eggSpec.formula} incubation days.`,
          recommended: true,
        });
      } else if (ev.stage === "taming") {
        const tInfo = parseTamingInfo(ev.profile.taming);
        const tp = c.block.tamingProgress ?? { successes: 0, failures: 0 };
        companionCare.push({
          label: `Tame ${c.name} (${tp.successes}/${tInfo?.successes ?? 3} ✓, ${tp.failures}/3 ✗)`,
          detail: `Spend 1 hour of peaceful interaction: DC ${tInfo?.dc ?? 12} WIS (Animal Handling) check.`,
          recommended: tp.failures < 3,
        });
      } else {
        companionCare.push({
          label: `Play with ${c.name} (${c.block.upkeep.playRests}/3 toward +1 Bond)`,
          detail: `Spend a short/camp rest playing with ${c.name} (Bond ${ev.bond}/${ev.maxBond}); every 3 play sessions increases Bond Strength by +1.`,
        });
        if (needsGrooming(ev.type) && !c.block.upkeep.groomed) {
          companionCare.push({
            label: `Groom ${c.name} (weekly, 1 hr + 1 gp supplies)`,
            detail: `Grants +1 Bond Strength once per week; neglecting weekly grooming loses −1 Bond.`,
          });
        }
        if (ev.bond >= 10) {
          companionCare.push({
            label: `${c.name}: Small Sentinel watch`,
            detail: `Stand one full watch shift during the long rest, doubling ${c.name}’s WIS modifier on WIS (Perception) checks.`,
          });
        }
        for (const k of ABILITY_KEYS) {
          const drill = c.block.trainingDrills[k];
          const rule = trainingDrillRule(k, ev.scores, ev.abilities, handlerIntMod);
          if (drill || rule.unit === "days") {
            const cur = drill ? `${drill.progress}/${rule.target}` : `0/${rule.target}`;
            if (!drill && k !== "dex" && k !== "int") continue; // Keep concise unless an active drill is started
            companionCare.push({
              label: `Train ${c.name} (${k.toUpperCase()} ${cur} ${rule.unit === "weeks" ? "wk" : "✓"})`,
              detail: rule.checkLabel,
            });
          }
        }
      }
    }
    const light: PickOption[] = [
      {
        label: "Study a magic item for an hour",
        detail:
          "Learn all its properties and how to use them, in direct contact with it; part of a short or long rest (Identifying Magic Items). Say which item.",
      },
      {
        label: "Talk by the fire",
        detail:
          "Share a story, a goal, the day's events (Around the Campfire); a bond may grow from it. Say with whom.",
      },
      { label: "Read or write", detail: "A book, a map, a letter, a journal." },
      { label: "Eat and drink", detail: "A ration and water. Say whose ration feeds anyone else." },
      ...(rituals.length
        ? [
            {
              label: "Cast a ritual",
              detail: `Light enough for a rest when it is short: ${rituals.map((r) => r.label).join(", ")}.`,
            },
          ]
        : []),
      ...choices.map((c) => ({ label: `Use ${c.label}`, detail: c.detail })),
      { label: "Just sleep", detail: "Nothing beyond the watch." },
    ];
    const fields: PickField[] = [
      {
        id: "light",
        label: "Light activity (up to 2 hours of the rest, watch included)",
        kind: "many",
        options: light,
        free: true,
      },
      {
        id: "campcraft",
        label: "Campcraft activity (one a long rest)",
        kind: "one",
        options: [{ label: "None", detail: "Rest only." }, ...campcraft],
        free: true,
        default: "None",
        help: activities.length ? undefined : "No Campcraft activities were found in this vault.",
      },
      ...(rituals.length ? [{ id: "ritual", label: "Ritual spells", kind: "many" as const, options: rituals }] : []),
      ...(companionCare.length
        ? [
            {
              id: "companion-care",
              label: "Companion care & training",
              kind: "many" as const,
              options: companionCare,
              free: true,
            },
          ]
        : []),
      {
        id: "item",
        label: "The item studied, the person talked with, the gear worked on",
        kind: "text",
        placeholder: "the oak-leaf brooch; Tisk; my glaive…",
      },
      { id: "says", label: "Says (optional)", kind: "text", placeholder: "words spoken by the fire" },
      {
        id: "note",
        label: "Notes",
        kind: "text",
        placeholder: "when during the rest, an order of things, anything else",
      },
    ];
    pcs.push({
      id: idOf(p.name),
      name: p.name,
      stats: statsLine(sheet, p),
      tip: `Tools: ${tools.map((t) => toolStatus(t, tools, find).replace(/: proficient,/, ":")).join("; ") || "none"}.`,
      fields,
    });
  }
  return {
    kind: "camp",
    title: `The long rest: ${state.scenes[state.scenes.length - 1]?.context ?? file.basename}`,
    subtitle: file.basename,
    intro: [
      "Each card is one PC: any light activities, at most one Campcraft activity, and words for what the choice needs. Greyed options need something the PC lacks; they can still be picked if you think it applies.",
      "A long rest is at least 8 hours of sleep or light activity: reading, talking, eating, or standing watch, no more than 2 hours. An hour or more of strenuous activity (walking, fighting, casting spells) starts it over.",
      "At the end of a long rest each PC regains all lost HP, half their maximum Hit Dice (minimum 1), their spell slots, and what their features say returns on a long rest.",
    ],
    pcs,
    questions: [
      { id: "food", label: "Food and water", kind: "text", placeholder: "whose rations; who shares with whom" },
      { id: "fire", label: "Anything said or done around the fire, all together", kind: "text" },
    ],
    sections: [],
    copyHeader: "Camp picks",
  };
}

// ---------------------------------------------------------------- turn

/**
 * A weapon option used as a bonus action (`option-activation: bonus`): its
 * rule text says what it does, the sheet's summary only how it starts.
 */
function weaponOptionDetail(
  ctx: Ctx,
  a: { origin?: string; link?: string; name?: string; summary?: string },
  from: string
): string | undefined {
  if (a.origin !== "weapon" || !a.link) return undefined;
  const note = ctx.vault.resolveLink(a.link, from);
  if (!note) return undefined;
  const fm = ctx.metadataCache.frontmatterOf(note) ?? {};
  if (String((fm as Record<string, unknown>)["option-activation"] ?? "").toLowerCase() !== "bonus") return undefined;
  const text = weaponOptionText(ctx.vault.readSync(note));
  if (!text) return undefined;
  const how = a.summary?.match(/\((Weapon option:[^)]*)\)\s*$/)?.[1];
  return how ? `${text} (${how})` : text;
}

export async function turnSpec(ctx: Ctx, ref: string): Promise<PicksSpec> {
  const file = ctx.note(ref);
  const state = await logState(ctx, ref, Number.MAX_SAFE_INTEGER);
  const rx = await partyReactions(ctx, ref);
  // Foes only while a fight is open: a closed fight's foes are history.
  const foes = state.combat?.open ? state.foes.filter((f) => f.state !== "dead" && f.state !== "down") : [];
  const targets: PickOption[] = [
    { label: "—" },
    ...foes.map((f) => ({
      label: plainName(f.name),
      detail:
        [f.current !== undefined ? `HP ${f.current}${f.max ? `/${f.max}` : ""}` : "", ...(f.conditions ?? [])]
          .filter(Boolean)
          .join(" · ") || undefined,
    })),
    { label: "An ally" },
    { label: "A square or area" },
  ];
  const pcs: PickPc[] = [];
  const beastFormSections: PickSection["items"] = [];
  const companionSections: PickSection["items"] = [];
  for (const p of state.party) {
    const sheet = await characterSheet(ctx, p.note);
    const bondedCompanions = (await companionsForCharacter(ctx, p.note)).filter((c) => c.evaluated.stage === "bonded");
    type A = {
      name?: string;
      bucket?: string;
      origin?: string;
      link?: string;
      summary?: string;
      damage?: string;
      heal?: string;
      range?: string;
    };
    const acts = sheet.actions as A[];
    const line = (a: A): PickOption => ({
      label: a.name!,
      detail:
        [a.damage, a.heal ? `${a.heal} healing` : "", a.range, weaponOptionDetail(ctx, a, sheet.note) ?? a.summary]
          .filter(Boolean)
          .join(" · ") || undefined,
    });
    // A spell's own casting time says where it goes: a bonus-action spell is not an action, a reaction spell is a reaction.
    const casting = (a: A) => String(spellYaml(ctx, a.name!, sheet.note)?.casting ?? "");
    const spellAt = new Map(acts.filter((a) => a.name).map((a) => [a.name!, casting(a)]));
    // A feature's own text says so too: Nature's Gift is filed as an action, its text says "As a bonus action".
    const featureText = new Map(sheet.features.flatMap((s) => s.features.map((f) => [f.name, f.text] as const)));
    const isBonus = (a: A) =>
      /bonus action/i.test(spellAt.get(a.name!) ?? "") ||
      (a.origin === "feature" && isBonusActionText(featureText.get(a.name!) ?? a.summary));
    const own = acts
      .filter((a) => a.name && (a.bucket === "attack" || a.bucket === "action" || a.bucket === "spell"))
      .filter((a) => !/reaction/i.test(spellAt.get(a.name!) ?? "") && !isBonus(a));
    // The Wild Shape effects: a Beast Form a known form (after the sheet's attacks, spells and features), Draw Power.
    const pb = sheet.proficiencyBonus ?? 2;
    const forms = knownForms(sheet);
    const uses = wildShapeUses(druidLevelOf(sheet));
    const spent = p.spent ?? [];
    const hpTable = forms.length ? formHpTableOf(ctx, sheet.note) : undefined;
    const beastForms: PickOption[] = [];
    const formItems: PickSection["items"] = [];
    for (const name of forms) {
      const form = await loadForm(ctx, name, sheet.note);
      const detail = form ? beastFormDetail(form, pb, hpTable) : "no statblock found for this form";
      beastForms.push({ label: `Wild Shape: ${name}`, detail, blocked: wildShapeBlocked(spent, uses) });
      const traits = form ? formTraits(form) : [];
      formItems.push({
        name,
        detail: [form?.type, detail, traits.length ? `traits: ${traits.join(", ")}` : ""].filter(Boolean).join(" · "),
        tag: p.name,
      });
    }
    if (formItems.length) beastFormSections.push(...formItems);
    const at = own.findIndex((a) => !["weapon", "spell", "feature"].includes(a.origin ?? ""));
    const action = [
      ...(at < 0 ? own : own.slice(0, at)).map(line),
      ...beastForms,
      ...(at < 0 ? [] : own.slice(at)).map(line),
    ];
    const circles = slotCirclesSpent(spent).filter((c) => c <= pb);
    const wildShapeBonus: PickOption[] = [
      ...(hasDrawPower(sheet)
        ? [
            {
              label: "Wild Shape: Draw Power",
              detail: `spend Wild Shape to recover one spent Primordial slot of circle ${pb} or lower${
                circles.length ? ` (spent: ${circles.map((c) => `circle ${c}`).join(", ")})` : ""
              }; not while in beast form`,
              blocked: drawPowerBlocked(spent, pb, uses),
            },
          ]
        : []),
      ...(forms.length
        ? [{ label: "Revert to my own form", detail: "back to your own form, with the HP you had before you changed" }]
        : []),
    ];
    const bonus: PickOption[] = [
      { label: "—" },
      ...acts.filter((a) => a.name && (a.bucket === "bonus" || isBonus(a))).map(line),
      ...wildShapeBonus,
      ...(sheet.traits["Bonus Actions"] ?? []).map((t) => ({ label: t.replace(/\[\[|\]\]/g, "") })),
      ...(sheet.traits["Martial Actions"] ?? []).map((t) => ({
        label: `${t.replace(/\[\[|\]\]/g, "")} (martial action)`,
      })),
    ];
    const mine = rx.pcs.find((r) => r.name === p.name)?.reactions ?? [];
    const reaction: PickOption[] = [
      { label: "Keep it; ask me if it triggers", recommended: true },
      ...mine.map((r) => ({ label: r.name, detail: r.trigger })),
      { label: "Don't use it" },
    ];
    const companionOptions: PickOption[] = [
      { label: "Dodge (uncommanded)", detail: "Moves as directed; takes Dodge on its turn." },
    ];
    for (const c of bondedCompanions) {
      const ev = c.evaluated;
      companionSections.push({
        name: c.name,
        detail: [
          `${c.species} (Bond ${ev.bond})`,
          `AC ${ev.stats.ac}`,
          `HP ${ev.stats.hp}`,
          ev.stats.speed ? `Speed ${ev.stats.speed}` : "",
        ]
          .filter(Boolean)
          .join(" · "),
        tag: p.name,
      });
      if (ev.bond === 1) {
        companionOptions.push({
          label: `${c.name}: Self-defense only (Fragile Friendship, Bond 1)`,
          detail: "Ignores tactical commands until Bond Strength reaches 2+.",
          blocked: "Bond 1 (Fragile Friendship)",
        });
        continue;
      }
      for (const f of c.features) {
        if (f.type === "action" || f.type === "bonus") {
          companionOptions.push({
            label: `${c.name}${f.type === "bonus" ? " (bonus)" : ""}: ${f.name}`,
            detail: f.text.replace(/\s+/g, " ").trim(),
          });
        }
      }
      companionOptions.push({
        label: `${c.name}: Help / Dash / Disengage`,
        detail: "Standard companion combat command.",
      });
    }
    pcs.push({
      id: idOf(p.name),
      name: p.name,
      stats: statsLine(sheet, p),
      fields: [
        { id: "move", label: "Movement", kind: "text", placeholder: "stay, or where to" },
        { id: "action", label: "Action", kind: "one", options: action, free: true },
        { id: "target", label: "Target", kind: "one", options: targets, default: "—" },
        {
          id: "bonus",
          label: "Bonus action",
          kind: "one",
          options: bonus.filter((o, i) => bonus.findIndex((x) => x.label === o.label) === i),
          free: true,
          default: "—",
        },
        ...(bondedCompanions.length
          ? [
              {
                id: "companion",
                label: "Companion command",
                kind: "one" as const,
                options: companionOptions,
                free: true,
                default: "Dodge (uncommanded)",
              },
            ]
          : []),
        {
          id: "reaction",
          label: "Reaction",
          kind: "one",
          options: reaction,
          default: "Keep it; ask me if it triggers",
        },
        { id: "says", label: "Says (optional)", kind: "text" },
        {
          id: "note",
          label: "Notes",
          kind: "text",
          placeholder: "the trigger of a readied action, an order of things",
        },
      ],
    });
  }
  const order = state.combat?.order ?? [];
  return {
    kind: "turn",
    title: `Round ${state.combat?.round ?? "?"}: ${state.scenes[state.scenes.length - 1]?.context ?? file.basename}`,
    subtitle: file.basename,
    intro: order.length
      ? [`Order: ${order.map((o) => `${plainName(o.name)}${o.init !== undefined ? ` (${o.init})` : ""}`).join(", ")}.`]
      : [],
    pcs,
    questions: [],
    sections: [
      ...(foes.length
        ? [
            {
              title: "Foes",
              items: foes.map((f) => ({
                name: plainName(f.name),
                detail: [
                  f.current !== undefined ? `HP ${f.current}${f.max ? `/${f.max}` : ""}` : "",
                  ...(f.conditions ?? []),
                ]
                  .filter(Boolean)
                  .join(" · "),
              })),
            },
          ]
        : []),
      ...(beastFormSections.length
        ? [
            {
              title: "Beast forms",
              note: "Wild Shape: an action and a use of Wild Shape. HP by the form's size (Transformation); your INT, WIS and CHA stay; no spells while transformed; revert as a bonus action.",
              items: beastFormSections,
            },
          ]
        : []),
      ...(companionSections.length
        ? [
            {
              title: "Bonded companions",
              note: "Shares your initiative and acts immediately after your turn; moves as directed and takes Dodge unless commanded.",
              items: companionSections,
            },
          ]
        : []),
    ],
    copyHeader: `Round ${state.combat?.round ?? "?"} picks`,
  };
}

export async function askSpec(ctx: Ctx, ref: string): Promise<PicksSpec> {
  const file = ctx.note(ref);
  return {
    kind: "ask",
    title: "Questions",
    subtitle: file.basename,
    pcs: [],
    questions: [],
    sections: [],
    copyHeader: "Picks",
  };
}

// ---------------------------------------------------------------- overlay

/** `add` laid on `base`: one of the same id replaces it where it stands, a new one goes first (or last). */
const byId = <T extends { id: string }>(base: T[], add: T[] = [], newFirst = false) => {
  const out = [...base];
  const fresh: T[] = [];
  for (const x of add) {
    const i = out.findIndex((y) => y.id === x.id);
    if (i >= 0) out[i] = x;
    else fresh.push(x);
  }
  return newFirst ? [...fresh, ...out] : [...out, ...fresh];
};

/** A field with the overlay's changes to its options; a `recommend` list replaces the odds-only picks. */
function tweakField(
  f: PickField,
  all: Record<string, Partial<PickOption>> | undefined,
  mine: Record<string, Partial<PickOption>> | undefined,
  recommend: Array<{ label: string; why: string }> | undefined
): PickField {
  if (!f.options || (!all && !mine && !recommend)) return f;
  const options = f.options.map((op) => {
    let out: PickOption = { ...op, ...(all?.[op.label] ?? {}), ...(mine?.[op.label] ?? {}) };
    if (recommend) {
      const r = recommend.find((x) => x.label.toLowerCase() === op.label.toLowerCase());
      out = { ...out, recommended: r ? true : undefined, why: r?.why };
      if (!r) {
        delete out.recommended;
        delete out.why;
      }
    }
    return out;
  });
  return { ...f, options };
}

export function applyOverlay(spec: PicksSpec, o: PicksOverlay): PicksSpec {
  const sections = [...spec.sections];
  for (const s of o.sections ?? []) {
    const i = sections.findIndex((x) => x.title === s.title);
    if (i >= 0) sections[i] = s;
    else sections.push(s);
  }
  const pcs = spec.pcs.map((pc) => {
    const key = Object.keys(o.pcs ?? {}).find((k) => k.toLowerCase() === pc.name.toLowerCase() || idOf(k) === pc.id);
    const x = key ? o.pcs![key] : {};
    // What the scene asks of this PC comes before the usual fields.
    const fields = byId(
      pc.fields.filter((f) => !(x.drop ?? []).includes(f.id)),
      x.fields,
      true
    ).map((f) => tweakField(f, o.tweak?.[f.id], x.tweak?.[f.id], x.recommend?.[f.id]));
    return { ...pc, ...(x.stats ? { stats: x.stats } : {}), ...(x.tip ? { tip: x.tip } : {}), fields };
  });
  for (const [name, x] of Object.entries(o.pcs ?? {}))
    if (!pcs.some((p) => p.name.toLowerCase() === name.toLowerCase() || p.id === idOf(name)))
      pcs.push({ id: idOf(name), name, stats: x.stats, tip: x.tip, fields: x.fields ?? [] });
  return {
    ...spec,
    title: o.title ?? spec.title,
    subtitle: o.subtitle ?? spec.subtitle,
    intro: [...(spec.intro ?? []), ...(o.intro ?? [])],
    sections,
    questions: byId(
      spec.questions.filter((q) => !(o.dropQuestions ?? []).includes(q.id)),
      o.questions,
      true
    ),
    pcs,
    copyHeader: o.copyHeader ?? spec.copyHeader,
  };
}
