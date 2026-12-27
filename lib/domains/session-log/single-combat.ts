/**
 * Single combat (Book of Blades) through a session log — a fight whose
 * `[COMBAT: …]` names a contest (`[COMBAT: duel to 3 hits]`, see
 * lib/domains/lonelog/combat-contest.ts and docs/dungeon-master/single-combat.md):
 *
 *   [Init: Talon d20+[[Initiative]]=14; Sir Brannoc d20+[[Initiative]]=9]
 *   [COMBAT: duel to 3 hits]
 *   T1
 *   R(Talon)
 *   @(Talon) Rapier → Sir Brannoc
 *   d: Attack | d20+5=9 vs AC 16 ->          ← misses by 7: Brannoc may answer
 *   @(Sir Brannoc) Longsword → Talon          ← the answer, inside Talon's slot
 *   d: Attack | d20+6=19 vs AC 15 ->          ← a hit: Brannoc 1
 *   T2
 *   [Init: Sir Brannoc d20+[[Initiative]]=17; Talon d20+[[Initiative]]=6]
 *   …
 *   [/COMBAT]
 *
 * Unlike a fight: everyone rolls initiative each round (`T#` starts one with no
 * order), each combatant makes one attack a round, a natural 1 or a miss by 5 or
 * more lets the defender attack at once, a hit scores points instead of hurting,
 * and the contest ends by its own rule — a set number of rounds and a tie-break,
 * N hits, a pin, an unseating, a judge.
 */

import type { CombatContest, ContestKind, PersistentTag, RollEntry } from "lib/domains/lonelog/types";
import { actionTarget } from "./action-call";
import { matchActor } from "./actors";
import { conditionChange } from "./conditions";
import { parseFormula } from "./formula";
import { combatantKey, segmentTags } from "./initiative";
import { checkResult } from "./prose-model";
import type { ProseSegment } from "./prose-grouper";

/** How a contest is played — its kind's rules, with what the marker wrote over them. */
export interface ContestRules {
  kind: ContestKind;
  /** What the log calls it in a result line: `duel`, `joust`, `match`. */
  noun: string;
  /** The hits that win at once (a duel's `to N hits`). */
  hitsToWin?: number;
  /** The set number of rounds (a joust's passes); null when it has none. */
  rounds: number | null;
  /** A tie when the rounds are over: extra rounds bounded by CON (`con`), a
   *  joust's 3 more passes (`passes`), or none — the judge or the log decides. */
  tieBreak: "con" | "passes" | "none";
  /** A natural 1 or a miss by 5 or more lets the defender attack at once. */
  answers: boolean;
  /** Hits score points (not in wrestling, nor a ranged duel's one shot). */
  scored: boolean;
  /** The judge's table on top: a natural 1 −1, a natural 20 +1 (a trial). */
  judgeTable: boolean;
  /** Declared lethal (or a ranged duel): the loser keeps the HP the hits left. */
  lethal: boolean;
  /** True for Stibbles' Codex companion duels (`companion-duel`, `relay-duel`), fought to 0 HP unconsciousness. */
  companionDuel?: boolean;
  /** Keep Combined Initiative standing across rounds instead of rerolling every round. */
  standingInitiative?: boolean;
  /** Companions per side (`1` for standard companion duel, `2` or `3` for relay duel). */
  rosterSize?: number;
  /** Standard gold wager paid by the losing handler (`10` gp by default). */
  wagerGp?: number;
  /** Arena traps active in the ring (`2`, `4`, `6`, `8`, or `0`). */
  traps?: number;
}

const NOUNS: Record<ContestKind, string> = {
  single: "single combat",
  duel: "duel",
  "ranged-duel": "ranged duel",
  wrestling: "match",
  joust: "joust",
  trial: "trial",
  "companion-duel": "companion duel",
  "relay-duel": "relay duel",
};

