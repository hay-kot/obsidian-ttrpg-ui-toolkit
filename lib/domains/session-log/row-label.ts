/**
 * The label of a log working line (`+ In stock?: @[[note]]#stock-check d8= ->`).
 *
 * A label is any text: it runs up to the LAST `: ` before the roll, where the roll is
 * the line's first die (`d8=`, `2d6=`, `4dF`) or a table it names (`@[[…]]`, `@pick(…)`).
 * So `In stock?`, `Adjective · Attribute · Noun` and `Shopping: bargain` are labels
 * whole. A line with no roll keeps the older reading: the label ends at its first `: `.
 */

/** Where the roll starts: a die, a named table or a second roll. */
const ROLL_START = /@\[\[|@pick\(|(?<![\p{L}\p{N}_])\d*d(?:\d+|%|F)(?![\p{L}_])/u;

export interface RowLabel {
  /** The label as written, with the line's leading space left off; undefined when the line has none. */
  label?: string;
  /** What follows the label's `: ` (the whole line, less its leading space, when there is no label). */
  content: string;
}

/** The label before a line's roll, or undefined when the line rolls nothing or names no label for it. */
export function labelBeforeRoll(line: string): Required<RowLabel> | undefined {
  const text = line.replace(/^\s+/, "");
  const roll = text.search(ROLL_START);
  if (roll <= 0) return undefined;
  const sep = text.slice(0, roll).lastIndexOf(": ");
  const label = sep > 0 ? text.slice(0, sep).trim() : "";
  return label ? { label, content: text.slice(sep + 2).trim() } : undefined;
}

/** Split a working line into its label and what it rolls. */
export function splitRowLabel(line: string): RowLabel {
  const text = line.replace(/^\s+/, "");
  const before = labelBeforeRoll(text);
  if (before) return before;
  if (text.search(ROLL_START) < 0) {
    const m = text.match(/^([^:]+):\s([\s\S]*)$/);
    if (m && m[1].trim()) return { label: m[1].trim(), content: m[2].trim() };
  }
  return { content: text.trim() };
}
