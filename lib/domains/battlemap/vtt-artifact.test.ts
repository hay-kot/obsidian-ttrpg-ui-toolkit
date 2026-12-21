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

  it("holds another page's parts and hooks when embedded", () => {
    const html = buildVttArtifactHtml({
      title: "Hall",
      levels: [{ id: "l1", name: "Level 1", cols: 10, rows: 10, vtt: null }],
      embed: {
        pageTitle: "Round 1: the Hall",
        search: "A fight's picks",
        css: ".pk-card{color:red}",
        bodyHtml: '<div id="picks-wrap"></div>',
        script: "window.__x = '</script>';",
        hint: "Tap a square",
        fitRegion: { c0: 1, r0: 2, c1: 5, r1: 6 },
        editing: false,
      },
    });
    expect(html).toContain("<title>Round 1: the Hall</title>");
    expect(html).toContain(`<meta name="claude:search" content="A fight's picks">`);
    expect(html).not.toContain("user-scalable=no");
    expect(html).toContain(".pk-card{color:red}");
    expect(html.indexOf('<div id="picks-wrap"></div>')).toBeLessThan(html.indexOf('<script id="vtt-data"'));
    expect(html).toContain("window.__x = '<\\/script>';");
    expect(html).toContain('<span id="coord-readout">Tap a square</span>');
    expect(html).toContain('"fitRegion":{"c0":1,"r0":2,"c1":5,"r1":6}');
    expect(html).toContain('"editing":false');
    expect(html).toContain("window.__pickTap");
    expect(html).toContain("window.__vtt =");
  });

  it("keeps the standalone map as it was without embed", () => {
    const html = buildVttArtifactHtml({
      title: "Hall",
      levels: [{ id: "l1", name: "L1", cols: 4, rows: 4, vtt: null }],
    });
    expect(html).toContain("user-scalable=no");
    expect(html).toContain("<title>Hall — Interactive VTT Map</title>");
    expect(html).not.toContain("claude:search");
    expect(html).toContain('"editing":true');
    // A hover shows the selected token's path unless an embedding page says whose.
    expect(html).toContain("window.__hoverFrom ? window.__hoverFrom() : selectedToken()");
  });

  it("gives a token its size in squares, 1 by default, and finds it on any square it fills", () => {
    const html = buildVttArtifactHtml({
      title: "Hall",
      levels: [
        {
          id: "l1",
          name: "L1",
          cols: 8,
          rows: 8,
          vtt: null,
          tokens: [
            { name: "Snake", col: 2, row: 2, side: "pc", size: 2 },
            { name: "Talon", col: 5, row: 5, side: "pc" },
          ],
        },
      ],
    });
    expect(html).toContain('"name":"Snake","col":2,"row":2,"side":"pc","speed":30,"size":2');
    expect(html).toContain('"name":"Talon","col":5,"row":5,"side":"pc","speed":30,"size":1');
    expect(html).toContain("const clickedToken = tokenAt(s, c, r);");
  });

  it("throws when called with zero levels", () => {
    expect(() => buildVttArtifactHtml({ title: "Empty", levels: [] })).toThrow(/at least one map level/i);
  });
});
