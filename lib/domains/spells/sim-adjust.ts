/**
 * Mechanical spell adjustments: the edits a balance pass makes by hand, done
 * reproducibly. Works on the raw fence body (YAML head + prose) with textual
 * surgery, so untouched parts of the note stay byte-identical.
 *
 * Supported operations:
 *   - dice swap:      turn a prose dice literal (`2d6`) into another (`4d6`),
 *                     occurrence-precise, with the matching `roll.damage` YAML
 *                     roll carried along when it is the initial damage;
 *   - upcast ladder:  (re)generate the `roll.upcast` circle rows from the base
 *                     damage at a chosen cadence, and phrase the matching
 *                     "*At Higher Circles.* …" sentence to that cadence;
 *   - term hygiene:   "slot level" -> "slot", "Nth level" -> "Nth circle" in
 *                     slot phrasing, etc.
 *
 * Fences with `=== theme:` / `=== downcast:` sections, array damages and other
 * bespoke ladders are refused with a clear error: adjust those by hand.
 */

import { parse } from "yaml";
import { splitFenceBody } from "lib/utils/fence-split";
import { circleNumber } from "lib/domains/spells/derive-roll";

export interface DiceSwap {
  /** The dice literal in the note today, e.g. "2d6". */
  from: string;
  /** What it should become, e.g. "4d6". */
  to: string;
  /** 1-based occurrence of `from` in the pre-upcast prose; required when there is more than one. */
  occurrence?: number;
}

export type UpcastStep = 1 | 2 | 3;

export interface AdjustSpec {
  dice: DiceSwap[];
  upcastStep?: UpcastStep;
  fixTerms?: boolean;
}

export interface AdjustChange {
  /** Where the change happened: "prose", "yaml", "prose upcast", "yaml upcast", "terms". */
  where: string;
  from: string;
  to: string;
}

export type AdjustResult = { ok: true; text: string; changes: AdjustChange[] } | { ok: false; error: string };

const DICE = /^(\d+)d(\d+)(.*)$/;

export function parseDiceSwap(arg: string): DiceSwap | string {
  const m = arg.match(/^(\d+d\d+)=(\d+d\d+)(?::(\d+))?$/);
  if (!m) return `bad --dice "${arg}": use "<from>=<to>[:occurrence]", e.g. 2d6=4d6 or 4d6=8d6:2`;
  const [, from, to, occ] = m;
  if (from === to) return `--dice ${from}=${to} changes nothing`;
  return { from, to, occurrence: occ ? Number(occ) : undefined };
}

const ORDINALS = ["", "1st", "2nd", "3rd", "4th", "5th", "6th", "7th", "8th", "9th"];

function everyPhrase(step: UpcastStep, ord: string): string {
  if (step === 1) return `for each slot above the ${ord}`;
  if (step === 2) return `for every two slots above the ${ord}`;
  return `for every three slots above the ${ord}`;
}

/** The fence body's prose with the "before the At Higher Circles section" part and the rest split. */
function splitProseAtUpcast(prose: string): { main: string; upcast: string } {
  const m = prose.match(/^\*\*?At Higher Circles\*?\.?\*?.*/im);
  if (!m || m.index === undefined) return { main: prose, upcast: "" };
  return { main: prose.slice(0, m.index), upcast: prose.slice(m.index) };
}

/** Swap the initial damage roll's dice literal in the YAML head, when it appears there exactly once. */
function swapDiceInYaml(yaml: string, from: string, to: string, changes: AdjustChange[]): string {
  const re = new RegExp(`\\b${from}\\b`, "g");
  const matches = [...yaml.matchAll(re)];
  if (matches.length !== 1) return yaml;
  const at = matches[0].index!;
  changes.push({ where: "yaml", from, to });
  return `${yaml.slice(0, at)}${to}${yaml.slice(at + from.length)}`;
}

interface BaseDamage {
  expr: string;
  count: number;
  size: number;
  suffix: string;
  type: string | undefined;
}

