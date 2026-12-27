import { describe, expect, it } from "vitest";
import { parseContest } from "lib/domains/lonelog/combat-contest";
import { parseLonelog } from "lib/domains/lonelog/parser";
import { groupIntoProse } from "./prose-grouper";
import {
  contestNextTurn,
  contestResultLine,
  contestRules,
  contestTally,
  currentContest,
  foldContests,
} from "./single-combat";

const segments = (lines: string[]) => groupIntoProse(parseLonelog(lines.join("\n")));
const AC: Record<string, number> = { talon: 15, "sir brannoc": 16 };
const acOf = (n: string) => AC[n.toLowerCase()];
const fold = (lines: string[], conOf?: (n: string) => number | undefined) =>
  foldContests(segments(lines), { acOf, ...(conOf ? { conOf } : {}) });
const rules = (text: string) => contestRules(parseContest(text)!);

/** One attack — Talon's rapier (+5) or Brannoc's longsword (+6) — rolled to `total`. */
const talon = (total: number) => ["@(Talon) Rapier → Sir Brannoc", `d: Attack | d20+5=${total} vs AC ->`];
const brannoc = (total: number) => ["@(Sir Brannoc) Longsword → Talon", `d: Attack | d20+6=${total} vs AC ->`];
const opening = (contest: string) => [
  "[Init: Talon d20+[[Initiative]]=14; Sir Brannoc d20+[[Initiative]]=9]",
  `[COMBAT: ${contest}]`,
];
const reroll = "[Init: Sir Brannoc d20+[[Initiative]]=17; Talon d20+[[Initiative]]=6]";
/** A round where both hit (`hh`), Talon alone (`h-`), Brannoc alone (`-h`) or neither, missing by less than 5. */
const round = (n: number, who: "hh" | "h-" | "-h" | "--") => [
  `T${n}`,
  reroll,
  ...brannoc(who[1] === "h" ? 18 : 13),
  ...talon(who[0] === "h" ? 18 : 13),
];

describe("contestRules — Book of Blades' defaults, and the marker's terms", () => {
  it("plays the base rules for single combat: 3 rounds, 1 a hit, a CON tie-break", () => {
    expect(rules("single combat")).toMatchObject({ rounds: 3, tieBreak: "con", answers: true, scored: true });
  });
  it("ends a duel at its hits, 3 by default, with no set rounds", () => {
    expect(rules("duel")).toMatchObject({ hitsToWin: 3, rounds: null });
    expect(rules("duel to 5 hits")).toMatchObject({ hitsToWin: 5 });
    expect(rules("duel to 3 hits, 5 rounds")).toMatchObject({ hitsToWin: 3, rounds: 5, tieBreak: "con" });
  });
  it("plays a ranged duel as one shot: no answer, no points, lethal", () => {
    expect(rules("ranged duel")).toMatchObject({ rounds: 1, answers: false, scored: false, lethal: true });
  });
  it("plays wrestling for a pin, not points", () => {
    expect(rules("wrestling")).toMatchObject({ scored: false, rounds: null });
  });
  it("rides a joust's 3 passes, and 3 more on a tie", () => {
    expect(rules("joust")).toMatchObject({ rounds: 3, tieBreak: "passes" });
  });
  it("leaves a trial to the judge, scored with the judge's table", () => {
    expect(rules("trial")).toMatchObject({ rounds: null, tieBreak: "none", judgeTable: true });
  });
  it("takes lethal and a round limit from the marker", () => {
    expect(rules("single combat, 5 rounds, lethal")).toMatchObject({ rounds: 5, lethal: true });
    expect(rules("joust, no limit").rounds).toBeNull();
  });
});

describe("a plain fight", () => {
  it("is no contest", () => {
    expect(fold(["[COMBAT]", "T1", ...talon(18), "[/COMBAT]"])).toEqual([]);
    expect(fold(["[COMBAT: Clearing]", "T1", ...talon(18)])).toEqual([]);
  });
});

