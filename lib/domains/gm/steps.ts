/**
 * GM step blocks — cross-file follow-up choices imported into a `gen:` line.
 *
 * An entry feature's `interpret` result can be a branch reference: a wikilink
 * (`@[[Altered Scene]]` / `[[Altered Scene#blockid|Label]]`) pointing at a STEP
 * block — a `feature.gm` carrying `steps:`. When that branch comes up, the UI
 * imports the step block's choices as a dropdown on the `gen:` line; picking one
 * appends a flat `  <choice>: <calc>` line under the generator (one indent level,
 * never a nested block).
 *
 * These helpers are pure (no Obsidian / vault). The render layer resolves the
 * branch ref to an actual step `GMFeature` (cross-file) and hands it in.
 */

import { pickerToken } from "../session-log/choice";
import { rolledValue } from "../session-log/formula";
import type { GMFeature, GMStep } from "../features/types";
import type { TableDef } from "../tables/types";

export interface BranchRef {
  /** Display label shown on the branching line (e.g. "Altered Scene"). */
  label: string;
  /** Linked file — the wikilink target, no extension. */
  target: string;
  /** Optional specific block id within the file (`@[[file]]#blockid`). */
  block?: string;
}

/**
 * Parse an `interpret` result / `table` ref that is a branch reference — a
 * `@[[file]]`, `[[file]]`, `[[file#blockid]]`, `@[[file]]#blockid`, or
 * `[[file|Label]]` (in any combination). The block id may sit inside the
 * brackets (`#blockid` before `]]`) or trail them (`]]#blockid`). Returns null
 * for a plain-text result (e.g. `"Expected Scene"` with no link).
 */
