/**
 * A GM Screen card played without a hand on it: its slots filled from what the
 * caller gives, its dice rolled here (never by the caller), its dropdowns
 * picked, and the lines read as the log reads them (a Fate Question answered
 * against the Chaos Factor the log stands at, a table roll looked up).
 */

import { rollTemplate } from "lib/domains/draft/draft";
import { genNameAbove, scopedStepLines, settleCardLines } from "lib/domains/gm/example";
import { applyChoicePick, NESTED_SEP } from "lib/domains/session-log/choice";
import { parseLogTemplate, resolveLogTemplate } from "lib/domains/session-log/template-resolver";
import type { Screen, ScreenCard } from "./screen";
import { gmState } from "./state";

export interface Slot {
  name: string;
  options?: string[];
  optional: boolean;
  /** Its options hang on another slot's pick. */
  dependsOn?: string;
  optionsBy?: Record<string, string[]>;
}

export interface Waiting {
  /** The line holding the dropdown. */
  line: string;
  options: string[];
}

export interface Played {
  card: string;
  lines: string[];
  /** Dropdowns still unpicked: play again with `--pick` to go on. */
  waiting: Waiting[];
  /** What the card leaves to be said once its rolls are read: lines to write by hand. */
  conclusions: string[];
}

const norm = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

/** A card by name: exact, else the only one whose name holds every word. */
export function findCard(screen: Screen, name: string): ScreenCard {
  const want = norm(name);
  const exact = screen.cards.filter((c) => norm(c.name) === want);
  if (exact.length >= 1) return exact[0];
  const words = want.split(" ");
  const near = screen.cards.filter((c) => words.every((w) => norm(c.name).includes(w)));
  if (near.length === 1) return near[0];
  if (near.length > 1) throw new Error(`"${name}" is several cards: ${near.map((c) => c.name).join(", ")}.`);
  throw new Error(`No card "${name}" on the GM Screen. See them with: rpg gm cards <session>`);
}

/** A list's real options: its `## Group` headings are not picks. */
const picks = (options: string[] | undefined) => options?.filter((o) => !o.startsWith("##"));

export function slotsOf(card: ScreenCard): Slot[] {
  return parseLogTemplate(card.template).map((p) => ({
    name: p.kind,
    ...(picks(p.options)?.length ? { options: picks(p.options) } : {}),
    optional: !!p.optional || !!p.suggested || !!p.dependsOn,
    ...(p.dependsOn ? { dependsOn: p.dependsOn, optionsBy: p.optionsBy } : {}),
  }));
}

/** One of `options` by what was typed: exact, else the only one starting with it or holding it. */
function oneOf(options: string[], typed: string, what: string): string {
  // Taken as written first: norm() drops signs, so "-1" would otherwise match "+1".
  const literal = options.find((o) => o.trim() === typed.trim());
  if (literal) return literal;
  const t = norm(typed);
  const exact = options.find((o) => norm(o) === t);
  if (exact) return exact;
  const starts = options.filter((o) => norm(o).startsWith(t));
  if (starts.length === 1) return starts[0];
  const holds = options.filter((o) => norm(o).includes(t));
  if (holds.length === 1) return holds[0];
  throw new Error(`${what}: "${typed}" is not one of ${options.join(" | ")}`);
}

/**
 * A free slot the template writes after letters of its own (`=> S{{n}} …`) takes its value
 * without them: `--set n=S22` is 22, so the line reads `S22`, not `SS22`. Only a number after the
 * letters is taken this way; anything else is written as given.
 */
export function withoutPrefix(template: string, slot: string, value: string): string {
  const name = slot.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  for (const m of template.matchAll(new RegExp(`([A-Za-z#]+)\\{\\{${name}(?=[?~@:}])`, "g"))) {
    const prefix = m[1];
    const v = value.trim();
    if (v.toLowerCase().startsWith(prefix.toLowerCase()) && /^\d/.test(v.slice(prefix.length)))
      return v.slice(prefix.length);
  }
  return value;
}

const CHOICE = /\[([^\][]+?)\s+-\s+([^\][]*?)\]/;
const optionsIn = (line: string) =>
  (line.match(CHOICE)?.[1] ?? "")
    .split("/")
    .map((s) => s.trim())
    .filter((o) => o && !o.startsWith("##"));

