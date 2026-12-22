/**
 * `rpg blocks <note>` — a session log cut into its blocks, each with an id
 * (`b12`, and `b12.3` for its third line), the way a browser snapshot names
 * what can be clicked: read the list, then name the block to change.
 * `--prose` tells each block as the prose view does.
 *
 * `rpg block <note> <id>` — one block, its lines numbered; with an edit
 * (`--text`, `--words`, `--replace … --with …`, `--tag`, `--untag`,
 * `--delete`, `--after`, `--before`) it is changed in the note (a backup is
 * kept in `.rpg-backups/cli`). A line that holds dice is never changed or
 * written unless `--dice` says the player rolled them.
 */

import { readFileSync } from "node:fs";
import {
  blockGist,
  blockProse,
  editBlock,
  findBlock,
  holdsDice,
  logBlocksOf,
  moveBlock,
  type BlockEdit,
  type LogBlock,
} from "lib/domains/session-log/log-blocks";
import { effectLine, effectWarnings, openEffects } from "lib/domains/session-log/effects";
import { explainRoll, type RollExplained } from "lib/domains/session-log/roll-explain";
import type { Ctx } from "../app";
import { writeNote } from "../write";

/** Where the nth `rpg log` block's body sits among the note's lines. */
export interface LogBody {
  path: string;
  text: string;
  /** Which log (from 1) and how many there are. */
  nth: number;
  logs: number;
  /** The body's first line in the note (0-based), and its lines. */
  from: number;
  body: string;
}