export function parseBranchRef(result: string): BranchRef | null {
  const m = result.trim().match(/^@?\[\[([^\]]+)\]\](?:#([\w./-]+))?$/);
  if (!m) return null;
  const inner = m[1].trim();
  const outerBlock = m[2]?.trim() || undefined;
  const pipe = inner.indexOf("|");
  const explicitLabel = pipe >= 0 ? inner.slice(pipe + 1).trim() : "";
  const beforePipe = pipe >= 0 ? inner.slice(0, pipe) : inner;
  const hash = beforePipe.indexOf("#");
  const innerBlock = hash >= 0 ? beforePipe.slice(hash + 1).trim() || undefined : undefined;
  const target = (hash >= 0 ? beforePipe.slice(0, hash) : beforePipe).trim();
  const label = explicitLabel || (target.split("/").pop() ?? target).trim();
  if (!target) return null;
  return { label, target, block: outerBlock ?? innerBlock };
}

/** The choice labels a step block offers (in declared order; skips `use:` splices). */
export function stepLabels(step: GMFeature): string[] {
  return (step.steps ?? []).map((s) => s.choice).filter((c): c is string => !!c);
}

/** The `calc` expression for a given choice on a step block, or undefined. */
export function stepCalc(step: GMFeature, choice: string): string | undefined {
  return (step.steps ?? []).find((s) => s.choice === choice)?.calc;
}

/** The `@[[link]]`s referenced by `use:` steps in a step list (to load + splice). */
export function stepUseLinks(steps: GMStep[]): string[] {
  return steps.filter((s) => s.use).map((s) => s.use as string);
}

/**
 * Replace each `use: @[[link]]` step with the imported block's steps (from
 * `resolved`, keyed by the raw use link), flattening the list. Unresolved
 * `use:` steps drop out. Pure — the render layer loads the targets (cross-file)
 * and hands in the resolved map. Runs at load time so downstream sees flat steps.
 */
export function spliceStepUses(steps: GMStep[], resolved: Record<string, GMStep[]>): GMStep[] {
  return steps.flatMap((s) => (s.use ? (resolved[s.use] ?? []) : [s]));
}

/**
 * Pick the step block from a page's loaded features, honoring an optional
 * `block` id (matched against the feature `name`). With no id, the single
 * `steps`-bearing feature is returned; null when ambiguous or absent.
 */
export function selectStepBlock(features: GMFeature[], block?: string): GMFeature | null {
  const stepBlocks = features.filter((f) => Array.isArray(f.steps) && f.steps.length > 0);
  if (block) return stepBlocks.find((f) => f.name === block) ?? null;
  return stepBlocks.length === 1 ? stepBlocks[0] : null;
}

/**
 * Append a picked step as a flat labeled calc line under the named `gen:` line.
 * The new `  <choice>: <calc>` goes after the generator's existing indented
 * block (so successive picks accumulate in order), at one indent level — never
 * nested. An empty `calc` records nothing (returns the log unchanged); the
 * caller marks the pick on the branch line separately.
 */
export function appendStepLine(log: string, genName: string, choice: string, calc: string): string {
  if (calc.trim() === "") return log;
  const lines = log.split("\n");
  const genIdx = lines.findIndex((l) => l.trim() === `gen: ${genName}`);
  if (genIdx < 0) return log;
  let insertAt = genIdx + 1;
  while (insertAt < lines.length && /^\s+\S/.test(lines[insertAt])) insertAt++;
  lines.splice(insertAt, 0, `  ${choice}: ${calc.trim()}`);
  return lines.join("\n");
}

/** Does a table's roll-key cell (`"3"`, `"7-10"`, `"21+"`) cover value `n`? */
function rangeMatches(key: string, n: number): boolean {
  const k = key.trim();
  let m = k.match(/^(\d+)\s*[-–]\s*(\d+)$/);
  if (m) {
    // A d100's last row is `99-00`: 00 stands for 100.
    const hi = /^0+$/.test(m[2]) ? 10 ** m[2].length : +m[2];
    return n >= +m[1] && n <= hi;
  }
  m = k.match(/^(\d+)\s*\+$/);
  if (m) return n >= +m[1];
  m = k.match(/^(\d+)$/);
  if (m) return n === +m[1];
  return false;
}

/**
 * What a rolled row says. One value column: its text. Several (a name table's Start and
 * Ending, a Part 1 and Part 2): every filled one, `Start: Hod · Ending: dare`, each named
 * by its column, or just the values when the columns are numbered alternatives (`1`, `2`).
 */
function rowResult(table: TableDef, row: TableDef["rows"][number]): string {
  const values = row.cells
    .slice(1)
    .map((c, i) => ({ label: (table.columnLabels?.[i + 1] ?? "").trim(), text: c.value.trim() }));
  const filled = values.filter((v) => v.text);
  if (filled.length <= 1 || values.length <= 1) return (values[0]?.text ?? "") || filled[0]?.text || "";
  // Numbered columns (`1`, `2`), or one kind of column told apart by a number or letter (`Start 1`,
  // `Start 2`; `Part 1a`, `Part 1b`), are alternatives: the values alone, with a slash between.
  const kind = (l: string) => l.replace(/\s*(\d+[a-z]?|[a-z])$/i, "");
  const numbered = values.every((v) => /^\d*$/.test(v.label)) || new Set(values.map((v) => kind(v.label))).size === 1;
  return numbered
    ? pickerToken(filled.map((v) => v.text))
    : filled.map((v) => (v.label ? `${v.label}: ${v.text}` : v.text)).join(" · ");
}

/**
 * What a name table's rolled rows leave to choose, written `@pick(Start=1,2,3+End=4,5)`: the value
 * columns of each part, numbered from the first, one part per `+`. Every part is rolled on its own
 * (`Roll independently for any Start and any Ending`), and one of its columns is taken from its row,
 * so a part with several columns offers several values. A name is one value of every part, joined.
 * A single part (`1,2`) is a plain choice among alternative names. Quoted words (`"The "+Item=1`) are
 * fixed text put in front of (or after) the part's values.
 */
export const PICK_TOKEN = /@pick\(([^)\n]*)\)/;

/** From this many names on, a die picks one; fewer are shown whole, for the reader to take. */
export const PICK_ROLL_FROM = 5;

export interface PickPart {
  /** What the part is (`Start`), when the spec names it. */
  name?: string;
  /** Its 1-based value columns. */
  cols: number[];
  /** Which of the step's tables the part is rolled on (1-based), when not the one the spec is on:
   *  `End=2:1,2` takes the columns of the second table. */
  table?: number;
  /** The die its row is rolled with, when the table's own is wrong for the column (`River=2:4@10`). */
  die?: number;
  /** The name may go without it (`Ending?=…`): one more name for each of the others, as it is. */
  optional?: boolean;
  /** Words, not syllables: a space goes before it (`Part 1=1,2& Part 2=3`, parts joined by `&`). */
  spaced?: boolean;
  /** Quoted words written before it in the spec (`"The "+Item=1`), put in front of each value. */
  prefix?: string;
  /** Quoted words after the last part (`Item=1+" Inn"`), put after each value. */
  suffix?: string;
}

