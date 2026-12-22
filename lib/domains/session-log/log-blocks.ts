/**
 * Log blocks: a session log cut into the blocks the prose view groups (an
 * action with its rolls and outcomes, an oracle question with its answer, a
 * line of dialogue, a scene's opening…), each with a short id a reader can
 * name back: `b12` for the block, `b12.3` for its third line. The ids are for
 * the log as it was read: a change that adds or removes blocks above one moves
 * the numbers after it, so list again after such a change.
 *
 * Pure: a log body in, blocks and their prose out, and edits that give the
 * body back changed. Where the body sits in a note is the caller's business.
 */

import { parseLonelogLines } from "lib/domains/lonelog/parser";
import { groupIntoProse, type ProseSegment } from "./prose-grouper";
import { passagesOf, refusal, splitTail, type Passage } from "./reword";

export interface LogBlock {
  /** `b<n>`: n is the block's first entry in the log, as the prose view numbers it. */
  id: string;
  /** The prose view's segment type (`action-group`, `dialogue`, `oracle`, `scene`…). */
  kind: ProseSegment["type"];
  /** The scene it is in (`S18 The Crypt Door`). */
  scene?: string;
  /** Its first line in the body, 0-based. */
  start: number;
  /** Its lines, as written (blank lines at its end left out). */
  lines: string[];
  /** The passages among its lines (story words that can be reworded). */
  passages: Passage[];
}

/** The blocks of a log body, in order. */
export function logBlocksOf(body: string): LogBlock[] {
  const all = body.split("\n");
  const { entries, lineOf } = parseLonelogLines(body);
  const segments = groupIntoProse(entries);
  const passages = passagesOf(body);
  const blocks: LogBlock[] = [];
  let scene: string | undefined;
  segments.forEach((seg, k) => {
    const start = lineOf[seg.sourceIndex] ?? all.length;
    const next = segments[k + 1];
    let end = next ? (lineOf[next.sourceIndex] ?? all.length) : all.length;
    while (end > start && !all[end - 1].trim()) end--;
    const head = sceneOf(all.slice(start, end));
    if (head) scene = head;
    blocks.push({
      id: `b${seg.sourceIndex}`,
      kind: seg.type,
      ...(scene ? { scene } : {}),
      start,
      lines: all.slice(start, end),
      passages: passages.filter((p) => p.line >= start && p.line < end),
    });
  });
  return blocks;
}

const SCENE_HEAD = /^(?:=>\s*)?((?:T\d+-)?S\d+[a-z]?(?:\.\d+)?)\s+(.+)$/;

/** The scene a block opens, from a line of it that is a scene head (`S18 …` or `=> S18 …`). */
function sceneOf(lines: string[]): string | undefined {
  for (const l of lines) {
    const m = l.trim().match(SCENE_HEAD);
    if (m) return `${m[1]} ${splitTail(m[2]).words}`.trim();
  }
  return undefined;
}

/** A `b12` or `b12.3` id, read. */
export function parseBlockId(id: string): { block: string; line?: number } {
  const m = id.trim().match(/^(b\d+)(?:\.(\d+))?$/i);
  if (!m) throw new Error(`"${id}" is not a block id: write b12 for a block, b12.3 for its third line.`);
  return { block: m[1].toLowerCase(), ...(m[2] ? { line: Number(m[2]) } : {}) };
}

export function findBlock(blocks: LogBlock[], id: string): { block: LogBlock; line?: number } {
  const { block: bid, line } = parseBlockId(id);
  const block = blocks.find((b) => b.id === bid);
  if (!block) throw new Error(`No block ${bid} in this log (list them with rpg log blocks).`);
  if (line !== undefined && (line < 1 || line > block.lines.length))
    throw new Error(
      `${bid} has ${block.lines.length} line${block.lines.length === 1 ? "" : "s"}; there is no ${bid}.${line}.`
    );
  return { block, ...(line !== undefined ? { line } : {}) };
}

/** Wikilinks as their shown words: `[[Kowyn's Bag|the bag]]` → `the bag`. */
const plain = (text: string) =>
  text.replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (_, target: string, alias?: string) =>
    (alias ?? target.split("#").pop() ?? target).trim()
  );