export function logBody(ctx: Ctx, ref: string, nth?: number): LogBody {
  const file = ctx.note(ref);
  const text = ctx.vault.readSync(file);
  const all = text.split("\n");
  const fences: Array<{ from: number; to: number }> = [];
  for (let i = 0; i < all.length; i++) {
    const open = all[i].match(/^(`{3,})\s*rpg\s+([\w.-]+)/);
    if (!open) continue;
    let close = i + 1;
    while (close < all.length && !new RegExp(`^${open[1]}\\s*$`).test(all[close])) close++;
    if (open[2] === "log") {
      // The plugin's reading: a `---` line ends a YAML header; with none, the whole block is the log.
      let from = i + 1;
      for (let k = i + 1; k < close; k++)
        if (all[k] === "---") {
          from = k + 1;
          break;
        }
      fences.push({ from, to: close });
    }
    i = close;
  }
  if (fences.length === 0) throw new Error(`${file.path} has no rpg log block.`);
  // Play goes on in the last log, as rpg gm reads it.
  const n = nth && nth > 0 ? Math.min(nth, fences.length) : fences.length;
  const f = fences[n - 1];
  return { path: file.path, text, nth: n, logs: fences.length, from: f.from, body: all.slice(f.from, f.to).join("\n") };
}

export interface BlocksOptions {
  nth?: number;
  prose?: boolean;
  /** In prose, leave out the blocks that are all machinery. */
  story?: boolean;
  scene?: string;
  kind?: string;
  last?: number;
  from?: string;
  /** Only blocks whose lines hold this (words, case ignored; or /a regex/). */
  grep?: string;
}

export interface BlocksView {
  note: string;
  log: number;
  logs: number;
  total: number;
  blocks: Array<{
    id: string;
    kind: string;
    scene?: string;
    /** Its first line in the note, 1-based, as an editor counts. */
    line: number;
    lines: string[];
    prose: string[];
  }>;
}

export function listBlocks(ctx: Ctx, ref: string, o: BlocksOptions = {}): BlocksView {
  const lb = logBody(ctx, ref, o.nth);
  let blocks = logBlocksOf(lb.body);
  const total = blocks.length;
  if (o.scene) {
    const s = o.scene.trim().toLowerCase();
    blocks = blocks.filter((b) => {
      const sc = (b.scene ?? "").toLowerCase();
      return sc === s || sc.startsWith(`${s} `) || sc.includes(s);
    });
  }
  if (o.kind) blocks = blocks.filter((b) => b.kind.startsWith(o.kind!));
  if (o.from) {
    const at = blocks.findIndex((b) => b.id === findBlock(logBlocksOf(lb.body), o.from!).block.id);
    if (at >= 0) blocks = blocks.slice(at);
  }
  if (o.grep) {
    const re = grepOf(o.grep);
    blocks = blocks.filter((b) => b.lines.some((l) => re.test(l)));
  }
  if (o.last && o.last > 0) blocks = blocks.slice(-o.last);
  return {
    note: lb.path,
    log: lb.nth,
    logs: lb.logs,
    total,
    blocks: blocks.map((b) => view(b, lb.from)),
  };
}

const view = (b: LogBlock, from: number) => ({
  id: b.id,
  kind: b.kind,
  ...(b.scene ? { scene: b.scene } : {}),
  line: from + b.start + 1,
  lines: b.lines,
  prose: blockProse(b),
});

/** `/regex/` as written, else the words as they are, case ignored. */
function grepOf(text: string): RegExp {
  const re = text.match(/^\/(.+)\/([a-z]*)$/);
  if (re) return new RegExp(re[1], re[2].includes("i") ? re[2] : `${re[2]}i`);
  return new RegExp(text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
}

export function renderBlocks(v: BlocksView, o: BlocksOptions = {}): string {
  const out: string[] = [
    `# ${v.note} — log ${v.log} of ${v.logs} · ${v.blocks.length === v.total ? v.total : `${v.blocks.length} of ${v.total}`} blocks`,
    "",
  ];
  let scene: string | undefined;
  for (const b of v.blocks) {
    if (b.scene !== scene) {
      scene = b.scene;
      if (o.prose && !b.prose.some((p) => p.startsWith("## ")))
        out.push(...(out[out.length - 1] === "" ? [] : [""]), `## ${scene ?? "(before the first scene)"}`, "");
    }
    if (o.prose) {
      if (b.prose.length === 0) {
        if (!o.story) out.push(`[${b.id}] · ${gist(b.lines)}`);
        continue;
      }
      for (const p of b.prose) {
        if (p.startsWith("## ")) out.push("", p, "", `[${b.id}] · ${gist(b.lines)}`);
        else out.push(`[${b.id}] ${p}`);
      }
      continue;
    }
    out.push(`[${b.id}] ${b.kind}${b.scene ? ` · ${b.scene}` : ""} · line ${b.line}`);
    b.lines.forEach((l, k) => out.push(`  ${k + 1}  ${l}`));
  }
  out.push(
    "",
    o.prose
      ? "Show one: rpg log block <note> <id>. Edit it: rpg log edit <note> <id> --words|--text|--replace … --with …|--tag|--untag|--delete|--after|--before."
      : "A line is <id>.<n> (b12.3). Edit one: rpg log edit <note> <id> --words|--text|--replace … --with …|--tag|--untag|--delete|--after|--before."
  );
  return out.join("\n");
}

const gist = (lines: string[]) => blockGist({ lines } as LogBlock);

export interface BlockOptions {
  nth?: number;
  text?: string;
  words?: string;
  replace?: string;
  with?: string;
  tag?: string[];
  untag?: string[];
  delete?: boolean;
  after?: string;
  before?: string;
  file?: string;
  dry?: boolean;
  dice?: boolean;
  /** Move the block (or line) after or before another. */
  moveAfter?: string;
  moveBefore?: string;
  /** Read its rolls back: faces, kept dice, modifiers, natural d20, outcome, open effects. */
  explain?: boolean;
}

export interface BlockView {
  note: string;
  log: number;
  id: string;
  block: BlocksView["blocks"][number] | null;
  /** The edits made, said plainly; empty when only shown. */
  changes: string[];
  /** Blocks the lines put in (--after, --before) became, with their ids. */
  added: Array<BlocksView["blocks"][number]>;
  /** Its rolls read back (--explain). */
  rolls?: Array<{ id: string; line: string; explained: RollExplained | null; effects: string[]; warnings: string[] }>;
  written: boolean;
}

const linesOf = (text: string) => text.replace(/\s+$/, "").split("\n");

/** The edits the options ask for, in the order they are made. */
function editsOf(o: BlockOptions): BlockEdit[] {
  const fromFile = () => (o.file ? linesOf(readFileSync(o.file === "-" ? 0 : o.file, "utf8")) : undefined);
  const edits: BlockEdit[] = [];
  if (o.replace !== undefined) {
    if (o.with === undefined) throw new Error("--replace needs --with (the text to put in its place).");
    edits.push({ kind: "replace", from: o.replace, to: o.with });
  }
  if (o.words !== undefined) edits.push({ kind: "words", text: o.words });
  const body = o.text !== undefined ? linesOf(o.text) : undefined;
  if (o.text !== undefined || (o.file && o.after === undefined && o.before === undefined))
    edits.push({ kind: "text", lines: body ?? fromFile()! });
  for (const t of o.tag ?? []) edits.push({ kind: "tag", tag: t });
  for (const k of o.untag ?? []) edits.push({ kind: "untag", key: k });
  if (o.after !== undefined) edits.push({ kind: "after", lines: o.after ? linesOf(o.after) : (fromFile() ?? []) });
  if (o.before !== undefined) edits.push({ kind: "before", lines: o.before ? linesOf(o.before) : (fromFile() ?? []) });
  if (o.delete) edits.push({ kind: "delete" });
  for (const e of edits)
    if ((e.kind === "after" || e.kind === "before") && e.lines.every((l) => !l.trim()))
      throw new Error(`Nothing to put ${e.kind}: give the lines, or --file <path>.`);
  return edits;
}

export function blockCommand(ctx: Ctx, ref: string, id: string, o: BlockOptions = {}): BlockView {
  if (!id) throw new Error("Give a block id (b12, or b12.3 for a line): list them with rpg log blocks <note>.");
  const lb = logBody(ctx, ref, o.nth);
  const edits = editsOf(o);
  let body = lb.body;
  const changes: string[] = [];
  const inserted: Array<{ at: number; count: number }> = [];
  for (const e of edits) {
    const r = editBlock(body, id, e, { dice: o.dice });
    body = r.body;
    changes.push(r.said);
    if (r.inserted) inserted.push(r.inserted);
  }
  const moving = o.moveAfter ?? o.moveBefore;
  if (moving) {
    if (edits.length) throw new Error("Move a block on its own, not with another change.");
    if (o.moveAfter && o.moveBefore) throw new Error("Give --move-after or --move-before, not both.");
    const r = moveBlock(body, id, moving, o.moveAfter ? "after" : "before");
    // A move changes where lines stand, never how many there are: refuse to write one that would.
    const sorted = (b: string) => b.split("\n").sort().join("\n");
    if (sorted(r.body) !== sorted(body)) throw new Error(`Moving ${id} would add or lose lines; nothing written.`);
    body = r.body;
    changes.push(r.said);
    inserted.push(r.inserted!);
  }
  const blockId = id.trim().toLowerCase().split(".")[0];
  const now = moving ? null : (logBlocksOf(body).find((b) => b.id === blockId) ?? null);
  if (!now && edits.length === 0) findBlock(logBlocksOf(body), id);
  let written = false;
  if ((edits.length || moving) && !o.dry && body !== lb.body) {
    const all = lb.text.split("\n");
    const count = lb.body.split("\n").length;
    all.splice(lb.from, count, ...body.split("\n"));
    writeNote(ctx.root, lb.path, all.join("\n"));
    written = true;
  }
  return {
    note: lb.path,
    log: lb.nth,
    id: blockId,
    block: now ? view(now, lb.from) : null,
    changes,
    added: logBlocksOf(body)
      .filter((b) => (moving || b.id !== blockId) && inserted.some((r) => b.start >= r.at && b.start < r.at + r.count))
      .map((b) => view(b, lb.from)),
    written,
    ...(o.explain && now ? { rolls: rollsOf(body, now) } : {}),
  };
}

/** A block's roll lines read back, with the standing effects open where each stands. */
function rollsOf(body: string, block: LogBlock): NonNullable<BlockView["rolls"]> {
  const all = body.split("\n");
  const out: NonNullable<BlockView["rolls"]> = [];
  block.lines.forEach((line, k) => {
    if (!holdsDice(line)) return;
    const effects = openEffects(all.slice(0, block.start + k).join("\n"));
    out.push({
      id: `${block.id}.${k + 1}`,
      line: line.trim(),
      explained: explainRoll(line),
      effects: effects.map(effectLine),
      warnings: effectWarnings(effects, [line.trim()]),
    });
  });
  return out;
}

function renderRoll(r: NonNullable<BlockView["rolls"]>[number]): string[] {
  const out = [`${r.id}  ${r.line}`];
  const e = r.explained;
  if (!e) {
    out.push("    (an oracle, table or generator line: its dice are read as they are written)");
    return out;
  }
  for (const p of e.pools) {
    const faces = p.faces ? p.faces.join(", ") : "not shown";
    const kept = p.kept && p.faces && p.kept.length !== p.faces.length ? `, kept ${p.kept.join(", ")}` : "";
    out.push(`    ${p.term}: ${faces}${kept}`);
  }
  if (e.modifier) out.push(`    modifier ${e.modifier > 0 ? "+" : ""}${e.modifier}`);
  if (e.multiplier !== 1) out.push(`    times ${e.multiplier}`);
  if (e.natural === undefined && e.naturalRange)
    out.push(`    natural d20: ${e.naturalRange[0]} to ${e.naturalRange[1]} (the other dice are not shown)`);
  if (e.natural !== undefined)
    out.push(`    natural d20: ${e.natural}${e.natural === 20 ? " (a 20)" : e.natural === 1 ? " (a 1)" : ""}`);
  if (e.versus)
    out.push(
      `    ${e.total} vs ${e.versus.threshold}: ${e.versus.expected}${e.versus.outcome ? ` (written: ${e.versus.outcome})` : ""}`
    );
  if (/\(by hand\)/.test(r.line)) out.push("    set by hand, not rolled by the CLI");
  for (const p of e.problems) out.push(`    ! ${p}`);
  if (r.effects.length) out.push(`    open effects: ${r.effects.join("; ")}`);
  for (const w of r.warnings) out.push(`    ! ${w}`);
  return out;
}

export function renderBlock(v: BlockView, o: BlockOptions = {}): string {
  const out: string[] = [];
  if (v.changes.length)
    out.push(
      ...v.changes.map((c) => `- ${c}`),
      v.written ? `Written to log ${v.log} of ${v.note}.` : o.dry ? "Dry run: nothing written." : "Nothing changed.",
      ""
    );
  if (!v.block) {
    if (v.added.length && v.changes.some((c) => / moved /.test(c))) {
      out.push("Where it stands now (ids around it have moved: list again):", "");
      for (const b of v.added)
        out.push(
          `[${b.id}] ${b.kind}${b.scene ? ` · ${b.scene}` : ""} · line ${b.line}`,
          ...b.lines.map((l, k) => `  ${b.id}.${k + 1}  ${l}`)
        );
    } else out.push(`${v.id} is gone.`);
    return out.join("\n");
  }
  const show = (b: BlocksView["blocks"][number]) => {
    out.push(`[${b.id}] ${b.kind}${b.scene ? ` · ${b.scene}` : ""} · line ${b.line}`);
    b.lines.forEach((l, k) => out.push(`  ${b.id}.${k + 1}  ${l}`));
    if (b.prose.length) out.push("", "Prose:", ...b.prose.map((p) => `  ${p}`));
  };
  show(v.block);
  if (v.rolls) {
    out.push("", v.rolls.length ? "Rolls:" : "No rolls in this block.");
    for (const r of v.rolls) out.push(...renderRoll(r));
  }
  if (v.added.length) {
    out.push("", `New block${v.added.length === 1 ? "" : "s"} (ids after ${v.id} have moved: list again):`);
    for (const b of v.added) {
      out.push("");
      show(b);
    }
  }
  return out.join("\n");
}