/** A contest's rules: Book of Blades' & Stibbles' defaults, then the marker's terms. */
export function contestRules(c: CombatContest): ContestRules {
  const base: ContestRules = {
    kind: c.kind,
    noun: NOUNS[c.kind],
    rounds: 3,
    tieBreak: "con",
    answers: true,
    scored: true,
    judgeTable: false,
    lethal: !!c.lethal,
  };
  const byKind: Partial<ContestRules> =
    c.kind === "duel"
      ? // Ends at its hits; no set rounds unless written.
        { hitsToWin: c.hits ?? 3, rounds: null }
      : c.kind === "ranged-duel"
        ? // One opposed shot: no answer, no tie-break, and both shots hurt.
          { rounds: 1, tieBreak: "none", answers: false, scored: false, lethal: true }
        : c.kind === "wrestling"
          ? // A pin wins, not points; no set rounds unless written.
            { rounds: null, scored: false }
          : c.kind === "joust"
            ? { tieBreak: "passes" }
            : c.kind === "trial"
              ? // The judge ends it.
                { rounds: null, tieBreak: "none", judgeTable: true }
              : c.kind === "companion-duel" || c.kind === "relay-duel"
                ? {
                    rounds: null,
                    tieBreak: "none",
                    answers: false,
                    scored: false,
                    companionDuel: true,
                    standingInitiative: true,
                    rosterSize: c.kind === "relay-duel" ? (c.rosterSize ?? 2) : (c.rosterSize ?? 1),
                    wagerGp: c.wagerGp ?? 10,
                    ...(c.traps !== undefined ? { traps: c.traps } : {}),
                  }
                : {};
  const rules = { ...base, ...byKind };
  if (c.hits != null && c.kind !== "ranged-duel" && c.kind !== "wrestling" && !rules.companionDuel)
    rules.hitsToWin = c.hits;
  if (c.rounds !== undefined && c.kind !== "ranged-duel") rules.rounds = c.rounds;
  if (rules.rounds == null && rules.tieBreak === "con" && rules.hitsToWin == null) rules.tieBreak = "none";
  return rules;
}

export interface Contestant {
  /** As the log first names them (the `[Init:]` entry, else the actor). */
  name: string;
  points: number;
  hits: number;
  /** Their own attacks this round (the defender's answer isn't one). */
  attacks: number;
  /** Tried to cheat this round. */
  cheated: boolean;
  /** Caught cheating: no more cheats; the next attack against them has advantage. */
  caught: boolean;
  /** The opponent's next attack has advantage (they were caught cheating). */
  exposed: boolean;
  /** Pinned now (wrestling): `+pinned` given and not lifted. */
  pinned: boolean;
  /** Unseated (a joust): a failed save after a critical hit, or `+unseated`. */
  unseated: boolean;
  /** Extra rounds they can fight past the set ones: their CON modifier, at least 1. */
  stamina: number;
  /** The best roll that hit (a ranged duel's shot). */
  bestShot?: number;
  /** Tracked HP in a companion duel (from `[PC:…|HP …]` / `[F:…|HP …]` tags). */
  hp?: number;
  /** Knocked to 0 HP / unconscious in a companion duel. */
  knockedOut?: boolean;
  /** Side in a companion / relay duel (`party` vs `foe`). */
  side?: "party" | "foe";
}

/** What one attack came to in the contest — for the Log beside it. */
export interface ContestNote {
  by: string;
  against: string;
  hit?: boolean;
  /** The roll's total less the AC (negative on a miss). */
  margin?: number;
  /** The d20 as it fell. */
  natural?: number;
  /** The points it scored its attacker (may be −1 on a trial's natural 1). */
  points: number;
  /** The defender's attack after a bad miss. */
  answer?: boolean;
  /** This attack lets the defender attack at once. */
  opensAnswer?: boolean;
  /** A cheat: unseen, caught, or not allowed (a second this round, or after being caught). */
  cheat?: "unseen" | "caught" | "barred";
  /** An attack past the one a round. */
  extra?: boolean;
  /** A joust's critical hit: the target saves (STR, this DC) or is unseated. */
  unseatDc?: number;
}

export interface ContestOutcome {
  winner?: string;
  loser?: string;
  draw?: boolean;
  /** Why it ended: a duel's hits, the most points, a pin, an unseating, a companion knockout,
   *  the best shot, exhaustion past the tie-break, no shot hit, the passes ridden
   *  out tied, or the judge's word (`[/COMBAT]`). */
  reason: "hits" | "points" | "pin" | "unseated" | "ko" | "shot" | "exhausted" | "no-hit" | "tied" | "judge";
  /** The winner's points, then the loser's (or the two tied). */
  score: [number, number];
}

export interface ContestFight {
  rules: ContestRules;
  /** The `[COMBAT: …]` segment, and the `[/COMBAT]` once written. */
  start: number;
  end?: number;
  /** The round being played (`T#`), 0 before the first. */
  round: number;
  /** This round's order, highest first — empty until it's rolled. */
  order: string[];
  /** The round started and no one has rolled initiative for it yet. */
  needsInitiative: boolean;
  contestants: Contestant[];
  /** The defender's attack, offered now: a bad miss was just made. */
  answer?: { by: string; against: string };
  /** In a relay duel: which side just lost a companion and must send in its next companion on reaction. */
  relayNeeded?: "party" | "foe";
  notes: Map<number, ContestNote>;
  /** How it ended — set when a win condition triggers, even before `[/COMBAT]`. */
  outcome?: ContestOutcome;
}