/** The spell's single simple damage roll, or why it is not adjust-safe. */
function baseDamage(yamlData: Record<string, unknown>): BaseDamage | { error: string } {
  const roll = yamlData.roll as Record<string, unknown> | undefined;
  const damage = roll?.damage;
  if (damage === undefined)
    return { error: "the fence has no roll.damage; --dice-only adjustments need no ladder, --upcast-step does" };
  if (Array.isArray(damage))
    return { error: "roll.damage is a list of parts (bespoke ladder): adjust the upcast table by hand" };
  const dmg = damage as Record<string, unknown>;
  const expr = typeof dmg.roll === "string" ? dmg.roll.trim() : "";
  const m = expr.match(DICE);
  if (!m) return { error: `roll.damage.roll "${expr}" is not a plain "<N>d<S>[ bonus]" roll` };
  return {
    expr,
    count: Number(m[1]),
    size: Number(m[2]),
    suffix: m[3],
    type: typeof dmg.type === "string" ? dmg.type : undefined,
  };
}

function ladderDice(base: BaseDamage, circle: number, row: number, step: UpcastStep): string {
  return `${base.count + Math.floor((row - circle) / step)}d${base.size}${base.suffix}`;
}

/** A `{ damage: { roll: …, type: … } }` flow row's damage roll rewritten, or null when the row is not that shape. */
function rowWithDice(rowValue: string, dice: string): string | null {
  const m = rowValue.match(/^(\{\s*damage\s*:\s*\{\s*roll\s*:\s*)(\d+d\d+(?:\s*\+\s*[^,}]+)?)(.*)$/);
  if (!m) return null;
  return `${m[1]}${dice}${m[3]}`;
}

interface UpcastBlock {
  startLine: number; // the "upcast:" line index within yaml lines
  endLine: number; // exclusive
  indent: string;
  rows: Array<{ circle: number; value: string }>;
}

function findUpcastBlock(yamlLines: string[]): UpcastBlock | null {
  for (let i = 0; i < yamlLines.length; i++) {
    const m = yamlLines[i].match(/^(\s*)upcast:\s*$/);
    if (!m) continue;
    const indent = m[1];
    const rows: Array<{ circle: number; value: string }> = [];
    let end = i + 1;
    for (; end < yamlLines.length; end++) {
      const row = yamlLines[end].match(new RegExp(`^${indent}  (\\d+):\\s*(.*)$`));
      if (!row) break;
      rows.push({ circle: Number(row[1]), value: row[2] });
    }
    return { startLine: i, endLine: end, indent, rows };
  }
  return null;
}

/** The fence YAML head with the upcast ladder (re)built at the given cadence. */
function rebuildUpcastYaml(
  yaml: string,
  circle: number,
  base: BaseDamage,
  step: UpcastStep,
  changes: AdjustChange[]
): string | { error: string } {
  const lines = yaml.split("\n");
  const block = findUpcastBlock(lines);
  if (block) {
    for (const row of block.rows) {
      if (row.circle <= circle)
        return { error: `upcast row ${row.circle} sits at or below the spell's circle ${circle}: clean it up by hand` };
      const damageKeyed = rowWithDice(row.value, "");
      if (damageKeyed === null && /\d+d\d+/.test(row.value))
        return {
          error: `upcast row ${row.circle} (${row.value}) is not a plain damage roll: adjust the ladder by hand`,
        };
    }
    const next = block.rows.map((row) => {
      const dice = ladderDice(base, circle, row.circle, step);
      const rewritten = rowWithDice(row.value, dice);
      if (rewritten === null) return `${block.indent}  ${row.circle}: ${row.value}`;
      if (!row.value.includes(dice))
        changes.push({
          where: "yaml upcast",
          from: `${row.circle}: ${row.value.trim()}`,
          to: `${row.circle}: { damage: { roll: ${dice}, … } }`,
        });
      return `${block.indent}  ${row.circle}: ${rewritten}`;
    });
    lines.splice(block.startLine + 1, block.endLine - block.startLine - 1, ...next);
    return lines.join("\n").replace(/\n+$/g, "\n").trimEnd();
  }
  // No ladder yet: add one for circle+1..9 under roll: with the base damage's shape.
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(/^(\s*)roll:\s*$/);
    if (!m) continue;
    const indent = m[1];
    let end = i + 1;
    while (end < lines.length && (lines[end].trim() === "" || new RegExp(`^${indent}  `).test(lines[end]))) end++;
    const type = base.type ? `, type: ${base.type}` : "";
    const rows: string[] = [`${indent}  upcast:`];
    for (let row = circle + 1; row <= 9; row++)
      rows.push(`${indent}    ${row}: { damage: { roll: ${ladderDice(base, circle, row, step)}${type} } }`);
    changes.push({
      where: "yaml upcast",
      from: "(no upcast)",
      to: `ladder ${circle + 1}–9 (+1d${base.size} ${everyPhrase(step, ORDINALS[circle] ?? `${circle}`)})`,
    });
    lines.splice(end, 0, ...rows);
    return lines.join("\n");
  }
  return { error: "the fence YAML has no roll: block to grow an upcast ladder under" };
}

