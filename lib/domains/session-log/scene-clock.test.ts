import { describe, expect, it } from "vitest";
import { sceneClock } from "./scene-clock";

describe("sceneClock", () => {
  it("gives each scene its start and end by its tags, and finds a scene that never moves the clock", () => {
    const body = [
      "=> [Time: Day 1, 15:00]",
      "S1 The shrine",
      "=> We waited. [Time: +30m]",
      "N(Harold): Come in.",
      "S2 The road",
      "=> We walked a long way.",
      "=> The light went.",
      "=> We came to the bridge.",
      "S3 The bridge",
      "=> [Time: +1h]",
    ].join("\n");
    const { now, scenes } = sceneClock(body);
    expect(now).toBe("Day 1, 16:30");
    expect(scenes.map((s) => [s.scene, s.start, s.end, s.hours, s.tags, s.told])).toEqual([
      ["(before the first scene)", "Day 1, 15:00", "Day 1, 15:00", 0, 1, 0],
      ["S1 The shrine", "Day 1, 15:00", "Day 1, 15:30", 0.5, 1, 2],
      ["S2 The road", "Day 1, 15:30", "Day 1, 15:30", 0, 0, 3],
      ["S3 The bridge", "Day 1, 15:30", "Day 1, 16:30", 1, 1, 0],
    ]);
  });
});