const join = (body: string, text: string) =>
  [body.replace(/\s+$/, ""), text.replace(/^\n+/, "").replace(/\s+$/, "")].filter(Boolean).join("\n");

/**
 * A card whose slots picked a dropdown's option arrives with it selected (`[a/b - a]`): that
 * option's lines are spawned, as the log block does when the card is appended.
 */
function spawnPicked(screen: Screen, text: string): string {
  const stepLines = scopedStepLines(screen.features, text.match(/^gen:\s*(.+)$/m)?.[1]?.trim(), screen.ctx);
  const found = [...text.matchAll(/^(\s*\+?\s*[^\n:]+:\s*)?\[[^\][]+?\s+-\s+([^\][]*?)\]/gm)];
  const kindLine = found.length > 1 && /^\s*\+/.test(found[1][0]) ? found[1] : undefined;
  if (kindLine) {
    const kind = kindLine[2]?.trim();
    if (kind && stepLines[`${found[0][2]?.trim()}${NESTED_SEP}${kind}`] != null)
      return applyChoicePick(text, kind, stepLines, { source: kindLine[0].trim(), nth: 0 });
    return text;
  }
  const picked = found[0]?.[2]?.trim();
  return picked && stepLines[picked] ? applyChoicePick(text, picked, stepLines) : text;
}

/**
 * Play `card` after `before` (the log so far: where the Chaos Factor and the
 * lists are read from). Returns only the card's own lines.
 */
export function playCard(
  screen: Screen,
  card: ScreenCard,
  before: string,
  values: Record<string, string>,
  pickList: string[],
  rng: () => number = Math.random
): Played {
  if (card.kind) throw new Error(`"${card.name}" is a fight card: it is played from the log block in Obsidian.`);
  const slots = slotsOf(card);
  const given: Record<string, string> = {};
  for (const [k, v] of Object.entries(values)) {
    const slot = slots.find((s) => norm(s.name) === norm(k));
    if (!slot)
      throw new Error(
        `"${card.name}" has no slot "${k}". Its slots: ${slots.map((s) => s.name).join(", ") || "none"}.`
      );
    const options = slot.dependsOn ? slot.optionsBy?.[given[slot.dependsOn] ?? ""] : slot.options;
    given[slot.name] = options?.length ? oneOf(options, v, slot.name) : withoutPrefix(card.template, slot.name, v);
  }
  // A card may end in what the rolls come to (`! {{event}}`, `=> … is named {{result?}}`): that
  // cannot be said before the dice are read, so such a line is held back and handed to the caller.
  const tplLines = card.template.split("\n");
  const rollsAbove = (i: number) => tplLines.slice(0, i).some((l) => /\bd\d+=|\[[^\][]+\s-\s[^\][]*\]/.test(l));
  const conclusions: string[] = [];
  const kept = tplLines.filter((line, i) => {
    if (!/^\s*(=>|!)/.test(line) || !rollsAbove(i)) return true;
    const open = [...line.matchAll(/\{\{(\w+)[?~]?(?:@\w+)?(?::[^{}]*)?\}\}/g)].filter((m) => {
      const slot = slots.find((sl) => sl.name === m[1]);
      return slot && !slot.options && !slot.dependsOn && !given[slot.name]?.trim();
    });
    if (open.length === 0) return true;
    conclusions.push(
      line
        .trim()
        .replace(
          /\{\{(\w+)[?~]?(?:@\w+)?(?::[^{}]*)?\}\}/g,
          (all, k: string) => given[k] ?? `<${k.replace(/_/g, " ")}>`
        )
    );
    return false;
  });
  const template = kept.join("\n");
  const asked = new Set(parseLogTemplate(template).map((p) => p.kind as string));
  const missing = slots.filter((sl) => asked.has(sl.name) && !sl.optional && !given[sl.name]?.trim());
  if (missing.length)
    throw new Error(
      `"${card.name}" needs ${missing
        .map((sl) => `--set ${sl.name}=${sl.options ? `<${sl.options.join("|")}>` : "…"}`)
        .join(" ")}`
    );

  const base = before.replace(/\s+$/, "");
  const baseLines = base ? base.split("\n").length : 0;
  const resolve = (own: string) => {
    // A check `vs CF` reads the log's Chaos Factor where it stands, the card's own move included.
    const cf = gmState(screen, join(base, own)).dials.find((d) => d.key === "CF")?.current;
    // Only the card's own lines are settled: settling the whole log would re-read every earlier
    // roll against this Chaos Factor, rewriting (and shortening) lines that are already written.
    return settleCardLines(own, screen.features, screen.ctx, cf);
  };
  let own = resolve(rollTemplate(spawnPicked(screen, resolveLogTemplate(template, given)), rng));

  // Dropdowns, top to bottom: each pick spawns its lines, which are rolled and read in turn.
  const queue = [...pickList];
  for (let guard = 0; guard < 40; guard++) {
    const lines = own.split("\n");
    const at = lines.findIndex((l) => CHOICE.test(l) && !l.match(CHOICE)![2].trim());
    if (at < 0 || queue.length === 0) break;
    const line = lines[at];
    const selected = oneOf(optionsIn(line), queue.shift()!, line.trim().split(":")[0]);
    const nthIn = (text: string, upTo: number) =>
      text
        .split("\n")
        .slice(0, upTo)
        .filter((l) => l.trim() === line.trim()).length;
    const whole = join(base, own);
    const where = { source: line, nth: nthIn(whole, baseLines + at) };
    const stepLines = scopedStepLines(screen.features, genNameAbove(whole, where), screen.ctx);
    const picked = applyChoicePick(whole, selected, stepLines, where);
    own = resolve(rollTemplate(picked.split("\n").slice(baseLines).join("\n"), rng));
  }
  if (queue.length) throw new Error(`Nothing left to pick for: ${queue.join(", ")}`);
  const lines = own.split("\n");
  const waiting = lines
    .filter((l) => CHOICE.test(l) && !l.match(CHOICE)![2].trim())
    .map((l) => ({ line: l.trim(), options: optionsIn(l) }));
  return { card: card.name, lines, waiting, conclusions };
}