export interface ContestOptions {
  /** A creature's AC, for an attack that doesn't write it (`vs AC`). */
  acOf?: (name: string) => number | undefined;
  /** A creature's CON modifier, for the extra rounds of a tie. */
  conOf?: (name: string) => number | undefined;
  /** A creature's starting/sheet HP when not written in a `[F:…|HP …]` tag. */
  hpOf?: (name: string) => number | undefined;
  /** Whether a contestant belongs to the party side (for relay duel side tracking). */
  isPc?: (name: string) => boolean;
}

const formulaOf = (roll: RollEntry): string => (roll.raw ?? "").replace(/^d(?:\([^)]*\))?:\s*/, "");
const isCheat = (r: RollEntry) => /\bcheat/i.test(r.label ?? "");
const isAttackRoll = (r: RollEntry) =>
  !isCheat(r) && (/\bvs\s+AC\b/i.test(formulaOf(r)) || /\battack\b/i.test(r.label ?? ""));

/** An attack roll judged: its d20, total, the AC and whether it hit. */
export function judgeAttack(
  roll: RollEntry,
  ac: number | undefined
): { natural?: number; total?: number; ac?: number; hit?: boolean; margin?: number } {
  const formula = formulaOf(roll);
  const f = parseFormula(formula, {});
  const term = f?.check.kind === "single" ? f.check.term : f?.check.kind === "contest" ? f.check.left : undefined;
  const right = f?.check.kind === "contest" ? f.check.right : undefined;
  const writtenAc = right?.kind === "threshold" && right.label === "AC" ? right.value : undefined;
  const target = writtenAc ?? ac;
  const dice = term?.kind === "dice" && term.sides === 20 ? term : undefined;
  const natural = dice?.value ?? undefined;
  const total = dice?.total ?? undefined;
  if (natural == null || total == null) return {};
  // A result written (`-> Hit`) is the record; else the roll against the AC.
  const written = (roll.result ?? "").trim();
  const judged = /^(hit|miss)\b/i.test(written)
    ? written
    : target != null
      ? checkResult(
          /\bvs\b/i.test(formula)
            ? formula.replace(/vs\s+AC(\s+\d+)?/i, `vs AC ${target}`)
            : `${formula} vs AC ${target}`,
          {}
        )
      : null;
  // A natural 20 always hits, a natural 1 always misses.
  const hit = natural === 20 ? true : natural === 1 ? false : judged ? /^hit/i.test(judged) : undefined;
  return {
    natural,
    total,
    ...(target != null ? { ac: target, margin: total - target } : {}),
    ...(hit != null ? { hit } : {}),
  };
}

/** A points change in a tag: `[PC:Talon|Pts+2]`, `[F:Sir Brannoc|Pts-1]`, `Pts 3`. */
function pointsChange(tag: PersistentTag): { name: string; delta?: number; set?: number } | null {
  const list = tag.kind === "pc" ? tag.changes : tag.kind === "foe" ? tag.tags : [];
  for (const c of list) {
    const m = c.trim().match(/^Pts\s*([+-]?)\s*(\d+)$/i);
    if (!m || (tag.kind !== "pc" && tag.kind !== "foe")) continue;
    const n = parseInt(m[2], 10);
    return m[1] ? { name: tag.name, delta: m[1] === "-" ? -n : n } : { name: tag.name, set: n };
  }
  return null;
}

/** Conditions a tag gives or lifts, by name. */
function conditionsIn(tag: PersistentTag): Array<{ name: string; add: boolean; condition: string }> {
  if (tag.kind !== "pc" && tag.kind !== "foe") return [];
  const list = tag.kind === "pc" ? tag.changes : tag.tags;
  return list.flatMap((c) => {
    const ch = conditionChange(c);
    return ch ? [{ name: tag.name, add: ch.add, condition: ch.condition }] : [];
  });
}

