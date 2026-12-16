/**
 * Inline choice token — `[opt1/opt2/opt3 - selected]`.
 *
 * A small in-log control: options separated by `/`, then ` - `, then the current
 * selection (empty until picked). Rendered as a dropdown in the Log sidebar /
 * feature example (see formula.tsx → ChoiceSelect). Used for a GM follow-up like
 * `-> Altered Scene [The Next Expectation/A Tweak/Fate Question - ]`.
 *
 * The ` - ` (space-dash-space) separator distinguishes it from lonelog tags
 * (`[CF:5]`, `[N:Name|tags]`) and wikilinks (`[[Foo]]`), which never use it.
 */

export interface ChoiceToken {
  options: string[];
  selected: string;
  /** The full matched token text, e.g. `[a/b/c - b]`. */
  raw: string;
}

const CHOICE_RE = /\[([^\][]+?)\s+-\s+([^\][]*?)\]/;

/**
 * Word picker — `{opt1/opt2/opt3 - selected}`: the options as words to pick one of in place, not a
 * dropdown, and nothing else follows from the pick; it only records which was taken. The selection is
 * empty until picked. Like the choice token it needs ` - `, which a `{{placeholder}}` never has.
 */
export interface PickerToken {
  options: string[];
  selected: string;
  /** The full matched token text, e.g. `{a/b/c - b}`. */
  raw: string;
}

const PICKER_RE = /\{([^{}]+?)\s+-\s+([^{}]*?)\}/;

/** A result's text around its word picker, if it has one. */
export function splitResultPicker(result: string): { before: string; after: string; picker: PickerToken | null } {
  const m = result.match(PICKER_RE);
  if (!m) return { before: result, after: "", picker: null };
  const options = m[1]
    .split("/")
    .map((s) => s.trim())
    .filter(Boolean);
  if (options.length === 0) return { before: result, after: "", picker: null };
  return {
    before: result.slice(0, m.index).trim(),
    after: result.slice((m.index ?? 0) + m[0].length).trim(),
    picker: { options, selected: m[2].trim(), raw: m[0] },
  };
}

/** A result text with its word picker (re)built around `selected`. */
export function buildResultPicker(before: string, options: string[], selected: string, after = ""): string {
  return [before, `{${options.join("/")} - ${selected}}`, after].filter(Boolean).join(" ");
}

/** The picker `options` as a token with nothing picked: `{a/b - }`. */
export const pickerToken = (options: string[]): string => `{${options.join("/")} - }`;

/**
 * A freshly worked-out result, keeping the pick made in the result it replaces when it offers the
 * same words (a roll read again does not undo the choice).
 */
export function keepPicked(next: string, previous: string): string {
  const now = splitResultPicker(next);
  const was = splitResultPicker(previous);
  if (!now.picker || !was.picker || !was.picker.selected) return next;
  if (now.picker.options.join("/") !== was.picker.options.join("/")) return next;
  return buildResultPicker(now.before, now.picker.options, was.picker.selected, now.after);
}

/**
 * Like `keepPicked`, for a dropdown choice (`Altered Scene [a/b - b]`): a roll read again that comes
 * to the same result with the same options keeps the pick already made on it.
 */
export function keepChoice(next: string, previous: string): string {
  const now = splitResultChoice(next);
  const was = splitResultChoice(previous);
  if (!now.choice || !was.choice || !was.choice.selected || now.choice.selected) return next;
  if (now.choice.options.join("/") !== was.choice.options.join("/")) return next;
  if (now.before !== was.before) return next;
  return buildResultChoice(now.before, now.choice.options, was.choice.selected);
}

/** Joins a pick to the pick it was made under (`Anglish › Masculine name`), so the same option
 *  name under two parents (every style has a `Masculine name`) means two different things. */
export const NESTED_SEP = " › ";

/** Which line holds the dropdown being picked: its text, and which of the identical lines it is. */
export interface ChoiceAt {
  source: string;
  nth: number;
}

/**
 * Split a result string into a leading text part and an optional trailing choice
 * token. `"Altered Scene [a/b/c - ]"` → `{ before: "Altered Scene", choice }`.
 */