export function parsePickSpec(spec: string): PickPart[] {
  // Quoted pieces are fixed words (`"The "`); they may hold a `+` or `&`.
  const pieces = spec.match(/"[^"\n]*"|[+&]|[^+&"]+/g) ?? [];
  const parts: PickPart[] = [];
  let before = "";
  let glue = "";
  for (const piece of pieces) {
    if (piece === "+" || piece === "&") {
      glue = piece;
      continue;
    }
    if (piece.startsWith('"')) {
      const text = piece.slice(1, -1);
      if (parts.length > 0 && glue === "")
        parts[parts.length - 1].suffix = (parts[parts.length - 1].suffix ?? "") + text;
      else before += text;
      continue;
    }
    const eq = piece.indexOf("=");
    const [rawName, rest] = eq >= 0 ? [piece.slice(0, eq), piece.slice(eq + 1)] : ["", piece];
    const dieAt = rest.match(/^(.*)@(\d+)\s*$/);
    const at = (dieAt ? dieAt[1] : rest).match(/^\s*(\d+):(.*)$/);
    const optional = rawName.trim().endsWith("?");
    const name = rawName.trim().replace(/\?$/, "").trim();
    const part: PickPart = {
      ...(name ? { name } : {}),
      cols: (at ? at[2] : dieAt ? dieAt[1] : rest)
        .split(",")
        .map((n) => parseInt(n.trim(), 10))
        .filter((n) => n > 0),
      ...(at ? { table: parseInt(at[1], 10) } : {}),
      ...(dieAt ? { die: parseInt(dieAt[2], 10) } : {}),
      ...(optional ? { optional: true } : {}),
      ...(glue === "&" ? { spaced: true } : {}),
      ...(before ? { prefix: before } : {}),
    };
    glue = "";
    before = "";
    if (part.cols.length > 0) parts.push(part);
  }
  if (before && parts.length > 0) parts[parts.length - 1].suffix = (parts[parts.length - 1].suffix ?? "") + before;
  return parts;
}

/** How many names the spec can make, whatever the rows fill. */
export function pickSides(spec: string): number {
  return parsePickSpec(spec).reduce((n, p) => n * (p.cols.length + (p.optional ? 1 : 0)), 1);
}

/** The row of `table` that roll `n` lands on. */
export function rowAt(table: TableDef, n: number): TableDef["rows"][number] | undefined {
  return table.rows.find((r) => rangeMatches(r.cells[0]?.value ?? "", n));
}

/** The filled values of one part of the spec in a row. */
const partValues = (row: TableDef["rows"][number] | undefined, part: PickPart): string[] =>
  part.cols.map((i) => (row?.cells[i]?.value ?? "").trim()).filter((v) => v);

/** What one part's row offers, at a glance: `Anca / Esu / Verbi`. */
export function partText(table: TableDef, n: number, spec: string, part: number): string | undefined {
  const p = parsePickSpec(spec)[part];
  return p ? partValues(rowAt(table, n), p).join(" / ") || undefined : undefined;
}

/**
 * The names the parts' rolled rows make: every value of the first part joined to every value of the
 * next. `rolls` is the die each part's row was rolled with, in order, and `tables` the table each part
 * was rolled on (one table when they share it). Undefined until every part has a row.
 */
export function pickNames(tables: TableDef | TableDef[], rolls: number[], spec: string): string[] | undefined {
  const parts = parsePickSpec(spec);
  if (parts.length === 0 || rolls.length < parts.length) return undefined;
  const sets = parts.map((p, i) => {
    const table = Array.isArray(tables) ? tables[i] : tables;
    const values = table ? partValues(rowAt(table, rolls[i]), p) : [];
    const worded = values.map((v) => `${p.prefix ?? ""}${v}${p.suffix ?? ""}`);
    return p.optional ? [...worded, ""] : worded;
  });
  if (sets.some((s) => s.length === 0)) return undefined;
  return sets
    .reduce<
      string[]
    >((acc, s, k) => acc.flatMap((a) => s.map((v) => (k > 0 && parts[k].spaced && v && !a.endsWith("-") ? `${a} ${v}` : `${a}${v}`))), [""])
    .filter((name) => name);
}

/**
 * What the second roll `pick` takes from those names, wrapping when the rows offer fewer than the
 * die has faces. Without a die (`pick` undefined), every name: the one name there is, or the few to
 * choose from.
 */
