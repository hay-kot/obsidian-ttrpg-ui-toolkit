import { describe, expect, it } from "vitest";
import {
  assembleVttBundle,
  base64ToBytes,
  bytesToBase64,
  detectImageExtension,
  resolveVttImageCandidates,
  splitVttBundle,
  vttMountedPath,
  vttSplitPath,
  vttStem,
} from "./vtt-bundle";

const PNG_HEADER = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x01]);
const WEBP_HEADER = new Uint8Array([0x52, 0x49, 0x46, 0x46, 0x10, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50]);
const JPG_HEADER = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);

describe("vtt-bundle", () => {
  it("detects PNG, WebP, and JPEG magic bytes", () => {
    expect(detectImageExtension(PNG_HEADER)).toBe(".png");
    expect(detectImageExtension(WEBP_HEADER)).toBe(".webp");
    expect(detectImageExtension(JPG_HEADER)).toBe(".jpg");
    expect(detectImageExtension(new Uint8Array([1, 2, 3]))).toBe(".png");
  });

  it("roundtrips base64 encoding and decoding", () => {
    const sample = new Uint8Array(512);
    for (let i = 0; i < sample.length; i++) sample[i] = i % 256;
    const encoded = bytesToBase64(sample);
    const decoded = base64ToBytes(encoded);
    expect(Array.from(decoded)).toEqual(Array.from(sample));
  });

  it("maps .vtt.json and .dd2vtt paths cleanly", () => {
    expect(vttStem("oakkeep-ruins/oakkeep-L1-grounds.vtt.json")).toBe("oakkeep-ruins/oakkeep-L1-grounds");
    expect(vttStem("oakkeep-ruins/oakkeep-L1-grounds.dd2vtt")).toBe("oakkeep-ruins/oakkeep-L1-grounds");
    expect(vttMountedPath("oakkeep-ruins/oakkeep-L1-grounds.vtt.json")).toBe("oakkeep-ruins/oakkeep-L1-grounds.dd2vtt");
    expect(vttSplitPath("oakkeep-ruins/oakkeep-L1-grounds.dd2vtt")).toBe("oakkeep-ruins/oakkeep-L1-grounds.vtt.json");
  });

  it("orders explicit imageFile before sibling image fallbacks", () => {
    expect(
      resolveVttImageCandidates("maps/oakkeep-L1.vtt.json", {
        imageFile: "custom-art.png",
      })
    ).toEqual([
      "maps/custom-art.png",
      "maps/oakkeep-L1.webp",
      "maps/oakkeep-L1.png",
      "maps/oakkeep-L1.jpg",
      "maps/oakkeep-L1.jpeg",
    ]);

    expect(
      resolveVttImageCandidates("maps/oakkeep-L1.vtt.json", {
        imageFile: "oakkeep-L1.webp",
      })
    ).toEqual(["maps/oakkeep-L1.webp", "maps/oakkeep-L1.png", "maps/oakkeep-L1.jpg", "maps/oakkeep-L1.jpeg"]);
  });

  it("splits and reassembles Universal VTT documents losslessly", () => {
    const original = {
      format: 0.2,
      resolution: { map_origin: { x: 0, y: 0 }, map_size: { x: 40, y: 40 }, pixels_per_grid: 100 },
      line_of_sight: [
        [
          { x: 1, y: 2 },
          { x: 3, y: 4 },
        ],
      ],
      portals: [{ position: { x: 5, y: 6 }, closed: true }],
      lights: [{ position: { x: 7, y: 8 }, range: 4 }],
      environment: { baked_lighting: true, ambient_light: "ffffffff" },
      image: bytesToBase64(WEBP_HEADER),
    };

    const split = splitVttBundle(original, "oakkeep-L1.webp");
    expect(split.detectedExt).toBe(".webp");
    expect(split.imageBytes ? Array.from(split.imageBytes) : null).toEqual(Array.from(WEBP_HEADER));
    expect(split.metadata.imageFile).toBe("oakkeep-L1.webp");
    expect("image" in split.metadata).toBe(false);

    const rebuilt = assembleVttBundle(split.metadata, split.imageBytes!);
    expect("imageFile" in rebuilt).toBe(false);
    expect(rebuilt).toEqual(original);
  });
});