/** A block as the prose view tells it: scene heads, narration, and who says what. Empty when it is all machinery. */
export function blockProse(block: LogBlock): string[] {
  const out: string[] = [];
  const byLine = new Map(block.passages.map((p) => [p.line, p]));
  block.lines.forEach((raw, k) => {
    const p = byLine.get(block.start + k);
    if (p) {
      const words = plain(p.text).trim();
      out.push(p.kind === "dialogue" ? `${p.speaker ?? "?"}: “${words}”` : words);
      return;
    }
    const head = raw.trim().match(SCENE_HEAD);
    if (head) out.push(`## ${head[1]} ${plain(splitTail(head[2]).words)}`.trim());
  });
  return out;
}

/** The first line of a block, shortened: how a block with no prose is named in a list. */
export function blockGist(block: LogBlock, width = 100): string {
  const first = (block.lines.find((l) => l.trim()) ?? "").trim();
  return first.length > width ? `${first.slice(0, width - 1)}…` : first;
}

// ---------------------------------------------------------------------------
// Edits
// ---------------------------------------------------------------------------

export type BlockEdit =
  /** The line (or, for a block id, every line) replaced by these lines. */
  | { kind: "text"; lines: string[] }
  /** Only a passage's words: what frames them (`=> `, `N(Harold): `, its tags) stays. */
  | { kind: "words"; text: string }
  /** One piece of text, found once in the line or block, swapped. */
  | { kind: "replace"; from: string; to: string }
  /** A tag set on the line (the block's last line, for a block id): one of the same key replaced, else added. */
  | { kind: "tag"; tag: string }
  /** Tags of this key taken off the line (or every line of the block). */
  | { kind: "untag"; key: string }
  | { kind: "delete" }
  /** Lines put after the line (or the block). */
  | { kind: "after"; lines: string[] }
  | { kind: "before"; lines: string[] };

/** A line that holds dice: a roll, an oracle, a table, a generator, or `2d6=7` written out. */
export function holdsDice(line: string): boolean {
  const t = line.trim();
  return /^(d(\([^)]*\))?:|o:|tbl:|gen:)/.test(t) || /\b\d*d\d+[a-z\d+-]*=\s*\[?\d/i.test(t);
}

const tagKey = (inner: string) => inner.split(/[:|]/)[0].trim().toLowerCase();

/** The `[…]` tags at a line's end (not wikilinks), with where each sits. */
function tailTags(line: string): Array<{ from: number; to: number; inner: string }> {
  const { words, tail } = splitTail(line);
  const out: Array<{ from: number; to: number; inner: string }> = [];
  const base = words.length;
  for (const m of tail.matchAll(/\[(?!\[)((?:[^[\]]|\[\[[^\]]*\]\])*)\]/g))
    out.push({ from: base + m.index!, to: base + m.index! + m[0].length, inner: m[1] });
  return out;
}

function setTag(line: string, tag: string): string {
  const inner = tag.trim().replace(/^\[|\]$/g, "");
  if (!inner) throw new Error('Give the tag, e.g. --tag "Time: +10m".');
  const key = tagKey(inner);
  const same = tailTags(line).filter((t) => /[:|]/.test(t.inner) && tagKey(t.inner) === key);
  if (same.length === 0) return `${line.replace(/\s+$/, "")} [${inner}]`;
  let out = line;
  for (const t of [...same].reverse())
    out = out.slice(0, t.from) + (t === same[0] ? `[${inner}]` : "") + out.slice(t.to);
  return out.replace(/\s{2,}/g, " ").replace(/\s+$/, "");
}

function dropTag(line: string, key: string): string {
  const k = key
    .trim()
    .replace(/^\[|\]$/g, "")
    .toLowerCase();
  let out = line;
  for (const t of tailTags(line).reverse()) {
    const inner = t.inner.trim().toLowerCase();
    if (inner === k || tagKey(t.inner) === k || (inner.startsWith(k) && /[\s+\-/:|]/.test(inner[k.length] ?? "")))
      out = out.slice(0, t.from) + out.slice(t.to);
  }
  return out.replace(/[ \t]{2,}/g, " ").replace(/\s+$/, "");
}

