/**
 * Lines in reading order typed into blocks: headings, paragraphs, lists,
 * tables and sidebars. Paragraphs run on across columns and pages.
 */

import { lineSpans, lineText, segText } from "./layout";
import { CREATURE_TYPE, FACT_LINE, opensEntity } from "./patterns";
import { captionParts, titleCase } from "./structure";
import { family, styleKey, type StyleBook } from "./styles";
import type { Block, Box, Element, Line, Seg, Span } from "./types";

const STAT_SECTION_HEAD = /^(?:ACTIONS|BONUS ACTIONS|REACTIONS|LEGENDARY ACTIONS(?:\s*\(\d+\))?|LAIR ACTIONS)$/i;
const SCRIPT_FONT = /(?:FT(?:-|$)|(?:Elvish|Dwarvish|Celestial)SC(?:-|$))/i;

/** A shaded box holding a creature stat block (full, or a continuation starting at Actions/Legendary Actions). */
function statBlockKind(lines: Line[]): "full" | "cont" | null {
  const texts = lines.map((l) => lineText(l).trim());
  if (texts.some((t) => /^Armor Class\s+\d/i.test(t)) && texts.some((t) => /^Hit Points\s+\d/i.test(t))) return "full";
  if (
    STAT_SECTION_HEAD.test(texts[0] ?? "") &&
    texts.some((t) =>
      /\b(?:Melee|Ranged)\s+(?:or\s+Ranged\s+)?(?:Weapon|Spell)\s+Attack:|Hit:\s*\d|saving throw|legendary actions?\b/i.test(
        t
      )
    )
  )
    return "cont";
  return null;
}

