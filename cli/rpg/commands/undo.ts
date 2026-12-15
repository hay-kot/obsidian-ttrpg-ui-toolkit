/**
 * `rpg undo <note>` — the note put back as it was before the CLI's last write
 * to it. Every write keeps the old text in `.rpg-backups/cli` (the last 40
 * writes, all notes together); undo writes that text back, keeping the
 * current one as a backup too, so a second undo redoes. `--list` shows the
 * backups of the note, newest first; `--to N` goes back to the Nth.
 */

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Ctx } from "../app";
import { writeNote } from "../write";

export interface UndoView {
  note: string;
  backups: Array<{ n: number; at: string; file: string }>;
  restored?: { n: number; at: string };
  written: boolean;
  /** What the restore changes: lines taken out, and lines put back. */
  diff: { removed: string[]; added: string[] };
}

/** A note's path in the vault: the note a name resolves to, or a path as given (the GM notebook under `.gm/`). */
function pathOf(ctx: Ctx, ref: string): string {
  const direct = ref.replace(/^\/+/, "");
  if (existsSync(join(ctx.root, direct))) return direct;
  if (existsSync(join(ctx.root, `${direct}.md`))) return `${direct}.md`;
  return ctx.note(ref).path;
}

const stampOf = (file: string) => {
  const m = file.match(/^(\d{4}-\d{2}-\d{2})T(\d{2})-(\d{2})-(\d{2})/);
  return m ? `${m[1]} ${m[2]}:${m[3]}:${m[4]} UTC` : file.split(" ")[0];
};

/** The lines that differ between two texts, as a middle block between a shared start and a shared end. */
export function lineDiff(from: string, to: string): UndoView["diff"] {
  const a = from.split("\n");
  const b = to.split("\n");
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let ea = a.length;
  let eb = b.length;
  while (ea > start && eb > start && a[ea - 1] === b[eb - 1]) {
    ea--;
    eb--;
  }
  const x = a.slice(start, ea);
  const y = b.slice(start, eb);
  // A short middle gets a line diff (a moved block is one line out, one line in); a long one is shown whole.
  if (x.length * y.length > 250_000) return { removed: x, added: y };
  const lcs = Array.from({ length: x.length + 1 }, () => new Array<number>(y.length + 1).fill(0));
  for (let i = x.length - 1; i >= 0; i--)
    for (let j = y.length - 1; j >= 0; j--)
      lcs[i][j] = x[i] === y[j] ? lcs[i + 1][j + 1] + 1 : Math.max(lcs[i + 1][j], lcs[i][j + 1]);
  const removed: string[] = [];
  const added: string[] = [];
  let i = 0;
  let j = 0;
  while (i < x.length || j < y.length) {
    if (i < x.length && j < y.length && x[i] === y[j]) {
      i++;
      j++;
    } else if (j < y.length && (i === x.length || lcs[i][j + 1] >= lcs[i + 1][j])) added.push(y[j++]);
    else removed.push(x[i++]);
  }
  return { removed, added };
}

export function undoNote(ctx: Ctx, ref: string, o: { list?: boolean; to?: number; dry?: boolean } = {}): UndoView {
  const path = pathOf(ctx, ref);
  const dir = join(ctx.root, ".rpg-backups", "cli");
  const suffix = ` ${path.replace(/[\\/]/g, "__")}`;
  const files = existsSync(dir)
    ? readdirSync(dir)
        .filter((f) => f.endsWith(suffix))
        .sort()
        .reverse()
    : [];
  const backups = files.map((file, i) => ({ n: i + 1, at: stampOf(file), file }));
  const current = existsSync(join(ctx.root, path)) ? readFileSync(join(ctx.root, path), "utf8") : "";
  if (o.list) return { note: path, backups, written: false, diff: { removed: [], added: [] } };
  if (!backups.length)
    throw new Error(`No backup of ${path} in .rpg-backups/cli: the CLI has not written it (or not lately).`);
  const n = o.to ?? 1;
  const pick = backups[n - 1];
  if (!pick)
    throw new Error(`${path} has ${backups.length} backup${backups.length === 1 ? "" : "s"}; there is no ${n}.`);
  const text = readFileSync(join(dir, pick.file), "utf8");
  const diff = lineDiff(current, text);
  let written = false;
  if (!o.dry && text !== current) {
    writeNote(ctx.root, path, text);
    written = true;
  }
  return { note: path, backups, restored: { n: pick.n, at: pick.at }, written, diff };
}

export function renderUndo(v: UndoView, o: { list?: boolean; dry?: boolean } = {}): string {
  if (o.list) {
    if (!v.backups.length) return `No backup of ${v.note}.`;
    return [
      `Backups of ${v.note}, newest first (rpg undo <note> --to N):`,
      ...v.backups.map((b) => `  ${b.n}. ${b.at}`),
    ].join("\n");
  }
  const out = [
    v.written
      ? `${v.note} is back as it was at ${v.restored!.at} (backup ${v.restored!.n}). Undo again to redo.`
      : o.dry
        ? `Dry run: ${v.note} would go back to ${v.restored!.at} (backup ${v.restored!.n}).`
        : `${v.note} is already as it was at ${v.restored!.at}.`,
  ];
  const cut = (lines: string[], mark: string) =>
    lines.length > 12
      ? [...lines.slice(0, 12).map((l) => `${mark} ${l}`), `  … ${lines.length - 12} more`]
      : lines.map((l) => `${mark} ${l}`);
  if (v.diff.removed.length || v.diff.added.length)
    out.push("", ...cut(v.diff.removed, "-"), ...cut(v.diff.added, "+"));
  return out.join("\n");
}