/** Hit point or knockout state changes in a tag: `[F:Toad|HP 11]`, `[PC:Bubbles|HP-4]`, `[F:Toad|HP 0]`, `down`. */
function hpTagChange(
  tag: PersistentTag
): { name: string; side: "party" | "foe"; set?: number; delta?: number; ko?: boolean } | null {
  if (tag.kind !== "pc" && tag.kind !== "foe") return null;
  const side: "party" | "foe" = tag.kind === "pc" ? "party" : "foe";
  const list = tag.kind === "pc" ? tag.changes : tag.tags;
  let set: number | undefined;
  let delta: number | undefined;
  let ko = false;
  for (const raw of list) {
    const c = raw.trim();
    const setMatch = c.match(/^HP\s+(\d+)(?:\/\d+)?$/i) ?? c.match(/^HP\s*=\s*(\d+)(?:\/\d+)?$/i);
    if (setMatch) {
      set = parseInt(setMatch[1], 10);
      if (set <= 0) ko = true;
      continue;
    }
    const deltaMatch = c.match(/^HP\s*([+-])\s*(\d+)$/i);
    if (deltaMatch) {
      const n = parseInt(deltaMatch[2], 10);
      delta = (delta ?? 0) + (deltaMatch[1] === "-" ? -n : n);
      continue;
    }
    if (/^(?:\+?\s*(?:down|dead|unconscious)|ko)$/i.test(c)) {
      ko = true;
    }
  }
  if (set === undefined && delta === undefined && !ko) return null;
  return {
    name: tag.name,
    side,
    ...(set !== undefined ? { set } : {}),
    ...(delta !== undefined ? { delta } : {}),
    ...(ko ? { ko } : {}),
  };
}