/** Dice rolled here: `2d6+3`, `d20+5 vs 14`, `2d20kh1+6`, `2d10*100` (a multiplier on the whole roll). A `d:` line the log reads. */
/**
 * Faces for a roll that was not rolled here: the dice the player read off
 * (`faces`, every die in the formula's order, dropped ones too), or a total to
 * reach (`total`: the faces are chosen to come to it, dropped dice no better
 * than the kept ones). The line is marked "(by hand)" in its label.
 */
export interface SetRoll {
  total?: number;
  faces?: number[];
}

interface Pool {
  sign: number;
  n: number;
  sides: number;
  keep?: { high: boolean; count: number };
  /** The term as written (`2d20kh1`). */
  term: string;
}

export function rollDice(
  expr: string,
  label: string | undefined,
  rng: () => number = Math.random,
  set?: SetRoll
): string {
  const m = expr
    .replace(/\s+/g, " ")
    .trim()
    .match(/^(.+?)(?:\s+vs\s+(.+))?$/i);
  if (!m) throw new Error(`Not a roll: ${expr}`);
  // A multiplier on the whole roll: `2d10*100` (hundreds of copper), also `×` or `x`.
  const mult = m[1].replace(/\s+/g, "").match(/^(.+?)[*×x](\d+)$/i);
  const formula = (mult ? mult[1] : m[1]).replace(/\s+/g, "");
  const factor = mult ? parseInt(mult[2], 10) : 1;
  if (!/^[\dd+\-khl]+$/i.test(formula) || !/\d*d\d+/i.test(formula)) throw new Error(`Not a roll: ${expr}`);
  let constant = 0;
  const pools: Pool[] = [];
  for (const term of formula.match(/[+-]?[^+-]+/g) ?? []) {
    const sign = term.startsWith("-") ? -1 : 1;
    const t = term.replace(/^[+-]/, "");
    const d = t.match(/^(\d*)d(\d+)(?:k([hl])(\d+))?$/i);
    if (!d) {
      if (!/^\d+$/.test(t)) throw new Error(`Not a roll: ${expr}`);
      constant += sign * parseInt(t, 10);
      continue;
    }
    const n = Math.max(1, parseInt(d[1] || "1", 10));
    pools.push({
      sign,
      n,
      sides: parseInt(d[2], 10),
      ...(d[3] ? { keep: { high: d[3].toLowerCase() === "h", count: Math.min(n, parseInt(d[4], 10)) } } : {}),
      term: t,
    });
  }

  const rolled = set ? setFaces(pools, constant, factor, set, rng, expr) : pools.map((p) => randomFaces(p, rng));
  let total = constant;
  const shown: string[] = [];
  pools.forEach((p, i) => {
    const faces = rolled[i];
    total += p.sign * keptOf(p, faces).reduce((a, b) => a + b, 0);
    if (p.n > 1) shown.push(`${p.term}: ${faces.join(",")}`);
  });
  total *= factor;
  const versus = m[2]
    ? ` vs ${m[2]} -> ${total >= parseInt(m[2].replace(/\D+/g, ""), 10) ? "Success" : "Failure"}`
    : "";
  // One pool of dice: its faces in the formula's own list (`2d4+2=[4,4]=10`),
  // as the log reads them; several pools: a note after the line.
  const one = pools.length === 1 && shown.length === 1 ? shown[0].split(": ")[1] : undefined;
  const dice = shown.length && !one ? ` (${shown.join("; ")})` : "";
  const named = set ? `${label ? `${label} ` : ""}(by hand)` : label;
  return `d: ${named ? `${named} | ` : ""}${formula}${mult ? `*${factor}` : ""}=${one ? `[${one}]=` : ""}${total}${versus}${dice}`;
}