export function splitResultChoice(result: string): { before: string; choice: ChoiceToken | null } {
  const m = result.match(CHOICE_RE);
  if (!m) return { before: result, choice: null };
  const options = m[1]
    .split("/")
    .map((s) => s.trim())
    .filter(Boolean);
  if (options.length === 0) return { before: result, choice: null };
  return {
    before: result.slice(0, m.index).trim(),
    choice: { options, selected: m[2].trim(), raw: m[0] },
  };
}

/** Rebuild a result string from its leading text + a (re)selected choice token. */
export function buildResultChoice(before: string, options: string[], selected: string): string {
  const token = `[${options.join("/")} - ${selected}]`;
  return before ? `${before} ${token}` : token;
}

/**
 * Apply a dropdown pick to a lonelog excerpt: set the choice token's selection
 * on the line that holds it, and insert the option's generated line(s) right
 * after as `+ ` CHILDREN of the picking line. Returns the input unchanged when
 * there's no choice token. Selecting the empty option clears the pick (and its
 * children).
 *
 * The `+ ` prefix marks each inserted line as "spawned by the line above", which
 * is also how a re-pick cleans up: every contiguous `+ ` child below the choice
 * is dropped before the new option's lines go in. That's structural, so it works
 * even after the reader has rolled values into those children (an exact-text
 * match would miss them and the stale lines would pile up).
 */
export function applyChoicePick(
  lonelog: string,
  selected: string,
  followLines: Record<string, string>,
  at?: ChoiceAt
): string {
  const lines = lonelog.split("\n");
  // The line the dropdown sits on, when the caller knows it: a log can hold several
  // generators, and a pick must rewrite its own, not the first one.
  const own = at ? lines.flatMap((l, i) => (l.trim() === at.source.trim() && CHOICE_RE.test(l) ? [i] : [])) : [];
  const idx = own[at?.nth ?? 0] ?? lines.findIndex((l) => CHOICE_RE.test(l));
  if (idx < 0) return lonelog;
  const line = lines[idx];
  const m = line.match(CHOICE_RE);
  if (!m || m.index == null) return lonelog;
  const options = m[1]
    .split("/")
    .map((s) => s.trim())
    .filter(Boolean);
  const indent = line.match(/^\s*/)?.[0] ?? "";
  const out = [...lines];

  // Drop the previous pick's children — every contiguous `+ ` line below.
  while (out[idx + 1] != null && /^\s*\+\s/.test(out[idx + 1])) out.splice(idx + 1, 1);

  out[idx] = line.slice(0, m.index) + `[${options.join("/")} - ${selected}]` + line.slice(m.index + m[0].length);

  // A dropdown that sits under another pick (a kind of name under its style) is looked up
  // under that pick first.
  const parent = /^\s*\+\s/.test(line)
    ? lines
        .slice(0, idx)
        .reverse()
        .map((l) => l.match(CHOICE_RE))
        .find(Boolean)
    : null;
  const generated =
    (parent ? followLines[`${parent[2].trim()}${NESTED_SEP}${selected}`] : undefined) ?? followLines[selected];
  if (generated) {
    // Each physical line of a (possibly multi-line) generated block becomes a
    // child, so a word-pair step's two lines both attach to the pick.
    out.splice(idx + 1, 0, ...generated.split("\n").map((l) => `${indent}+ ${l}`));
  }
  return out.join("\n");
}

/**
 * A list of options may name groups: an entry `## Formulas` starts a group (it is a heading in the
 * dropdown, never a pick); the options before the first heading stand on their own.
 */
export function groupOptions(options: string[]): Array<{ label: string | null; options: string[] }> {
  const groups: Array<{ label: string | null; options: string[] }> = [];
  for (const o of options) {
    const head = o.match(/^##\s+(.+)$/);
    if (head) groups.push({ label: head[1].replace(/\s*[ᴰᴷº]+$/u, "").trim(), options: [] });
    else if (groups.length === 0) groups.push({ label: null, options: [o] });
    else groups[groups.length - 1].options.push(o);
  }
  return groups.filter((g) => g.options.length > 0);
}