describe("initiative, rolled again each round", () => {
  it("keeps the order rolled as the fight began for the first round", () => {
    const f = fold([...opening("duel"), "T1"])[0];
    expect(f.order).toEqual(["Talon", "Sir Brannoc"]);
    expect(f.needsInitiative).toBe(false);
  });
  it("starts each later round with no order, until it's rolled", () => {
    const lines = [...opening("duel"), "T1", ...talon(13), ...brannoc(13), "T2"];
    expect(fold(lines)[0]).toMatchObject({ round: 2, order: [], needsInitiative: true });
    expect(fold([...lines, reroll])[0]).toMatchObject({ order: ["Sir Brannoc", "Talon"], needsInitiative: false });
  });
  it("asks for the roll when none was made before the fight", () => {
    expect(fold(["[COMBAT: duel]", "T1"])[0].needsInitiative).toBe(true);
  });
});

describe("the tally", () => {
  it("scores a point a hit, and counts the attacks from the log", () => {
    const f = fold([...opening("single combat"), "T1", ...talon(18), ...brannoc(13)])[0];
    expect(f.contestants.map((c) => [c.name, c.points, c.hits])).toEqual([
      ["Talon", 1, 1],
      ["Sir Brannoc", 0, 0],
    ]);
  });
  it("judges against the AC written, else the target's", () => {
    const f = fold([
      ...opening("single combat"),
      "T1",
      "@(Talon) Rapier → Sir Brannoc",
      "d: Attack | d20+5=12 vs AC 12 ->",
    ])[0];
    expect(f.contestants[0].points).toBe(1);
  });
  it("lets a natural 20 hit and a natural 1 miss, whatever the total", () => {
    const f = fold([
      ...opening("single combat"),
      "T1",
      "@(Talon) Rapier → Sir Brannoc",
      "d: Attack | d20-9=11 vs AC ->",
    ])[0];
    // A 20 on the die (20 - 9 = 11) hits AC 16.
    expect(f.notes.get([...f.notes.keys()][0])).toMatchObject({ natural: 20, hit: true, points: 1 });
  });
  it("adds or sets points written by hand", () => {
    const f = fold([...opening("trial"), "T1", "=> The crowd roars. [PC:Talon|Pts+2] [F:Sir Brannoc|Pts 4]"])[0];
    expect(f.contestants.map((c) => c.points)).toEqual([2, 4]);
  });
});

describe("the defender's attack after a bad miss", () => {
  const miss7 = [...opening("single combat"), "T1", "R(Talon)", ...talon(9)];
  it("is offered on a miss by 5 or more", () => {
    const f = fold(miss7)[0];
    expect(f.answer).toEqual({ by: "Sir Brannoc", against: "Talon" });
    expect([...f.notes.values()][0]).toMatchObject({ hit: false, margin: -7, opensAnswer: true });
  });
  it("is offered on a natural 1", () => {
    const f = fold([
      ...opening("single combat"),
      "T1",
      "@(Talon) Rapier → Sir Brannoc",
      "d: Attack | d20+5=6 vs AC ->",
    ])[0];
    expect(f.answer?.by).toBe("Sir Brannoc");
  });
  it("is not offered on a near miss", () => {
    expect(fold([...opening("single combat"), "T1", ...talon(12)])[0].answer).toBeUndefined();
  });
  it("scores, and is no turn of the defender's own", () => {
    const f = fold([...miss7, ...brannoc(19)])[0];
    const note = [...f.notes.values()][1];
    expect(note).toMatchObject({ by: "Sir Brannoc", answer: true, points: 1 });
    expect(f.contestants[1]).toMatchObject({ points: 1, attacks: 0 });
    expect(f.answer).toBeUndefined();
  });
  it("lapses when the fight moves on", () => {
    expect(fold([...miss7, "R(Sir Brannoc)"])[0].answer).toBeUndefined();
  });
  it("is never offered in a ranged duel", () => {
    expect(fold([...opening("ranged duel"), "T1", ...talon(9)])[0].answer).toBeUndefined();
  });
  it("flags a second attack of one's own in a round", () => {
    const f = fold([...opening("single combat"), "T1", ...talon(12), ...talon(18)])[0];
    expect([...f.notes.values()][1].extra).toBe(true);
  });
});

