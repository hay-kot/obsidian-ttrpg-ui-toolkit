import { describe, expect, it } from "vitest";
import { expandRoute, hexLine, imageSize, movesOf, parseMark, parseRoute, roadPath } from "./map-render";

describe("parseMark", () => {
  it("reads a hex, its text and a named colour", () => {
    expect(parseMark("49,-101=The party@blue")).toEqual({ q: 49, r: -101, text: "The party", colour: "#2f6fd0" });
  });

  it("defaults to red and keeps any CSS colour", () => {
    expect(parseMark("3, 4")).toEqual({ q: 3, r: 4, text: "", colour: "#d9482b" });
    expect(parseMark("0,0=Camp@#ff00ff").colour).toBe("#ff00ff");
  });

  it("refuses what is not a hex", () => {
    expect(() => parseMark("here")).toThrow(/q,r=Text@colour/);
  });
});

describe("parseRoute", () => {
  it("reads hexes in order, whatever separates them", () => {
    expect(parseRoute("48,-106 48,-105; 49,-104>49,-103")).toEqual([
      [48, -106],
      [48, -105],
      [49, -104],
      [49, -103],
    ]);
  });

  it("needs two hexes", () => {
    expect(() => parseRoute("1,2")).toThrow(/two hexes/);
  });
});

describe("movesOf", () => {
  it("reads a log's [Mv: (q,r)] tags in order, and nothing else", () => {
    const body = [
      "@(Party) [Mv: (28,-49)] West through the woods",
      "[Mv: S7] @[[Lilith]]",
      "@(Party) [Mv: (21,-48)] Across the river",
    ].join("\n");
    expect(movesOf(body)).toEqual([
      [28, -49],
      [21, -48],
    ]);
  });
});

describe("imageSize", () => {
  it("reads a PNG's header", () => {
    const png = Buffer.alloc(32);
    png.writeUInt32BE(120, 16);
    png.writeUInt32BE(104, 20);
    expect(imageSize(png, ".png")).toEqual({ w: 120, h: 104 });
  });

  it("reads a lossless and an extended WebP's header", () => {
    const vp8l = Buffer.alloc(32);
    vp8l.write("RIFF", 0, "ascii");
    vp8l.write("WEBPVP8L", 8, "ascii");
    vp8l.writeUInt32LE((200 - 1) | ((150 - 1) << 14), 21);
    expect(imageSize(vp8l, ".webp")).toEqual({ w: 200, h: 150 });

    const vp8x = Buffer.alloc(32);
    vp8x.write("RIFF", 0, "ascii");
    vp8x.write("WEBPVP8X", 8, "ascii");
    vp8x.writeUIntLE(512 - 1, 24, 3);
    vp8x.writeUIntLE(444 - 1, 27, 3);
    expect(imageSize(vp8x, ".WEBP")).toEqual({ w: 512, h: 444 });
  });

  it("reads an SVG's size or its viewBox", () => {
    expect(imageSize(Buffer.from('<svg width="64" height="32"></svg>'), ".svg")).toEqual({ w: 64, h: 32 });
    expect(imageSize(Buffer.from('<svg viewBox="0 0 90 78"></svg>'), ".svg")).toEqual({ w: 90, h: 78 });
  });
});

describe("routes", () => {
  it("draws a straight line hex by hex", () => {
    expect(hexLine([0, 0], [3, 0])).toEqual([
      [0, 0],
      [1, 0],
      [2, 0],
      [3, 0],
    ]);
    expect(hexLine([0, 0], [0, -2])).toEqual([
      [0, 0],
      [0, -1],
      [0, -2],
    ]);
  });

  it("follows a road that bends, where a straight line would leave it", () => {
    const roads = new Set(["0,0", "1,0", "2,-1", "2,-2", "2,-3"]);
    expect(roadPath([0, 0], [2, -3], roads)).toEqual([
      [0, 0],
      [1, 0],
      [2, -1],
      [2, -2],
      [2, -3],
    ]);
  });

  it("fills a route's legs along the roads, and straight where none joins them", () => {
    const roads = new Set(["0,0", "1,0", "2,-1", "2,-2"]);
    expect(
      expandRoute(
        [
          [0, 0],
          [2, -2],
          [2, -4],
        ],
        roads
      )
    ).toEqual([
      [0, 0],
      [1, 0],
      [2, -1],
      [2, -2],
      [2, -3],
      [2, -4],
    ]);
  });
});
