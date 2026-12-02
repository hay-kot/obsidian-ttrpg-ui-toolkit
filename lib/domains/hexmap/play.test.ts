import { describe, expect, it } from "vitest";
import { parseDistance } from "./parse-hex-map";
import { explored, hexDistance, hexLine, pathRoute, travel, travelText } from "./play";

describe("play: moves, distance, fog", () => {
  it("counts hex steps and walks straight lines", () => {
    expect(hexDistance({ q: 0, r: 0 }, { q: 3, r: -1 })).toBe(3);
    const line = hexLine({ q: 0, r: 0 }, { q: 3, r: 0 });
    expect(line).toEqual([
      { q: 0, r: 0 },
      { q: 1, r: 0 },
      { q: 2, r: 0 },
      { q: 3, r: 0 },
    ]);
    const diag = hexLine({ q: 0, r: 0 }, { q: 2, r: 2 });
    expect(diag).toHaveLength(5);
    // Each step is to a neighbour.
    for (let i = 1; i < diag.length; i++) expect(hexDistance(diag[i - 1], diag[i])).toBe(1);
  });

  it("gives distance and days by the map's scale", () => {
    const t = travel(
      [
        { q: 0, r: 0 },
        { q: 2, r: 0 },
        { q: 3, r: -1 },
      ],
      parseDistance("30 mi")
    );
    expect(t.hexes).toBe(3);
    expect(t.miles).toBeCloseTo(90);
    expect(travelText(t)).toBe("3 hexes · 90 mi · 3¾ days");
    expect(
      travelText(
        travel(
          [
            { q: 0, r: 0 },
            { q: 1, r: 0 },
          ],
          parseDistance("5/6 mi")
        )
      )
    ).toBe("1 hex · 0.8 mi · 17 min");
    expect(
      travelText(
        travel(
          [
            { q: 0, r: 0 },
            { q: 3, r: 0 },
          ],
          parseDistance("5 mi")
        )
      )
    ).toBe("3 hexes · 15 mi · 5 h");
    expect(
      travelText(
        travel([
          { q: 0, r: 0 },
          { q: 1, r: 0 },
        ])
      )
    ).toBe("1 hex");
  });

  it("sees the hexes stood on and the ring around them", () => {
    const seen = explored([
      { q: 0, r: 0 },
      { q: 1, r: 0 },
    ]);
    expect(seen.has("0,0") && seen.has("1,0") && seen.has("2,0") && seen.has("-1,0")).toBe(true);
    expect(seen.has("3,0")).toBe(false);
    expect(explored([{ q: 0, r: 0 }], 0)).toEqual(new Set(["0,0"]));
  });
});

describe("play: a path laid point by point", () => {
  it("joins straight legs, each point once, and sums them", () => {
    const route = pathRoute([
      { q: 0, r: 0 },
      { q: 3, r: 0 },
      { q: 3, r: -2 },
    ]);
    expect(route).toEqual([
      { q: 0, r: 0 },
      { q: 1, r: 0 },
      { q: 2, r: 0 },
      { q: 3, r: 0 },
      { q: 3, r: -1 },
      { q: 3, r: -2 },
    ]);
    for (let i = 1; i < route.length; i++) expect(hexDistance(route[i - 1], route[i])).toBe(1);
    // 5 steps of the 1-mile level's hexes (30 mi / 36), the bend counted.
    const t = travel(route, 1609.344 * (30 / 36));
    expect(t.hexes).toBe(5);
    expect(t.miles).toBeCloseTo(4.17, 2);
  });

  it("is empty with no points, and one hex with one", () => {
    expect(pathRoute([])).toEqual([]);
    expect(pathRoute([{ q: 2, r: -1 }])).toEqual([{ q: 2, r: -1 }]);
  });
});
