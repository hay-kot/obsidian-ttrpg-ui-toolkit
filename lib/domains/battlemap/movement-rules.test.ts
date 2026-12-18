import { describe, it, expect } from "vitest";
import { parseLonelog } from "lib/domains/lonelog/parser";
import { groupIntoProse } from "lib/domains/session-log/prose-grouper";
import { foldBattles } from "./battle";
import { checkMoves, parseMoveGrant, routeFeet } from "./movement-rules";
import { applyVttToMap, parseSquare, parseSquareMap, type Square } from "./square-map";
import { parseVttMapData } from "./vtt-data";

const sq = (...names: string[]) => names.map((n) => parseSquare(n) as Square);

describe("routeFeet", () => {
  it("costs 5 ft a square, a diagonal too", () => {
    expect(routeFeet(sq("C4", "D4", "E5", "E7"))).toBe(5 + 5 + 10);
  });

  it("counts every second diagonal twice on an `alternate` map, and difficult squares double", () => {
    const map = parseSquareMap(
      "diagonals: alternate\nlegend:\n  '~': { terrain: mud, difficult: true }\n---\n. . . .\n. . . .\n. . ~ .\n. . . ."
    );
    expect(routeFeet(sq("A1", "B2", "C3"), { ...map, cells: map.cells.map((r) => r.map(() => ".")) })).toBe(5 + 10);
    expect(routeFeet(sq("A1", "B1", "C1"), map)).toBe(10);
    expect(routeFeet(sq("B3", "C3"), map)).toBe(10);
  });
});

describe("checkMoves", () => {
  const log = (lines: string[]) =>
    foldBattles(
      groupIntoProse(
        parseLonelog(
          ["[Init: Lilith 15 @C4; [[Kobold, Elite]] 12 @D4]", "[COMBAT: [[Ambush]]]", "T1", ...lines].join("\n")
        )
      )
    )[0];
  const info = (name: string) => ({ speed: /lilith/i.test(name) ? 30 : 30, reach: 5, foe: /kobold/i.test(name) });
  const round =
    (dashed = false, disengaged = false, current = true) =>
    () => ({ dashed, disengaged, start: 0, current });

  it("adds a round's moves against its speed, and says who it provoked", () => {
    const b = log(["R(Lilith)", "@(Lilith) [Mv: C6] Glaive → Kobold, Elite", "@(Lilith) Steps away [Mv: C11]"]);
    const checks = [...checkMoves(b, undefined, info, round()).values()].flat();
    expect(checks.map((c) => [c.feet, c.spent, c.allowance, c.provokes])).toEqual([
      [10, 10, 30, ["[[Kobold, Elite]]"]],
      [25, 35, 30, []],
    ]);
  });

  it("provokes no one once it Disengaged, and a Dash doubles what it may walk", () => {
    const b = log(["R(Lilith)", "@(Lilith) Steps away [Mv: C8]"]);
    const [c] = [...checkMoves(b, undefined, info, round(true, true)).values()].flat();
    expect([c.provokes, c.allowance]).toEqual([[], 60]);
  });

  it("isn't provoked by a foe that's down", () => {
    const b = log(["R(Lilith)", "@(Lilith) Steps away [Mv: C8]"]);
    const [c] = [...checkMoves(b, undefined, info, round(), (name) => /kobold/i.test(name)).values()].flat();
    expect(c.provokes).toEqual([]);
  });

  it("says when a condition holds it at speed 0", () => {
    const b = log(["R(Lilith)", "=> [PC:Lilith|+grappled]", "@(Lilith) Struggles [Mv: C5]"]);
    const checks = [...checkMoves(b, undefined, info, round()).values()].flat();
    expect(checks[checks.length - 1]?.held).toBe("grappled");
  });
});

