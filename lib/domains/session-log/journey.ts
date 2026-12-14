/**
 * A journey by Uncharted Journeys, as the party's cards play it: the Preparations made before setting out,
 * each Encounter's checks, and the Journey's End. Once the dice are judged, the transforms here work the
 * rules out directly on the log lines (the Journey Difficulty a Preparation moves, an Encounter's tier and
 * its effects as tags and `(effect: …)` lines, the arrival roll's tier) — with no redundant `(rule: …)`
 * boilerplate. `journeyState` reads a log back: who holds each role, the Journey Difficulty, the encounters
 * left, and any lead check awaiting its group check.
 */

export type JourneyRole = "Leader" | "Outrider" | "Quartermaster" | "Sentry";
export const JOURNEY_ROLES: JourneyRole[] = ["Leader", "Outrider", "Quartermaster", "Sentry"];

/** A check as the cards write it: a skill (`Insight`), an ability (`INT`), or a save (`CON save`). */
export type CheckName = string;

/** The sheet value a check rolls: a save rolls its ability. */
export const refOf = (check: CheckName): string => check.replace(/\s+save$/i, "");

/** The check a member is best at among some, by their modifiers (the first when none is known). */
export function bestCheck(
  who: string,
  checks: CheckName[],
  modifierOf?: (actor: string, name: string) => number | undefined
): CheckName {
  let best = checks[0];
  let top = -Infinity;
  for (const c of checks) {
    const m = modifierOf?.(who, refOf(c));
    if (m != null && m > top) {
      top = m;
      best = c;
    }
  }
  return best;
}

/** A check line: `d(Talon): Pack Up | d20+[[Athletics]]= vs DC 13 ->`. */
export function checkLine(who: string, label: string, check: CheckName, dc: number, dice = "d20", plus = 0): string {
  const add = plus ? (plus > 0 ? `+${plus}` : `${plus}`) : "";
  return `d(${who}): ${label} | ${dice}+[[${refOf(check)}]]${add}= vs DC ${dc} ->`;
}

/** What a judged check line says: success, and by how much (its total against its DC). */
export interface LineResult {
  ok: boolean;
  margin?: number;
}

/** A check line's result: written after `->`, or given by `resultOf` for one the Log has judged. */
export function lineResult(line: string, resultOf: (line: string) => string | undefined): LineResult | undefined {
  const t = line.trim();
  const written = t.match(/(?:->|→)\s*(\S.*)$/)?.[1];
  const result = (written ?? resultOf(t) ?? "").trim();
  if (!/^(success|fail)/i.test(result)) return undefined;
  const total = t.match(/=\s*(\d+)\s+vs\b/)?.[1];
  const dc = t.match(/\bvs\s+DC\s+(\d+)/i)?.[1];
  return {
    ok: /^success/i.test(result),
    ...(total && dc ? { margin: Number(total) - Number(dc) } : {}),
  };
}

const isCheck = (line: string) => /^d\([^)]+\):/.test(line.trim());
const hasWrittenResult = (line: string) => /(?:->|→)\s*\S/.test(line.trim());
const withWrittenResult = (line: string, ok: boolean, note?: string): string => {
  if (hasWrittenResult(line)) return line;
  const res = `${ok ? "Success" : "Failure"}${note ? ` (${note})` : ""}`;
  return /\s*(?:->|→)\s*$/.test(line) ? line.replace(/\s*(?:->|→)\s*$/, ` -> ${res}`) : `${line.trimEnd()} -> ${res}`;
};
const whoOf = (line: string) =>
  line
    .trim()
    .match(/^d\(([^)]+)\):/)?.[1]
    ?.trim() ?? "";
const labelOf = (line: string) =>
  line
    .trim()
    .match(/^d\([^)]+\):\s*([^|]+)\|/)?.[1]
    ?.trim() ?? "";
/** A line's DC put to `dc`, and any result written after its arrow taken back, so it is judged again. */
const withDc = (line: string, dc: number) => line.replace(/\bvs\s+DC\s+\d+/, `vs DC ${dc}`).replace(/(->|→).*$/, "->");