/** Each single combat in the log, in order — the last may still be going. */
export function foldContests(segments: ProseSegment[], opts: ContestOptions = {}): ContestFight[] {
  const fights: ContestFight[] = [];
  let fight: ContestFight | null = null;
  // The order written before a fight starts (`[Init: …]` then `[COMBAT: duel]`).
  let before: string[] = [];
  // Pre-fight HP & side tags (`[F:Rival Toad|HP 12]` right before `[COMBAT: companion duel]`).
  const preHp = new Map<string, { hp?: number; side: "party" | "foe" }>();
  // The round has been closed (its points counted against the limit).
  let closed = 0;

  const indexOf = (f: ContestFight, name: string): number => {
    const i = matchActor(
      combatantKey(name),
      f.contestants.map((c) => ({ name: combatantKey(c.name) }))
    );
    return i;
  };
  const contestant = (f: ContestFight, name: string, hintSide?: "party" | "foe"): Contestant => {
    const i = indexOf(f, name);
    if (i >= 0) {
      if (hintSide && !f.contestants[i].side) f.contestants[i].side = hintSide;
      return f.contestants[i];
    }
    const key = combatantKey(name);
    const pre = preHp.get(key);
    const con = opts.conOf?.(name);
    const initialHp = pre?.hp ?? opts.hpOf?.(name);
    const side: "party" | "foe" | undefined =
      hintSide ?? pre?.side ?? (opts.isPc ? (opts.isPc(name) ? "party" : "foe") : undefined);
    const c: Contestant = {
      name,
      points: 0,
      hits: 0,
      attacks: 0,
      cheated: false,
      caught: false,
      exposed: false,
      pinned: false,
      unseated: false,
      stamina: Math.max(1, con ?? 1),
      ...(initialHp !== undefined ? { hp: initialHp } : {}),
      ...(side ? { side } : {}),
    };
    f.contestants.push(c);
    return c;
  };
  const ranked = (f: ContestFight) => [...f.contestants].sort((a, b) => b.points - a.points);
  const win = (f: ContestFight, winner: Contestant, loser: Contestant, reason: ContestOutcome["reason"]) => {
    f.outcome = { winner: winner.name, loser: loser.name, reason, score: [winner.points, loser.points] };
  };

  const checkCompanionKo = (f: ContestFight) => {
    if (!f.rules.companionDuel || f.outcome) return;
    const roster = f.rules.rosterSize ?? 1;
    const downed = f.contestants.filter((c) => c.knockedOut);
    if (downed.length === 0) return;
    if (roster <= 1) {
      const standing = f.contestants.find((c) => !c.knockedOut);
      if (standing) win(f, standing, downed[downed.length - 1], "ko");
      return;
    }
    // Relay duel (2v2 or 3v3): check whether either side has lost its full roster.
    for (const side of ["party", "foe"] as const) {
      const sideDown = downed.filter((c) => c.side === side);
      if (sideDown.length >= roster) {
        const standing =
          f.contestants.find((c) => !c.knockedOut && c.side !== side) ?? f.contestants.find((c) => !c.knockedOut);
        if (standing) {
          f.relayNeeded = undefined;
          win(f, standing, sideDown[sideDown.length - 1], "ko");
          return;
        }
      } else if (sideDown.length > 0) {
        const sideActive = f.contestants.some((c) => c.side === side && !c.knockedOut);
        if (!sideActive) f.relayNeeded = side;
      }
    }
    // Fallback when sides aren't tagged: if total knockouts >= roster and only 1 standing contestant remains
    if (!f.outcome && downed.length >= roster) {
      const standing = f.contestants.filter((c) => !c.knockedOut);
      if (standing.length === 1 && downed.every((d) => !d.side)) {
        win(f, standing[0], downed[downed.length - 1], "ko");
      }
    }
  };
  const closeRound = (f: ContestFight, round: number) => {
    if (f.outcome || round <= closed || f.contestants.length < 2) return;
    closed = round;
    const [a, b] = ranked(f);
    const r = f.rules;
    if (r.kind === "ranged-duel") {
      const shots = f.contestants.filter((c) => c.bestShot != null).sort((x, y) => y.bestShot! - x.bestShot!);
      if (shots.length === 0) f.outcome = { draw: true, reason: "no-hit", score: [0, 0] };
      else if (shots.length > 1 && shots[0].bestShot === shots[1].bestShot)
        f.outcome = { draw: true, reason: "tied", score: [shots[0].bestShot!, shots[1].bestShot!] };
      else {
        const loser = f.contestants.find((c) => c !== shots[0])!;
        f.outcome = {
          winner: shots[0].name,
          loser: loser.name,
          reason: "shot",
          score: [shots[0].bestShot!, loser.bestShot ?? 0],
        };
      }
      return;
    }
    // A joust: an unseating wins at the end of its pass (both unseated: the points decide).
    if (r.kind === "joust") {
      const down = f.contestants.filter((c) => c.unseated);
      if (down.length === 1) {
        const winner = f.contestants.find((c) => !c.unseated)!;
        return win(f, winner, down[0], "unseated");
      }
      if (down.length > 1 && a.points !== b.points) return win(f, a, b, "points");
    }
    if (r.rounds == null || round < r.rounds) return;
    if (a.points !== b.points) return win(f, a, b, "points");
    // Tied past the set rounds.
    const extra = round - r.rounds;
    if (r.tieBreak === "passes" && extra >= 3) {
      f.outcome = { draw: true, reason: "tied", score: [a.points, b.points] };
    } else if (r.tieBreak === "con" && extra > 0) {
      const spent = f.contestants.filter((c) => c.stamina <= extra);
      if (spent.length === 1) win(f, f.contestants.find((c) => c !== spent[0])!, spent[0], "exhausted");
      else if (spent.length > 1) f.outcome = { draw: true, reason: "exhausted", score: [a.points, b.points] };
    } else if (r.tieBreak === "none" && r.rounds != null) {
      f.outcome = { draw: true, reason: "tied", score: [a.points, b.points] };
    }
  };

  for (const seg of segments) {
    const tags = segmentTags(seg);
    const inits = tags.filter((t) => t.kind === "initiative");

    if (seg.type === "combat-start") {
      fight = null;
      closed = 0;
      const contest = seg.entry.contest;
      if (contest) {
        fight = {
          rules: contestRules(contest),
          start: seg.sourceIndex,
          round: 0,
          order: [...before],
          needsInitiative: before.length === 0,
          contestants: [],
          notes: new Map(),
        };
        for (const name of before) contestant(fight, name);
        fights.push(fight);
      }
    } else if (seg.type === "combat-end") {
      if (fight) {
        fight.end = seg.sourceIndex;
        fight.answer = undefined;
        // What's left to count: the round in play, then the judge's word.
        if (fight.round > 0 && fight.contestants.some((c) => c.attacks > 0)) closeRound(fight, fight.round);
        if (!fight.outcome && fight.contestants.length >= 2) {
          const [a, b] = ranked(fight);
          fight.outcome =
            a.points === b.points
              ? { draw: true, reason: "judge", score: [a.points, b.points] }
              : { winner: a.name, loser: b.name, reason: "judge", score: [a.points, b.points] };
        }
      }
      fight = null;
      before = [];
      preHp.clear();
    } else if (seg.type === "round" && fight && !fight.outcome) {
      // The round before is over, if anyone fought in it.
      if (fight.round > 0) closeRound(fight, fight.round);
      fight.round = seg.round;
      fight.answer = undefined;
      for (const c of fight.contestants) {
        c.attacks = 0;
        c.cheated = false;
      }
      // Wrestling: a round that starts with someone pinned is the pinner's.
      if (fight.rules.kind === "wrestling" && !fight.outcome) {
        const pinned = fight.contestants.filter((c) => c.pinned);
        if (pinned.length === 1) win(fight, fight.contestants.find((c) => c !== pinned[0])!, pinned[0], "pin");
      }
      // Everyone rolls again unless the contest uses standing Combined Initiative (companion duels):
      // the first round keeps the order rolled as the fight began.
      if (!fight.rules.standingInitiative && (seg.round > 1 || fight.order.length === 0)) {
        fight.order = [];
        fight.needsInitiative = true;
      } else if (fight.rules.standingInitiative && fight.order.length === 0) {
        fight.needsInitiative = true;
      }
    } else if (seg.type === "turn" && fight) {
      fight.answer = undefined;
    }

    // The order: before a fight it's registered for it; inside, it's the round's.
    for (const tag of inits) {
      if (tag.kind !== "initiative") continue;
      const names = [...tag.entries].sort((x, y) => (y.value ?? -Infinity) - (x.value ?? -Infinity)).map((e) => e.name);
      if (fight) {
        if (tag.op === "remove") continue;
        fight.order = tag.op === "set" ? names : [...fight.order, ...names];
        fight.needsInitiative = fight.order.length === 0;
        fight.relayNeeded = undefined;
        for (const n of names) contestant(fight, n);
      } else if (tag.op === "set") before = names;
    }

    if (!fight) {
      // Capture pre-combat HP tags (`[F:Rival Toad|HP 11]`) right before `[COMBAT: companion duel]`.
      for (const tag of tags) {
        const hc = hpTagChange(tag);
        if (hc && hc.set !== undefined) {
          preHp.set(combatantKey(hc.name), { hp: hc.set, side: hc.side });
        }
      }
      continue;
    }

    // Points, HP/knockouts, and conditions (a pin, an unseating, unconscious) the log writes in tags.
    const explicitHpTargets = new Set<string>();
    for (const tag of tags) {
      const pts = pointsChange(tag);
      if (pts) {
        const c = contestant(fight, pts.name);
        c.points = pts.set ?? c.points + (pts.delta ?? 0);
      }
      const hc = hpTagChange(tag);
      if (hc) {
        const c = contestant(fight, hc.name, hc.side);
        explicitHpTargets.add(combatantKey(hc.name));
        if (hc.set !== undefined) c.hp = hc.set;
        if (hc.delta !== undefined && c.hp !== undefined) c.hp = Math.max(0, c.hp + hc.delta);
        if (hc.ko || (c.hp !== undefined && c.hp <= 0)) c.knockedOut = true;
        else if (c.hp !== undefined && c.hp > 0) c.knockedOut = false;
      }
      for (const ch of conditionsIn(tag)) {
        const c = contestant(fight, ch.name);
        if (ch.condition === "pinned") c.pinned = ch.add;
        if (ch.condition === "unseated") c.unseated = ch.add;
        if (ch.condition === "unconscious" || ch.condition === "down") c.knockedOut = ch.add;
      }
    }
    checkCompanionKo(fight);

    if (seg.type !== "action-group" || !seg.action.actor || fight.outcome) continue;
    const rolls = seg.rolls ?? [];
    const attack = rolls.find(isAttackRoll);
    const target = actionTarget(seg.action.text);
    if (!attack || !target) continue;
    const by = contestant(fight, seg.action.actor);
    const against = contestant(fight, target);
    const r = fight.rules;

    const isAnswer =
      !!fight.answer &&
      indexOf(fight, fight.answer.by) === fight.contestants.indexOf(by) &&
      indexOf(fight, fight.answer.against) === fight.contestants.indexOf(against);
    fight.answer = undefined;

    // A cheat replaces the attack roll — once a round, and never after being caught.
    const cheatRoll = rolls.find(isCheat);
    let cheat: ContestNote["cheat"];
    let roll = attack;
    if (cheatRoll) {
      if (by.cheated || by.caught) cheat = "barred";
      else {
        roll = cheatRoll;
        by.cheated = true;
      }
    }
    const j = judgeAttack(roll, opts.acOf?.(against.name));
    if (cheatRoll && !cheat) {
      const m = j.margin ?? 0;
      // Caught on a 1, or more than 5 past the AC either way — and a joust's
      // 3-point hit is never scored by a cheat unseen.
      const caught = j.natural === 1 || m > 5 || m < -5 || (r.kind === "joust" && m >= 5);
      cheat = caught ? "caught" : "unseen";
      if (caught) by.caught = true;
    }
    // The advantage a caught cheater gave is spent on the next attack against them.
    against.exposed = false;
    if (cheat === "caught") by.exposed = true;

    let points = 0;
    if (j.hit) {
      by.hits += 1;
      if (r.scored) points = r.kind === "joust" && (j.margin ?? 0) >= 5 ? 3 : 1;
      if (r.kind === "ranged-duel") by.bestShot = Math.max(by.bestShot ?? -Infinity, j.total!);
      if (r.companionDuel && !explicitHpTargets.has(combatantKey(against.name)) && against.hp !== undefined) {
        const dmg = rolls.filter((x) => /damage/i.test(x.label ?? "")).reduce((n, x) => n + (judgeTotal(x) ?? 0), 0);
        if (dmg > 0) {
          against.hp = Math.max(0, against.hp - dmg);
          if (against.hp <= 0) against.knockedOut = true;
        }
      }
    }
    if (r.judgeTable) points += j.natural === 20 ? 1 : j.natural === 1 ? -1 : 0;
    by.points += points;

    const extra = !isAnswer && by.attacks >= 1;
    if (!isAnswer) by.attacks += 1;
    const opensAnswer =
      r.answers && !isAnswer && j.hit === false && (j.natural === 1 || (j.margin != null && j.margin <= -5));
    if (opensAnswer) fight.answer = { by: against.name, against: by.name };

    // A joust's critical hit: STR save, DC 10 + the damage, or unseated.
    let unseatDc: number | undefined;
    if (r.kind === "joust" && j.hit && j.natural === 20) {
      const damage = rolls.filter((x) => /damage/i.test(x.label ?? "")).reduce((n, x) => n + (judgeTotal(x) ?? 0), 0);
      unseatDc = 10 + damage;
      const save = rolls.find((x) => /\bsav(?:e|ing)\b/i.test(x.label ?? ""));
      const saved = save ? saveSucceeded(save, unseatDc) : undefined;
      if (saved === false) against.unseated = true;
    }

    fight.notes.set(seg.sourceIndex, {
      by: by.name,
      against: against.name,
      ...(j.hit != null ? { hit: j.hit } : {}),
      ...(j.margin != null ? { margin: j.margin } : {}),
      ...(j.natural != null ? { natural: j.natural } : {}),
      points,
      ...(isAnswer ? { answer: true } : {}),
      ...(opensAnswer ? { opensAnswer: true } : {}),
      ...(cheat ? { cheat } : {}),
      ...(extra ? { extra: true } : {}),
      ...(unseatDc != null ? { unseatDc } : {}),
    });

    // A companion duel ends when a side's companion roster is knocked out (0 HP).
    if (r.companionDuel) {
      checkCompanionKo(fight);
    }
    // A duel ends the moment its hits are reached.
    if (!fight.outcome && r.hitsToWin != null && by.hits >= r.hitsToWin) win(fight, by, against, "hits");
    // Everyone has made their attack: the round is over.
    else if (
      !fight.outcome &&
      fight.round > 0 &&
      fight.contestants.length >= 2 &&
      fight.contestants.every((c) => c.attacks >= 1)
    )
      closeRound(fight, fight.round);
  }
  return fights;
}

