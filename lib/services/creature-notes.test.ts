import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { TFile } from "obsidian";
import { loadCreature } from "./creature-notes";

describe("loadCreature", () => {
  const files: Record<string, string> = {};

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
        cachedRead: async (f: TFile) => files[f.path] ?? "",
      },
      metadataCache: {
        getFirstLinkpathDest: (stem: string) => fileFor(`${stem}.md`) ?? fileFor(stem),
      },
    };
  });

  afterEach(() => {
    delete (globalThis as unknown as { app?: unknown }).app;
    for (const k of Object.keys(files)) delete files[k];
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
});