/** End index (exclusive) of a `@(Party) ...` journey block starting at `start`. */
export function journeyBlockEnd(lines: string[], start: number): number {
  let end = start + 1;
  while (end < lines.length) {
    const t = lines[end].trim();
    if (
      !t ||
      /^@/.test(t) ||
      /^[!?]/.test(t) ||
      /^=>\s*S\d+\b/i.test(t) ||
      /^\[(?:COMBAT|\/COMBAT|TRAVEL|\/TRAVEL|Init:)/i.test(t) ||
      /^(?:T\d+|R\()/.test(t) ||
      /^(?:gen|tbl|o):/i.test(t)
    ) {
      break;
    }
    end++;
  }
  return end;
}

/** Append missing bracket tags onto an outcome line without duplicating tags already present. */
function appendTags(line: string, tags: string[]): string {
  const missing = tags.filter((tag) => !line.includes(tag));
  return missing.length ? `${line.trimEnd()} ${missing.join(" ")}` : line;
}

/** Whether a line is a pending legacy `(rule: ... before ...)` sentinel. */
export const LEGACY_PENDING_RULE = /^\(rule: .* before (the checks|the check|them|the saves)\)\s*$/;

/** The four tiers a group check comes to (all, more than half, half or fewer, none). */
export type Tier = "all" | "most" | "few" | "none";
export function tierOf(succeeded: number, checks: number): Tier {
  if (checks > 0 && succeeded === checks) return "all";
  if (succeeded === 0) return "none";
  return succeeded > checks / 2 ? "most" : "few";
}

// ─── Preparations ─────────────────────────────────────────────────────────────

/** A Preparation ("Make Preparations"): the checks it may make (DC 13) and what it does. */
export interface Preparation {
  name: string;
  checks: CheckName[];
  /** Journey Difficulty on a success, on a failure, and on a success by 5 or more (on top of a success). */
  success?: number;
  failure?: number;
  by5?: number;
  /** What a success gives, said in the note. */
  benefit?: string;
}

export const PREPARATION_DC = 13;

export const PREPARATIONS: Preparation[] = [
  {
    name: "Brew Tonics",
    checks: ["INT"],
    benefit: "advantage on CON checks and saves until the journey ends, lost on the first failed one",
  },
  {
    name: "Carouse",
    checks: ["Athletics", "Performance"],
    by5: -2,
    benefit: "advantage on checks in the first encounter (failing: disadvantage)",
  },
  { name: "Chart Course", checks: ["INT", "DEX"], success: -5, failure: 2 },
  {
    name: "Consult the Occult",
    checks: ["Arcana", "Religion"],
    benefit: "each may reroll a failed save once before the journey ends",
  },
  { name: "Pack Up", checks: ["Athletics", "STR", "CON"], success: -2 },
  {
    name: "Prepare a Feast",
    checks: ["WIS", "CHA"],
    benefit: "the first exhaustion each would gain on the journey is ignored",
  },
  { name: "Procure Beasts of Burden", checks: ["Investigation", "Animal Handling"], success: -2 },
  { name: "Procure Mounts", checks: ["Investigation", "Stealth"], benefit: "a mount for each character" },
  {
    name: "Procure Supplies",
    checks: ["Investigation", "Survival", "Sleight of Hand", "Stealth"],
    benefit: "the Quartermaster's Supply Dice become d8s",
  },
  {
    name: "Rally the Party",
    checks: ["Performance"],
    benefit: "one bonus for all: Encouraging (Luck), Galvanising (+1 to checks), Hopeful, Resolute or Solemn",
  },
  {
    name: "Research",
    checks: ["History"],
    benefit: "each may reroll a failed check once before the journey ends",
  },
  {
    name: "Seek Advice",
    checks: ["Insight", "Persuasion"],
    benefit: "advantage on WIS checks and saves until the journey ends, lost on the first failed one",
  },
  { name: "Study the Weather", checks: ["Nature", "INT", "WIS"], success: -2 },
];

export const preparationOf = (name: string) => PREPARATIONS.find((p) => p.name === name);

/** Preparations never take the Journey Difficulty below 10. */
export const MIN_DIFFICULTY = 10;

/** A member's Preparation and the check they make it with. */
export interface PreparationPick {
  who: string;
  name: string;
  check: CheckName;
}

const PREP_LABEL = (name: string) => `Prepare · ${name}`;
const isPrepLine = (line: string) => /^Prepare · /.test(labelOf(line));

export function preparationLines(picks: PreparationPick[]): string[] {
  return picks.map((p) => checkLine(p.who, PREP_LABEL(p.name), p.check, PREPARATION_DC));
}

export const preparationNote = (difficulty: number) =>
  `(rule: Preparations · Journey Difficulty ${difficulty} before them)`;
const PREP_NOTE = /^\(rule: Preparations · Journey Difficulty (\d+) before them\)\s*$/;

/**
 * A stage's Preparations worked out once all are judged: the Journey Difficulty they leave (never below 10),
 * every role's check put to it (and judged again), the outcome's `[JD=n]` too, and any ongoing benefits
 * emitted as tracked `(effect: …)` lines. Handles both new no-`(rule:)` logs and legacy pending notes.
 */
export function withPreparations(text: string, resultOf: (line: string) => string | undefined): string {
  const lines = text.split("\n");
  for (let start = 0; start < lines.length; start++) {
    if (!/^@\(Party\) Travels to\b/.test(lines[start].trim())) continue;
    const end = journeyBlockEnd(lines, start);
    const prepIdxs: number[] = [];
    let legacyIdx = -1;
    let legacyBase: number | undefined;
    let outcomeIdx = -1;
    for (let j = start + 1; j < end; j++) {
      const t = lines[j].trim();
      if (isCheck(t) && isPrepLine(t)) prepIdxs.push(j);
      if (outcomeIdx < 0 && /^=>/.test(t)) outcomeIdx = j;
      const pm = t.match(PREP_NOTE);
      if (pm) {
        legacyIdx = j;
        legacyBase = Number(pm[1]);
      }
    }
    if (prepIdxs.length === 0) continue;
    // Already settled when no legacy sentinel exists and every Prepare check has its written result.
    if (legacyIdx < 0 && prepIdxs.every((k) => hasWrittenResult(lines[k]))) continue;

    const results: Array<{ idx: number; prep: Preparation; r: LineResult }> = [];
    let delta = 0;
    let pending = false;
    for (const k of prepIdxs) {
      const prep = preparationOf(labelOf(lines[k]).replace(/^Prepare · /, ""));
      if (!prep) continue;
      const r = lineResult(lines[k], resultOf);
      if (!r) {
        pending = true;
        break;
      }
      delta += r.ok ? (prep.success ?? 0) + ((r.margin ?? 0) >= 5 ? (prep.by5 ?? 0) : 0) : (prep.failure ?? 0);
      results.push({ idx: k, prep, r });
    }
    if (pending) continue;

    const jdMatch = outcomeIdx >= 0 ? lines[outcomeIdx].match(/\[JD=(\d+)\]/) : null;
    const roleDcMatch = lines
      .slice(start + 1, end)
      .find((l) => isCheck(l) && !isPrepLine(l))
      ?.match(/\bvs\s+DC\s+(\d+)/i);
    const base = legacyBase ?? (jdMatch ? Number(jdMatch[1]) : roleDcMatch ? Number(roleDcMatch[1]) : undefined);
    if (base == null) continue;

    const dc = Math.max(MIN_DIFFICULTY, base + delta);
    for (const { idx, r } of results) lines[idx] = withWrittenResult(lines[idx], r.ok);
    for (let j = start + 1; j < end; j++) {
      if (isCheck(lines[j]) && !isPrepLine(lines[j])) lines[j] = withDc(lines[j], dc);
      if (/\[JD=\d+\]/.test(lines[j])) lines[j] = lines[j].replace(/\[JD=\d+\]/, `[JD=${dc}]`);
    }

    const existingBlock = lines.slice(start + 1, end).join("\n");
    const newEffects = results
      .filter(({ prep, r }) => r.ok && prep.benefit)
      .map(({ prep }) => `(effect: Party · ${prep.name} · ${prep.benefit} · until journey's end)`)
      .filter((eff) => !existingBlock.includes(eff));

    if (legacyIdx >= 0) {
      lines.splice(legacyIdx, 1, ...newEffects);
      if (outcomeIdx > legacyIdx) outcomeIdx += newEffects.length - 1;
    } else if (newEffects.length > 0) {
      const insertAt = outcomeIdx >= 0 ? outcomeIdx + 1 : end;
      lines.splice(insertAt, 0, ...newEffects);
    }
  }
  return lines.join("\n");
}

/** Whether a stage's Preparations still wait on their dice (its role checks wait with them). */
export const preparationsPending = (stage: string) =>
  stage.split("\n").some((l) => {
    const t = l.trim();
    return PREP_NOTE.test(t) || (isCheck(t) && isPrepLine(t) && !hasWrittenResult(t));
  });

// ─── Encounters ───────────────────────────────────────────────────────────────

/** What a tier does: in words, as tags on each member (`Exhaustion+1`), encounters added, or a carry-over effect. */
export interface TierEffect {
  text: string;
  each?: string[];
  encounters?: number;
  /** For the members who failed only (Danger Afoot's surprise). */
  failed?: string;
  /** Ongoing bonus/penalty tracked via `(effect: …)` so `openEffects` and `rpg gm brief` see it. */
  effect?: { text: string; until: string };
}

/** A role's check that sets up the group's: the DC ±2, advantage or disadvantage, or an ambush. */
export interface LeadCheck {
  role: JourneyRole;
  checks: CheckName[];
  /** The Encounter table says which check: any skill, the first suggested. */
  anyCheck?: boolean;
  effect: "dc" | "vantage" | "ambush";
}

export interface GroupCheck {
  checks: CheckName[];
  anyCheck?: boolean;
  /** The role whose result may replace another's, once. */
  replacer?: JourneyRole;
  /** Each member's own result decides their own effect (Bump in the Road's save). */
  individual?: { failure: TierEffect };
  tiers: Partial<Record<Tier, TierEffect>> & { most: TierEffect; few: TierEffect };
}

export interface EncounterType {
  name: string;
  lead?: LeadCheck;
  group: GroupCheck;
  /** Choices that change the group check (Monster Hunt: track it or avoid it). */
  variants?: Record<string, GroupCheck>;
}

const exhaustion = (n: number) => `Exhaustion${n > 0 ? "+" : "-"}${Math.abs(n)}`;

export const ENCOUNTER_TYPES: EncounterType[] = [
  {
    name: "A Chance Meeting",
    lead: { role: "Leader", checks: ["Insight"], effect: "dc" },
    group: {
      checks: ["Persuasion", "Insight", "Deception"],
      tiers: {
        all: {
          text: "a good impression: the GM rolls 1d6 for the next encounter (1–3 Natural Wonders, 4 Old Memories, 5 A Place to Rest, 6 Hidden Reserves)",
        },
        most: {
          text: "each makes their next ability check with advantage",
          effect: { text: "advantage on next ability check", until: "until used" },
        },
        few: { text: "the travellers share little; no effect" },
        none: { text: "misled onto the wrong path: one more encounter", encounters: 1 },
      },
    },
  },
  {
    name: "Hidden Reserves",
    group: {
      checks: ["Investigation", "Sleight of Hand", "Survival"],
      replacer: "Quartermaster",
      tiers: {
        all: {
          text: "a rich haul: each gains Luck or loses a level of exhaustion; the Quartermaster recovers a Supply Die",
        },
        most: { text: "the extra supplies lessen the load: each loses a level of exhaustion", each: [exhaustion(-1)] },
        few: { text: "meagre supplies; no effect" },
        none: { text: "a gruelling search: each gains a level of exhaustion", each: [exhaustion(1)] },
      },
    },
  },
  {
    name: "A Bump in the Road",
    lead: { role: "Outrider", checks: ["Survival", "Athletics", "Nature"], anyCheck: true, effect: "vantage" },
    group: {
      checks: ["CON save"],
      individual: { failure: { text: "gains a level of exhaustion", each: [exhaustion(1)] } },
      tiers: { most: { text: "" }, few: { text: "" } },
    },
  },
  {
    name: "Needing Assistance",
    group: {
      checks: ["Medicine", "Athletics", "Survival"],
      anyCheck: true,
      replacer: "Quartermaster",
      tiers: {
        all: {
          text: "eternally grateful: the GM may give supplies (a Supply Die), directions (an extra encounter of the party's choice) or a promise of aid",
        },
        most: { text: "spirits raised: each gains Luck", each: ["Luck+1"] },
        few: { text: "efforts in vain: each loses Luck", each: ["Luck-1"] },
        none: {
          text: "a complete failure: the GM chooses exhaustion for each, a lost Supply Die, lost Luck, or worse",
        },
      },
    },
  },
  {
    name: "Danger Afoot",
    group: {
      checks: ["Insight", "Perception", "Stealth"],
      replacer: "Sentry",
      tiers: {
        all: { text: "the danger is noticed in time: the enemy is surprised" },
        most: { text: "the threat is spotted: neither side is surprised" },
        few: { text: "the enemy gets the drop on some", failed: "surprised" },
        none: { text: "caught unaware: the whole party is surprised and rolls initiative with disadvantage" },
      },
    },
  },
  {
    name: "Natural Wonders",
    group: {
      checks: ["WIS save"],
      replacer: "Leader",
      tiers: {
        all: { text: "burdens lifted: each gains Luck", each: ["Luck+1"] },
        most: {
          text: "invigorated: each has advantage on their next check or save",
          effect: { text: "advantage on next check or save", until: "until used" },
        },
        few: { text: "just another sight; no effect" },
        none: {
          text: "small before nature: each loses Luck and has disadvantage on their next check or save",
          each: ["Luck-1"],
          effect: { text: "disadvantage on next check or save", until: "until used" },
        },
      },
    },
  },
  {
    name: "Monster Hunt",
    group: {
      checks: ["Survival", "Nature"],
      replacer: "Outrider",
      tiers: {
        most: { text: "tracked to its exact place: the creature is surprised" },
        few: { text: "tracked to its lair, but noticed: combat begins at once" },
      },
    },
    variants: {
      Track: {
        checks: ["Survival", "Nature"],
        replacer: "Outrider",
        tiers: {
          most: { text: "tracked to its exact place: the creature is surprised" },
          few: { text: "tracked to its lair, but noticed: combat begins at once" },
        },
      },
      Avoid: {
        checks: ["Stealth", "Perception"],
        replacer: "Sentry",
        tiers: {
          most: { text: "slipped past unnoticed: no combat" },
          few: { text: "stumbled into its lair: combat begins and the party is surprised" },
        },
      },
    },
  },
  {
    name: "A Place to Rest",
    lead: { role: "Quartermaster", checks: ["Survival"], effect: "vantage" },
    group: {
      checks: ["Perception"],
      tiers: {
        all: { text: "a peaceful night: the benefits of a long rest" },
        most: { text: "a fair night: the benefits of a short rest" },
        few: { text: "an uneasy night; no benefit" },
        none: { text: "a terrible night: each gains a level of exhaustion", each: [exhaustion(1)] },
      },
    },
  },
  {
    name: "Old Memories",
    group: {
      checks: ["History", "Religion", "Arcana"],
      replacer: "Leader",
      tiers: {
        all: {
          text: "inspired: each adds 1d4 to checks, saves and attacks in the next encounter",
          effect: { text: "+1d4 to checks, saves and attacks", until: "next encounter" },
        },
        most: { text: "the place goes on the maps; no effect" },
        few: {
          text: "a lingering malaise: each has disadvantage on their next check",
          effect: { text: "disadvantage on next check", until: "until used" },
        },
        none: {
          text: "dejected: each loses Luck and subtracts 1d4 from checks, saves and attacks in the next encounter",
          each: ["Luck-1"],
          effect: { text: "−1d4 to checks, saves and attacks", until: "next encounter" },
        },
      },
    },
  },
  {
    name: "A Dark Place",
    lead: { role: "Outrider", checks: ["Survival"], effect: "vantage" },
    group: {
      checks: ["WIS save"],
      replacer: "Leader",
      tiers: {
        all: { text: "grim resolve: each regains a Hit Die", each: ["Hit Dice+1"] },
        most: { text: "marched through unperturbed; no effect" },
        few: { text: "morale undermined: each loses a Hit Die", each: ["Hit Dice-1"] },
        none: {
          text: "overwhelming dread: each loses a Hit Die and gains a level of exhaustion",
          each: ["Hit Dice-1", exhaustion(1)],
        },
      },
    },
  },
  {
    name: "Deadly Fight",
    lead: { role: "Sentry", checks: ["Perception"], effect: "ambush" },
    group: {
      checks: ["Stealth", "Deception"],
      tiers: {
        all: { text: "an ambush laid: the enemies are surprised (the GM may add snares or traps)" },
        most: { text: "ready for them: the other group is surprised" },
        few: { text: "the chance is squandered: neither side is surprised" },
        none: { text: "too slow: combat starts at once and the party is surprised" },
      },
    },
  },
  {
    name: "Fateful Encounter",
    group: {
      checks: ["Persuasion", "Investigation", "Insight"],
      replacer: "Sentry",
      tiers: {
        most: { text: "the party learns the secret this person hides" },
        few: { text: "their true intent stays hidden" },
      },
    },
  },
];

export const encounterOf = (name: string) =>
  ENCOUNTER_TYPES.find((e) => e.name.toLowerCase() === name.trim().toLowerCase());

/** A type's group check for a variant (Monster Hunt's Track or Avoid). */
export const groupOf = (type: EncounterType, variant?: string): GroupCheck => {
  if (variant && type.variants) {
    const key = Object.keys(type.variants).find((k) => k.toLowerCase() === variant.trim().toLowerCase());
    if (key) return type.variants[key];
  }
  return type.group;
};

/** How a lead check went: by 5 or more, a success, a failure. */
export type LeadResult = "by5" | "success" | "failure";

/** What a lead result does to the group check: its DC, its dice, or none at all (an ambush). */
export function leadEffect(
  lead: LeadCheck,
  result: LeadResult
): { dc: number; dice: string; text: string; skip?: boolean } {
  if (lead.effect === "dc")
    return result === "failure"
      ? { dc: 2, dice: "d20", text: "the group check's DC is 2 higher" }
      : { dc: -2, dice: "d20", text: "the group check's DC is 2 lower" };
  if (lead.effect === "ambush")
    return result === "failure"
      ? { dc: 0, dice: "d20", text: "ambushed: combat begins at once and the party is surprised", skip: true }
      : { dc: 0, dice: "d20", text: "the danger is seen in time: the party may prepare" };
  if (result === "by5") return { dc: 0, dice: "2d20kh1", text: "the group rolls with advantage" };
  if (result === "failure") return { dc: 0, dice: "2d20kl1", text: "the group rolls with disadvantage" };
  return { dc: 0, dice: "d20", text: "the group rolls as normal" };
}

const LEAD_NOTE = /^\(rule: Encounter · (.+?) · lead · before the check\)\s*$/;
const GROUP_NOTE = /^\(rule: Encounter · (.+?) · group(?: · (\w+))? · before the checks\)\s*$/;
export const ENCOUNTER_LEAD_HEAD =
  /^@\(Party\) Encounter · (.+?):\s*the\s+(Leader|Outrider|Quartermaster|Sentry)'s\s+check\s*$/i;
export const ENCOUNTER_GROUP_HEAD =
  /^@\(Party\) Encounter · (.+?)(?:\s+\((\w+)\s+it\))?:\s*the\s+group\s+check(?:\s+\(the\s+\w+,\s*(.+?),\s*may\s+stand\s+in\))?\s*$/i;

/** The lines of an encounter's lead check: the role's check, at the journey's DC. */
export function encounterLeadText(opts: { type: EncounterType; who: string; check: CheckName; dc: number }): string {
  const lead = opts.type.lead!;
  return [
    `@(Party) Encounter · ${opts.type.name}: the ${lead.role}'s check`,
    checkLine(opts.who, `${lead.role} check`, opts.check, opts.dc),
    "=> {{outcome?}}",
  ].join("\n");
}

/** The lines of an encounter's group check: each member's check, at the DC and dice the lead left. */
export function encounterGroupText(opts: {
  type: EncounterType;
  variant?: string;
  picks: Array<{ who: string; check: CheckName }>;
  dc: number;
  dice?: string;
  /** Who holds the role that may stand in for another's result. */
  replacer?: string;
}): string {
  const variant = opts.variant && opts.type.variants?.[opts.variant] ? opts.variant : undefined;
  const role = groupOf(opts.type, variant).replacer;
  const standIn = role && opts.replacer ? ` (the ${role}, ${opts.replacer}, may stand in)` : "";
  return [
    `@(Party) Encounter · ${opts.type.name}${variant ? ` (${variant.toLowerCase()} it)` : ""}: the group check${standIn}`,
    ...opts.picks.map((p) => checkLine(p.who, p.check, p.check, opts.dc, opts.dice ?? "d20")),
    "=> {{outcome?}}",
  ].join("\n");
}

/**
 * An encounter's lead or group check worked out once judged: fills each check's result (`-> Success|Failure`,
 * annotating a role stand-in when used), appends tier tags (`[who/Exhaustion+1]`, `[JE+1]`, …) to the
 * outcome line, emits any carry-over `(effect: …)` line, and cleans up any legacy pending `(rule: …)` line.
 */
export function withEncounter(
  text: string,
  resultOf: (line: string) => string | undefined,
  roles: Partial<Record<JourneyRole, string>> = {}
): string {
  const lines = text.split("\n");
  for (let start = 0; start < lines.length; start++) {
    const head = lines[start].trim();

    const leadHead = head.match(ENCOUNTER_LEAD_HEAD);
    if (leadHead) {
      const type = encounterOf(leadHead[1]);
      if (!type?.lead) continue;
      const end = journeyBlockEnd(lines, start);
      let checkIdx = -1;
      let legacyIdx = -1;
      for (let j = start + 1; j < end; j++) {
        const t = lines[j].trim();
        if (checkIdx < 0 && isCheck(t)) checkIdx = j;
        if (LEAD_NOTE.test(t)) legacyIdx = j;
      }
      if (checkIdx < 0) continue;
      if (legacyIdx < 0 && hasWrittenResult(lines[checkIdx])) continue;
      const r = lineResult(lines[checkIdx], resultOf);
      if (!r) continue;
      lines[checkIdx] = withWrittenResult(lines[checkIdx], r.ok);
      if (legacyIdx >= 0) lines.splice(legacyIdx, 1);
      continue;
    }

    const groupHead = head.match(ENCOUNTER_GROUP_HEAD);
    if (!groupHead) continue;
    const type = encounterOf(groupHead[1]);
    if (!type) continue;
    const end = journeyBlockEnd(lines, start);
    const checkIdxs: number[] = [];
    let legacyIdx = -1;
    let legacyVariant: string | undefined;
    let outcomeIdx = -1;
    for (let j = start + 1; j < end; j++) {
      const t = lines[j].trim();
      if (isCheck(t)) checkIdxs.push(j);
      if (outcomeIdx < 0 && /^=>/.test(t)) outcomeIdx = j;
      const gm = t.match(GROUP_NOTE);
      if (gm) {
        legacyIdx = j;
        legacyVariant = gm[2];
      }
    }
    if (checkIdxs.length === 0) continue;
    if (legacyIdx < 0 && checkIdxs.every((k) => hasWrittenResult(lines[k]))) continue;

    const variant = groupHead[2] ?? legacyVariant;
    const check = groupOf(type, variant);
    const results: Array<{ idx: number; who: string; ok: boolean }> = [];
    let pending = false;
    for (const k of checkIdxs) {
      const r = lineResult(lines[k], resultOf);
      if (!r) {
        pending = true;
        break;
      }
      results.push({ idx: k, who: whoOf(lines[k]), ok: r.ok });
    }
    if (pending || results.length === 0) continue;

    const tags: string[] = [];
    let encounters = 0;
    let standingEffect: string | undefined;
    let replacedIdx = -1;

    if (check.individual) {
      const failed = results.filter((r) => !r.ok).map((r) => r.who);
      for (const who of failed) for (const tag of check.individual.failure.each ?? []) tags.push(`[${who}/${tag}]`);
    } else {
      let succeeded = results.filter((r) => r.ok).length;
      // The role may put their own result in place of another's, once: used when it lifts the tier.
      const named = groupHead[3]?.trim();
      const holder = named ?? (check.replacer ? roles[check.replacer] : undefined);
      const theirs = holder ? results.find((r) => r.who === holder) : undefined;
      const failedOther = results.find((r) => !r.ok && r.who !== holder);
      if (theirs?.ok && failedOther && tierOf(succeeded + 1, results.length) !== tierOf(succeeded, results.length)) {
        succeeded++;
        replacedIdx = failedOther.idx;
        failedOther.ok = true;
      }
      const tier = tierOf(succeeded, results.length);
      const effect = check.tiers[tier] ?? (tier === "all" ? check.tiers.most : check.tiers.few);
      for (const r of results) for (const tag of effect.each ?? []) tags.push(`[${r.who}/${tag}]`);
      encounters += effect.encounters ?? 0;
      if (effect.effect) {
        standingEffect = `(effect: Party · ${type.name} · ${effect.effect.text} · ${effect.effect.until})`;
      }
    }

    for (const r of results) {
      if (r.idx === replacedIdx && check.replacer) {
        lines[r.idx] = withWrittenResult(lines[r.idx], false, `${check.replacer} stands in`);
      } else {
        lines[r.idx] = withWrittenResult(lines[r.idx], r.ok);
      }
    }
    if (encounters) tags.push(`[${ENCOUNTERS_LEFT}+${encounters}]`);
    if (tags.length && outcomeIdx >= 0) {
      lines[outcomeIdx] = appendTags(lines[outcomeIdx], tags);
    }

    const existingBlock = lines.slice(start + 1, end).join("\n");
    const newEffects = standingEffect && !existingBlock.includes(standingEffect) ? [standingEffect] : [];
    if (legacyIdx >= 0) {
      lines.splice(legacyIdx, 1, ...newEffects);
    } else if (newEffects.length > 0) {
      const insertAt = outcomeIdx >= 0 ? outcomeIdx + 1 : end;
      lines.splice(insertAt, 0, ...newEffects);
    }
  }
  return lines.join("\n");
}

// ─── Journey's End ────────────────────────────────────────────────────────────

/** The session resources a journey keeps: the encounters it still owes, and its Journey Difficulty. */
export const ENCOUNTERS_LEFT = "JE";
export const DIFFICULTY = "JD";

export type JourneyOutcome = "arrive" | "abandon" | "catastrophe";

/** The Arrival table: the Sentry's highest d12. */
export const ARRIVAL: Array<{ upTo: number; name: string }> = [
  { upTo: 2, name: "Unforeseen Danger" },
  { upTo: 5, name: "Immediate Danger" },
  { upTo: 7, name: "Imminent Danger" },
  { upTo: 9, name: "Unsafe" },
  { upTo: 11, name: "Relative Safety" },
  { upTo: 12, name: "Safety" },
];
export const arrivalOf = (roll: number) => ARRIVAL.find((a) => roll <= a.upTo) ?? ARRIVAL[ARRIVAL.length - 1];

/**
 * Journey's End: each member's Constitution save (the Quartermaster's modifier added), then, unless the
 * journey failed catastrophically, the Sentry's arrival dice (as many d12s as their WIS modifier, keep the
 * highest). The encounters left go to none.
 */
export function arriveText(opts: {
  outcome: JourneyOutcome;
  members: string[];
  dc: number;
  /** The Quartermaster's STR or INT modifier, the higher. */
  quartermaster: number;
  sentry?: string;
  /** The Sentry's WIS modifier (at least one die). */
  sentryWis?: number;
}): string {
  if (opts.outcome === "catastrophe") {
    return [
      "@(Party) The journey fails catastrophically",
      `=> {{outcome?}} ${opts.members.map((m) => `[${m}/${exhaustion(1)}]`).join(" ")} [${ENCOUNTERS_LEFT}=0]`,
    ].join("\n");
  }
  const dice = Math.max(1, opts.sentryWis ?? 1);
  return [
    opts.outcome === "arrive" ? "@(Party) Arrives at the journey's end" : "@(Party) Abandons the journey",
    ...opts.members.map((m) => checkLine(m, "CON save", "CON save", opts.dc, "d20", opts.quartermaster)),
    ...(opts.sentry ? [`d(${opts.sentry}): Arrival | ${dice === 1 ? "d12" : `${dice}d12kh1`}=`] : []),
    `=> {{outcome?}} [${ENCOUNTERS_LEFT}=0]`,
  ].join("\n");
}

const ARRIVE_NOTE = /^\(rule: Journey's End · (arrive|abandon) · before the saves\)\s*$/;
export const ARRIVE_HEAD = /^@\(Party\) (Arrives at the journey's end|Abandons the journey)\s*$/i;

export function withArrival(
  text: string,
  resultOf: (line: string) => string | undefined,
  levels?: Record<string, number>
): string {
  const lines = text.split("\n");
  for (let start = 0; start < lines.length; start++) {
    const head = lines[start].trim().match(ARRIVE_HEAD);
    if (!head) continue;
    const arrive = /^arrives/i.test(head[1]);
    const end = journeyBlockEnd(lines, start);
    const saveIdxs: number[] = [];
    let arrivalIdx = -1;
    let legacyIdx = -1;
    let outcomeIdx = -1;
    for (let j = start + 1; j < end; j++) {
      const t = lines[j].trim();
      if (/^d\([^)]+\):\s*Arrival\s*\|/.test(t)) arrivalIdx = j;
      else if (isCheck(t)) saveIdxs.push(j);
      if (outcomeIdx < 0 && /^=>/.test(t)) outcomeIdx = j;
      if (ARRIVE_NOTE.test(t)) legacyIdx = j;
    }
    const needsArrivalResult = arrivalIdx >= 0 && !hasWrittenResult(lines[arrivalIdx]);
    if (legacyIdx < 0 && saveIdxs.every((k) => hasWrittenResult(lines[k])) && !needsArrivalResult) continue;

    const saves: Array<{ idx: number; who: string; ok: boolean }> = [];
    let roll: number | undefined;
    let pending = false;
    if (arrivalIdx >= 0) {
      const v = lines[arrivalIdx].match(/=\s*(\d+)\b/)?.[1];
      if (!v) pending = true;
      else roll = Number(v);
    }
    if (!pending) {
      for (const k of saveIdxs) {
        const r = lineResult(lines[k], resultOf);
        if (!r) {
          pending = true;
          break;
        }
        saves.push({ idx: k, who: whoOf(lines[k]), ok: r.ok });
      }
    }
    if (pending) continue;

    for (const s of saves) lines[s.idx] = withWrittenResult(lines[s.idx], s.ok);
    if (arrivalIdx >= 0 && roll != null && !hasWrittenResult(lines[arrivalIdx])) {
      lines[arrivalIdx] = `${lines[arrivalIdx].trimEnd()} -> ${arrivalOf(roll).name}`;
    }

    const failed = saves.filter((s) => !s.ok).map((s) => s.who);
    const passed = saves.filter((s) => s.ok).map((s) => s.who);
    const tags = failed.map((w) => `[${w}/${exhaustion(1)}]`);
    if (arrive && levels) {
      for (const w of passed) {
        const lvl = levels[w];
        if (lvl && lvl > 0) tags.push(`[PC:${w}|Temp HP ${lvl}]`);
      }
    }
    if (arrive && failed.length === 0 && saves.length) {
      tags.push(...saves.map((s) => `[${s.who}/Luck+1]`));
    }
    if (passed.length === 0 && saves.length) {
      if (arrive) tags.push(...saves.map((s) => `[${s.who}/Luck-1]`));
      else tags.push(...saves.map((s) => `[${s.who}/Hit Dice=0]`));
    }
    if (tags.length && outcomeIdx >= 0) {
      lines[outcomeIdx] = appendTags(lines[outcomeIdx], tags);
    }
    if (legacyIdx >= 0) lines.splice(legacyIdx, 1);
  }
  return lines.join("\n");
}

// ─── Reading a journey back ───────────────────────────────────────────────────

/** Where a journey stands in the log, for the cards to start from. */
export interface JourneyState {
  /** A Travel stage is in the log with no Journey's End after it. */
  inProgress: boolean;
  roles: Partial<Record<JourneyRole, string>>;
  difficulty?: number;
  encountersLeft?: number;
  /** The encounter type the last region Journey card rolled or picked. */
  encounter?: string;
  /** That encounter's lead check, done, and how it went. */
  lead?: { type: string; result: LeadResult };
  /** The once-a-journey short rest on the road is taken. */
  restedOnTheRoad: boolean;
}

const TYPE_NAMES = ENCOUNTER_TYPES.map((t) => t.name);

/** The journey a log body is on: from its last Travel stage on. */
export function journeyState(body: string): JourneyState {
  const lines = body.split("\n").map((l) => l.trim());
  let stage = -1;
  for (let i = lines.length - 1; i >= 0; i--)
    if (/^@\(Party\) Travels to\b/.test(lines[i])) {
      stage = i;
      break;
    }
  const state: JourneyState = { inProgress: false, roles: {}, restedOnTheRoad: false };
  if (stage < 0) return state;
  const after = lines.slice(stage);
  let encountersLeft: number | undefined;
  let ended = false;
  let inShortRest = false;
  let pendingLeadType: string | undefined;
  for (const line of after) {
    if (/^@/.test(line)) {
      inShortRest = /^@\(Party\) Short rest\b/i.test(line);
      pendingLeadType = undefined;
    }
    const role = line.match(/^d\(([^)]+)\):\s*(Leader|Outrider|Quartermaster|Sentry)\b/);
    if (role && !state.roles[role[2] as JourneyRole]) state.roles[role[2] as JourneyRole] = role[1].trim();
    const jd = line.match(new RegExp(`\\[${DIFFICULTY}=(\\d+)\\]`));
    if (jd) state.difficulty = Number(jd[1]);
    for (const op of line.matchAll(new RegExp(`\\[${ENCOUNTERS_LEFT}([=+-])(\\d+)\\]`, "g"))) {
      const n = Number(op[2]);
      encountersLeft = op[1] === "=" ? n : Math.max(0, (encountersLeft ?? 0) + (op[1] === "+" ? n : -n));
      if (inShortRest && op[1] === "+") state.restedOnTheRoad = true;
    }
    if (/^@\(Party\) (Arrives at the journey's end|Abandons the journey|The journey fails)/.test(line)) ended = true;
    if (/^\(rule: Short rest on the road\b/i.test(line) || /^@\(Party\) Short rest on the road\b/i.test(line))
      state.restedOnTheRoad = true;
    // A region Journey card: the encounter type it rolled or was picked for.
    if (/^gen:/.test(line)) state.lead = undefined;
    const found = TYPE_NAMES.filter((n) => line.toLowerCase().includes(n.toLowerCase()));
    if (found.length && !/^\(rule: Encounter · /.test(line) && !/^@\(Party\) Encounter · /.test(line)) {
      // On a choice line (`Roll: [… - Danger Afoot]`) the pick is after the last dash.
      const pick = line.match(/-\s*([^\]-]+)\]\s*$/)?.[1]?.trim();
      const named = pick ? encounterOf(pick)?.name : undefined;
      if (named || !/\[.*\/.*\]/.test(line)) state.encounter = named ?? found[found.length - 1];
    }
    // New format: read lead check directly from `@(Party) Encounter · <Type>: the <Role>'s check` + its `d(...)` row.
    const leadHead = line.match(ENCOUNTER_LEAD_HEAD);
    if (leadHead) pendingLeadType = encounterOf(leadHead[1])?.name ?? leadHead[1].trim();
    if (pendingLeadType && isCheck(line)) {
      const r = lineResult(line, () => undefined);
      if (r) {
        state.lead = {
          type: pendingLeadType,
          result: r.ok ? ((r.margin ?? 0) >= 5 ? "by5" : "success") : "failure",
        };
      }
      pendingLeadType = undefined;
    }
    if (ENCOUNTER_GROUP_HEAD.test(line)) state.lead = undefined;
    // Legacy format fallback.
    const lead = line.match(/^\(rule: Encounter · (.+?) · lead · (success by 5 or more|success|failure)\b/);
    if (lead)
      state.lead = { type: lead[1], result: lead[2] === "success by 5 or more" ? "by5" : (lead[2] as LeadResult) };
    if (/^\(rule: Encounter · .+? · group\b/.test(line)) state.lead = undefined;
  }
  state.inProgress = !ended;
  if (encountersLeft != null) state.encountersLeft = encountersLeft;
  return state;
}

/** Whether a log body still has a journey block waiting on checks or an Arrival roll to be settled. */
export function hasPendingJourney(body: string): boolean {
  if (LEGACY_PENDING_RULE.test(body)) return true;
  const lines = body.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const t = lines[i].trim();
    if (
      !/^@\(Party\) Travels to\b/.test(t) &&
      !ENCOUNTER_LEAD_HEAD.test(t) &&
      !ENCOUNTER_GROUP_HEAD.test(t) &&
      !ARRIVE_HEAD.test(t)
    ) {
      continue;
    }
    const end = journeyBlockEnd(lines, i);
    for (let j = i + 1; j < end; j++) {
      const l = lines[j].trim();
      if (/^d\([^)]+\):\s*Arrival\s*\|/.test(l) && /=\s*\d+\s*$/.test(l)) return true;
      if (isCheck(l) && !hasWrittenResult(l)) return true;
    }
  }
  return false;
}

/** A log block's body: what follows its `---` header (or all of it). */
export function bodyOf(source: string): string {
  const m = source.match(/^[\s\S]*?^---\s*$\n?([\s\S]*)$/m);
  return m ? m[1] : source;
}