/** A roll's total (`1d8+4=9` → 9). */
function judgeTotal(roll: RollEntry): number | undefined {
  const written = (roll.result ?? "").trim().match(/^(\d+)\b/);
  if (written) return parseInt(written[1], 10);
  const f = parseFormula(formulaOf(roll), {});
  const term = f?.check.kind === "single" ? f.check.term : f?.check.kind === "contest" ? f.check.left : undefined;
  return term?.kind === "dice" ? (term.total ?? term.value ?? undefined) : (roll.total ?? undefined);
}

/** A save's verdict: as written, else its total against the DC. */
function saveSucceeded(roll: RollEntry, dc: number): boolean | undefined {
  const written = (roll.result ?? "").trim();
  if (/^(success|pass)/i.test(written)) return true;
  if (/^fail/i.test(written)) return false;
  const total = judgeTotal(roll);
  return total == null ? undefined : total >= dc;
}

/** The single combat the log ends in, still going — or null. */
export function currentContest(segments: ProseSegment[], opts: ContestOptions = {}): ContestFight | null {
  const all = foldContests(segments, opts);
  const last = all[all.length - 1];
  return last && last.end == null ? last : null;
}

/** A name as said: links read as their text (`[[Sir Brannoc]]` → `Sir Brannoc`). */
const spoken = (name: string) =>
  name
    .replace(/\[\[([^\]|#]+)(?:#[^\]|]*)?(?:\|([^\]]+))?\]\]/g, (_m, t: string, a?: string) => a ?? t)
    .replace(/\s+/g, " ")
    .trim();

/**
 * The line under `[/COMBAT]` saying how a contest ended:
 *
 *   => Talon wins the duel, 3–1. Sir Brannoc drops to 0 HP, stable. [F:Sir Brannoc|HP 0|+stable]
 *   => The joust is a draw, 4–4.
 *
 * The loser drops to 0 HP, stable — unless it was lethal (a ranged duel is).
 */
export function contestResultLine(fight: ContestFight, isPc: (name: string) => boolean = () => false): string {
  const o = fight.outcome;
  const r = fight.rules;
  const noun = r.noun;
  const The = `The ${noun}`;
  if (!o) return `=> ${The} ends.`;
  const score = r.scored ? `, ${o.score[0]}–${o.score[1]}` : "";
  if (o.draw) {
    if (o.reason === "no-hit") return "=> Neither shot hits; the matter is settled.";
    if (o.reason === "exhausted") return `=> Both are spent: ${The.toLowerCase()} is a draw${score}.`;
    return `=> ${The} is a draw${score}.`;
  }
  const winner = spoken(o.winner!);
  const loser = spoken(o.loser!);
  if (r.companionDuel) {
    const wager = r.wagerGp && r.wagerGp > 0 ? ` (${r.wagerGp} gp wager)` : "";
    const how = `${winner} knocks out ${loser} and wins the ${noun}${wager}! Winning pair gains +1 Bond Strength (+1d4 to ${winner}'s ability checks for 1 min).`;
    if (r.lethal) return `=> ${how}`;
    const tag = isPc(o.loser!) ? `[PC:${o.loser}|HP 0|+unconscious]` : `[F:${o.loser}|HP 0|+unconscious]`;
    return `=> ${how} ${loser} falls unconscious for 1 hour. ${tag}`;
  }
  const how =
    o.reason === "pin"
      ? `${winner} pins ${loser} and wins the ${noun}.`
      : o.reason === "unseated"
        ? `${winner} unseats ${loser} and wins the ${noun}${score}.`
        : o.reason === "shot"
          ? `${winner} wins the ${noun} with a ${o.score[0]}.`
          : o.reason === "exhausted"
            ? `${loser} can fight no longer: ${winner} wins the ${noun}${score}.`
            : `${winner} wins the ${noun}${score}.`;
  if (r.lethal) return `=> ${how}`;
  const tag = isPc(o.loser!) ? `[PC:${o.loser}|HP 0|+stable]` : `[F:${o.loser}|HP 0|+stable]`;
  return `=> ${how} ${loser} drops to 0 HP, stable. ${tag}`;
}

/** What a face shows in a contest, where its hit points would be. */
export interface ContestTally {
  points: number;
  /** The hits that win (a duel to 3): pips toward it; else the points alone. */
  target?: number;
  /** Pinned now (wrestling). */
  pinned: boolean;
}

/** A contestant's tally, by the name the log writes (a link reads as its text). */
export function contestTally(fight: ContestFight, name: string): ContestTally | undefined {
  // Companion duels fight to 0 HP unconsciousness: return undefined so HudRoster renders real HP bars.
  if (fight.rules.companionDuel) return undefined;
  const key = spoken(name).toLowerCase();
  const c = fight.contestants.find((x) => spoken(x.name).toLowerCase() === key);
  if (!c) return undefined;
  const target = fight.rules.hitsToWin;
  return {
    points: target != null ? c.hits : c.points,
    ...(target != null ? { target } : {}),
    pinned: c.pinned,
  };
}

/**
 * Next Turn's lines in a contest: the round, then everyone's initiative rolled
 * again — `T2` and `[Init: Talon d20+[[Initiative]]=17; Sir Brannoc d20+[[Initiative]]=6]`.
 * Companion duels keep Combined Initiative standing across rounds.
 */
export function contestNextTurn(
  fight: ContestFight,
  modifierOf: (name: string) => number | undefined,
  roll: () => number = () => 1 + Math.floor(Math.random() * 20)
): string {
  const turn = `T${fight.round + 1}`;
  if (fight.rules.standingInitiative) {
    return fight.rules.traps && fight.rules.traps > 0
      ? `${turn}\n(note: Arena trap triggers — roll 1d14 on Arena Traps)`
      : turn;
  }
  const entries = fight.contestants.map((c) => {
    const mod = modifierOf(c.name);
    const die = roll();
    return mod != null ? `${c.name} d20+[[Initiative]]=${die + mod}` : `${c.name} d20=${die}`;
  });
  return entries.length > 0 ? `${turn}\n[Init: ${entries.join("; ")}]` : turn;
}

/** Whether two names, as the log writes them, are the same contestant (`[[Talon]]` is `Talon`). */
export const sameContestant = (a: string, b: string): boolean => spoken(a).toLowerCase() === spoken(b).toLowerCase();
