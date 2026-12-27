import { describe, it, expect } from "vitest";
import { imageLink, imageTargets, imageValue, setFenceKey } from "./targets";

const F = "```";
const note = [
  "---",
  'banner: "[[road.webp]]"',
  "---",
  "# Hematite",
  `${F}rpg item.element`,
  "name: Hematite",
  'image: "![[hematite.webp|384]]"',
  "---",
  "A gem.",
  F,
  `${F}rpg feature.details`,
  "name: Mystic Mark",
  "type: bonus",
  F,
].join("\n");

describe("imageTargets", () => {
  it("finds what a note keeps, what it could add, and its hotbar icons", () => {
    expect(imageTargets(note, "Hematite").map((t) => t.label)).toEqual([
      "Frontmatter · banner",
      'item.element "Hematite" · image',
      'feature.details "Mystic Mark" · add icon',
      "Hotbar icon · Hematite",
      "Hotbar icon · Mystic Mark",
    ]);
  });
});

describe("image values", () => {
  it("reads the link, and writes a new one as the old was", () => {
    expect(imageLink("![[hematite.webp|384]]")).toBe("hematite.webp");
    expect(imageValue("hematite new.png", "![[hematite.webp|384]]")).toBe("![[hematite new.png|384]]");
    expect(imageValue("road.png", "[[road.webp]]")).toBe("[[road.png]]");
  });

  it("sets a block's key where it is, or adds it under its name", () => {
    expect(setFenceKey(note, 0, "image", "![[h2.png|384]]")).toContain('image: "![[h2.png|384]]"');
    expect(setFenceKey(note, 1, "icon", "![[mark.png]]").split("\n")[12]).toBe('icon: "![[mark.png]]"');
  });
});

describe("cardNames", () => {
  it("finds cards however deep, and a statblock's referred actions", async () => {
    const { cardNames } = await import("./targets");
    const text = [
      "````rpg rule.tab",
      "name: Basic",
      "---",
      "```rpg feature.details",
      "name: Mystic Mark",
      "```",
      "````",
      "```rpg stat.monster",
      "features:",
      '  - ref: "@[[Humanoid Traits]]#Pack Tactics"',
      '  - ref: "[[Kobold Traits#Mining Pick (Reach)]]"',
      "```",
    ].join("\n");
    expect(cardNames(text)).toEqual(["Mystic Mark", "Pack Tactics", "Mining Pick"]);
  });
});

describe("a character's portrait", () => {
  it("is offered on a sheet that has none yet, and found where it is", () => {
    const F = "```";
    const bare = ["# Talon", `${F}rpg character.health`, "current_hp: 10", F].join("\n");
    expect(imageTargets(bare, "Talon").map((t) => t.label)).toContain("character.health · add portrait");
    const has = ["# Talon", `${F}rpg character.health`, "portrait: [[face.webp]]", F].join("\n");
    const labels = imageTargets(has, "Talon").map((t) => t.label);
    expect(labels).toContain("character.health · portrait");
    expect(labels.some((l) => /add portrait/.test(l))).toBe(false);
  });
});

describe("a battle map token's picture", () => {
  it("is offered when asked for (from a token's menu), and found once there", () => {
    const bare = ["---", "level: 2", "---", "# Kobold"].join("\n");
    expect(imageTargets(bare, "Kobold").map((t) => t.label)).not.toContain("Frontmatter · add token_image");
    expect(imageTargets(bare, "Kobold", "token_image").map((t) => t.label)).toContain("Frontmatter · add token_image");
    const has = ["---", 'token_image: "[[Kobold token.webp]]"', "---"].join("\n");
    const labels = imageTargets(has, "Kobold", "token_image").map((t) => t.label);
    expect(labels).toContain("Frontmatter · token_image");
    expect(labels).not.toContain("Frontmatter · add token_image");
  });

  it("exposes and writes per-rank and per-theme image targets on consolidated stat.monster notes", () => {
    const F = "```";
    const mage = [
      "# Mage",
      `${F}rpg stat.monster`,
      'name: "Mage"',
      'image: "![[mage.webp|384]]"',
      'cr: "6"',
      "ranks:",
      '  "6":',
      '    name: "Mage"',
      '    label: "Mage"',
      '  "12":',
      '    name: "Archmage"',
      '    label: "Archmage"',
      "themes:",
      "  Frost:",
      '    name: "Frost Mage"',
      '    cr: "7"',
      F,
    ].join("\n");
    const targets = imageTargets(mage, "Mage");
    expect(targets.filter((t) => t.kind === "fence").map((t) => t.label)).toEqual([
      'stat.monster "Mage" · image',
      'stat.monster "Archmage" (CR 12) · add image',
      'stat.monster "Frost Mage" (Frost) · add image',
    ]);
    const withArch = setFenceKey(mage, 0, "image", "![[archmage.webp|384]]", ["ranks", "12"]);
    expect(withArch).toContain('  "12":\n    name: "Archmage"\n    image: "![[archmage.webp|384]]"');
    const withFrost = setFenceKey(withArch, 0, "image", "![[frost-mage.webp|384]]", ["themes", "Frost"]);
    expect(withFrost).toContain('  Frost:\n    name: "Frost Mage"\n    image: "![[frost-mage.webp|384]]"');
  });

  it("exposes and writes per-variant image targets on multi-variant stat.companion notes", () => {
    const F = "```";
    const toad = [
      "# Toad º",
      `${F}rpg stat.companion`,
      'name: "Toad"',
      'image: "![[toad.webp|384]]"',
      'default_variant: "Standard"',
      "variants:",
      "  Standard:",
      '    name: "Toad"',
      '    label: "Standard"',
      "  Toxic:",
      '    name: "Toxic Toad"',
      '    label: "Toxic"',
      F,
    ].join("\n");
    const targets = imageTargets(toad, "Toad º");
    expect(targets.filter((t) => t.kind === "fence").map((t) => t.label)).toEqual([
      'stat.companion "Toad" · image',
      'stat.companion "Toxic Toad" (Toxic) · add image',
    ]);
    const withToxic = setFenceKey(toad, 0, "image", "![[toxic-toad.webp|384]]", ["variants", "Toxic"]);
    expect(withToxic).toContain('  Toxic:\n    name: "Toxic Toad"\n    image: "![[toxic-toad.webp|384]]"');
  });
});
