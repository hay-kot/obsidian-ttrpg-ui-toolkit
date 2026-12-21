import { describe, expect, it } from "vitest";
import { mapMonster } from "./monster-fields";
import {
  canStepMonsterCr,
  crossSourceGlyph,
  hasFluidProgression,
  injectMonsterFenceCallOverrides,
  matchMonsterCallOverride,
  maxAuthoredCrOfMonster,
  monsterVariantsOfYaml,
  parseMonsterRanks,
  parseMonsterThemes,
  resolveDisplayedImage,
  resolveRankOverridesForCr,
  shortRankLabel,
  shouldExpandFolderMonsterVariants,
  stepMonsterCr,
} from "./variable-cr";

describe("variable-cr domain helpers", () => {
  it("extracts concise rank pill labels from full creature names", () => {
    expect(shortRankLabel("Mage Apprentice", "Mage")).toBe("Apprentice");
    expect(shortRankLabel("Mage", "Mage")).toBe("Mage");
    expect(shortRankLabel("Archmage", "Mage")).toBe("Archmage");
    expect(shortRankLabel("Bandit Captain", "Bandit")).toBe("Captain");
    expect(shortRankLabel("Bandit Crime Lord ᴷ", "Bandit")).toBe("Crime Lord");
    expect(shortRankLabel("Adult Red Dragon", "Red Dragon")).toBe("Adult");
    expect(shortRankLabel("Red Dragon Wyrmling", "Red Dragon")).toBe("Wyrmling");
  });

  it("parses named CR ranks in ascending numeric order with pinned overrides and lore", () => {
    const ranks = parseMonsterRanks(
      {
        "12": {
          name: "Archmage",
          stats: { ac: "12 (15 with mage armor)", hp: "155" },
          abilities: { int: 9, wis: 6 },
          lore: "Archmages command the highest circles of magic.",
        },
        "1": "Mage Apprentice",
        "6": { name: "Mage", label: "Mage" },
      },
      "Mage"
    );

    expect(ranks.map((r) => ({ cr: r.cr, label: r.label }))).toEqual([
      { cr: "1", label: "Apprentice" },
      { cr: "6", label: "Mage" },
      { cr: "12", label: "Archmage" },
    ]);
    expect(ranks[2].abilities).toEqual({ int: 9, wis: 6 });
    expect(ranks[2].lore).toContain("highest circles");

    // Exact match vs between-rank progressive chassis inheritance
    const exact12 = resolveRankOverridesForCr(ranks, 12);
    expect(exact12.exactRank?.name).toBe("Archmage");
    expect(exact12.overrides?.stats?.hp).toBe("155");

    const mid8 = resolveRankOverridesForCr(ranks, 8);
    expect(mid8.exactRank).toBeUndefined();
    expect(mid8.nearestRank?.cr).toBe("6");
    expect(mid8.overrides?.stats?.hp).toBeUndefined();
  });

  it("parses multi-theme statblocks with isolated lore and inherited outer-CR scaffolding", () => {
    const raw = {
      name: "Mage",
      theme_label: "Arcane",
      type: "Medium [[Humanoid]] (Any Lineage)",
      cr: 6,
      role: "striker",
      subrole: "artillery",
      stats: { ac: "12 (15 with mage armor)", hp: "81", speed: "30 ft.", languages: "any four languages" },
      abilities: { str: -1, dex: 2, con: 1, int: 6, wis: 4, cha: 1 },
      lore: "Arcane mages spend their lives studying magical theory.",
      ranks: {
        "1": { name: "Mage Apprentice", stats: { hp: "27" } },
        "6": { name: "Mage" },
        "12": { name: "Archmage", stats: { hp: "155" } },
      },
      shared_features: [
        { name: "Magic Resistance", type: "trait", min_cr: 10, text: "Advantage on saves vs. spells." },
        { name: "Arcane Study", type: "trait", max_cr: 2, text: "Apprentice ward." },
      ],
      features: [
        {
          name: "Arcane Burst",
          type: "action",
          text: "*Ranged Spell Attack:* +6 to hit. *Hit:* 16 (3d10) force damage.",
        },
      ],
      themes: {
        Frost: {
          name: "Frost Mage ᴷ",
          cr: 7,
          stats: { ac: "15 (natural armor)", hp: "99", immune: "cold" },
          abilities: { str: 0, dex: 2, con: 2, int: 7, wis: 4, cha: 1 },
          lore: "Frost mages hail from boreal wastes and glaciers.",
          features: [
            {
              name: "Ice Shard",
              type: "action",
              text: "*Ranged Spell Attack:* +7 to hit. *Hit:* 18 (4d8) cold damage.",
            },
          ],
        },
        Pyromancer: {
          name: "Pyromancer",
          cr: 6,
          stats: { ac: "13", hp: "78", resistant: "fire" },
          features: [
            {
              name: "Cinder Bolt",
              type: "action",
              text: "*Ranged Spell Attack:* +6 to hit. *Hit:* 16 (3d10) fire damage.",
            },
          ],
        },
      },
    };

    const themes = parseMonsterThemes(raw)!;
    expect(themes).toHaveLength(3);
    expect(themes.map((t) => t.key)).toEqual(["Arcane", "Frost", "Pyromancer"]);

    // Lore is strictly isolated: Frost gets Frost lore, Pyromancer (with no lore) gets undefined (NOT Arcane lore!)
    expect(themes[0].text).toContain("magical theory");
    expect(themes[1].text).toContain("boreal wastes");
    expect(themes[2].text).toBeUndefined();

    // Frost Mage at main CR 7 is pure Frost (only Ice Shard active), while retaining outer scaffolding in allFeatures
    expect(themes[1].features.map((f) => ("name" in f ? f.name : ""))).toEqual(["Ice Shard"]);
    expect(themes[1].allFeatures.map((f) => ("name" in f ? f.name : ""))).toEqual([
      "Magic Resistance",
      "Arcane Study",
      "Ice Shard",
    ]);

    // Frost Mage inherits outer Apprentice (CR 1) & Archmage (CR 12) milestones around its CR 7 anchor
    expect(themes[1].ranks?.map((r) => r.cr)).toEqual(["1", "7", "12"]);

    // Variants enumerated for CLI / bestiary index only emit explicitly authored creatures
    const variants = monsterVariantsOfYaml(raw, "Mage");
    expect(variants.map((v) => `${v.name}@${v.cr}${v.theme ? `:${v.theme}` : ""}`)).toEqual([
      "Mage Apprentice@1",
      "Mage@6",
      "Archmage@12",
      "Frost Mage ᴷ@7:Frost",
      "Pyromancer@6:Pyromancer",
    ]);

    // Call-site & alias resolution via mapMonster
    const frostViaAlias = mapMonster({ ...raw, _targetHint: "Frost Mage ᴷ" });
    expect(frostViaAlias.activeTheme).toBe("Frost");
    expect(frostViaAlias.name).toBe("Frost Mage ᴷ");
    expect(frostViaAlias.cr).toBe("7");
    expect(frostViaAlias.text).toContain("boreal wastes");

    const apprenticeViaArg = mapMonster({ ...raw, _callArgs: ["Apprentice"] });
    expect(apprenticeViaArg.activeTheme).toBe("Arcane");
    expect(apprenticeViaArg.name).toBe("Mage Apprentice");
    expect(apprenticeViaArg.cr).toBe("1");
    expect(apprenticeViaArg.mainCr).toBe("6");

    const frostLowViaParams = matchMonsterCallOverride(frostViaAlias, {
      args: ["Frost", "cr=2"],
    });
    expect(frostLowViaParams).toEqual({ theme: "Frost", cr: "2" });
  });

  it("steps CR within optional crRange bounds and computes maxAuthoredCr", () => {
    expect(stepMonsterCr("1/4", -1)).toBe("1/8");
    expect(stepMonsterCr("1/8", -2)).toBe("0");
    expect(stepMonsterCr("0", -1)).toBe("0");
    expect(canStepMonsterCr("0", -1)).toBe(false);
    expect(stepMonsterCr("2", -1, { min: "2", max: "12" })).toBe("2");
    expect(canStepMonsterCr("2", -1, { min: "2", max: "12" })).toBe(false);

    const maxCr = maxAuthoredCrOfMonster({
      cr: "6",
      ranks: parseMonsterRanks({ "1": "Apprentice", "12": "Archmage" }, "Mage"),
    });
    expect(maxCr).toBe(12);
    expect(hasFluidProgression({ features: [{ name: "Bite", text: "+4 to hit" }] })).toBe(false);
    expect(hasFluidProgression({ features: [{ name: "Multiattack", min_cr: 2, text: "Two attacks." }] })).toBe(true);
  });

  it("derives cross-source provenance glyphs, image: none clearing, and folder expansion rules", () => {
    const mv = 'From **Tales of the Valiant** "Monster Vault" by **Kobold Press**.';
    const mm24 =
      'Adapted to **Tales of the Valiant** from **D&D 5e (2024)** "Monster Manual" by **Wizards of the Coast**.';
    const dm2 = 'From **D&D 5e** "Deep Magic Volume 2" by **Kobold Press** and adapted to **Tales of the Valiant**.';

    expect(crossSourceGlyph(undefined, mv)).toBeUndefined();
    expect(crossSourceGlyph(mv, mv)).toBeUndefined();
    expect(crossSourceGlyph(mm24, mv)).toBe("ᴰ");
    expect(crossSourceGlyph(dm2, mv)).toBe("ᴷ");
    expect(crossSourceGlyph("Custom Campaign Boss", mv)).toBe("ᴴ");

    expect(resolveDisplayedImage("![[mage.webp|384]]")).toBe("![[mage.webp|384]]");
    expect(resolveDisplayedImage("none")).toBeUndefined();
    expect(resolveDisplayedImage("NONE")).toBeUndefined();

    // B-compact-stat-expand-alpha
    expect(shouldExpandFolderMonsterVariants("stat", ["filter", "highlight"])).toBe(false);
    expect(shouldExpandFolderMonsterVariants("stat", ["filter", "expand"])).toBe(true);
    expect(shouldExpandFolderMonsterVariants("h4", ["shallow", "filter"])).toBe(true);
    expect(shouldExpandFolderMonsterVariants("row", ["filter"], "table")).toBe(true);
    expect(shouldExpandFolderMonsterVariants("h4", ["collapse"])).toBe(false);

    const md = 'Intro prose.\n```rpg stat.monster\nname: "Mage"\ncr: "6"\n```';
    expect(injectMonsterFenceCallOverrides(md, { cr: "12" })).toContain('```rpg stat.monster\n_cr: "12"\nname: "Mage"');
    expect(injectMonsterFenceCallOverrides(md, { theme: "Frost", cr: "7", stripOuterProse: true })).toBe(
      '```rpg stat.monster\n_theme: "Frost"\n_cr: "7"\nname: "Mage"\ncr: "6"\n```'
    );
  });
});
