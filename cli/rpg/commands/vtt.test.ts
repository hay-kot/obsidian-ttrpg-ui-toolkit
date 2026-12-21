import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { bytesToBase64 } from "lib/domains/battlemap/vtt-bundle";
import {
  buildVttArtifactCommand,
  mountVttCommand,
  parseArtifactToken,
  splitVttCommand,
  unmountVttCommand,
} from "./vtt";

const WEBP_BYTES = new Uint8Array([0x52, 0x49, 0x46, 0x46, 0x10, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50, 0x56, 0x50]);
const PNG_BYTES = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]);

describe("cli vtt mount / unmount / split", () => {
  let root: string;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "rpg-vtt-test-"));
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it("mounts a folder of .vtt.json files into .dd2vtt and unmounts them cleanly", () => {
    const dir = join(root, "oakkeep-ruins");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "L1.webp"), WEBP_BYTES);
    writeFileSync(
      join(dir, "L1.vtt.json"),
      JSON.stringify({
        format: 0.2,
        resolution: { map_origin: { x: 0, y: 0 }, map_size: { x: 40, y: 40 }, pixels_per_grid: 100 },
        line_of_sight: [],
        portals: [],
        lights: [],
        environment: { baked_lighting: true, ambient_light: "ffffffff" },
        imageFile: "L1.webp",
      })
    );

    const mounted = mountVttCommand(root, "oakkeep-ruins");
    expect(mounted).toHaveLength(1);
    expect(mounted[0].output).toBe("oakkeep-ruins/L1.dd2vtt");
    expect(mounted[0].format).toBe("webp");

    const rawBundle = JSON.parse(readFileSync(join(dir, "L1.dd2vtt"), "utf8")) as Record<string, unknown>;
    expect(rawBundle.image).toBe(bytesToBase64(WEBP_BYTES));
    expect("imageFile" in rawBundle).toBe(false);

    const unmounted = unmountVttCommand(root, "oakkeep-ruins");
    expect(unmounted).toHaveLength(1);
    expect(unmounted[0].removed).toBe(true);
    expect(existsSync(join(dir, "L1.dd2vtt"))).toBe(false);
    expect(existsSync(join(dir, "L1.vtt.json"))).toBe(true);
  });

  it("refuses to unmount an unsplit .dd2vtt unless --force is passed", () => {
    const dir = join(root, "dungeon");
    mkdirSync(dir, { recursive: true });
    const bundlePath = join(dir, "solo.dd2vtt");
    writeFileSync(bundlePath, JSON.stringify({ format: 0.2, image: bytesToBase64(PNG_BYTES) }));

    const skipped = unmountVttCommand(root, "dungeon");
    expect(skipped[0].removed).toBe(false);
    expect(skipped[0].skipped).toBe(true);
    expect(existsSync(bundlePath)).toBe(true);

    const forced = unmountVttCommand(root, "dungeon", { force: true });
    expect(forced[0].removed).toBe(true);
    expect(existsSync(bundlePath)).toBe(false);
  });

  it("splits a .dd2vtt into .vtt.json + extracted image and optionally removes source", () => {
    const dir = join(root, "caverns");
    mkdirSync(dir, { recursive: true });
    const bundlePath = join(dir, "level1.dd2vtt");
    writeFileSync(
      bundlePath,
      JSON.stringify({
        format: 0.2,
        resolution: { map_origin: { x: 0, y: 0 }, map_size: { x: 20, y: 20 }, pixels_per_grid: 100 },
        image: bytesToBase64(PNG_BYTES),
      })
    );

    const split = splitVttCommand(root, "caverns", { remove: true });
    expect(split).toHaveLength(1);
    expect(split[0].metadata).toBe("caverns/level1.vtt.json");
    expect(split[0].imageFile).toBe("level1.png");
    expect(split[0].extractedImage).toBe("caverns/level1.png");
    expect(split[0].removedSource).toBe(true);
    expect(existsSync(bundlePath)).toBe(false);
    expect(Array.from(readFileSync(join(dir, "level1.png")))).toEqual(Array.from(PNG_BYTES));
  });

  it("builds a multi-level interactive HTML artifact from a folder of .vtt.json files", () => {
    const dir = join(root, "oakkeep");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "L1.webp"), WEBP_BYTES);
    writeFileSync(
      join(dir, "L1.vtt.json"),
      JSON.stringify({
        format: 0.2,
        resolution: { map_origin: { x: 0, y: 0 }, map_size: { x: 20, y: 20 }, pixels_per_grid: 100 },
        line_of_sight: [
          [
            { x: 5, y: 0 },
            { x: 5, y: 20 },
          ],
        ],
        portals: [],
        lights: [],
        environment: { baked_lighting: true, ambient_light: "ffffffff" },
        imageFile: "L1.webp",
      })
    );
    writeFileSync(
      join(dir, "L2.vtt.json"),
      JSON.stringify({
        format: 0.2,
        resolution: { map_origin: { x: 0, y: 0 }, map_size: { x: 10, y: 10 }, pixels_per_grid: 100 },
        line_of_sight: [],
        portals: [],
        lights: [],
        environment: { baked_lighting: true, ambient_light: "ffffffff" },
      })
    );

    expect(parseArtifactToken("Talon@C4")).toEqual({ name: "Talon", col: 2, row: 3, side: "pc" });
    expect(parseArtifactToken("foe:Goblin@H8")).toEqual({ name: "Goblin", col: 7, row: 7, side: "foe" });
    expect(parseArtifactToken("Kowyn@U22:L")).toEqual({ name: "Kowyn", col: 20, row: 21, side: "pc", size: 2 });
    expect(parseArtifactToken("foe:Giant@A1:3")).toMatchObject({ size: 3 });
    expect(parseArtifactToken("Pip@A1:S")).not.toHaveProperty("size");

    const outFile = join(root, "oakkeep-explorer.html");
    const res = buildVttArtifactCommand(root, "oakkeep", {
      out: outFile,
      title: "Oakkeep Explorer",
      tokens: ["Talon@C4", "foe:Goblin@H8"],
    });
    expect(res.levels).toBe(2);
    expect(existsSync(outFile)).toBe(true);
    const html = readFileSync(outFile, "utf8");
    expect(html).toContain("Oakkeep Explorer");
    expect(html).toContain("data:image/webp;base64,");
    expect(html).toContain('"name":"Talon"');
    expect(html).toContain('"name":"Goblin"');
  });
});