export function pickResult(
  tables: TableDef | TableDef[],
  rolls: number[],
  spec: string,
  pick?: number
): string | undefined {
  const names = pickNames(tables, rolls, spec);
  if (!names || names.length === 0) return undefined;
  if (pick == null) return names.length > 1 ? pickerToken(names) : names[0];
  return names[(((pick - 1) % names.length) + names.length) % names.length];
}

/**
 * A row read as alternative names by the one part a step's `choose` spec gives it (`1,2,3`): the
 * words alone, to pick from, however the columns are named (a base name and its dialects).
 */
function alternativesOf(row: TableDef["rows"][number], spec: string): string | undefined {
  const part = parsePickSpec(spec)[0];
  const values = part ? partValues(row, part).map((v) => `${part.prefix ?? ""}${v}${part.suffix ?? ""}`) : [];
  return values.length > 1 ? pickerToken(values) : (values[0] ?? undefined);
}

/**
 * A spec that only offers a row's alternative names: one part, no words around it, fewer names than
 * a die is rolled for. One with words (`"the "+Surname=1`) is put together on a name row instead.
 */
export function isPlainAlternatives(spec: string): boolean {
  const parts = parsePickSpec(spec);
  return parts.length === 1 && !parts[0].prefix && !parts[0].suffix && pickSides(spec) < PICK_ROLL_FROM;
}

/**
 * The tables a step offers only alternatives from, by ref: a single-part spec with fewer names than
 * a die is rolled for (more get a Pick one row). Their rows read as the words to pick from.
 */
export function alternativesByRef(steps: GMStep[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const s of flattenSteps(steps)) {
    s.tables?.forEach((ref, at) => {
      const spec = s.choose?.[at]?.trim();
      if (spec && isPlainAlternatives(spec)) out[ref] = spec;
    });
  }
  return out;
}

/** Index of the first row in `table` whose key cell covers `n`, or `-1`. */
export function matchTableRowIndex(table: TableDef, n: number): number {
  return table.rows.findIndex((row) => rangeMatches(row.cells[0]?.value ?? "", n));
}

/** First integer roll value that lands on `row` (for `@unique` step-over onto an undrawn row). */
export function rowFirstRollValue(row: TableDef["rows"][number]): number | null {
  const k = (row.cells[0]?.value ?? "").trim();
  const m = k.match(/^(\d+)/);
  if (!m) return null;
  return /^0+$/.test(m[1]) ? 10 ** m[1].length : +m[1];
}

/**
 * Auto-fill a table-backed calc's result from the rolled die. Given a calc like
 * `"@[[Scene Adjustment]] d10=2 ->"` and the linked `TableDef`, looks up the row
 * whose first column covers the rolled value and writes the second column after
 * the arrow (`"… -> Add a Character"`). Returns the calc unchanged when the die
 * isn't rolled, no row matches, or the line already carries a result. The filled
 * value stays editable (it's plain text in the line).
 */
export function resolveTableRoll(calc: string, table: TableDef, alternatives?: string): string {
  const arrow = calc.match(/->\s*(\S.*)?$/);
  if (arrow && arrow[1]) return calc; // already has a result after `->`
  const n = rolledValue(calc);
  if (n == null) return calc;
  for (const row of table.rows) {
    const key = row.cells[0]?.value ?? "";
    if (rangeMatches(key, n)) {
      const result = alternatives
        ? (alternativesOf(row, alternatives) ?? rowResult(table, row))
        : rowResult(table, row);
      if (!result) return calc;
      return calc.replace(/->\s*$/, `-> ${result}`);
    }
  }
  return calc;
}

/**
 * Choose `pick` of `tables` at random (for a word-pair step's `pick` field, e.g.
 * 2 of the 3 Elements tables). When `pick` is null/undefined or ≥ the list
 * length, the list is returned unchanged (a full pair). Uses a partial
 * Fisher–Yates shuffle; `rng` is injectable so the selection is deterministic in
 * tests (`Math.random` by default — allowed in plugin runtime).
 */
export function chooseTables(tables: string[], pick?: number, rng: () => number = Math.random): string[] {
  if (pick == null || pick >= tables.length) return [...tables];
  const arr = [...tables];
  for (let i = 0; i < pick; i++) {
    const j = i + Math.floor(rng() * (arr.length - i));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr.slice(0, pick);
}

/** Every step in a list, with the steps a nested dropdown (`then`) holds, at any depth. */
export function flattenSteps(steps: GMStep[]): GMStep[] {
  return steps.flatMap((s) => [s, ...flattenSteps(s.then ?? [])]);
}
