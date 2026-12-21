import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { TFile } from "obsidian";
import { bestiaryOf, loadCreature } from "./creature-notes";

describe("loadCreature", () => {
  const files: Record<string, string> = {};
  const fmCache: Record<string, Record<string, unknown>> = {};

  beforeEach(() => {
    const fileObjs = new Map<string, TFile>();
    const fileFor = (path: string) => {
      if (!(path in files)) return null;
      let f = fileObjs.get(path);
      if (!f) {
        f = new (TFile as unknown as new (p: string) => TFile)(path);
        fileObjs.set(path, f);
      }
      return f;
    };
    (globalThis as unknown as { app: unknown }).app = {
      vault: {
        getAbstractFileByPath: (path: string) => fileFor(path),
        getMarkdownFiles: () => Object.keys(files).map((p) => fileFor(p)!),
        cachedRead: async (f: TFile) => files[f.path] ?? "",
      },
      metadataCache: {
        getFirstLinkpathDest: (stem: string) => fileFor(`${stem}.md`) ?? fileFor(stem),
        getFileCache: (f: TFile) => (fmCache[f.path] ? { frontmatter: fmCache[f.path] } : undefined),
      },
    };
  });

  afterEach(() => {
    delete (globalThis as unknown as { app?: unknown }).app;
    for (const k of Object.keys(files)) delete files[k];
    for (const k of Object.keys(fmCache)) delete fmCache[k];
  });

  it("resolves inline features alongside referenced ones in order", async () => {
    files["Traits.md"] = [
      "```rpg feature.details",
      'name: "Heightened Smell"',
      "type: trait",
      "---",
      "The tiger has advantage on Perception checks that rely on smell.",
      "```",
      "```rpg feature.details",
      'name: "Claws"',
      "type: action",
      "---",
      "*Melee Weapon Attack:* +5 to hit.",
      "```",
    ].join("\n");

    files["bestiary/Nyxborn Tiger.md"] = [
      "# Nyxborn Tiger",
      "```rpg stat.monster",
      "name: Nyxborn Tiger",
      "type: Large Beast",
      'cr: "2"',
      "stats:",
      '  ac: "14"',
      '  hp: "57"',
      "abilities:",
      "  str: 3",
      "  dex: 2",
      "  con: 2",
      "  int: -4",
      "  wis: 1",
      "  cha: -1",
      "features:",
      '  - ref: "@[[Traits]]#Heightened Smell"',
      '  - name: "Bound Guardian"',
      "    type: trait",
      '    text: "Called down from **Nyx**."',
      '  - ref: "@[[Traits]]#Claws"',
      '  - name: "Starry Snap"',
      "    type: bonus",
      '    text: "Lashes out with starlight."',
      "```",
    ].join("\n");

    const loaded = await loadCreature("bestiary/Nyxborn Tiger.md");
    expect(loaded).not.toBeNull();
    expect(loaded!.features.map((f) => ({ name: f.name, type: f.type, text: f.text }))).toEqual([
      {
        name: "Heightened Smell",
        type: "trait",
        text: "The tiger has advantage on Perception checks that rely on smell.",
      },
      { name: "Bound Guardian", type: "trait", text: "Called down from **Nyx**." },
      { name: "Claws", type: "action", text: "*Melee Weapon Attack:* +5 to hit." },
      { name: "Starry Snap", type: "bonus", text: "Lashes out with starlight." },
    ]);
  });

  it("expands frontmatter aliases in bestiaryOf and materializes single-variant data in loadCreature", async () => {
    files["sys/worldbuilding/bestiary/npcs/Mage.md"] = [
      "```rpg stat.monster",
      'name: "Mage"',
      'type: "Medium Humanoid"',
      'cr: "6"',
      "stats:",
      '  ac: "12"',
      '  hp: "90"',
      "abilities:",
      "  str: 0",
      "  dex: 2",
      "  con: 1",
      "  int: 6",
      "  wis: 1",
      "  cha: 0",
      "ranks:",
      '  "6":',
      '    name: "Mage"',
      '    label: "Mage"',
      '  "12":',
      '    name: "Archmage"',
      '    label: "Archmage"',
      "    stats:",
      '      ac: "17"',
      '      hp: "212"',
      "features:",
      '  - name: "Arcane Bolt"',
      "    type: action",
      '    text: "Bolt."',
      "    max_cr: 9",
      '  - name: "Arcane Blast"',
      "    type: action",
      '    text: "Blast."',
      "    min_cr: 10",
      "```",
    ].join("\n");
    fmCache["sys/worldbuilding/bestiary/npcs/Mage.md"] = {
      aliases: ["Archmage", "Frost Mage ᴷ", "Frost Mage"],
    };

    const entries = bestiaryOf("sys/worldbuilding/bestiary/templates/Void-Blessed.md");
    expect(entries.map((e) => e.name)).toEqual(["Archmage", "Frost Mage", "Mage"]);

    const arch = await loadCreature(entries.find((e) => e.name === "Archmage")!.path);
    expect(arch).not.toBeNull();
    expect(arch!.path).toBe("sys/worldbuilding/bestiary/npcs/Mage.md");
    expect(arch!.name).toBe("Archmage");
    expect(arch!.data.cr).toBe("12");
    expect((arch!.data.stats as Record<string, string>).hp).toBe("212");
    expect(arch!.data.ranks).toBeUndefined();
    expect(arch!.features.map((f) => f.name)).toEqual(["Arcane Blast"]);
  });
});