describe("cheating", () => {
  const cheat = (total: number) => [
    "@(Talon) Rapier → Sir Brannoc",
    "d: Attack | d20+5=12 vs AC 16",
    `d: Cheat | d20+5=${total} vs AC 16 ->`,
  ];
  it("replaces the attack roll, unseen when within 5 of the AC", () => {
    const f = fold([...opening("single combat"), "T1", ...cheat(18)])[0];
    expect([...f.notes.values()][0]).toMatchObject({ cheat: "unseen", hit: true, points: 1 });
    expect(f.contestants[0].caught).toBe(false);
  });
  it("is caught more than 5 past the AC, either way, or on a 1", () => {
    for (const total of [22, 10, 6]) {
      const f = fold([...opening("single combat"), "T1", ...cheat(total)])[0];
      expect([...f.notes.values()][0].cheat).toBe("caught");
      expect(f.contestants[0]).toMatchObject({ caught: true, exposed: true });
    }
  });
  it("gives the opponent's next attack its advantage once", () => {
    const f = fold([...opening("single combat"), "T1", ...cheat(22), ...brannoc(13)])[0];
    expect(f.contestants[0].exposed).toBe(false);
  });
  it("is barred after being caught, and twice in a round", () => {
    const caught = fold([...opening("single combat"), "T1", ...cheat(22), "T2", reroll, ...cheat(18)])[0];
    expect([...caught.notes.values()][1].cheat).toBe("barred");
    const twice = fold([...opening("single combat"), "T1", ...cheat(18), ...cheat(18)])[0];
    expect([...twice.notes.values()][1].cheat).toBe("barred");
  });
});

describe("the round limit, and a tie", () => {
  it("ends single combat after 3 rounds, most points winning", () => {
    const f = fold([...opening("single combat"), ...round(1, "h-"), ...round(2, "hh"), ...round(3, "--")])[0];
    expect(f.outcome).toEqual({ winner: "Talon", loser: "Sir Brannoc", reason: "points", score: [2, 1] });
  });
  it("plays on, tied, until a round ends with a leader", () => {
    const tied = [...opening("single combat"), ...round(1, "hh"), ...round(2, "--"), ...round(3, "--")];
    expect(fold(tied)[0].outcome).toBeUndefined();
    expect(fold([...tied, ...round(4, "-h")])[0].outcome).toMatchObject({ winner: "Sir Brannoc", reason: "points" });
  });
  it("lets each fight as many extra rounds as their CON modifier (at least 1)", () => {
    const con = (n: string) => (/talon/i.test(n) ? 0 : 3);
    const tied = [...opening("single combat"), ...round(1, "--"), ...round(2, "--"), ...round(3, "--")];
    expect(fold([...tied, ...round(4, "--")], con)[0].outcome).toEqual({
      winner: "Sir Brannoc",
      loser: "Talon",
      reason: "exhausted",
      score: [0, 0],
    });
  });
  it("is a draw when both are spent at once", () => {
    const tied = [...opening("single combat"), ...round(1, "--"), ...round(2, "--"), ...round(3, "--")];
    expect(fold([...tied, ...round(4, "--")], () => 1)[0].outcome).toMatchObject({ draw: true, reason: "exhausted" });
  });
  it("closes the last round at [/COMBAT] when its attacks weren't all made", () => {
    const f = fold([
      ...opening("single combat"),
      ...round(1, "h-"),
      ...round(2, "--"),
      "T3",
      reroll,
      ...talon(13),
      "[/COMBAT]",
    ])[0];
    expect(f.outcome).toMatchObject({ winner: "Talon", reason: "points" });
    expect(f.end).toBeDefined();
  });
});