describe("a move an effect grants", () => {
  it("is read off the card's text — feet, half or all its speed, provoking or not; a Dash isn't one", () => {
    expect(parseMoveGrant("Scurry", "The Humanoid moves up to 15 feet without provoking Opportunity Attacks.")).toEqual(
      {
        limit: 15,
        noProvoke: true,
        from: "Scurry",
      }
    );
    expect(parseMoveGrant("Fall Back", "As a reaction, you move up to half your speed.")).toEqual({
      limit: "half",
      noProvoke: false,
      from: "Fall Back",
    });
    expect(parseMoveGrant("Dash", "Move up to your speed, effectively doubling your movement.")).toBeUndefined();
  });

  const log = (lines: string[]) =>
    foldBattles(
      groupIntoProse(
        parseLonelog(
          ["[Init: Lilith 15 @C4; [[Kobold, Elite]] 12 @D4]", "[COMBAT: [[Ambush]]]", "T1", ...lines].join("\n")
        )
      )
    )[0];
  const info = (name: string) => ({ speed: 30, reach: 5, foe: /kobold/i.test(name) });

  it("keeps to its own limit, apart from the round's speed — and provokes no one when it says so", () => {
    const b = log(["R(Kobold, Elite)", "@(Kobold, Elite) Scurry [Mv: D7]"]);
    const scurry = { limit: 15, noProvoke: true, from: "Scurry" };
    const [c] = [
      ...checkMoves(
        b,
        undefined,
        info,
        () => ({ dashed: false, disengaged: false, start: 0, current: true }),
        undefined,
        () => scurry
      ).values(),
    ].flat();
    expect([c.feet, c.spent, c.allowance, c.granted, c.provokes]).toEqual([15, 15, 15, "Scurry", []]);
  });

  it("says a plain move outside the creature's own round", () => {
    const b = log(["R(Kobold, Elite)", "@(Lilith) Steps [Mv: C5]"]);
    const [c] = [
      ...checkMoves(b, undefined, info, () => ({
        dashed: false,
        disengaged: false,
        start: 0,
        current: false,
      })).values(),
    ].flat();
    expect([c.offTurn, c.allowance]).toEqual([true, undefined]);
  });

  it("recognizes reaction teleports and involuntary forced displacement without warnings", () => {
    expect(
      parseMoveGrant(
        "Rock Step",
        "When a friendly stenar is moved, this stenar can teleport to an unoccupied space within 5 feet of it."
      )
    ).toEqual({
      limit: "unlimited",
      noProvoke: true,
      from: "Rock Step",
      teleportOrForced: true,
    });
    expect(parseMoveGrant("Misty Step", "Briefly surrounded by silvery mist, you teleport up to 30 feet.")).toEqual({
      limit: 30,
      noProvoke: true,
      from: "Misty Step",
      teleportOrForced: true,
    });

    const segs = groupIntoProse(
      parseLonelog(
        [
          "[Init: Kowyn 14 @K8; Stenar A 3 @J7; Stenar B 4 @J8]",
          "[COMBAT: [[The Combe]]]",
          "T2",
          "R(Kowyn)",
          "@(Stenar A) [Mv: I4] Pushed 10 ft",
        ].join("\n")
      )
    );
    const [b] = foldBattles(segs);
    const checks = [
      ...checkMoves(
        b,
        undefined,
        (n) => ({ speed: 30, reach: 5, foe: /stenar/i.test(n) }),
        (n) => ({ dashed: false, disengaged: false, start: 0, current: /kowyn/i.test(n) })
      ).values(),
    ].flat();
    expect(checks).toHaveLength(1);
    expect(checks[0]).toMatchObject({
      name: "Stenar A",
      granted: "forced",
      provokes: [],
    });
    expect(checks[0].offTurn).toBeUndefined();
    expect(checks[0].allowance).toBeUndefined();
  });

  it("flags moves that cross a VTT wall or closed door while allowing teleports", () => {
    const vtt = parseVttMapData({
      resolution: { map_origin: { x: 0, y: 0 }, map_size: { x: 10, y: 10 }, pixels_per_grid: 100 },
      line_of_sight: [
        [
          { x: 5, y: 0 },
          { x: 5, y: 4 },
        ],
      ],
      portals: [
        {
          position: { x: 5, y: 4.5 },
          bounds: [
            { x: 5, y: 4 },
            { x: 5, y: 5 },
          ],
          closed: true,
        },
      ],
      lights: [],
      environment: { baked_lighting: true, ambient_light: "ffffffff" },
    })!;
    const map = applyVttToMap(parseSquareMap("grid: square\n---\n"), vtt);
    const segs = groupIntoProse(
      parseLonelog(
        [
          "[Init: Talon 14 @E2; Lilith 12 @E5]",
          "[COMBAT: [[Room]]]",
          "T1",
          "R(Talon)",
          "@(Talon) [Mv: F2] Step through wall",
          "R(Lilith)",
          "@(Lilith) [Mv: F5] Step through closed door",
        ].join("\n")
      )
    );
    const [b] = foldBattles(segs);
    const checks = [
      ...checkMoves(
        b,
        map,
        () => ({ speed: 30, reach: 5, foe: false }),
        () => ({ dashed: false, disengaged: false, start: 0, current: true })
      ).values(),
    ].flat();
    expect(checks.find((c) => c.name === "Talon")?.blockedBy).toBe("wall");
    expect(checks.find((c) => c.name === "Lilith")?.blockedBy).toBe("door");

    // Teleporting across the same wall is allowed without a wall warning
    const tpChecks = [
      ...checkMoves(
        b,
        map,
        () => ({ speed: 30, reach: 5, foe: false }),
        () => ({ dashed: false, disengaged: false, start: 0, current: true }),
        () => false,
        () => ({ limit: 30, noProvoke: true, from: "Misty Step", teleportOrForced: true })
      ).values(),
    ].flat();
    expect(tpChecks.every((c) => c.blockedBy === undefined)).toBe(true);
  });
});
