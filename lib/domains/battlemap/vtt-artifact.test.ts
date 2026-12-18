import { describe, expect, it } from "vitest";
import { buildVttArtifactHtml } from "./vtt-artifact";
import { parseVttMapData } from "./vtt-data";

describe("vtt-artifact", () => {
  it("builds a self-contained multi-level HTML artifact with escaped JSON payload", () => {
    const vtt = parseVttMapData({
      resolution: { map_origin: { x: 0, y: 0 }, map_size: { x: 20, y: 15 }, pixels_per_grid: 100 },
      line_of_sight: [
        [
          { x: 5, y: 0 },
          { x: 5, y: 15 },
        ],
      ],
      portals: [
        {
          position: { x: 5, y: 7.5 },
          bounds: [
            { x: 5, y: 7 },
            { x: 5, y: 8 },
          ],
          closed: true,
        },
      ],
      lights: [{ position: { x: 3, y: 3 }, range: 4, intensity: 1, color: "ffFFAA55", shadows: true }],
      environment: { baked_lighting: true, ambient_light: "ff111111" },
    })!;

    const html = buildVttArtifactHtml({
      title: "Oakkeep </script> Ruins",
      levels: [
        {
          id: "l1",
          name: "Level 1",
          cols: 20,
          rows: 15,
          imageDataUrl: "data:image/webp;base64,UklGRg==",
          vtt,
          tokens: [{ name: "Talon", col: 2, row: 7, side: "pc" }],
        },
        {
          id: "l2",
          name: "Level 2",
          cols: 20,
          rows: 15,
          vtt,
        },
      ],
    });

    expect(html).toContain("<!DOCTYPE html>");
    expect(html).toContain("Oakkeep &lt;/script&gt; Ruins");
    expect(html).not.toContain("Oakkeep </script> Ruins");
    expect(html).toContain("data:image/webp;base64,UklGRg==");
    expect(html).toContain("findPath");
    expect(html).toContain("computeVisibility");
    expect(html).toContain('"name":"Level 2"');
  });

  it("throws when called with zero levels", () => {
    expect(() => buildVttArtifactHtml({ title: "Empty", levels: [] })).toThrow(/at least one map level/i);
  });
});