const randomFaces = (p: Pool, rng: () => number) => Array.from({ length: p.n }, () => 1 + Math.floor(rng() * p.sides));

function keptOf(p: Pool, faces: number[]): number[] {
  if (!p.keep) return faces;
  const sorted = [...faces].sort((a, b) => (p.keep!.high ? b - a : a - b));
  return sorted.slice(0, p.keep.count);
}

function setFaces(
  pools: Pool[],
  constant: number,
  factor: number,
  set: SetRoll,
  rng: () => number,
  expr: string
): number[][] {
  if (set.faces) {
    const want = pools.reduce((a, p) => a + p.n, 0);
    if (set.faces.length !== want)
      throw new Error(`${expr} rolls ${want} ${want === 1 ? "die" : "dice"}; --faces gave ${set.faces.length}.`);
    let at = 0;
    return pools.map((p) => {
      const faces = set.faces!.slice(at, (at += p.n));
      for (const f of faces)
        if (!Number.isInteger(f) || f < 1 || f > p.sides) throw new Error(`${f} is not a face of a d${p.sides}.`);
      return faces;
    });
  }
  const goal = set.total!;
  if (!Number.isInteger(goal) || goal % factor !== 0)
    throw new Error(`${expr} cannot come to ${goal}: the roll is multiplied by ${factor}.`);
  // What the kept dice must add up to, each pool counted with its sign.
  let need = goal / factor - constant;
  const kept = pools.map((p) => p.keep?.count ?? p.n);
  const lo = pools.reduce((a, p, i) => a + (p.sign > 0 ? kept[i] : -kept[i] * p.sides), 0);
  const hi = pools.reduce((a, p, i) => a + (p.sign > 0 ? kept[i] * p.sides : -kept[i]), 0);
  if (need < lo || need > hi)
    throw new Error(
      `${expr} cannot come to ${goal}: it rolls ${lo * factor + constant * factor} to ${hi * factor + constant * factor}.`
    );
  // Every kept die at its least, then raised one at a time at random until the total is reached.
  const values = pools.map((p, i) => Array.from({ length: kept[i] }, () => (p.sign > 0 ? 1 : p.sides)));
  need -= lo;
  while (need > 0) {
    const open: Array<[number, number]> = [];
    values.forEach((vs, i) =>
      vs.forEach((v, k) => {
        if (pools[i].sign > 0 ? v < pools[i].sides : v > 1) open.push([i, k]);
      })
    );
    const [i, k] = open[Math.floor(rng() * open.length)];
    values[i][k] += pools[i].sign;
    need--;
  }
  // Dropped dice: no better than the kept ones (a 1 under keep-highest, the top face under keep-lowest).
  return pools.map((p, i) => {
    const faces = [...values[i]];
    for (let d = faces.length; d < p.n; d++) faces.push(p.keep!.high ? 1 : p.sides);
    // Shuffled, so the kept dice are not always the first ones written.
    for (let j = faces.length - 1; j > 0; j--) {
      const r = Math.floor(rng() * (j + 1));
      [faces[j], faces[r]] = [faces[r], faces[j]];
    }
    return faces;
  });
}