/** Phrase the At Higher Circles sentence to the cadence, or add it when there is none. */
function rewriteUpcastProse(
  prose: string,
  circle: number,
  base: BaseDamage,
  step: UpcastStep,
  changes: AdjustChange[]
): string {
  const { main, upcast } = splitProseAtUpcast(prose);
  const ord = ORDINALS[circle] ?? `${circle}`;
  const phrase = everyPhrase(step, ord);
  const stepDice = `1d${base.size}`;
  if (upcast) {
    const cadenceRe = /for (?:each|every (?:two|three)) slots?(?: levels?)? above (?:the )?(\d+)(?:st|nd|rd|th)/i;
    const m = upcast.match(cadenceRe);
    if (m) {
      if (m[0] !== phrase) {
        changes.push({ where: "prose upcast", from: m[0], to: phrase });
        return `${main}${upcast.replace(cadenceRe, phrase)}`;
      }
      return prose;
    }
    changes.push({ where: "prose upcast", from: "(no cadence phrase found)", to: phrase });
    return `${main}${upcast.replace(/(\*+At Higher Circles\*+\.?)\s*/i, `$1 When cast using a slot above the ${ord}, the damage increases by ${stepDice} each slot above the ${ord}. `)}`;
  }
  const sentence = `*At Higher Circles.* When cast using a slot above the ${ord}, the damage increases by ${stepDice} each slot above the ${ord}.`;
  changes.push({ where: "prose upcast", from: "(no At Higher Circles)", to: sentence });
  return `${main.trimEnd()}\n\n${sentence}\n`;
}

const TERM_FIXES: Array<[RegExp, string]> = [
  [/spell slots? of (?:the )?(\d)(st|nd|rd|th) level/g, "slot of the $1$2 circle"],
  [/slots? of (?:the )?(\d)(st|nd|rd|th) level/g, "slot of the $1$2 circle"],
  [/for each slot level/g, "for each slot"],
  [/\bslot levels\b/g, "slots"],
  [/\bslot level\b/g, "slot"],
  [/using a slot of (?:the )?(\d)(st|nd|rd|th) level or higher/g, "using a slot of the $1$2 circle or higher"],
];

function fixProseTerms(prose: string, changes: AdjustChange[]): string {
  let out = prose;
  for (const [re, to] of TERM_FIXES) {
    const m = out.match(re);
    if (m) {
      changes.push({ where: "terms", from: m[0], to: m[0].replace(re, to) });
      out = out.replace(re, to);
    }
  }
  return out;
}

/**
 * Apply an adjustment to one `rpg spell` fence body (the text between the
 * opening and closing fences). Multi-variant fences (`=== theme:` sections)
 * are refused.
 */