export interface EditResult {
  body: string;
  /** The block's lines after the edit (empty when it was deleted). */
  lines: string[];
  /** What changed, said plainly. */
  said: string;
  /** Where lines were put in (`after`, `before`): their first line in the body, and how many. */
  inserted?: { at: number; count: number };
}

/**
 * The body with one edit made to a block (or one line of it). Refuses, with a
 * reason, what would change a line that holds dice, or write one, unless
 * `dice` is set (dice the player rolled at the table).
 */
export function editBlock(body: string, id: string, edit: BlockEdit, opts: { dice?: boolean } = {}): EditResult {
  const all = body.split("\n");
  const { block, line } = findBlock(logBlocksOf(body), id);
  const lo = line !== undefined ? block.start + line - 1 : block.start;
  const hi = line !== undefined ? lo + 1 : block.start + block.lines.length;
  const target = all.slice(lo, hi);
  const where = line !== undefined ? `${block.id}.${line}` : block.id;
  let next: string[];
  let said: string;
  let insertAt: number | undefined;

  switch (edit.kind) {
    case "text":
      next = edit.lines;
      said = `${where} rewritten`;
      break;
    case "words": {
      const ps = block.passages.filter((p) => p.line >= lo && p.line < hi);
      if (ps.length !== 1)
        throw new Error(
          ps.length === 0
            ? `${where} holds no prose to reword.`
            : `${where} holds ${ps.length} passages: name one line (${ps.map((p) => `${block.id}.${p.line - block.start + 1}`).join(", ")}).`
        );
      const p = ps[0];
      const why = refusal(p, edit.text);
      if (why && why !== "far longer than the original") throw new Error(`Not written: ${why}.`);
      next = target.map((l, k) => (lo + k === p.line ? `${p.lead}${edit.text.trim()}${p.tail}` : l));
      said = `${block.id}.${p.line - block.start + 1}: words changed`;
      break;
    }
    case "replace": {
      const joined = target.join("\n");
      const count = edit.from ? joined.split(edit.from).length - 1 : 0;
      if (count !== 1)
        throw new Error(
          count === 0
            ? `"${edit.from}" is not in ${where}.`
            : `"${edit.from}" is in ${where} ${count} times: give more of the text, or name the line.`
        );
      next = joined.replace(edit.from, () => edit.to).split("\n");
      said = `${where}: "${edit.from}" → "${edit.to}"`;
      break;
    }
    case "tag": {
      const k = line !== undefined ? 0 : target.length - 1;
      next = target.map((l, i) => (i === k ? setTag(l, edit.tag) : l));
      said = `${line !== undefined ? where : `${block.id}.${target.length}`}: [${edit.tag.replace(/^\[|\]$/g, "")}]`;
      break;
    }
    case "untag":
      next = target.map((l) => (holdsDice(l) ? l : dropTag(l, edit.key)));
      if (next.every((l, i) => l === target[i])) throw new Error(`No [${edit.key}…] tag in ${where}.`);
      next = next.filter((l, i) => l.trim() || !target[i].trim());
      said = `${where}: [${edit.key}…] taken off`;
      break;
    case "delete":
      next = [];
      said = `${where} deleted`;
      break;
    case "after":
    case "before":
      next = target;
      insertAt = edit.kind === "after" ? hi : lo;
      said = `${edit.lines.length} line${edit.lines.length === 1 ? "" : "s"} put ${edit.kind} ${where}`;
      break;
  }

  if (!opts.dice) {
    const changed = target.filter((l) => !next.includes(l));
    const added =
      edit.kind === "after" || edit.kind === "before" ? edit.lines : next.filter((l) => !target.includes(l));
    const roll = [...changed, ...added].find(holdsDice);
    if (roll)
      throw new Error(
        `That would change or write a line with dice: "${roll.trim().slice(0, 80)}"\nDice are rolled by rpg gm roll / rpg gm play. (Dice the player rolled at the table and told you: add --dice.)`
      );
  }
  for (const l of [...next, ...(edit.kind === "after" || edit.kind === "before" ? edit.lines : [])])
    if (/^\s*`{3,}/.test(l)) throw new Error("A line would close the log block.");

  if (insertAt !== undefined) all.splice(insertAt, 0, ...(edit as { lines: string[] }).lines);
  else all.splice(lo, hi - lo, ...next);

  const linesNow =
    insertAt !== undefined
      ? all.slice(block.start, block.start + block.lines.length + (edit as { lines: string[] }).lines.length)
      : line !== undefined
        ? all.slice(block.start, block.start + block.lines.length - 1 + next.length)
        : next;
  return {
    body: all.join("\n"),
    lines: linesNow,
    said,
    ...(insertAt !== undefined
      ? { inserted: { at: insertAt, count: (edit as { lines: string[] }).lines.length } }
      : {}),
  };
}

/** The lines (start, end exclusive, in the body) a block or one of its lines takes. */
function rangeOf(blocks: LogBlock[], id: string): { lo: number; hi: number; where: string } {
  const { block, line } = findBlock(blocks, id);
  return line !== undefined
    ? { lo: block.start + line - 1, hi: block.start + line, where: `${block.id}.${line}` }
    : { lo: block.start, hi: block.start + block.lines.length, where: block.id };
}

/**
 * The body with a block (or one line of it) moved after or before another.
 * Nothing in the lines changes, dice included: only where they stand.
 */
export function moveBlock(body: string, id: string, to: string, where: "after" | "before"): EditResult {
  const all = body.split("\n");
  const blocks = logBlocksOf(body);
  const from = rangeOf(blocks, id);
  const dest = rangeOf(blocks, to);
  if (dest.lo < from.hi && dest.hi > from.lo) throw new Error(`${dest.where} is ${from.where} itself, or inside it.`);
  const moved = all.slice(from.lo, from.hi);
  let at = where === "after" ? dest.hi : dest.lo;
  all.splice(from.lo, moved.length);
  if (at > from.lo) at -= moved.length;
  all.splice(at, 0, ...moved);
  return {
    body: all.join("\n"),
    lines: moved,
    said: `${from.where} moved ${where} ${dest.where}`,
    inserted: { at, count: moved.length },
  };
}

/**
 * Where a roll made for an action goes: inside its block, after the `@` line
 * and the rolls already under it, before its first outcome (`=>`), so the
 * prose view reads the roll with the action. The action is the log's last, or
 * the last whose actor is `who` (`Talon`, as `@(Talon)` or
 * `@[[Talon Pallton|Talon]]` names it).
 */
export function actionRollSpot(body: string, who?: string): { id: string; where: "after" | "before"; action: string } {
  const want = who
    ?.trim()
    .replace(/^@\(?|\)$/g, "")
    .toLowerCase();
  const actorOf = (line: string) =>
    (line.trim().match(/^@\(([^)]*)\)/)?.[1] ?? line.trim().match(/^@\[\[([^\]]*)\]\]/)?.[1] ?? "")
      .split("|")
      .map((s) => s.trim().toLowerCase());
  const blocks = logBlocksOf(body).filter((b) => b.kind === "action-group" && /^\s*@/.test(b.lines[0] ?? ""));
  const found = [...blocks]
    .reverse()
    .find(
      (b) =>
        !want ||
        actorOf(b.lines[0]).some((name) => name === want || name.split(/\s+/)[0] === want || name.startsWith(want))
    );
  if (!found)
    throw new Error(
      want
        ? `No action of ${who} in this log: write its @(${who}) line first (rpg gm say), then roll.`
        : "No action (@ line) in this log: write it first (rpg gm say), then roll."
    );
  const outcome = found.lines.findIndex((l, k) => k > 0 && /^\s*=>/.test(l));
  return outcome > 0
    ? { id: `${found.id}.${outcome + 1}`, where: "before", action: found.lines[0].trim() }
    : { id: `${found.id}.${found.lines.length}`, where: "after", action: found.lines[0].trim() };
}