describe("a standard duel", () => {
  it("ends the moment someone reaches the hits", () => {
    const f = fold([...opening("duel to 2 hits"), ...round(1, "h-"), "T2", reroll, ...talon(19)])[0];
    expect(f.outcome).toEqual({ winner: "Talon", loser: "Sir Brannoc", reason: "hits", score: [2, 0] });
  });
  it("counts nothing past the end", () => {
    const f = fold([...opening("duel to 1 hit"), "T1", ...talon(19), ...brannoc(20)])[0];
    expect(f.contestants[1].points).toBe(0);
  });
});

describe("a ranged duel", () => {
  it("is won by the highest roll that hits", () => {
    const f = fold([...opening("ranged duel"), "T1", ...talon(17), ...brannoc(21)])[0];
    expect(f.outcome).toEqual({ winner: "Sir Brannoc", loser: "Talon", reason: "shot", score: [21, 17] });
  });
  it("settles the matter when neither shot hits", () => {
    const f = fold([...opening("ranged duel"), "T1", ...talon(10), ...brannoc(10)])[0];
    expect(f.outcome).toMatchObject({ draw: true, reason: "no-hit" });
  });
});

describe("wrestling", () => {
  it("is won by a pin held when a round starts", () => {
    const pinned = [...opening("wrestling"), "T1", ...talon(18), "=> Talon pins him. [F:Sir Brannoc|+pinned]"];
    expect(fold(pinned)[0].outcome).toBeUndefined();
    expect(fold([...pinned, "T2"])[0].outcome).toMatchObject({ winner: "Talon", loser: "Sir Brannoc", reason: "pin" });
  });
  it("is not won by a pin escaped before the round", () => {
    const escaped = [
      ...opening("wrestling"),
      "T1",
      ...talon(18),
      "=> [F:Sir Brannoc|+pinned]",
      "=> [F:Sir Brannoc|-pinned]",
      "T2",
    ];
    expect(fold(escaped)[0].outcome).toBeUndefined();
  });
  it("scores no points for hits", () => {
    expect(fold([...opening("wrestling"), "T1", ...talon(18)])[0].contestants[0]).toMatchObject({ points: 0, hits: 1 });
  });
});

describe("a joust", () => {
  it("scores 3 for a hit by 5 or more", () => {
    const f = fold([...opening("joust"), "T1", ...talon(21)])[0];
    expect(f.contestants[0].points).toBe(3);
  });
  it("calls for an unseat save on a critical hit — failed, the pass is the rider's", () => {
    const crit = [
      "@(Talon) Lance → Sir Brannoc",
      "d: Attack | d20+5=25 vs AC ->",
      "d: Damage | 1d12+3=9",
      "d: Sir Brannoc · STR save | d20+2=11 vs DC 19 -> Failure",
    ];
    const f = fold([...opening("joust"), "T1", ...crit, ...brannoc(13)])[0];
    expect([...f.notes.values()][0].unseatDc).toBe(19);
    expect(f.outcome).toMatchObject({ winner: "Talon", reason: "unseated" });
  });
  it("rides 3 more passes on a tie, then calls a draw", () => {
    const lines = [...opening("joust"), ...[1, 2, 3, 4, 5, 6].flatMap((n) => round(n, "--"))];
    expect(fold(lines.slice(0, -4))[0].outcome).toBeUndefined();
    expect(fold(lines)[0].outcome).toMatchObject({ draw: true, reason: "tied" });
  });
});

