import { describe, expect, it } from "vitest";
import {
  blockingSegments,
  computeVisibilityPolygon,
  findVttPath,
  hasLineOfSight,
  lightLevelAt,
  normalizeVttColor,
  parseVttMapData,
  pathCrossesWall,
  stepBlockedByWall,
} from "./vtt-data";

const SAMPLE_VTT = {
  format: 0.2,
  resolution: {
    map_origin: { x: 0, y: 0 },
    map_size: { x: 10, y: 10 },
    pixels_per_grid: 100,
  },
  line_of_sight: [
    // Vertical wall along x = 5, with a 1-square doorway gap from y = 4..5
    [
      { x: 5, y: 0 },
      { x: 5, y: 4 },
    ],
    [
      { x: 5, y: 5 },
      { x: 5, y: 10 },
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
      freestanding: false,
    },
  ],
  lights: [
    {
      position: { x: 2.5, y: 4.5 },
      range: 2,
      intensity: 1,
      color: "ffF3F9FF",
      shadows: true,
    },
  ],
  environment: {
    baked_lighting: true,
    ambient_light: "ff111122",
  },
  imageFile: "room.webp",
};

describe("vtt-data", () => {
  it("normalizes AARRGGBB and RRGGBB hex colors", () => {
    expect(normalizeVttColor("ffF3F9FF")).toBe("#f3f9ff");
    expect(normalizeVttColor("123456")).toBe("#123456");
    expect(normalizeVttColor("#ABCDEF")).toBe("#abcdef");
    expect(normalizeVttColor("bad", "#000000")).toBe("#000000");
  });

  it("parses Universal VTT resolution, walls, portals, lights, and dark environment", () => {
    const vtt = parseVttMapData(SAMPLE_VTT)!;
    expect(vtt).not.toBeNull();
    expect(vtt.cols).toBe(10);
    expect(vtt.rows).toBe(10);
    expect(vtt.pixelsPerGrid).toBe(100);
    expect(vtt.walls).toHaveLength(2);
    expect(vtt.portals).toHaveLength(1);
    expect(vtt.portals[0].closed).toBe(true);
    expect(vtt.lights).toHaveLength(1);
    expect(vtt.lights[0].color).toBe("#f3f9ff");
    expect(vtt.environment.dark).toBe(true);
    expect(vtt.imageFile).toBe("room.webp");
  });

  it("checks line of sight and wall/door crossing, respecting toggled portals", () => {
    const vtt = parseVttMapData(SAMPLE_VTT)!;

    // Wall at x = 5 blocks (4, 2) -> (5, 2)
    expect(hasLineOfSight({ col: 4, row: 2 }, { col: 5, row: 2 }, vtt)).toBe(false);
    expect(stepBlockedByWall({ col: 4, row: 2 }, { col: 5, row: 2 }, vtt)).toBe("wall");

    // Closed door at x = 5, y = 4..5 blocks (4, 4) -> (5, 4)
    expect(hasLineOfSight({ col: 4, row: 4 }, { col: 5, row: 4 }, vtt)).toBe(false);
    expect(stepBlockedByWall({ col: 4, row: 4 }, { col: 5, row: 4 }, vtt)).toBe("door");

    // Opening portal 0 restores line of sight and passage through the doorway
    const opened = new Set([0]);
    expect(hasLineOfSight({ col: 4, row: 4 }, { col: 5, row: 4 }, vtt, opened)).toBe(true);
    expect(stepBlockedByWall({ col: 4, row: 4 }, { col: 5, row: 4 }, vtt, opened)).toBeNull();

    // Multi-step path checks
    expect(
      pathCrossesWall(
        [
          { col: 3, row: 4 },
          { col: 4, row: 4 },
          { col: 5, row: 4 },
        ],
        vtt
      )
    ).toEqual({ from: { col: 4, row: 4 }, to: { col: 5, row: 4 }, kind: "door" });
    expect(
      pathCrossesWall(
        [
          { col: 3, row: 4 },
          { col: 4, row: 4 },
          { col: 5, row: 4 },
        ],
        vtt,
        opened
      )
    ).toBeNull();
  });

  it("computes light level with shadow blocking across walls and closed doors", () => {
    const vtt = parseVttMapData(SAMPLE_VTT)!;
    // Light at (2.5, 4.5), range 2 -> bright <= 2, dim <= 4
    expect(lightLevelAt({ col: 2, row: 4 }, vtt)).toBe("bright");
    expect(lightLevelAt({ col: 4, row: 4 }, vtt)).toBe("bright");
    expect(lightLevelAt({ col: 0, row: 4 }, vtt)).toBe("bright");
    expect(lightLevelAt({ col: 0, row: 2 }, vtt)).toBe("dim");
    // Behind the closed door at (5, 4): distance = 3 (dim range), but shadowed by closed portal
    expect(lightLevelAt({ col: 5, row: 4 }, vtt)).toBe("dark");
    // Opening the door lets dim light spill through
    expect(lightLevelAt({ col: 5, row: 4 }, vtt, new Set([0]))).toBe("dim");
  });

  it("computes a bounded visibility polygon constrained by walls and closed doors", () => {
    const vtt = parseVttMapData(SAMPLE_VTT)!;
    const closedPoly = computeVisibilityPolygon({ x: 2.5, y: 4.5 }, blockingSegments(vtt), {
      cols: vtt.cols,
      rows: vtt.rows,
    });
    expect(closedPoly.length).toBeGreaterThanOrEqual(4);
    // With the door closed, no vertex of the visibility polygon crosses east of x = 5
    expect(closedPoly.every((p) => p.x <= 5.01)).toBe(true);

    // With the door open, vision spills east of x = 5
    const openPoly = computeVisibilityPolygon({ x: 2.5, y: 4.5 }, blockingSegments(vtt, new Set([0])), {
      cols: vtt.cols,
      rows: vtt.rows,
    });
    expect(openPoly.some((p) => p.x > 6)).toBe(true);
  });

  it("finds shortest wall-respecting paths and unblocks them when a door opens", () => {
    const vtt = parseVttMapData(SAMPLE_VTT)!;
    // Closed door seals x = 5 from y = 0..10: east half is completely unreachable
    expect(findVttPath({ col: 3, row: 2 }, { col: 6, row: 2 }, vtt)).toBeNull();

    // Open portal 0 (y = 4..5): path routes down to row 4, through the doorway, and up to (6, 2)
    const opened = new Set([0]);
    const path = findVttPath({ col: 3, row: 2 }, { col: 6, row: 2 }, vtt, opened);
    expect(path).not.toBeNull();
    expect(path![0]).toEqual({ col: 3, row: 2 });
    expect(path![path!.length - 1]).toEqual({ col: 6, row: 2 });
    expect(pathCrossesWall(path!, vtt, opened)).toBeNull();
    // Must pass through the doorway at row 4
    expect(path!.some((sq) => sq.col === 4 && sq.row === 4) || path!.some((sq) => sq.col === 5 && sq.row === 4)).toBe(
      true
    );
  });
});
