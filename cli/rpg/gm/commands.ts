/**
 * `rpg gm …` — what an LLM needs to run a session as its Game Master: where
 * play stands, the GM Screen's cards played with dice rolled here, the books
 * consulted, prep and reasoning kept in a notebook of `rpg draft` blocks, and
 * lines added to the session's log.
 */

import { existsSync, mkdirSync, readdirSync, readFileSync, rmdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { parseSessionLogBlock } from "lib/domains/session-log";
import { effectLine, effectWarnings, openEffects } from "lib/domains/session-log/effects";
import { actionRollSpot } from "lib/domains/session-log/log-blocks";
import type { Ctx } from "../app";
import { blockCommand, logBody } from "../commands/blocks";
import { logState, renderLog } from "../commands/log";
import { prefsForGm, readPrefs } from "lib/domains/gm-link/prefs";
import { fencesOf } from "../fences";
import type { TFile } from "../obsidian-node";
import { appendToFence, readNote, setFrontmatter, writeNote } from "../write";
import {
  type GmMode,
  modeOf,
  notebookPath,
  type PrepChange,
  prepBody,
  readNotebook,
  upsertPrep,
  writeNotebook,
} from "./notebook";
import { findCard, playCard, rollDice, slotsOf, type SetRoll } from "./play";
import { partyReactions } from "./reactions";
import { loadScreen, type Screen } from "./screen";
import { finishLines, gmState } from "./state";

export interface GmOptions {
  set: string[];
  pick: string[];
  into?: string;
  dry: boolean;
  /** Which log of the note, from 1; 0 for the last. */
  nth: number;
  label?: string;
  /** Damage the target takes halved (resistance) or doubled (vulnerability). */
  resist?: string;
  when?: string;
  status?: string;
  attach: string[];
  ask?: string;
  map?: string;
  level?: string;
  hex: string[];
  note: string[];
  file?: string;
  dice: boolean;
  all: boolean;
  /** A roll not rolled here: the total it came to (`--result`) or its faces (`--faces 12,3`). */
  result?: string;
  faces?: string;
  /** Why a roll is set by hand: kept in the notebook. */
  why?: string;
  /** Put the line after this log block (`b215`) instead of at the end; `@` or `@Talon`: with the last action's rolls, before its `=>`. */
  after?: string;
}

interface Session {
  file: TFile;
  screen: Screen | null;
  body: string;
  /** Which log of the note this is, from 1 (the last one when none was asked for). */
  nth: number;
  gmRef?: string;
  mode: GmMode;
}

async function open(ctx: Ctx, ref: string, nth: number): Promise<Session> {
  const file = ctx.note(ref);
  const logs = fencesOf(ctx.vault.readSync(file), "log");
  if (logs.length === 0) throw new Error(`${file.path} has no rpg log block.`);
  // No log named (0): the last one, where play goes on.
  const index = nth > 0 ? Math.min(nth, logs.length) : logs.length;
  const body = parseSessionLogBlock(logs[index - 1]).body;
  const fm = ctx.metadataCache.frontmatterOf(file) ?? {};
  return {
    file,
    nth: index,
    screen: await loadScreen(ctx, file),
    body,
    gmRef: typeof fm.gm === "string" ? fm.gm : undefined,
    mode: modeOf(ctx, file),
  };
}

function needScreen(s: Session): Screen {
  if (!s.screen) throw new Error(`${s.file.path} names no GM Screen (gm: "[[…]]" in its frontmatter).`);
  return s.screen;
}

/** Where rolled lines go: the session's log, or a prep draft of the notebook. Never nowhere. */
function destination(into: string | undefined): { log: true } | { draft: string } {
  if (!into)
    throw new Error(
      'Say where the lines go: --into log (the session\'s log, the player sees it) or --into "<prep title>" (a draft in the GM notebook). A roll is always written down.'
    );
  return into.trim().toLowerCase() === "log" ? { log: true } : { draft: into.trim() };
}

function stamp(_ctx: Ctx, s: Session): string {
  const scenes = [...s.body.matchAll(/^(?:=>\s*)?(S\d+[a-z]?)\b/gm)];
  return [scenes[scenes.length - 1]?.[1] ?? "", new Date().toISOString().slice(0, 10)].filter(Boolean).join(" · ");
}

function write(
  ctx: Ctx,
  s: Session,
  nth: number,
  into: string | undefined,
  lines: string[],
  change: PrepChange = {}
): string {
  const to = destination(into);
  if ("log" in to) {
    const text = ctx.vault.readSync(s.file);
    writeNote(ctx.root, s.file.path, appendToFence(text, "log", nth, lines));
    return `Written to the log of ${s.file.path}.`;
  }
  const nb = readNotebook(ctx, s.file, s.mode);
  const prep = upsertPrep(nb, s.gmRef, to.draft, { ...change, lines, made: stamp(ctx, s) });
  writeNotebook(ctx, s.file, nb);
  return `Written to the draft "${prep.title}" (${prep.status}) in ${nb.path}.`;
}

/** The lines a draft holds, so what is played into it reads the dials it moved. */
function context(ctx: Ctx, s: Session, into: string | undefined): string {
  if (!into || into.trim().toLowerCase() === "log") return s.body;
  const prep = readNotebook(ctx, s.file, s.mode).prep.find((p) => p.title.toLowerCase() === into.trim().toLowerCase());
  return prep ? `${s.body}\n${prepBody(prep)}` : s.body;
}

const pairs = (set: string[]): Record<string, string> =>
  Object.fromEntries(
    set.map((kv) => {
      const at = kv.indexOf("=");
      if (at < 1) throw new Error(`--set takes name=value (got "${kv}").`);
      return [kv.slice(0, at).trim(), kv.slice(at + 1).trim()];
    })
  );

export async function gmCards(
  ctx: Ctx,
  ref: string,
  words: string,
  o: GmOptions
): Promise<{ value: unknown; text: string }> {
  const s = await open(ctx, ref, o.nth);
  const screen = needScreen(s);
  const want = words.toLowerCase().split(/\s+/).filter(Boolean);
  const cards = screen.cards
    .filter((c) => !c.kind)
    .map((c) => ({ name: c.name, stack: c.stack, summary: c.summary, slots: slotsOf(c) }))
    .filter((c) => {
      const hay =
        `${c.name} ${c.stack} ${c.summary ?? ""} ${c.slots.flatMap((sl) => [...(sl.options ?? []), ...Object.values(sl.optionsBy ?? {}).flat()]).join(" ")}`.toLowerCase();
      return want.every((w) => hay.includes(w));
    });
  const slotText = (sl: (typeof cards)[number]["slots"][number]) => {
    const options = (sl.options ?? []).filter(
      (x) => !want.length || want.some((w) => x.toLowerCase().includes(w)) || (sl.options?.length ?? 0) <= 12
    );
    const shown = options.length
      ? `=<${options.slice(0, 24).join("|")}${options.length < (sl.options?.length ?? 0) || options.length > 24 ? "|…" : ""}>`
      : sl.options
        ? "=<…>"
        : "=…";
    return `${sl.optional ? "[" : ""}${sl.name}${shown}${sl.optional ? "]" : ""}`;
  };
  const text = cards.length
    ? cards
        .map(
          (c) =>
            `- **${c.name}** (${c.stack})${c.summary ? `: ${c.summary}` : ""}${c.slots.length ? `\n  slots: ${c.slots.map(slotText).join(" ")}` : ""}`
        )
        .join("\n")
    : "No card matches. Try fewer words, or none for all of them.";
  return { value: cards, text };
}

export async function gmPlay(
  ctx: Ctx,
  ref: string,
  cardName: string,
  o: GmOptions
): Promise<{ value: unknown; text: string }> {
  const s = await open(ctx, ref, o.nth);
  const screen = needScreen(s);
  const card = findCard(screen, cardName);
  if (o.dry) {
    const slots = slotsOf(card);
    return {
      value: { card: card.name, slots, template: card.template },
      text: [
        `# ${card.name} (${card.stack})`,
        card.summary ?? "",
        "",
        "Slots:",
        ...slots.map(
          (sl) => `- ${sl.name}${sl.optional ? " (optional)" : ""}${sl.options ? `: ${sl.options.join(" | ")}` : ""}`
        ),
        "",
        "Writes:",
        "```",
        card.template,
        "```",
      ].join("\n"),
    };
  }
  destination(o.into);
  const before = context(ctx, s, o.into);
  // A card that waits for a pick keeps its dice: played again with the same
  // --set, it rolls the same numbers, so a pick can't be used to re-roll.
  const key = JSON.stringify({ card: card.name, set: [...o.set].sort(), into: o.into ?? "log", nth: s.nth });
  const pending = readPending(ctx, s.file.basename);
  const seed = pending[key] ?? Math.floor(Math.random() * 2 ** 31);
  const played = playCard(screen, card, before, pairs(o.set), o.pick, seededRng(seed));
  if (played.lines.every((l) => !l.trim()))
    throw new Error(`"${card.name}" writes nothing with what was given. See its slots: rpg gm play … --dry`);
  if (played.waiting.length) {
    writePending(ctx, s.file.basename, { ...pending, [key]: seed });
    return {
      value: { ...played, written: false },
      text: [
        `"${card.name}" waits for a pick; nothing is written yet. Play it again with the same --set and:`,
        ...played.waiting.map((w) => `  --pick <${w.options.join(" | ")}>     (for: ${w.line.split("[")[0].trim()})`),
        "Picks are taken in order, one --pick for each dropdown as it comes up.",
        "The dice already rolled are kept: playing it again with the same --set rolls the same numbers.",
      ].join("\n"),
    };
  }
  if (key in pending) {
    const rest = { ...pending };
    delete rest[key];
    writePending(ctx, s.file.basename, rest);
  }
  const done = finishLines(screen, before, played.lines);
  // A draft does not hold the session's log: its questions say the Chaos Factor they were asked at.
  if (!("log" in destination(o.into))) {
    const cf = gmState(screen, before).dials.find((d) => d.key === "CF")?.current;
    if (cf !== undefined)
      done.lines = done.lines.map((l) => (/^\? (?!\[CF)/.test(l) ? `? [CF:${cf}] ${l.slice(2)}` : l));
  }
  const where = write(ctx, s, s.nth, o.into, done.lines);
  const standing = openEffects(s.body);
  return {
    value: { card: played.card, lines: done.lines, reads: done.notes, written: where, conclude: played.conclusions },
    text: [
      "```",
      ...done.lines,
      "```",
      ...done.notes.map((n) => `Reads: ${n}`),
      where,
      ...effectsText(standing, done.lines),
      ...(played.conclusions.length
        ? [
            "",
            "Now read the rolls in the scene's context and write what they come to (rpg gm say, or --note on the draft):",
            ...played.conclusions.map((c) => `  ${c}`),
          ]
        : []),
    ].join("\n"),
  };
}

/** A seeded random stream (mulberry32): the same seed gives the same dice. */
export function seededRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function pendingPath(ctx: Ctx, session: string): string {
  return join(ctx.root, ".rpg-backups", "gm-pending", `${session}.json`);
}

function readPending(ctx: Ctx, session: string): Record<string, number> {
  const path = pendingPath(ctx, session);
  if (!existsSync(path)) return {};
  try {
    return JSON.parse(readFileSync(path, "utf8")) as Record<string, number>;
  } catch {
    return {};
  }
}

function writePending(ctx: Ctx, session: string, pending: Record<string, number>): void {
  const path = pendingPath(ctx, session);
  if (!Object.keys(pending).length) {
    if (existsSync(path)) rmSync(path);
    return;
  }
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify(pending, null, 2));
}

/**
 * A damage roll the target takes otherwise: `1d8+4=8 -> 4 (halved)`. The log's
 * HP tracking applies the number written after the arrow.
 */
export function takenAs(line: string, resist: string | undefined): string {
  if (!resist) return line;
  const how = resist.trim().toLowerCase();
  if (!/^(half|halved|resist(ance)?|double|doubled|vulnerab(le|ility))$/.test(how))
    throw new Error(`--resist takes half or double, not "${resist}".`);
  if (/ vs /.test(line)) throw new Error("--resist is for a damage roll, not one against a number.");
  const m = line.match(/=(\d+)(\s*\(.*\))?$/);
  if (!m) throw new Error(`Not a damage roll: ${line}`);
  const total = parseInt(m[1], 10);
  const half = /^(half|halved|resist)/.test(how);
  const taken = half ? Math.floor(total / 2) : total * 2;
  return `${line.slice(0, m.index)}=${total} -> ${taken} (${half ? "halved" : "doubled"})${m[2] ?? ""}`;
}

export async function gmRoll(
  ctx: Ctx,
  ref: string,
  expr: string,
  o: GmOptions
): Promise<{ value: unknown; text: string }> {
  const s = await open(ctx, ref, o.nth);
  // A line put after a block goes to the log.
  if (o.after && !o.into) o = { ...o, into: "log" };
  destination(o.into);
  const set = setRollOf(o);
  const line = takenAs(rollDice(expr, o.label, Math.random, set), o.resist);
  let where: string;
  if (o.after?.trim().startsWith("@")) {
    // `--after @` / `--after @Talon`: with the action's rolls, before its outcome.
    if (!("log" in destination(o.into))) throw new Error("--after puts a line in the log: leave --into as log.");
    const who = o.after.trim().slice(1);
    const spot = actionRollSpot(logBody(ctx, s.file.path, s.nth).body, who || undefined);
    blockCommand(ctx, s.file.path, spot.id, { nth: s.nth, [spot.where]: line, dice: true });
    where = `Written to the log of ${s.file.path}, with the action \`${spot.action.slice(0, 80)}\` (${spot.where} ${spot.id}).`;
  } else if (o.after) {
    if (!("log" in destination(o.into))) throw new Error("--after puts a line in the log: leave --into as log.");
    const placed = blockCommand(ctx, s.file.path, o.after, { nth: s.nth, after: line, dice: true });
    where = `Written to the log of ${s.file.path}, after ${placed.id}${placed.added[0] ? ` (now ${placed.added[0].id}; ids after it have moved)` : ""}.`;
  } else where = write(ctx, s, s.nth, o.into, [line]);
  if (set) {
    // A roll that was not rolled here leaves its reason where the GM's reasons go.
    const nb = readNotebook(ctx, s.file, s.mode);
    nb.standing = [nb.standing, `- Roll set by hand (${stamp(ctx, s)}): \`${line}\`. Why: ${o.why!.trim()}`]
      .filter(Boolean)
      .join("\n");
    writeNotebook(ctx, s.file, nb);
    where += ` The reason is kept in ${nb.path}.`;
  }
  const standing = openEffects(s.body);
  return {
    value: { line, written: where },
    text: [`\`${line}\``, where, ...effectsText(standing, [line])].join("\n"),
  };
}

/** A roll set by hand, read off the options; none when the dice are to be rolled here. */
function setRollOf(o: GmOptions): SetRoll | undefined {
  if (o.result === undefined && o.faces === undefined) return undefined;
  if (o.result !== undefined && o.faces !== undefined) throw new Error("Give --result or --faces, not both.");
  if (!o.why?.trim())
    throw new Error(
      'A roll set by hand needs its reason: --why "the player rolled it at the table" (or "I forgot to record it; the outcome was told as …"). It is kept in the notebook.'
    );
  if (o.faces !== undefined) {
    const faces = o.faces
      .split(/[,\s]+/)
      .filter(Boolean)
      .map(Number);
    if (!faces.length || faces.some((f) => !Number.isInteger(f)))
      throw new Error(`--faces takes whole numbers: ${o.faces}`);
    return { faces };
  }
  const total = Number(o.result);
  if (!Number.isInteger(total)) throw new Error(`--result takes the roll's total: ${o.result}`);
  return { total };
}

/** What the standing effects add to a roll's answer: the open ones, and a warning for a d20 in a critical range. */
function effectsText(effects: ReturnType<typeof openEffects>, lines: string[]): string[] {
  if (!effects.length) return [];
  return [
    "",
    "Standing effects open in this log (end one with: (effect-end: <name>)):",
    ...effects.map((e) => `  - ${effectLine(e)}`),
    ...effectWarnings(effects, lines).map((w) => `  ! ${w}`),
  ];
}

/** Lines a GM may write by hand: no dice, no oracle, no table: those are played, so they are rolled here. */
function checkSaid(lines: string[], dice: boolean): void {
  for (const l of lines) {
    const t = l.trim();
    if (!dice && (/^(d(\([^)]*\))?:|o:|tbl:|gen:)/.test(t) || /\b\d*d\d+[a-z\d+-]*=\s*\[?\d/i.test(t)))
      throw new Error(
        `A line holds a roll: "${t.slice(0, 80)}"\nDice are rolled by: rpg gm roll / rpg gm play. (Dice the player rolled at the table and told you: add --dice.)`
      );
    if (/^`{3,}/.test(t)) throw new Error("A line would close the log block.");
  }
}

export async function gmSay(
  ctx: Ctx,
  ref: string,
  text: string,
  o: GmOptions
): Promise<{ value: unknown; text: string }> {
  const s = await open(ctx, ref, o.nth);
  const raw = o.file ? readFileSync(o.file === "-" ? 0 : o.file, "utf8") : text;
  const lines = String(raw).replace(/\s+$/, "").split("\n");
  if (lines.every((l) => !l.trim()))
    throw new Error("Nothing to write. Give the lines, or --file <path> (or --file - for stdin).");
  checkSaid(lines, o.dice);
  const count = `${lines.length} line${lines.length === 1 ? "" : "s"}.`;
  // A line put after a block goes to the log.
  if (o.after && !o.into) o = { ...o, into: "log" };
  if (o.after && !("log" in destination(o.into)))
    throw new Error("--after puts lines in the log: leave --into as log.");
  if (o.dry) {
    const at = o.after
      ? ` after ${o.after.trim()}`
      : ` at the end of ${o.into && o.into !== "log" ? `the draft "${o.into}"` : "the log"}`;
    return {
      value: { lines, written: null, dry: true },
      text: [`${count} Not written (--dry); they would go${at}:`, ...lines].join("\n"),
    };
  }
  let where: string;
  if (o.after?.trim().startsWith("@")) {
    // `--after @` / `--after @Talon`: with that action's rolls, before its outcome.
    const spot = actionRollSpot(logBody(ctx, s.file.path, s.nth).body, o.after.trim().slice(1) || undefined);
    blockCommand(ctx, s.file.path, spot.id, { nth: s.nth, [spot.where]: lines.join("\n"), dice: o.dice });
    where = `Written to the log of ${s.file.path}, with the action \`${spot.action.slice(0, 80)}\` (${spot.where} ${spot.id}).`;
  } else if (o.after) {
    const placed = blockCommand(ctx, s.file.path, o.after, { nth: s.nth, after: lines.join("\n"), dice: o.dice });
    where = `Written to the log of ${s.file.path}, after ${o.after.trim()}${placed.added[0] ? ` (now ${placed.added[0].id}; ids after it have moved)` : ""}.`;
  } else where = write(ctx, s, s.nth, o.into ?? "log", lines);
  return { value: { lines, written: where }, text: `${count} ${where}` };
}

export async function gmPrep(
  ctx: Ctx,
  ref: string,
  title: string,
  o: GmOptions
): Promise<{ value: unknown; text: string }> {
  const s = await open(ctx, ref, o.nth);
  if (!title)
    throw new Error(
      'Give the prep a title: rpg gm prep "<session>" "<title>" [--note …] [--when …] [--status idea|ready|used|dropped] [--attach <note>] [--ask encounter|npc|scene|…]'
    );
  const hexes = o.hex
    .map((h) => h.split(",").map((n) => parseInt(n, 10)) as [number, number])
    .filter((h) => h.length === 2 && h.every(Number.isFinite));
  for (const a of o.attach) ctx.note(a.replace(/^\[\[|\]\]$/g, ""));
  const nb = readNotebook(ctx, s.file, s.mode);
  const prep = upsertPrep(nb, s.gmRef, title, {
    status: o.status,
    when: o.when,
    attach: o.attach,
    ask: o.ask,
    map: o.map,
    level: o.level !== undefined ? Number(o.level) : undefined,
    hexes,
    // A thought is a note line: the draft's log shows it apart from what was rolled.
    lines: o.note.map((n) =>
      /^(\(|=>|\?|@|N\(|PC\()/.test(n.trim()) ? n.trim() : `(note: ${n.trim().replace(/[()]/g, "")})`
    ),
    made: stamp(ctx, s),
  });
  writeNotebook(ctx, s.file, nb);
  return {
    value: prep,
    text: `Draft "${prep.title}" (${prep.status}${prep.when ? `, when: ${prep.when}` : ""}) in ${nb.path}.`,
  };
}

export async function gmNote(
  ctx: Ctx,
  ref: string,
  text: string,
  o: GmOptions
): Promise<{ value: unknown; text: string }> {
  const s = await open(ctx, ref, o.nth);
  if (!text.trim()) throw new Error("Give the note's text.");
  const nb = readNotebook(ctx, s.file, s.mode);
  nb.standing = [nb.standing, `- ${text.trim()}`].filter(Boolean).join("\n");
  writeNotebook(ctx, s.file, nb);
  return { value: { standing: nb.standing }, text: `Standing note kept in ${nb.path}.` };
}

export async function gmNotebook(ctx: Ctx, ref: string, o: GmOptions): Promise<{ value: unknown; text: string }> {
  const s = await open(ctx, ref, o.nth);
  const nb = readNotebook(ctx, s.file, s.mode);
  const text = readNote(ctx.root, nb.path);
  return {
    value: nb,
    text:
      text ??
      `No notebook yet (${nb.path}). It is made by the first: rpg gm prep / rpg gm note / rpg gm play --into "<title>".`,
  };
}

export async function gmMode(ctx: Ctx, ref: string, mode: string): Promise<{ value: unknown; text: string }> {
  const file = ctx.note(ref);
  const now = modeOf(ctx, file);
  if (!mode) return { value: { mode: now }, text: `${now} (${notebookPath(file, now)})` };
  if (mode !== "secret" && mode !== "open") throw new Error("The mode is secret or open.");
  if (mode === now) return { value: { mode: now }, text: `Already ${now}.` };
  writeNote(ctx.root, file.path, setFrontmatter(ctx.vault.readSync(file), "gm-mode", mode));
  // The notebook follows: what was kept in one place moves to the other.
  const from = readNotebook(ctx, file, now);
  let moved = "";
  if (from.exists) {
    const to = readNotebook(ctx, file, mode);
    to.standing = [to.standing, from.standing].filter(Boolean).join("\n");
    to.prep.push(...from.prep.filter((p) => !to.prep.some((q) => q.title === p.title)));
    writeNotebook(ctx, file, to);
    rmSync(join(ctx.root, from.path));
    // The hidden folder goes with its last notebook.
    const dir = dirname(join(ctx.root, from.path));
    if (now === "secret" && readdirSync(dir).length === 0) rmdirSync(dir);
    moved = ` The notebook moved to ${to.path}.`;
  }
  return { value: { mode }, text: `GM mode: ${mode}.${moved}` };
}

/** In a fight, each PC's reactions by name: what to check after every foe's action. */
async function reactionsBrief(ctx: Ctx, ref: string): Promise<string[]> {
  try {
    const r = await partyReactions(ctx, ref);
    return [
      "## Reactions to watch (the fight is on: check them after every foe's action; rpg gm reactions for triggers)",
      ...r.pcs.map((pc) => `- ${pc.name}: ${pc.reactions.map((x) => x.name).join(", ") || "none"}`),
      "",
    ];
  } catch {
    return [];
  }
}

/** Prep shown to the player: moved from the hidden notebook into the open one (the session stays secret). */
export async function gmReveal(
  ctx: Ctx,
  ref: string,
  title: string,
  o: GmOptions
): Promise<{ value: unknown; text: string }> {
  const s = await open(ctx, ref, o.nth);
  if (s.mode === "open") return { value: {}, text: "The session is open: the notebook is in sight already." };
  const hidden = readNotebook(ctx, s.file, "secret");
  const picked = hidden.prep.filter((p) => (o.all ? true : p.title.toLowerCase() === title.trim().toLowerCase()));
  if (picked.length === 0)
    throw new Error(
      `No such prep. Hidden drafts: ${hidden.prep.map((p) => `"${p.title}"`).join(", ") || "none"}. (--all for every one.)`
    );
  const shown = readNotebook(ctx, s.file, "open");
  for (const p of picked) {
    shown.prep = shown.prep.filter((q) => q.title !== p.title);
    shown.prep.push(p);
  }
  hidden.prep = hidden.prep.filter((p) => !picked.includes(p));
  writeNotebook(ctx, s.file, shown);
  writeNotebook(ctx, s.file, hidden);
  return {
    value: { revealed: picked.map((p) => p.title) },
    text: `Revealed ${picked.map((p) => `"${p.title}"`).join(", ")} in ${shown.path}.`,
  };
}

/**
 * The fights a note's logs closed with no XP tag after them: `[COMBAT: name]`
 * to `[/COMBAT]`, then the lines up to the next fight or scene, looked at for
 * an `/XP+` tag. A fight still open is not counted.
 */
export function fightsWithoutXp(text: string): string[] {
  const bare: string[] = [];
  for (const body of fencesOf(text, "log")) {
    const lines = body.split("\n");
    for (let i = 0; i < lines.length; i++) {
      const m = lines[i].match(/^\s*\[COMBAT:\s*([^\]]+)\]/);
      if (!m) continue;
      const close = lines.findIndex((l, j) => j > i && /^\s*\[\/COMBAT\]/.test(l));
      if (close < 0) continue;
      let end = lines.findIndex((l, j) => j > close && (/^\s*\[COMBAT:/.test(l) || /^\s*=> S\d+\b/.test(l)));
      if (end < 0) end = lines.length;
      if (!lines.slice(i, end).some((l) => /\/XP\+\d+/.test(l))) bare.push(m[1].trim());
    }
  }
  return bare;
}

export async function gmBrief(ctx: Ctx, ref: string, o: GmOptions): Promise<{ value: unknown; text: string }> {
  const s = await open(ctx, ref, o.nth);
  const state = await logState(ctx, ref, s.nth);
  const tools = s.screen ? gmState(s.screen, s.body) : { dials: [], lists: [] };
  const nb = readNotebook(ctx, s.file, s.mode);
  const fm = ctx.metadataCache.frontmatterOf(s.file) ?? {};
  const prefs = readPrefs(fm);
  const profileFile = prefs.profile ? ctx.vault.resolveLink(prefs.profile, s.file.path) : null;
  const profileText = profileFile
    ? ctx.vault
        .readSync(profileFile)
        .replace(/^---\n[\s\S]*?\n---\n?/, "")
        .slice(0, 6000)
    : undefined;
  const out = [
    `# GM brief: ${s.file.basename}`,
    "",
    `${fm.title ? `Campaign: ${fm.title}. ` : ""}${fm.ruleset ? `Rules: ${fm.ruleset}. ` : ""}${fm.genre ? `Genre: ${fm.genre}.` : ""}`.trim(),
    `Mode: **${s.mode}** — ${
      s.mode === "secret"
        ? `prep, reasoning and hidden rolls go to ${nb.path} (out of the player's sight); the log holds only what the table sees.`
        : `prep and reasoning go to ${nb.path}, which the player may read as play goes.`
    }`,
    "",
    "## How the player wants it run",
    ...prefsForGm(prefs, profileText),
    "",
    "## The GM's tools",
    ...tools.dials.map((d) => `- ${d.name} (${d.key}): ${d.current}${d.max !== undefined ? `/${d.max}` : ""}`),
    ...tools.lists.map((l) => `- ${l.name} (${l.entries.length}): ${l.entries.join("; ") || "empty"}`),
    ...(s.screen
      ? [`- ${s.screen.cards.filter((c) => !c.kind).length} cards on ${s.screen.note} (rpg gm cards)`]
      : ["- No GM Screen."]),
    "",
    ...(openEffects(s.body).length
      ? [
          "## Open effects (they outlast their lines: check them before every roll)",
          ...openEffects(s.body).map((e) => `- ${effectLine(e)}`),
          "",
        ]
      : []),
    ...(state.combat?.open ? await reactionsBrief(ctx, ref) : []),
    ...(() => {
      const bare = fightsWithoutXp(ctx.vault.readSync(s.file));
      return bare.length
        ? [
            "## Fights with no XP written",
            `Each closed fight in this note's logs with no \`[Name/XP+N]\` tag between its [COMBAT] and the next one: ${bare.join("; ")}. Award the XP by the foes' CR (the vault's Experience Points rule), split among the party, as tags on the line after [/COMBAT]; or note why none is due.`,
            "",
          ]
        : [];
    })(),
    "## What the party carries",
    `Not listed here: read it with \`rpg gm inventory "${s.file.basename}" [--grep word]\` before you say what the party has or lacks.`,
    "",
    "## Notebook",
    nb.standing ? nb.standing : "No standing notes yet.",
    "",
    nb.prep.length ? "Prep:" : "No prep yet.",
    ...nb.prep.map(
      (p) => `- [${p.status}] ${p.title}${p.when ? ` — when: ${p.when}` : ""}${p.made ? ` (${p.made})` : ""}`
    ),
    "",
    renderLog(state).replace(/^# /, "## Play: "),
  ];
  return { value: { mode: s.mode, prefs, notebook: nb, tools, state }, text: out.join("\n") };
}