describe("a trial by combat", () => {
  it("scores the judge's table on top of the hits", () => {
    const f = fold([
      ...opening("trial"),
      "T1",
      "@(Talon) Rapier → Sir Brannoc",
      "d: Attack | d20+5=25 vs AC ->",
      "@(Sir Brannoc) Longsword → Talon",
      "d: Attack | d20+6=7 vs AC ->",
    ])[0];
    expect(f.contestants.map((c) => c.points)).toEqual([2, -1]);
  });
  it("ends when the judge ends it", () => {
    const f = fold([
      ...opening("trial"),
      ...round(1, "h-"),
      ...round(2, "--"),
      ...round(3, "--"),
      ...round(4, "--"),
    ])[0];
    expect(f.outcome).toBeUndefined();
    const done = fold([...opening("trial"), ...round(1, "h-"), "[/COMBAT]"])[0];
    expect(done.outcome).toMatchObject({ winner: "Talon", reason: "judge" });
  });
});

describe("currentContest", () => {
  it("is the contest the log ends in, or null once it's closed", () => {
    expect(currentContest(segments([...opening("duel"), "T1"]))?.rules.kind).toBe("duel");
    expect(currentContest(segments([...opening("duel"), "T1", "[/COMBAT]"]))).toBeNull();
    expect(currentContest(segments(["[COMBAT]", "T1"]))).toBeNull();
  });
});

describe("contestResultLine", () => {
  const pc = (n: string) => n === "Talon";
  it("names the winner, the score, and sets the loser to 0 HP, stable", () => {
    const f = fold([...opening("duel to 1 hit"), "T1", ...talon(19)])[0];
    expect(contestResultLine(f, pc)).toBe(
      "=> Talon wins the duel, 1–0. Sir Brannoc drops to 0 HP, stable. [F:Sir Brannoc|HP 0|+stable]"
    );
  });
  it("tags a PC loser as one of the party", () => {
    const f = fold([...opening("duel to 1 hit"), "T1", ...brannoc(20)])[0];
    expect(contestResultLine(f, pc)).toMatch(/\[PC:Talon\|HP 0\|\+stable\]$/);
  });
  it("calls a draw", () => {
    const lines = [...opening("joust"), ...[1, 2, 3, 4, 5, 6].flatMap((n) => round(n, "--"))];
    expect(contestResultLine(fold(lines)[0])).toBe("=> The joust is a draw, 0–0.");
  });
  it("says how a match was won, without points", () => {
    const f = fold([...opening("wrestling"), "T1", ...talon(18), "=> [F:Sir Brannoc|+pinned]", "T2"])[0];
    expect(contestResultLine(f, pc)).toBe(
      "=> Talon pins Sir Brannoc and wins the match. Sir Brannoc drops to 0 HP, stable. [F:Sir Brannoc|HP 0|+stable]"
    );
  });
  it("leaves the loser's HP alone in a lethal contest and a ranged duel", () => {
    const lethal = fold([...opening("duel to 1 hit, lethal"), "T1", ...talon(19)])[0];
    expect(contestResultLine(lethal, pc)).toBe("=> Talon wins the duel, 1–0.");
    const shot = fold([...opening("ranged duel"), "T1", ...talon(17), ...brannoc(21)])[0];
    expect(contestResultLine(shot, pc)).toBe("=> Sir Brannoc wins the ranged duel with a 21.");
  });
  it("says when the loser could fight no longer", () => {
    const con = (n: string) => (/talon/i.test(n) ? 0 : 3);
    const tied = [...opening("single combat"), ...[1, 2, 3, 4].flatMap((n) => round(n, "--"))];
    expect(contestResultLine(fold(tied, con)[0], pc)).toMatch(
      /^=> Talon can fight no longer: Sir Brannoc wins the single combat, 0–0\./
    );
  });
});