export function adjustSpellFenceBody(body: string, spec: AdjustSpec): AdjustResult {
  if (/^===\s*(theme|downcast|variant)\s*:/im.test(body))
    return { ok: false, error: "the fence has === theme:/downcast: sections: adjust each section by hand" };
  const changes: AdjustChange[] = [];
  const { yaml: rawYaml, text: rawProse } = splitFenceBody(body);
  let yaml = rawYaml;
  let prose = rawProse ?? "";
  if (!rawProse && spec.dice.length)
    return { ok: false, error: "the fence carries no prose under its --- separator; dice swaps need the prose" };

  // Dice swaps: prose first, every occurrence resolved against the fence as read (an
  // occurrence number keeps pointing at the same literal however many swaps preceded it),
  // then the YAML head follows the first swap that is initial damage.
  const { main, upcast } = splitProseAtUpcast(prose);
  const edits: Array<{ at: number; from: string; to: string; yaml: boolean }> = [];
  for (const swap of spec.dice) {
    const re = new RegExp(`\\b${swap.from}\\b`, "g");
    const matches = [...main.matchAll(re)];
    if (!matches.length)
      return { ok: false, error: `the spell's text has no ${swap.from} (before its At Higher Circles part)` };
    if (matches.length > 1 && swap.occurrence === undefined) {
      const ctx = matches
        .map((m, i) => `  #${i + 1}: …${main.slice(Math.max(0, m.index! - 25), m.index! + 25)}…`.replace(/\n/g, " "))
        .join("\n");
      return {
        ok: false,
        error: `the spell's text mentions ${swap.from} ${matches.length} times; pick one with :N\n${ctx}`,
      };
    }
    const idx = (swap.occurrence ?? 1) - 1;
    const target = matches[idx];
    if (!target)
      return { ok: false, error: `${swap.from} has no occurrence #${idx + 1} (there are ${matches.length})` };
    edits.push({
      at: target.index!,
      from: swap.from,
      to: swap.to,
      yaml: swap.occurrence === undefined || swap.occurrence === 1,
    });
    changes.push({ where: "prose", from: swap.from, to: swap.to });
  }
  if (edits.length !== new Set(edits.map((e) => e.at)).size)
    return {
      ok: false,
      error: "two --dice swaps land on the same literal; occurrence numbers point at the text as read today",
    };
  const mainNext = edits
    .sort((a, b) => b.at - a.at)
    .reduce((text, e) => `${text.slice(0, e.at)}${e.to}${text.slice(e.at + e.from.length)}`, main);
  const yamlSwaps = edits.filter((e) => e.yaml);
  if (yamlSwaps.length > 1 && new Set(yamlSwaps.map((e) => e.from)).size !== yamlSwaps.length)
    return {
      ok: false,
      error:
        "several --dice swaps touch the initial damage literal: the roll.damage YAML cannot follow; swap it by hand",
    };
  for (const e of yamlSwaps) yaml = swapDiceInYaml(yaml, e.from, e.to, changes);
  prose = mainNext + upcast;

  if (spec.upcastStep !== undefined) {
    // Parse after the dice swaps: the ladder's base dice is the damage roll as it now stands.
    let yamlData: Record<string, unknown> = {};
    try {
      yamlData = (parse(yaml) ?? {}) as Record<string, unknown>;
    } catch {
      return { ok: false, error: "the fence's YAML head does not parse" };
    }
    const circle = circleNumber(yamlData.circle);
    if (circle === undefined) return { ok: false, error: "the fence YAML has no readable circle: for --upcast-step" };
    if (circle < 1 || circle > 9)
      return { ok: false, error: `circle ${circle} has no upcast ladder (cantrips and 10th+ level need none)` };
    const base = baseDamage(yamlData);
    if ("error" in base) return { ok: false, error: base.error };
    const nextYaml = rebuildUpcastYaml(yaml, circle, base, spec.upcastStep, changes);
    if (typeof nextYaml === "object") return { ok: false, error: nextYaml.error };
    yaml = nextYaml;
    prose = rewriteUpcastProse(prose, circle, base, spec.upcastStep, changes);
  }

  if (spec.fixTerms) prose = fixProseTerms(prose, changes);

  if (!changes.length) return { ok: false, error: "nothing matched: nothing to adjust" };
  return { ok: true, text: `${yaml.trimEnd()}\n---\n${prose.replace(/^\n+/, "")}`, changes };
}
