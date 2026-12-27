import { describe, expect, it } from "vitest";
import { parseCombatOpening, parseContest } from "./combat-contest";
import { parseLonelog } from "./parser";

describe("parseContest — the single combat a [COMBAT: …] names", () => {
  it("reads each kind by its first words, any case", () => {
    expect(parseContest("single combat")?.kind).toBe("single");
    expect(parseContest("Single")?.kind).toBe("single");
    expect(parseContest("duel")?.kind).toBe("duel");
    expect(parseContest("Dueling")?.kind).toBe("duel");
    expect(parseContest("ranged duel")?.kind).toBe("ranged-duel");
    expect(parseContest("wrestling")?.kind).toBe("wrestling");
    expect(parseContest("wrestle")?.kind).toBe("wrestling");
    expect(parseContest("JOUST")?.kind).toBe("joust");
    expect(parseContest("jousting")?.kind).toBe("joust");
    expect(parseContest("trial")?.kind).toBe("trial");
    expect(parseContest("trial by combat")?.kind).toBe("trial");
    expect(parseContest("companion duel")?.kind).toBe("companion-duel");
    expect(parseContest("relay duel")?.kind).toBe("relay-duel");
  });

  it("reads companion duel and relay duel terms (roster, gp wager, arena traps)", () => {
    expect(parseContest("companion duel, 25 gp, 4 traps")).toEqual({
      kind: "companion-duel",
      text: "companion duel, 25 gp, 4 traps",
      wagerGp: 25,
      traps: 4,
    });
    expect(parseContest("relay duel, 2v2, no traps")).toEqual({
      kind: "relay-duel",
      text: "relay duel, 2v2, no traps",
      rosterSize: 2,
      traps: 0,
    });
  });

  it("keeps the words as written", () => {
    expect(parseContest("Duel to 3 hits")).toEqual({ kind: "duel", text: "Duel to 3 hits", hits: 3 });
  });

  it("reads the hits that win, with or without a comma", () => {
    expect(parseContest("duel to 5 hits")?.hits).toBe(5);
    expect(parseContest("duel, to 1 hit")?.hits).toBe(1);
    expect(parseContest("duel to first blood")?.hits).toBe(1);
  });

  it("reads a round limit, its absence, and a lethal declaration", () => {
    expect(parseContest("duel, 5 rounds")?.rounds).toBe(5);
    expect(parseContest("joust, 4 passes")?.rounds).toBe(4);
    expect(parseContest("wrestling, no limit")?.rounds).toBeNull();
    expect(parseContest("duel to 3 hits, 5 rounds, lethal")).toEqual({
      kind: "duel",
      text: "duel to 3 hits, 5 rounds, lethal",
      hits: 3,
      rounds: 5,
      lethal: true,
    });
  });

  it("leaves what isn't a term to be something else — a map's name", () => {
    expect(parseContest("Duel Grounds")).toBeNull();
    expect(parseContest("duelist")).toBeNull();
    expect(parseContest("duel, at dawn")).toBeNull();
    expect(parseContest("Clearing")).toBeNull();
  });
});

describe("parseCombatOpening — map, contest, or both", () => {
  it("keeps a plain name or a link as the map, as before", () => {
    expect(parseCombatOpening("Clearing")).toEqual({ map: "Clearing" });
    expect(parseCombatOpening("[[Kobold Ambush]]")).toEqual({ map: "[[Kobold Ambush]]" });
    expect(parseCombatOpening("[[Kobold Ambush|Ambush]]")).toEqual({ map: "[[Kobold Ambush|Ambush]]" });
    expect(parseCombatOpening("")).toEqual({});
  });

  it("reads a contest on its own", () => {
    expect(parseCombatOpening("joust")).toEqual({ contest: { kind: "joust", text: "joust" } });
  });

  it("never reads a link as a contest", () => {
    expect(parseCombatOpening("[[Duel]]")).toEqual({ map: "[[Duel]]" });
  });

  it("reads a contest and its map after a bar", () => {
    expect(parseCombatOpening("joust | [[Tourney Lists]]")).toEqual({
      contest: { kind: "joust", text: "joust" },
      map: "[[Tourney Lists]]",
    });
    expect(parseCombatOpening("duel to 3 hits | [[Yard|The Yard]]")).toEqual({
      contest: { kind: "duel", text: "duel to 3 hits", hits: 3 },
      map: "[[Yard|The Yard]]",
    });
  });

  it("reads a map called like a contest when the contest is left empty", () => {
    expect(parseCombatOpening("| Duel")).toEqual({ map: "Duel" });
  });
});

describe("[COMBAT: …] in a log", () => {
  it("leaves plain [COMBAT] and a map marker as they were", () => {
    expect(parseLonelog("[COMBAT]")[0]).toEqual({ type: "combat_marker", state: "open" });
    expect(parseLonelog("[COMBAT: Clearing]")[0]).toEqual({ type: "combat_marker", state: "open", map: "Clearing" });
    expect(parseLonelog("[COMBAT: [[Kobold Ambush]]]")[0]).toEqual({
      type: "combat_marker",
      state: "open",
      map: "[[Kobold Ambush]]",
    });
  });

  it("carries the contest on the marker", () => {
    expect(parseLonelog("[COMBAT: duel to 3 hits]")[0]).toEqual({
      type: "combat_marker",
      state: "open",
      contest: { kind: "duel", text: "duel to 3 hits", hits: 3 },
    });
    expect(parseLonelog("[COMBAT: wrestling | Pit]")[0]).toEqual({
      type: "combat_marker",
      state: "open",
      contest: { kind: "wrestling", text: "wrestling" },
      map: "Pit",
    });
  });
});