/** Unpack a shaded stat-block box into normal heading/paragraph blocks so `creature()` recognises it. */
function statBoxBlocks(box: Box, baseLevel: number, cont: boolean): Block[] {
  const lines = box.lines;
  if (!lines.length) return [];
  const chars = new Map<string, number>();
  for (const l of lines) {
    const key = `${family(l.font)}|${Math.round(l.size * 2) / 2}`;
    chars.set(key, (chars.get(key) ?? 0) + lineText(l).length);
  }
  const [fam, sizeText] = ([...chars.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? "|9.5").split("|");
  const size = Number(sizeText);
  const gaps = new Map<number, number>();
  for (let i = 1; i < lines.length; i++) {
    const dy = Math.round((lines[i].base - lines[i - 1].base) * 2) / 2;
    if (dy > 0.8 * size && dy < 2.2 * size) gaps.set(dy, (gaps.get(dy) ?? 0) + 1);
  }
  const leading = [...gaps.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? size * 1.25;
  const inner: StyleBook = {
    bodySize: size,
    bodyFamily: fam,
    leading,
    ranks: [],
    headingLevel: (l) => {
      const text = lineText(l).trim();
      if (STAT_SECTION_HEAD.test(text)) return Math.min(6, baseLevel + 1);
      if (cont) return 0;
      if (/^(?:CR\s+\d+(?:\/\d+)?|PB\s+[+-]\d+)$/i.test(text)) return 0;
      if (FACT_LINE.test(text) || CREATURE_TYPE.test(text)) return 0;
      if (l.cells.length <= 2 && text.length <= 70 && !/[.,;]$/.test(text) && l.size >= size * 1.15) return baseLevel;
      return 0;
    },
  };
  return toBlocks(
    lines.map((line) => ({ kind: "line", line }) as Element),
    { styles: inner }
  );
}

const BULLET = /^\s*([•●▪■◦‣○❖✦♦◆➤▶·∙]|\d{1,2}[.)](?=\s))\s*/;
const ENDS = /[.!?:;"”’)\]]$/;

/** A soft hyphen marks a word broken across lines, to be settled once the book's words are known. */
export const SOFT = "­";

const plain = (spans: Span[]) => spans.map((s) => s.text).join("");

function pushSpans(into: Span[], more: Span[]): void {
  for (const s of more) {
    const last = into[into.length - 1];
    if (last && last.bold === s.bold && last.italic === s.italic) last.text += s.text;
    else into.push({ ...s });
  }
}

/** Adds a line's text to a paragraph's, with a space, or mending a word broken at the line's end. */
function appendLine(into: Span[], spans: Span[]): void {
  const last = into[into.length - 1];
  const first = spans[0];
  if (!last || !first) return pushSpans(into, spans);
  if (/[A-Za-zÀ-ÿ]-$/.test(last.text) && /^[a-zà-ÿ]/.test(first.text)) {
    last.text = last.text.slice(0, -1) + SOFT;
  } else if (!/\s$/.test(last.text)) {
    last.text += " ";
  }
  pushSpans(into, spans);
}

interface Column {
  x0: number;
  x1: number;
}

/** A table's columns: the strips of the box that (nearly) every row leaves empty lie between them. */
function tableColumns(lines: Line[], x: number, w: number): Column[] {
  const width = Math.ceil(w) + 2;
  const cover = new Array<number>(width + 1).fill(0);
  const rows = lines.filter((l) => !(l.cells.length === 1 && l.cells[0].w > 0.6 * w));
  for (const line of rows) {
    for (const c of line.cells) {
      const a = Math.max(0, Math.floor(c.x - x));
      const b = Math.min(width, Math.ceil(c.x + c.w - x));
      for (let i = a; i <= b; i++) cover[i]++;
    }
  }
  const limit = Math.floor(0.1 * rows.length);
  const cols: Column[] = [];
  let start = -1;
  let gap = 0;
  for (let i = 0; i <= width + 1; i++) {
    const inked = i <= width && cover[i] > limit;
    if (inked) {
      if (start < 0) start = i;
      gap = 0;
    } else if (start >= 0) {
      gap++;
      if (gap >= 3 || i > width) {
        cols.push({ x0: x + start, x1: x + i - gap + 1 });
        start = -1;
        gap = 0;
      }
    }
  }
  return cols;
}

const cellMd = (text: string) => text.replace(/\s+/g, " ").trim();

/**
 * Rows of a table whose numbers are set against the middle of cells of several lines: each line
 * belongs to the number nearest it. Null for any other table (numbers on a row's first line, or none).
 */
function centredRows(body: Line[], place: (line: Line) => string[], headBottom?: number): string[][] | null {
  const inHead = (l: Line) => headBottom !== undefined && l.base - l.size / 3 <= headBottom + 1;
  const placed = body.map((line) => ({ line, cells: place(line), head: inHead(line) }));
  let rest = placed.filter((p) => !p.head);
  const head = placed.filter((p) => p.head);
  // Without a header strip, a first line of labels is the header.
  if (!head.length && rest[0] && !rollRange(rest[0].cells[0]) && rest[0].cells.filter(Boolean).length >= 2) {
    head.push(rest[0]);
    rest = rest.slice(1);
  }
  const anchors = rest.filter((p) => rollRange(p.cells[0]));
  if (anchors.length < 3) return null;
  // Text above the first number, close to it, is what tells such a table from one set top to top.
  // (A wrapped line at the foot of a row set top to top also has a number under it, but sits
  // nearer the line above it than that number.)
  const above = rest.filter((p, i) => {
    const next = rest[i + 1];
    const prev = rest[i - 1];
    if (p.cells[0] || !next || !rollRange(next.cells[0])) return false;
    const down = next.line.base - p.line.base;
    return down <= 1.7 * p.line.size && (!prev || p.line.base - prev.line.base > down + 1);
  });
  if (!above.length) return null;
  const merge = (lines: typeof placed): string[] => {
    const out: string[] = [];
    for (const { cells } of [...lines].sort((a, b) => a.line.base - b.line.base))
      cells.forEach((c, i) => {
        if (!c) return;
        out[i] = out[i] ? (out[i].endsWith("-") ? out[i].slice(0, -1) + c : `${out[i]} ${c}`) : c;
      });
    return Array.from({ length: lines[0]?.cells.length ?? 0 }, (_, i) => out[i] ?? "");
  };
  // Column by column: lines a leading apart are one cell, and a cell is the row's whose number
  // stands nearest its middle (rows differ in height, so a line alone cannot be told by its place).
  const width = rest[0].cells.length;
  const rows = anchors.map((a) => Array.from({ length: width }, (_, i) => (i === 0 ? a.cells[0] : "")));
  const join = (a: string, b: string) => (a ? (a.endsWith("-") ? a.slice(0, -1) + b : `${a} ${b}`) : b);
  for (let col = 1; col < width; col++) {
    const lines = rest.filter((p) => p.cells[col]).sort((a, b) => a.line.base - b.line.base);
    const gaps = lines.slice(1).map((p, i) => p.line.base - lines[i].line.base);
    const leading = Math.min(...gaps.filter((g) => g > 2), 1.5 * (lines[0]?.line.size ?? 9));
    let cell: typeof lines = [];
    const close = () => {
      if (!cell.length) return;
      const mid = (cell[0].line.base + cell[cell.length - 1].line.base) / 2;
      let best = 0;
      anchors.forEach((a, i) => {
        if (Math.abs(a.line.base - mid) < Math.abs(anchors[best].line.base - mid)) best = i;
      });
      for (const p of cell) rows[best][col] = join(rows[best][col], p.cells[col]);
      cell = [];
    };
    lines.forEach((p, i) => {
      if (i && gaps[i - 1] > 1.2 * leading + 0.5) close();
      cell.push(p);
    });
    close();
  }
  return head.length ? [merge(head), ...rows] : rows;
}

/**
 * Rows of a table whose cells run to several lines each, set against one another's middles: the
 * lines of a row lie a leading apart and the rows further apart, so a row is a run of close lines.
 * Null for a table whose rows are not told apart by their spacing.
 */
function spacedRows(body: Line[], place: (line: Line) => string[], headBottom?: number): string[][] | null {
  const inHead = (l: Line) => headBottom !== undefined && l.base - l.size / 3 <= headBottom + 1;
  const head = body.filter(inHead);
  const rest = body.filter((l) => !inHead(l));
  if (!head.length || rest.length < 6) return null;
  const size = rest[0].size;
  const gaps = rest.slice(1).map((l, i) => l.base - rest[i].base);
  const close = gaps.filter((g) => g <= 1.35 * size).length;
  const wide = gaps.filter((g) => g > 1.6 * size).length;
  const between = gaps.length - close - wide;
  if (wide < 2 || close < Math.max(3, 0.3 * gaps.length) || between > 0.1 * gaps.length) return null;
  const merge = (lines: Line[]): string[] => {
    const out: string[] = [];
    let width = 0;
    for (const line of lines) {
      const cells = place(line);
      width = cells.length;
      cells.forEach((c, i) => {
        if (c) out[i] = out[i] ? (out[i].endsWith("-") ? out[i].slice(0, -1) + c : `${out[i]} ${c}`) : c;
      });
    }
    return Array.from({ length: width }, (_, i) => out[i] ?? "");
  };
  const rows: Line[][] = [[rest[0]]];
  gaps.forEach((g, i) => {
    if (g > 1.6 * size) rows.push([]);
    rows[rows.length - 1].push(rest[i + 1]);
  });
  // Every row must have what stands in its first column: else these are not rows but paragraphs.
  const out = rows.map(merge);
  if (out.some((r) => !r[0])) return null;
  return [merge(head), ...out];
}

/** Rows of cells from a table's lines; a line that only carries on the row above is folded into it. */
export function tableRows(
  lines: Line[],
  x: number,
  w: number,
  headBottom?: number,
  titleBottom?: number
): { rows: string[][]; title?: string } {
  let title: string | undefined;
  let body = lines;
  // No strip marks the header: the bold lines without a number at the table's top are it, when
  // what comes under them is numbered rows set in the body's type.
  if (headBottom === undefined) {
    const bold = (l: Line) => l.cells.every((c) => c.spans.every((sp) => sp.bold || !sp.text.trim()));
    const numbered = (l: Line) => !!rollRange(segText(l.cells[0]));
    let n = 0;
    while (n < body.length && bold(body[n]) && !numbered(body[n])) n++;
    const after = body.slice(n, n + 6);
    if (n >= 2 && after.some(numbered) && after.some((l) => !bold(l))) headBottom = body[n - 1].base + 1;
  }
  // A title bar across the top of the table, above its header.
  if (titleBottom !== undefined && body[0] && body[0].base <= titleBottom + 1 && body[0].cells.length === 1) {
    title = lineText(body[0]);
    body = body.slice(1);
  }
  const first = body[0];
  // A lone first line in the header strip is the top of a two-line header, not the table's title.
  const inHeadStrip = first && headBottom !== undefined && first.base - first.size / 3 <= headBottom + 1;
  if (
    first &&
    !title &&
    !inHeadStrip &&
    first.cells.length === 1 &&
    body.length > 2 &&
    body[1].cells.length > 1 &&
    first.cells[0].w < 0.9 * w
  ) {
    const text = lineText(first);
    if (text.length <= 70 && !ENDS.test(text.replace(/[)"”’]$/, "x"))) {
      title = text;
      body = body.slice(1);
    }
  }
  const cols = tableColumns(body, x, w);
  if (cols.length < 2) return { rows: body.map((l) => [lineText(l)]), title };
  const placeRaw = (line: Line): string[] => {
    const out = cols.map(() => "");
    for (const cell of line.cells) {
      const mid = cell.x + Math.min(cell.w / 2, 12);
      let idx = cols.findIndex((c) => mid >= c.x0 - 2 && mid <= c.x1 + 2);
      if (idx < 0) {
        // Between two columns: the nearer one.
        idx = cols.reduce((best, c, i) => (Math.abs(c.x0 - cell.x) < Math.abs(cols[best].x0 - cell.x) ? i : best), 0);
      }
      out[idx] = out[idx] ? `${out[idx]} ${segText(cell)}` : segText(cell);
    }
    return out;
  };
  // A range broken in a narrow first column (`45-` over `50`) is one number, on its second line.
  const placed = new Map(body.map((l) => [l, placeRaw(l)]));
  for (let i = 0; i + 1 < body.length; i++) {
    const cells = placed.get(body[i]) as string[];
    if (!/^\d{1,4}\s*[-–—]$/.test(cells[0])) continue;
    const under = body.slice(i + 1, i + 3).find((l) => /^\d{1,4}$/.test((placed.get(l) as string[])[0]));
    if (!under || under.base - body[i].base > 2.4 * under.size) continue;
    (placed.get(under) as string[])[0] = `${cells[0].replace(/\s+/g, "")}${(placed.get(under) as string[])[0]}`;
    cells[0] = "";
  }
  // A row whose number and text the book set as one run (`15–19 Chamber (see Chambers).`), in a
  // table whose first column is numbered: the number is its first cell, the words its second.
  const numberedRows = body.filter((l) => rollRange((placed.get(l) as string[])[0])).length;
  if (numberedRows >= 3) {
    for (const l of body) {
      const cells = placed.get(l) as string[];
      const hit = cells[0].match(/^(\d{1,4}(?:\s*[-–—]\s*\d{1,4})?)\s+(\S.*)$/);
      if (hit && !cells[1]) {
        cells[0] = hit[1];
        cells[1] = hit[2];
      }
    }
  }
  body = body.filter((l) => (placed.get(l) as string[]).some(Boolean));
  const place = (line: Line): string[] => placed.get(line) ?? placeRaw(line);
  const gaps: number[] = [];
  for (let i = 1; i < body.length; i++) gaps.push(body[i].base - body[i - 1].base);
  const median = [...gaps].sort((a, b) => a - b)[Math.floor(gaps.length / 2)] ?? 0;
  const centred = centredRows(body, place, headBottom) ?? spacedRows(body, place, headBottom);
  if (centred) return { rows: unfoldSideBySide(centred.map((r) => r.map(cellMd))), title };
  const rows: string[][] = [];
  let headDone = headBottom === undefined;
  let prev: Line | undefined;
  // A row that opened with a wrapped cell's first line, its number still to come on the line below
  // (the number is set against the middle of a cell of two or three lines).
  let awaiting = false;
  // (A lone stripe of a striped table holds one row of three lines, its number on the middle one.)
  const numbered = body.filter((l) => rollRange(place(l)[0])).length >= 0.3 * body.length;
  for (const line of body) {
    const cells = place(line);
    if (awaiting && prev && cells[0] && line.base - prev.base <= 1.3 * line.size) {
      const row = rows[rows.length - 1];
      cells.forEach((c, i) => {
        if (c) row[i] = row[i] ? (row[i].endsWith("-") ? row[i].slice(0, -1) + c : `${row[i]} ${c}`) : c;
      });
      awaiting = false;
      prev = line;
      continue;
    }
    const inHead = headBottom !== undefined && line.base - line.size / 3 <= headBottom + 1;
    const dy = prev ? line.base - prev.base : Infinity;
    const filled = cells.filter(Boolean).length;
    const tight = dy < 0.85 * median || dy <= 1.3 * line.size;
    let carries = false;
    if (rows.length && inHead && !headDone) carries = true;
    else if (rows.length && headDone && prev && !(headBottom !== undefined && rows.length === 1)) {
      if (!cells[0] && tight) carries = true;
      else if (filled < Math.ceil(cols.length / 2) && dy < 0.85 * median) carries = true;
    }
    if (!inHead) headDone = true;
    if (carries) {
      const row = rows[rows.length - 1];
      cells.forEach((c, i) => {
        if (!c) return;
        row[i] = row[i] ? (row[i].endsWith("-") ? row[i].slice(0, -1) + c : `${row[i]} ${c}`) : c;
      });
    } else {
      rows.push(cells);
      awaiting = numbered && headDone && !inHead && !cells[0];
    }
    prev = line;
  }
  return { rows: unfoldSideBySide(rows.map((r) => r.map(cellMd))), title };
}

interface ParaState {
  spans: Span[];
  lines: Line[];
  page: number;
}

export interface BlockOptions {
  styles: StyleBook;
  /** Where a picture's file is, by its key; pictures without one are left out. */
  headings?: boolean;
}

/** Whether `cur` starts a new paragraph after `prev`, the last line of a paragraph of `count` lines. */
function breaksPara(prev: Line, cur: Line, count: number, styles: StyleBook, first: Line = prev): boolean {
  const prevText = lineText(prev);
  const jumped = cur.page !== prev.page || cur.base < prev.base - 1 || Math.abs(cur.colL - prev.colL) > 12;
  if (Math.abs(cur.size - prev.size) > 0.8) return true;
  // A fact of a stat block or a spell, and the line that opens an entity's facts, each stand alone.
  const curText = lineText(cur);
  if (FACT_LINE.test(curText) || opensEntity(curText) || opensEntity(prevText)) return true;
  if (FACT_LINE.test(prevText) && prev.r < prev.colL + 0.75 * (prev.colR - prev.colL) && /^[A-ZÀ-Ý]/.test(curText))
    return true;
  if (jumped) {
    if (cur.x - cur.colL > 2.5) return true;
    // A column that opens with a run-in name (`Echolocation.`) opens a paragraph.
    const lead = cur.cells[0].spans[0];
    if (lead && (lead.bold || lead.italic) && /[.:]\s*$/.test(lead.text) && cur.cells[0].spans.length > 1) return true;
    return ENDS.test(prevText) && !/^[a-zà-ÿ]/.test(lineText(cur));
  }
  const dy = cur.base - prev.base;
  const lead = styles.leading * (cur.size / styles.bodySize);
  // OCR's baselines and edges waver: only a clear gap or indent counts there.
  const loose = cur.font.startsWith("ocr");
  const nudge = loose ? 6 : 2.5;
  if (dy > lead * (loose ? 1.45 : 1.13)) return true;
  const allItalic = (l: Line) => l.cells.every((c) => c.spans.every((s) => s.italic));
  if (allItalic(prev) !== allItalic(cur) && (ENDS.test(prevText) || allItalic(prev))) return true;
  const firstSpan = cur.cells[0].spans[0];
  if (
    (firstSpan?.bold || firstSpan?.italic) &&
    /[.:]\s*$/.test(firstSpan.text) &&
    ENDS.test(prevText) &&
    cur.cells[0].spans.length > 1
  )
    return true;
  // A line that opens with a bold label (`Range:`) after a line that stopped short: a list of facts.
  if (
    firstSpan?.bold &&
    /:\s*$/.test(firstSpan.text) &&
    cur.cells[0].spans.length > 1 &&
    cur.x <= prev.x + 0.5 &&
    prev.r < prev.colR - 0.2 * (prev.colR - prev.colL)
  )
    return true;
  // Facts under one another (`Armor:`, `Weapons:`, `Tools:`): a line that opens with a label at the
  // margin, in a paragraph that itself opened with one there, is the next fact.
  const opener = first.cells[0].spans[0];
  if (
    firstSpan?.bold &&
    /:\s*$/.test(firstSpan.text) &&
    cur.cells[0].spans.length > 1 &&
    opener?.bold &&
    /:\s*$/.test(opener.text) &&
    Math.abs(cur.x - first.x) <= 0.6 &&
    cur.page === first.page
  )
    return true;
  const ended = ENDS.test(prevText) && prev.r < prev.colR - 0.25 * (prev.colR - prev.colL);
  // A line set in from the one before opens a paragraph when that one closed its sentence; if it
  // did not, the line hangs under it (a fact that wraps). A line set back out carries on a
  // paragraph that opened with an indent, and ends one whose lines were hanging.
  if (cur.x > prev.x + nudge) return ENDS.test(prevText) || ended;
  if (cur.x < prev.x - nudge) return count >= 2 && ENDS.test(prevText);
  const short = prev.r < prev.colL + 0.6 * (prev.colR - prev.colL);
  // A short line that opened with a label (`Duration: 24 hours`) is a fact; the sentence under it is text.
  const label = prev.cells[0].spans[0];
  if (short && count === 1 && label?.bold && /:\s*$/.test(label.text) && /^[A-ZÀ-Ý]/.test(lineText(cur))) return true;
  return ENDS.test(prevText) && short;
}

type TableBlock = Extract<Block, { type: "table" }>;
type HeadingBlock = Extract<Block, { type: "heading" }>;

/** The first and last number a row is rolled on (`7`, `01-05`, `96–00`), or null when its first cell is not one. */
/**
 * Rows of one box that hold tables set one under the other: a row with only a caption in it
 * (`PASSAGE WIDTH`) and, under it, a header that names a die (`d20 | WIDTH`) starts the next.
 */
/**
 * A table set as two or three tables side by side under one header that repeats
 * (`d100 | PURPOSE | d100 | PURPOSE`): its groups of columns put one under the other, left first.
 */
export function unfoldSideBySide(rows: string[][]): string[][] {
  let head = rows[0];
  if (!head || rows.length < 2) return rows;
  // A die and the column's name set as one run (`d8 ADVENTURING MOTIVATION`), the cell beside it empty.
  const joined = head.length === 2 && !head[1] ? head[0].match(/^(\*{0,2}\d*d\d+\*{0,2})\s+(\S.*)$/i) : null;
  if (joined && rows.slice(1).some((r) => rollRange(r[0]))) {
    head = [joined[1], joined[2]];
    rows = [head, ...rows.slice(1)];
  }
  const die = (c: string) => /^\*{0,2}\d*d\d+\*{0,2}$/i.test(c.trim());
  if (!die(head[0])) return rows;
  // Empty columns at the right of the header (a group the page left blank) are not part of it.
  let width = head.length;
  while (width > 2 && !head[width - 1]?.trim() && rows.every((r) => !r[width - 1]?.trim())) width--;
  if (width < head.length) {
    rows = rows.map((r) => r.slice(0, width));
    head = rows[0];
  }
  for (let size = 2; size <= Math.floor(head.length / 2); size++) {
    if (head.length % size) continue;
    const groups = head.length / size;
    const same = Array.from({ length: groups }, (_, g) =>
      head
        .slice(g * size, g * size + size)
        .join("|")
        .toLowerCase()
    );
    if (!same.every((h) => h === same[0])) continue;
    const groupRows: string[][][] = [];
    for (let g = 0; g < groups; g++) {
      const extracted: string[][] = [];
      for (const row of rows.slice(1)) {
        const part = row.slice(g * size, g * size + size);
        if (part.some((c) => c && c.trim())) extracted.push(part.map((c) => c ?? ""));
      }
      groupRows.push(extracted);
    }
    // Only unfold when numbered groups continue monotonically across columns (never resetting to 1).
    let monotonic = true;
    let prevLast = -Infinity;
    for (const grp of groupRows) {
      const ranges = grp.map((r) => rollRange(r[0])).filter((r): r is [number, number] => r !== null);
      if (!ranges.length) continue;
      if (ranges[0][0] <= prevLast) {
        monotonic = false;
        break;
      }
      prevLast = ranges[ranges.length - 1][1];
    }
    if (!monotonic) continue;
    return [head.slice(0, size), ...groupRows.flat()];
  }
  return rows;
}

export function splitStacked(rows: string[][]): { caption?: string; rows: string[][] }[] {
  const copy = rows.map((r) => [...r]);
  const parts: { caption?: string; rows: string[][] }[] = [{ rows: [] }];
  for (let i = 0; i < copy.length; i++) {
    const row = copy[i];
    const next = copy[i + 1];
    const lone = !!row[0] && row.slice(1).every((c) => !c) && !rollRange(row[0]) && row[0].length <= 60;
    const nextDieCols = !!next && /^\*{0,2}\d*d\d+\*{0,2}$/i.test(next[0].trim()) && next.slice(1).some(Boolean);
    const nextJoined =
      next && next.slice(1).every((c) => !c) ? next[0].trim().match(/^(\*{0,2}\d*d\d+\*{0,2})\s+(\S.*)$/i) : null;
    if (i >= 2 && lone && (nextDieCols || nextJoined)) {
      if (nextJoined && next.length >= 2) {
        copy[i + 1] = [nextJoined[1], nextJoined[2], ...next.slice(2)];
      }
      parts.push({ caption: titleCase(row[0].replace(/\*+/g, "")), rows: [] });
      continue;
    }
    parts[parts.length - 1].rows.push(row);
  }
  return parts.filter((p) => p.rows.length);
}

export function rollRange(cell: string | undefined): [number, number] | null {
  const hit = (cell ?? "").trim().match(/^(\d{1,4})(?:\s*[-–—]\s*(\d{1,4}))?$/);
  if (!hit) return null;
  const num = (t: string) => (/^0{2,}$/.test(t) ? 10 ** t.length : Number(t));
  const lo = num(hit[1]);
  return [lo, hit[2] ? num(hit[2]) : lo];
}

/** The number an open-ended row starts from (`26+`, `30 or higher`), else null. */
export function openEnd(cell: string | undefined): number | null {
  const hit = (cell ?? "").trim().match(/^(\d{1,4})\s*(?:\+|or (?:higher|more))$/i);
  return hit ? Number(hit[1]) : null;
}

const NON_ROLL_HEADER =
  /^(?:(?:total |max(?:imum)? |min(?:imum)? |average |party |encounter )?cr|(?:total )?challenge(?: rating)?|(?:character |class |spell |caster |party |tier |slot )?level|circle|spell circle|dc|difficulty class|(?:attack roll or )?check(?: total| result)?|attack roll.*total|ac|armor class|(?:ability |status |loyalty |reputation |renown |concordance |bond )?score|status|loyalty|reputation|tier|rank|stage|step|phase|round|day|hour|week|month|year|age|size|price|cost|value|weight|range|speed|bonus|modifier|damage|hp|hit points)$/i;

/** True when a table's header could plausibly head a die-roll table (`dN`, `Die Roll`, `Roll`, `#`, or headless). */
export function isRollPlausibleHeader(rows: string[][]): boolean {
  if (!rows.length) return false;
  if (rollRange(rows[0]?.[0])) return true;
  const rawHead = (rows[0]?.[0] ?? "").replace(/\*+/g, "").trim();
  if (!rawHead) return true;
  if (NON_ROLL_HEADER.test(rawHead)) return false;
  if (
    /^(?:\d*d(?:\d{1,4}|%)(?:\s+roll)?|(?:die|dice)(?:\s*(?:roll|result))?|roll(?:\s+result)?|result|#|no\.?|number)$/i.test(
      rawHead
    )
  ) {
    return true;
  }
  if (/\b(?:\d*d(?:\d{1,4}|%)|die\s+roll|dice\s+roll)\b/i.test(rawHead)) return true;
  if (/\b\d*d(?:\d{1,4}|%)\b/i.test(rows[0].slice(1).join(" "))) return true;
  return false;
}

function signedRange(cell: string | undefined): [number, number] | null {
  const hit = (cell ?? "").trim().match(/^([-+−–]?\d{1,4})(?:\s*[-–—]\s*([-+−–]?\d{1,4}))?$/);
  if (!hit) return null;
  const parse = (s: string) => Number(s.replace(/[−–]/g, "-"));
  const lo = parse(hit[1]);
  const hi = hit[2] !== undefined ? parse(hit[2]) : lo;
  return Number.isFinite(lo) && Number.isFinite(hi) ? [lo, hi] : null;
}

/**
 * True when a table is looked up, not rolled: its header names a non-die quantity (`CR`, `Total CR`,
 * `DC`, `Check Total`, `Level`, `Status`), its rows include signed/zero-based or descending scores
 * (`5`…`–5`, `0`…`9`), or its numbers run to an open-ended last row (`1–5` … `21–25`, `26+`).
 */
export function isLookup(rows: string[][]): boolean {
  const headed = !rollRange(rows[0]?.[0]) && !signedRange(rows[0]?.[0]);
  if (headed && NON_ROLL_HEADER.test((rows[0]?.[0] ?? "").replace(/\*+/g, "").trim())) return true;
  const body = (headed ? rows.slice(1) : rows).filter((r) => r[0]?.trim());
  if (body.length < 2) return false;
  const signed = body.map((r) => signedRange(r[0]));
  if (signed.filter(Boolean).length >= 0.6 * body.length) {
    const valid = signed.filter((r): r is [number, number] => r !== null);
    const hasSignedOrZero = body.some((r) => /^[-+−–]\d|^0$/.test(r[0].trim()));
    if (hasSignedOrZero) return true;
    const descending = valid.length >= 3 && valid.every((r, idx) => idx === 0 || r[0] < valid[idx - 1][0]);
    if (descending) return true;
  }
  const lowStart = body[0][0].trim().match(/^(\d{1,4})\s+or\s+(?:lower|less)$/i);
  if (lowStart && openEnd(body[body.length - 1][0]) !== null) return true;
  let next = 1;
  for (const row of body.slice(0, -1)) {
    const r = rollRange(row[0]);
    if (!r || r[0] !== next) return false;
    next = r[1] + 1;
  }
  return openEnd(body[body.length - 1][0]) === next;
}

const POOL_SIDES = [4, 6, 8, 10, 12, 20];

/**
 * Several dice summed (`2d6`) when a table's numbers run with no gap from the number of dice to its
 * top (`2` … `12`, `3` … `18`): no single die starts above 1. Null otherwise, or when the header
 * names one die (`d12`: a table whose first rows are lost).
 */
export function poolOf(rows: string[][]): { count: number; sides: number } | null {
  const headed = !rollRange(rows[0]?.[0]);
  const body = headed ? rows.slice(1) : rows;
  const head = headed ? (rows[0]?.[0] ?? "").trim() : "";
  if (body.length < 3 || /^1?d\d+\*?$/i.test(head)) return null;
  const first = rollRange(body[0][0]);
  if (!first) return null;
  let next = first[0];
  for (const row of body) {
    const r = rollRange(row[0]);
    if (!r || r[0] !== next || r[1] < r[0]) return null;
    next = r[1] + 1;
  }
  const count = first[0];
  const top = next - 1;
  const sides = top / count;
  if (count < 2 || count > 3 || !POOL_SIDES.includes(sides)) return null;
  const named = head.match(/^(\d)d(\d{1,2})\*?$/i);
  if (named && (Number(named[1]) !== count || Number(named[2]) !== sides)) return null;
  return { count, sides };
}

/** True when `rows` carry on where `prev` stopped: its numbers go on counting from the last row's. */
function carriesOn(prev: TableBlock, rows: string[][]): boolean {
  const first = rollRange(rows[0]?.[0]) ?? rollRange(rows[1]?.[0]);
  if (!first) return false;
  const last = rollRange(prev.rows[prev.rows.length - 1]?.[0]);
  if (last) return first[0] === last[1] + 1;
  // (A last row that lost its number: the count goes on from the row before it, one further.)
  const before = prev.rows.length > 2 ? rollRange(prev.rows[prev.rows.length - 2]?.[0]) : null;
  return !!before && !prev.rows[prev.rows.length - 1][0] && first[0] === before[1] + 2;
}

/** `Table 2-4: Eldritch God Names continued` → `2-4`; empty for a caption that does not say it carries on. */
const CONTINUED = /[\s,(]*\b(?:cont(?:inued|['’]?d|\.)?|contined|continnued|contnued)\)?\s*$/i;

/**
 * `Table 2-4: Eldritch God Names continued` → `2-4`; `*` for a caption that says it carries on but
 * lost its number (the end of a caption that wrapped); empty for one that does not carry on. Books
 * misspell the word (`contined`, `continnued`, `contnued`).
 */
function continuedNumber(text: string | undefined): string {
  if (!text || !CONTINUED.test(text)) return "";
  return captionParts(text)?.number ?? "*";
}

/**
 * Adds a table's rows to the blocks: onto the table before it when it is that table going on in
 * the next column or page (its header repeated, its caption saying `continued`, or its numbers
 * counting on), else as a table of its own, named by the caption set above it.
 */
function pushTable(out: Block[], table: TableBlock): void {
  // A header the book repeats in the middle of a table (at the top of a column) is not a row.
  const headKey = table.rows[0]?.join("|");
  table.rows = table.rows.filter((r, i) => i === 0 || r.join("|") !== headKey);
  const { rows } = table;
  if (!rows.length) return;
  // A row cut by the page's end: its last words open the next page, above the rest of the table.
  const tail = out[out.length - 1];
  const before = out[out.length - 2];
  if (tail?.type === "para" && before?.type === "table" && tail.page === table.page && before.page < table.page) {
    const text = tail.spans
      .map((sp) => sp.text)
      .join("")
      .trim();
    const last = before.rows[before.rows.length - 1];
    const cell = last[last.length - 1] ?? "";
    if (/^[a-zà-ÿ(]/.test(text) && text.length <= 140 && cell && !/[.!?]$/.test(cell) && carriesOn(before, rows)) {
      last[last.length - 1] = `${cell} ${text}`;
      out.pop();
    }
  }
  // `Table 10-17: Prisons continued` set as a line of text above the rest of the table.
  // (Lines of its header the table did not take may stand between: short lines, kept as they are.)
  // (A title the table took from its own top line is a header's piece, not its caption.)
  for (let k = out.length - 1; !captionParts(table.caption ?? "") && k >= Math.max(0, out.length - 4); k--) {
    const note = out[k];
    if (note?.type !== "para" || note.page !== table.page) break;
    const text = note.spans.map((sp) => sp.text).join("");
    if (text.length <= 120 && continuedNumber(text) && captionParts(text)) {
      table.caption = text;
      out.splice(k, 1);
      break;
    }
    if (text.length > 60) break;
  }
  const prev = out[out.length - 1];
  const again = continuedNumber(table.caption);
  if (prev?.type === "table" && prev.rows[0]?.length === rows[0]?.length) {
    const sameHead = rows[0].join("|") === prev.rows[0].join("|");
    const named = !!table.caption && !again && table.caption !== prev.caption;
    // (A caption that lost its number carries on the table before it only if the numbers agree.)
    if (again === "*" && !sameHead && !carriesOn(prev, rows)) {
      table.caption = undefined;
      out.push(table);
      return;
    }
    const prevLast = rollRange(prev.rows[prev.rows.length - 1]?.[0]);
    const curFirst = rollRange(rows[sameHead ? 1 : 0]?.[0]);
    const restartsNumbering = !!prevLast && !!curFirst && curFirst[0] <= prevLast[1];
    if (!named && ((!restartsNumbering && sameHead) || again || carriesOn(prev, rows))) {
      prev.rows.push(...rows.slice(sameHead ? 1 : 0));
      return;
    }
  }
  if (again) {
    // The table's first part lies further back (a picture or a note between): found by its number.
    for (let k = out.length - 1; k >= Math.max(0, out.length - 12); k--) {
      const b = out[k];
      if (b.type !== "table" || captionParts(b.caption ?? "")?.number !== again) continue;
      const sameHead = rows[0].join("|") === b.rows[0].join("|");
      if (b.rows[0].length === rows[0].length) {
        b.rows.push(...rows.slice(sameHead ? 1 : 0));
        return;
      }
      break;
    }
    table.caption = again === "*" ? undefined : table.caption?.replace(CONTINUED, "");
  }
  // The table's first part lies a little way back, with text or another table's caption between
  // (two halves set side by side at the feet of two columns): the same header, the numbers counting on.
  if (!table.caption) {
    for (let k = out.length - 1; k >= Math.max(0, out.length - 14); k--) {
      const b = out[k];
      if (b.type !== "table" || table.page - b.page > 1) continue;
      if (b.rows[0].length !== rows[0].length || !rollRange(b.rows[1]?.[0])) continue;
      const sameHead = rows[0].join("|") === b.rows[0].join("|");
      if ((sameHead || rollRange(rows[0][0])) && carriesOn(b, rows)) {
        b.rows.push(...rows.slice(sameHead ? 1 : 0));
        // Its caption stands between its two parts (the first was read ahead of it): the table
        // takes the caption and its place under it.
        const named = out
          .slice(k + 1)
          .find((c) => c.type === "heading" && c.caption && !(c as HeadingBlock & { used?: boolean }).used);
        if (named?.type === "heading" && !captionParts(b.caption ?? "")) {
          b.caption = named.text;
          (named as HeadingBlock & { used?: boolean }).used = true;
          out.splice(k, 1);
          out.push(b);
        }
        return;
      }
    }
  }
  const over = out[out.length - 1];
  if (
    !table.caption &&
    over?.type === "heading" &&
    !over.caption &&
    over.page === table.page &&
    over.text.length <= 60
  ) {
    // A table set straight under a heading is what the heading names.
    table.caption = titleCase(over.text);
  }
  if (!table.caption) {
    // The caption set above the table, with a few lines of how to use it between the two.
    for (let k = out.length - 1; k >= Math.max(0, out.length - 8); k--) {
      const b = out[k];
      if (b.type === "table" || b.type === "side" || (b.type === "heading" && !b.caption)) break;
      if (b.type !== "heading") continue;
      if (!(b as HeadingBlock & { used?: boolean }).used) {
        table.caption = b.text;
        (b as HeadingBlock & { used?: boolean }).used = true;
      }
      break;
    }
  }
  // Its second part was read first (a page whose columns could not be told): an unnamed table a
  // little way back, on this page, with the same header and numbers that count on from this one's.
  if (captionParts(table.caption ?? "")) {
    for (let k = out.length - 1; k >= Math.max(0, out.length - 10); k--) {
      const b = out[k];
      if (b.type !== "table" || b.page !== table.page || captionParts(b.caption ?? "")) continue;
      if (b.rows[0].length !== rows[0].length) continue;
      const sameHead = rows[0].join("|") === b.rows[0].join("|");
      if ((sameHead || rollRange(b.rows[0][0])) && carriesOn(table, b.rows)) {
        table.rows.push(...b.rows.slice(sameHead ? 1 : 0));
        out.splice(k, 1);
        break;
      }
    }
  }
  out.push(table);
}

/** Blocks from one stretch of the book (a chapter's pages, or the inside of a box). */
export function toBlocks(elements: Element[], opts: BlockOptions): Block[] {
  const { styles } = opts;
  const out: Block[] = [];
  const lines = elements.map((el) => (el.kind === "line" ? el.line : undefined));
  let para: ParaState | null = null;
  let list: {
    block: Extract<Block, { type: "list" }>;
    bulletX: number;
    last: Line;
    lastNum?: number;
    delim?: string;
  } | null = null;
  let pendingImages: Block[] = [];
  let lastHeading: { line: Line; block: Extract<Block, { type: "heading" }> } | null = null;
  let lastParaLine: Line | null = null;
  let afterDiamondHeading = false;
  let lastProseHeadingLevel = 1;
  let lastStatBlock: { startIdx: number; level: number; page: number } | null = null;

  const flushPara = () => {
    if (para) {
      // A lone capital is a divider in an alphabetical list (or a drop cap's shadow): not text.
      if (plain(para.spans).trim().length > 1) out.push({ type: "para", spans: para.spans, page: para.page });
      lastParaLine = para.lines.length === 1 ? para.lines[0] : null;
      para = null;
    }
    if (pendingImages.length) {
      out.push(...pendingImages);
      pendingImages = [];
    }
  };
  const flushList = () => {
    list = null;
  };
  const flush = () => {
    flushPara();
    flushList();
  };

  for (let i = 0; i < elements.length; i++) {
    const el = elements[i];
    if (el.kind === "image") {
      const image = el.image;
      if (!image.file) continue;
      const block: Block = {
        type: "image",
        file: image.file,
        page: el.page,
        wide: image.w > 1.25 * el.colW || image.w > 380,
        pxW: image.pxW,
        pxH: image.pxH,
      };
      if (para || list) pendingImages.push(block);
      else out.push(block);
      continue;
    }
    if (el.kind === "box") {
      const box = el.box as Box & { tabular?: boolean };
      // A paragraph may run on under the box; it is closed here and picked up again after.
      const open = para;
      if (box.tabular) {
        const { rows, title } = tableRows(box.lines, box.x, box.w, box.headBottom, box.titleBottom);
        // (A title set in capitals on the table's bar reads as a name.)
        let caption = title && box.titleBottom !== undefined ? titleCase(title) : title;
        const above = open && open.lines.length === 1 ? open.lines[0] : !open ? lastParaLine : null;
        if (!caption && above && above.page === box.page) {
          const text = lineText(above);
          const near = box.y - above.base < 24 && box.y - above.base > -4;
          const looks =
            text.length <= 70 &&
            !/[.;,]$/.test(text) &&
            (above.size < styles.bodySize * 0.98 ||
              text === text.toUpperCase() ||
              above.cells[0].spans.every((s) => s.bold));
          if (near && looks) {
            caption = text;
            if (open) para = null;
            else if (out[out.length - 1]?.type === "para") out.pop();
          }
        }
        flush();
        // Two tables in one shaded box: a caption on a row of its own, then a die's header.
        for (const [i, part] of splitStacked(rows).entries()) {
          pushTable(out, { type: "table", caption: i ? part.caption : caption, rows: part.rows, page: box.page });
        }
      } else {
        flush();
        const statKind = statBlockKind(box.lines);
        if (statKind === "full") {
          const baseLevel = Math.min(5, lastProseHeadingLevel + 1);
          const startIdx = out.length;
          out.push(...statBoxBlocks(box, baseLevel, false));
          lastStatBlock = { startIdx, level: baseLevel, page: box.page };
        } else if (statKind === "cont") {
          const baseLevel = lastStatBlock?.level ?? 2;
          const contBlocks = statBoxBlocks(box, baseLevel, true);
          if (lastStatBlock && box.page - lastStatBlock.page <= 2) {
            let at = out.length;
            for (let k = lastStatBlock.startIdx + 1; k < out.length; k++) {
              const b = out[k];
              if (b.type === "heading" && !STAT_SECTION_HEAD.test(b.text.trim())) {
                at = k;
                break;
              }
            }
            out.splice(at, 0, ...contBlocks);
          } else {
            out.push(...contBlocks);
          }
        } else {
          const inner = sideBlocks(box, styles);
          const letters = inner.blocks.reduce(
            (n, b) => n + (b.type === "para" ? plain(b.spans).length : b.type === "list" ? 40 : 40),
            0
          );
          // A box with next to nothing in it is a form's field or a label on a diagram.
          if (letters >= 40) out.push({ type: "side", title: inner.title, blocks: inner.blocks, page: box.page });
        }
      }
      lastHeading = null;
      lastParaLine = null;
      afterDiamondHeading = false;
      continue;
    }

    const line = el.line;
    if (afterDiamondHeading) {
      afterDiamondHeading = false;
      if (SCRIPT_FONT.test(line.font)) continue;
    }
    const prevLine = lines[i - 1];
    const nextLine = lines[i + 1];
    let level = opts.headings === false ? 0 : styles.headingLevel(line, prevLine, nextLine);
    // A line that opens with a bullet is an item of a list, however its words are set.
    if (level && /^\s*[•●▪◦‣]\s*/.test(lineText(line))) level = 0;
    // A table's caption (`Table 2-3: Creator Deity Epithet`), set bold on a line of its own.
    const captioned =
      opts.headings !== false &&
      line.cells.length === 1 &&
      !!captionParts(lineText(line)) &&
      lineText(line).length <= 110 &&
      (level > 0 || line.cells[0].spans.every((sp) => sp.bold));
    if (captioned && !level) level = 9;
    if (level) {
      flush();
      const rawText = lineText(line);
      // Decorative script glyph echoes set after `⟡` on headings (`Barricade ⟡ Barricade`, `Barbarian ⟡ r 0 < ll`).
      const hasDiamond = rawText.includes("⟡");
      const text = hasDiamond ? rawText.replace(/\s*⟡.*$/, "").trim() : rawText;
      if (hasDiamond) afterDiamondHeading = /⟡\s*$/.test(rawText);
      if (!text) continue;
      const key = styleKey(line);
      if (
        lastHeading &&
        lastHeading.block.style === key &&
        line.page === lastHeading.line.page &&
        line.base - lastHeading.line.base < 1.6 * line.size &&
        line.base > lastHeading.line.base &&
        out[out.length - 1] === lastHeading.block
      ) {
        lastHeading.block.text += " " + text;
        lastHeading.line = line;
      } else {
        const block: Extract<Block, { type: "heading" }> = {
          type: "heading",
          level,
          text,
          page: line.page,
          style: key,
        };
        if (captioned) block.caption = true;
        out.push(block);
        lastHeading = { line, block };
        if (!captioned) lastProseHeadingLevel = level;
      }
      continue;
    }
    lastHeading = null;

    // Rows of cells without shading behind them: a plain table.
    if (line.cells.length >= 2 && !BULLET.test(lineText(line))) {
      let j = i;
      const run: Line[] = [];
      while (j < elements.length) {
        const l = lines[j];
        if (!l || l.page !== line.page || Math.abs(l.colL - line.colL) > 12) break;
        if (run.length && l.base - run[run.length - 1].base > 2.6 * l.size) break;
        if (l.cells.length < 2 && !(run.length && (lines[j + 1]?.cells.length ?? 0) >= 2 && l.x > line.x + 4)) break;
        if (styles.headingLevel(l, lines[j - 1], lines[j + 1])) break;
        run.push(l);
        j++;
      }
      // (Facts of a stat block or a spell under one another are not a table, however their words are spaced.)
      if (run.filter((l) => l.cells.length >= 2).length >= 3 && !run.some((l) => FACT_LINE.test(lineText(l)))) {
        flush();
        const x = Math.min(...run.map((l) => l.x));
        const r = Math.max(...run.map((l) => l.r));
        const { rows } = tableRows(run, x, r - x);
        if (rows[0]?.length >= 2) {
          pushTable(out, { type: "table", rows, page: line.page });
          i = j - 1;
          lastParaLine = null;
          continue;
        }
      }
    }

    const text = lineText(line);
    let bullet = text.match(BULLET);
    if (bullet && /\d/.test(bullet[1])) {
      const ordMatch = bullet[1].match(/^(\d{1,2})([.)])$/);
      const ordNum = ordMatch ? Number(ordMatch[1]) : 0;
      const ordDelim = ordMatch?.[2] ?? ".";
      const afterBullet = text.slice(bullet[0].length).trim();
      const continuingOrdered = !!list && list.block.ordered && out[out.length - 1] === list.block;
      if (para) {
        const paraText = plain(para.spans);
        const openParens = (paraText.match(/\(/g)?.length ?? 0) - (paraText.match(/\)/g)?.length ?? 0);
        const openBrackets = (paraText.match(/\[/g)?.length ?? 0) - (paraText.match(/\]/g)?.length ?? 0);
        const prevEnded = /[.!?:;"”’\]]\s*$/.test(paraText);
        if (openParens > 0 || openBrackets > 0 || !prevEnded) bullet = null;
      }
      if (bullet && (/^[,.;:!?)}\]]/.test(afterBullet) || !afterBullet)) {
        bullet = null;
      }
      if (bullet) {
        if (continuingOrdered) {
          const expected = (list!.lastNum ?? list!.block.items.length) + 1;
          const prevListText = lineText(list!.last);
          if (
            ordNum !== expected ||
            (list!.delim && ordDelim !== list!.delim) ||
            (!ENDS.test(prevListText) && /^[a-zà-ÿ]/.test(afterBullet))
          ) {
            bullet = null;
          }
        } else if (ordNum !== 1) {
          bullet = null;
        }
      }
    }
    if (bullet) {
      flushPara();
      const spans = lineSpans(line);
      // Drop the bullet itself from the item's text.
      let strip = bullet[0].length;
      while (strip > 0 && spans.length) {
        const take = Math.min(strip, spans[0].text.length);
        spans[0].text = spans[0].text.slice(take);
        strip -= take;
        if (!spans[0].text) spans.shift();
      }
      if (spans[0]) spans[0].text = spans[0].text.replace(/^\s+/, "");
      const ordered = /\d/.test(bullet[1]);
      const ordMatch = ordered ? bullet[1].match(/^(\d{1,2})([.)])$/) : null;
      if (!list || list.block.ordered !== ordered || out[out.length - 1] !== list.block) {
        const block: Extract<Block, { type: "list" }> = { type: "list", ordered, items: [], page: line.page };
        out.push(block);
        list = { block, bulletX: line.x, last: line };
      }
      list.block.items.push(spans);
      list.bulletX = line.x;
      list.last = line;
      if (ordMatch) {
        list.lastNum = Number(ordMatch[1]);
        list.delim = ordMatch[2];
      }
      continue;
    }
    if (list) {
      const jumped =
        line.page !== list.last.page || line.base < list.last.base - 1 || Math.abs(line.colL - list.last.colL) > 12;
      const prevFullLine = list.last.r >= list.last.colL + 0.65 * (list.last.colR - list.last.colL);
      const flushWrap =
        !jumped &&
        Math.abs(line.x - list.bulletX) <= 2.5 &&
        line.base - list.last.base <= 1.35 * line.size &&
        !ENDS.test(lineText(list.last)) &&
        prevFullLine;
      const hangs = jumped
        ? !ENDS.test(lineText(list.last)) && line.x - line.colL > 2.5
        : (line.x > list.bulletX + 2.5 && line.base - list.last.base < 1.7 * line.size) || flushWrap;
      if (hangs) {
        appendLine(list.block.items[list.block.items.length - 1], lineSpans(line));
        list.last = line;
        continue;
      }
      flushList();
    }

    // The line above an entity's opening line is its name: a paragraph of its own.
    const named = !!nextLine && opensEntity(lineText(nextLine)) && text.length <= 70 && !ENDS.test(text);
    if (
      para &&
      (named || breaksPara(para.lines[para.lines.length - 1], line, para.lines.length, styles, para.lines[0]))
    )
      flushPara();
    if (!para) {
      para = { spans: [], lines: [], page: line.page };
      pushSpans(para.spans, lineSpans(line));
    } else appendLine(para.spans, lineSpans(line));
    para.lines.push(line);
  }
  flush();
  return out;
}

/** A sidebar's title and text. Lines set apart from its body text by their look are its headings. */
function sideBlocks(box: Box, styles: StyleBook): { title?: string; blocks: Block[] } {
  const lines = box.lines;
  if (!lines.length) return { blocks: [] };
  const chars = new Map<string, number>();
  for (const l of lines) {
    const key = `${family(l.font)}|${Math.round(l.size * 2) / 2}`;
    chars.set(key, (chars.get(key) ?? 0) + lineText(l).length);
  }
  const [fam, sizeText] = ([...chars.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? "|10").split("|");
  const size = Number(sizeText);
  const gaps = new Map<number, number>();
  for (let i = 1; i < lines.length; i++) {
    const dy = Math.round((lines[i].base - lines[i - 1].base) * 2) / 2;
    if (dy > 0.8 * size && dy < 2.2 * size) gaps.set(dy, (gaps.get(dy) ?? 0) + 1);
  }
  const leading = [...gaps.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? size * 1.25;
  const isHead = (l: Line) => {
    const text = lineText(l);
    if (l.cells.length !== 1 || text.length > 70 || /[.,;]$/.test(text)) return false;
    return l.size >= size * 1.1 || (family(l.font) !== fam && l.size >= size * 0.97);
  };
  const inner: StyleBook = {
    bodySize: size,
    bodyFamily: fam,
    leading,
    ranks: [],
    headingLevel: (l) => (isHead(l) ? 4 : 0),
  };
  const blocks = toBlocks(
    lines.map((line) => ({ kind: "line", line }) as Element),
    { styles: inner }
  );
  let title: string | undefined;
  if (blocks[0]?.type === "heading") {
    title = blocks[0].text;
    blocks.shift();
  }
  void styles;
  return { title, blocks };
}

export type { Seg };
