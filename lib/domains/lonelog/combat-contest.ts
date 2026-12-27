/**
 * What a `[COMBAT: …]` marker says besides that a fight starts: the battle map
 * it's on, and the single combat it's played as (Book of Blades):
 *
 *   [COMBAT]                              ← a fight
 *   [COMBAT: Clearing]                    ← on the log's map `Clearing`
 *   [COMBAT: [[Kobold Ambush]]]           ← on a map note
 *   [COMBAT: duel to 3 hits]              ← a standard duel
 *   [COMBAT: joust | [[Tourney Lists]]]   ← a joust, on a map note
 *   [COMBAT: | Duel]                      ← on a map that's called Duel
 *
 * A part is a contest when its first words name one and the rest are its terms
 * (`, 5 rounds`, `, lethal`); anything else is a map, as it always was.
 */

import type { CombatContest, ContestKind } from "./types";

/** The words each contest is written with, longest first. */
const KINDS: Array<[RegExp, ContestKind]> = [
  [/^single(?:\s+combat)?/i, "single"],
  [/^companion\s+duel(?:ing)?/i, "companion-duel"],
  [/^relay\s+duel(?:ing)?/i, "relay-duel"],
  [/^ranged\s+duel/i, "ranged-duel"],
  [/^duel(?:ing)?/i, "duel"],
  [/^wrestl(?:e|ing)/i, "wrestling"],
  [/^joust(?:ing)?/i, "joust"],
  [/^trial(?:\s+by\s+combat)?/i, "trial"],
];

type Terms = Pick<CombatContest, "hits" | "rounds" | "lethal" | "rosterSize" | "wagerGp" | "traps">;

/** One term — `to 3 hits`, `5 rounds`, `no limit`, `lethal`, `2v2`, `10 gp`, `4 traps` — or null when it isn't one. */
function readTerm(term: string, into: Terms): boolean {
  const t = term.trim().toLowerCase();
  if (!t) return true;
  const hits = t.match(/^to\s+(\d+)\s+hits?$/);
  if (hits) {
    into.hits = Math.max(1, parseInt(hits[1], 10));
    return true;
  }
  if (/^to\s+first\s+blood$/.test(t)) {
    into.hits = 1;
    return true;
  }
  const rounds = t.match(/^(\d+)\s+(?:rounds?|passes?)$/);
  if (rounds) {
    into.rounds = Math.max(1, parseInt(rounds[1], 10));
    return true;
  }
  if (/^no\s+(?:round\s+)?limit$/.test(t)) {
    into.rounds = null;
    return true;
  }
  if (t === "lethal") {
    into.lethal = true;
    return true;
  }
  const roster = t.match(/^(\d+)\s*v\s*(\d+)$/);
  if (roster) {
    const a = parseInt(roster[1], 10);
    const b = parseInt(roster[2], 10);
    if (a >= 1 && a === b) {
      into.rosterSize = a;
      return true;
    }
    return false;
  }
  const wager = t.match(/^(\d+)\s*gp(?:\s+wager)?$/);
  if (wager) {
    into.wagerGp = Math.max(0, parseInt(wager[1], 10));
    return true;
  }
  const traps = t.match(/^(\d+)\s+traps?$/);
  if (traps) {
    into.traps = Math.max(0, parseInt(traps[1], 10));
    return true;
  }
  if (/^no\s+traps?$/.test(t)) {
    into.traps = 0;
    return true;
  }
  return false;
}

/**
 * A single combat as written (`duel to 3 hits, lethal`), or null when the words
 * aren't one — a map called `Duel Grounds` stays a map.
 */
export function parseContest(text: string): CombatContest | null {
  const written = text.trim();
  for (const [re, kind] of KINDS) {
    const m = written.match(re);
    if (!m) continue;
    const rest = written.slice(m[0].length);
    // The contest's name ends at a word's end: `duelist` is not a duel.
    if (rest && !/^[\s,]/.test(rest)) return null;
    const terms: Terms = {};
    // `duel to 3 hits` reads without a comma; the other terms follow one.
    const [first, ...more] = rest.split(",");
    if (!readTerm(first, terms) || !more.every((t) => readTerm(t, terms))) return null;
    return { kind, text: written, ...terms };
  }
  return null;
}

/** Split on `|` outside a `[[link|alias]]`. */
function splitBars(text: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let cur = "";
  for (let i = 0; i < text.length; i++) {
    if (text.startsWith("[[", i)) depth++;
    else if (text.startsWith("]]", i) && depth > 0) depth--;
    if (text[i] === "|" && depth === 0) {
      parts.push(cur);
      cur = "";
    } else cur += text[i];
  }
  parts.push(cur);
  return parts.map((p) => p.trim());
}

/** What follows `[COMBAT:` — its map and its contest, either or both. */
export function parseCombatOpening(text: string): { map?: string; contest?: CombatContest } {
  const parts = splitBars(text);
  if (parts.length === 1) {
    const only = parts[0];
    if (!only) return {};
    // A link always means a note — never a contest.
    const contest = only.includes("[[") ? null : parseContest(only);
    return contest ? { contest } : { map: only };
  }
  // `contest | map`: the contest first (left empty for a map called like one), the map after.
  const [first, ...rest] = parts;
  const contest = first ? parseContest(first) : null;
  if (first && !contest) return { map: text.trim() };
  const map = rest.join(" | ").trim();
  return { ...(map ? { map } : {}), ...(contest ? { contest } : {}) };
}