describe("what the drawer shows", () => {
  it("counts a duel's hits as pips toward its target, by the name the log writes", () => {
    const f = fold([...opening("duel to 3 hits"), ...round(1, "h-")])[0];
    expect(contestTally(f, "[[Talon]]")).toEqual({ points: 1, target: 3, pinned: false });
    expect(contestTally(f, "Sir Brannoc")).toEqual({ points: 0, target: 3, pinned: false });
    expect(contestTally(f, "Nobody")).toBeUndefined();
  });

  it("shows the points alone when no number of hits wins", () => {
    const f = fold([...opening("single combat"), ...round(1, "h-")])[0];
    expect(contestTally(f, "Talon")).toEqual({ points: 1, pinned: false });
  });

  it("marks who is pinned in wrestling", () => {
    const f = fold([...opening("wrestling"), "T1", ...talon(18), "=> [F:Sir Brannoc|+pinned]"])[0];
    expect(contestTally(f, "Sir Brannoc")?.pinned).toBe(true);
  });

  it("writes the next round and everyone's initiative rolled again", () => {
    const f = fold([...opening("duel"), ...round(1, "h-")])[0];
    const mods: Record<string, number> = { Talon: 3 };
    const dice = [12, 7];
    expect(
      contestNextTurn(
        f,
        (n) => mods[n],
        () => dice.shift()!
      )
    ).toBe("T2\n[Init: Talon d20+[[Initiative]]=15; Sir Brannoc d20=7]");
  });
});

describe("Stibbles companion duels & relay duels", () => {
  it("keeps Combined Initiative standing across rounds, shows real HP bars (no tally), and ends on 0 HP KO", () => {
    const lines = [
      "=> [PC:Bubbles|HP 11] [F:Rival Toad|HP 9]",
      "[Init: Bubbles d20+4=18; Rival Toad d20+2=11]",
      "[COMBAT: companion duel, 10 gp, 4 traps]",
      "T1",
      "@(Bubbles) Bite → Rival Toad",
      "d: Attack | d20+4=17 vs AC 12 -> Hit",
      "d: Damage | 1d4+2=5",
      "T2",
    ];
    const f1 = foldContests(segments(lines))[0];
    expect(f1.order).toEqual(["Bubbles", "Rival Toad"]);
    expect(f1.needsInitiative).toBe(false);
    expect(contestTally(f1, "Bubbles")).toBeUndefined();
    expect(contestNextTurn(f1, () => 0)).toBe("T3\n(note: Arena trap triggers — roll 1d14 on Arena Traps)");
    expect(f1.outcome).toBeUndefined();

    // Knocking Rival Toad's remaining 4 HP to 0 ends the 1v1 companion duel immediately
    const f2 = foldContests(
      segments([
        ...lines,
        "@(Bubbles) Bite → Rival Toad",
        "d: Attack | d20+4=16 vs AC 12 -> Hit",
        "d: Damage | 1d4+2=5",
      ])
    )[0];
    expect(f2.outcome).toEqual({
      winner: "Bubbles",
      loser: "Rival Toad",
      reason: "ko",
      score: [0, 0],
    });
    expect(contestResultLine(f2, (n) => n === "Bubbles")).toBe(
      "=> Bubbles knocks out Rival Toad and wins the companion duel (10 gp wager)! Winning pair gains +1 Bond Strength (+1d4 to Bubbles's ability checks for 1 min). Rival Toad falls unconscious for 1 hour. [F:Rival Toad|HP 0|+unconscious]"
    );
  });

  it("tracks 2v2 relay duels sequentially, signaling relayNeeded on first KO and ending on second KO", () => {
    const base = [
      "[Init: Bubbles d20+4=18; Toad A d20+2=11]",
      "[COMBAT: relay duel, 2v2]",
      "T1",
      "=> Bubbles drops Toad A! [F:Toad A|HP 0]",
    ];
    const mid = foldContests(segments(base), { isPc: (n) => n === "Bubbles" || n === "Pebble" })[0];
    expect(mid.outcome).toBeUndefined();
    expect(mid.relayNeeded).toBe("foe");

    const done = foldContests(
      segments([...base, "[Init: + Toad B d20+3=14]", "T2", "=> Bubbles drops Toad B too! [F:Toad B|HP 0]"]),
      { isPc: (n) => n === "Bubbles" || n === "Pebble" }
    )[0];
    expect(done.outcome).toEqual({
      winner: "Bubbles",
      loser: "Toad B",
      reason: "ko",
      score: [0, 0],
    });
  });
});
