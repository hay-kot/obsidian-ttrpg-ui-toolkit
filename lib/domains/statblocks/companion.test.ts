import { describe, expect, it } from "vitest";
import {
  adjustCompanionFeatureText,
  BOND_BOONS,
  boonQualifies,
  buildAdoptedCompanionNote,
  COMPANION_PERSONALITIES,
  eggSpecForType,
  evaluateCompanion,
  maxBondForHandler,
  needsGrooming,
  parseCompanionBlock,
  parseRarityDc,
  parseTamingInfo,
  rollEggDays,
  trainingDrillRule,
} from "./companion";

const AXOLOTL = parseCompanionBlock({
  name: "Axolotl",
  type: "Tiny Beast",
  hit_dice: "2d4",
  companion: {
    rarity: "Rare",
    environment: "Coastal, Lake, River, Swamp",
    diet: "Insects, Fish",
    taming: "Easy",
    starting_bond: 8,
    suggested_personalities: ["Energetic", "Friendly"],
  },
  stats: {
    ac: "11",
    hp: "11 (2d4 + 6)",
    speed: "5 ft., swim 25 ft.",
    pas_perception: 12,
    pas_stealth: 11,
  },
  scores: {
    str: 5,
    dex: 13,
    con: 16,
    int: 2,
    wis: 13,
    cha: 8,
  },
  abilities: {
    str: -3,
    dex: 1,
    con: 3,
    int: -4,
    wis: 1,
    cha: -1,
  },
  features: [
    {
      name: "Bite",
      type: "action",
      text: "*Melee Weapon Attack:* +3 to hit, reach 5 ft., one target. *Hit:* 3 (1d4 + 1) piercing damage.",
    },
  ],
});

describe("stat.companion domain", () => {
  it("includes all 20 Common and 6 Evil personalities and 33 Bond Boons", () => {
    expect(COMPANION_PERSONALITIES.filter((p) => p.category === "common")).toHaveLength(20);
    expect(COMPANION_PERSONALITIES.filter((p) => p.category === "evil")).toHaveLength(6);
    expect(BOND_BOONS).toHaveLength(33);
  });

  it("parses rarity tracking DCs and taming tiers with parenthetical notes", () => {
    expect(parseRarityDc("Very Common")).toBe(8);
    expect(parseRarityDc("Rare")).toBe(18);
    expect(parseRarityDc("Very Rare")).toBe(20);
    expect(parseTamingInfo("Easy (only bonds with Evil aligned creatures)")).toEqual({
      tier: "Easy",
      dc: 12,
      successes: 2,
      note: "only bonds with Evil aligned creatures",
    });
  });

  it("applies Personality score shifts (+1 max 20, -1 min 2), skill bonuses, and initiative", () => {
    // Axolotl has DEX 13 (+1), CON 16 (+3). Energetic gives +1 DEX (-> 14, +2!) and -1 CON (-> 15, +2!), +2 init, -2 Perception.
    const ev = evaluateCompanion(AXOLOTL, { personality: "Energetic" });
    expect(ev.scores.dex).toBe(14);
    expect(ev.abilities.dex).toBe(2);
    expect(ev.scores.con).toBe(15);
    expect(ev.abilities.con).toBe(2);
    // Base HP 11 (2d4 + 6) loses 2 HP from CON mod dropping +3 -> +2: 9 (2d4 + 4)
    expect(ev.stats.hp).toBe("9 (2d4 + 4)");
    // AC increases from 11 to 12 due to DEX mod +1 -> +2
    expect(ev.stats.ac).toBe("12");
    // Initiative = new DEX (+2) + Energetic (+2) = +4
    expect(ev.initiative).toBe(4);
    expect(ev.stats.initiative).toBe("+4");
    // Passive Perception = 12 - 2 = 10; Passive Stealth = 11 + 1 (DEX mod delta) = 12
    expect(ev.stats.pas_perception).toBe("10");
    expect(ev.stats.pas_stealth).toBe("12");

    // DEX-based Bite attack updates from +3 to +4 and damage from 3 (1d4 + 1) to 4 (1d4 + 2)
    const bite = adjustCompanionFeatureText(
      {
        name: "Bite",
        type: "action",
        text: "*Melee Weapon Attack:* +3 to hit, reach 5 ft., one target. *Hit:* 3 (1d4 + 1) piercing damage.",
      },
      AXOLOTL.abilities,
      ev
    );
    expect(bite.text).toContain("+4 to hit");
    expect(bite.text).toContain("*Hit:* 4 (1d4 + 2)");
  });

  it("clamps starting bond to floor 1 (or 8 for familiars) and respects handler level caps", () => {
    const nyart = parseCompanionBlock({
      name: "Nyart",
      type: "Tiny Aberration",
      companion: { starting_bond: 2 },
      stats: { ac: "12", hp: "4 (1d4 + 2)", speed: "10 ft." },
      abilities: { str: -3, dex: 2, con: 2, int: 1, wis: 1, cha: 3 },
    });
    // Aggressive imposes -2 starting bond: 2 - 2 -> clamped to 1 (Fragile Friendship active)
    const agg = evaluateCompanion(nyart, { personality: "Aggressive" });
    expect(agg.bond).toBe(1);
    expect(agg.addedFeatures.some((f) => f.name?.startsWith("Fragile Friendship"))).toBe(true);

    // Familiar floor is 8 and suppresses Friends Till the End at Bond 20
    const fam = evaluateCompanion(nyart, { familiar: true, bond: 3 });
    expect(fam.bond).toBe(8);
    const fam20 = evaluateCompanion(nyart, { familiar: true, bond: 20 });
    expect(fam20.addedFeatures.some((f) => f.name?.startsWith("Friends Till the End"))).toBe(false);

    // Handler character level caps
    expect(maxBondForHandler(1)).toBe(11);
    expect(maxBondForHandler(3)).toBe(15);
    expect(maxBondForHandler(6)).toBe(20);
    expect(maxBondForHandler(10, 2)).toBe(15);
    expect(maxBondForHandler(10, 3, false)).toBe(12);
    expect(maxBondForHandler(10, 4, true)).toBe(14);
  });

  it("levels up over Bond Strength 1–20 with Bonus Hit Dice, Bond Boon prerequisites, and Ability Training", () => {
    // At Bond 20: +5 Bonus Hit Dice (2d4 -> 7d4), 3 Bond Boon slots, Friends Till the End
    // Train CON +2 (16 -> 18, CON mod +4!), unlocking Doubled Durability (7d4 -> 14d4!)
    const max = evaluateCompanion(AXOLOTL, {
      bond: 20,
      training: { con: 2 },
      boons: ["Doubled Durability", "Toughened Hide", "Alien Armor"],
    });
    expect(max.scores.con).toBe(18);
    expect(max.abilities.con).toBe(4);
    expect(max.bonusHitDice).toBe(5);
    expect(max.totalHitDice).toBe(14);
    // Alien Armor requires Aberration, so it should be inactive on a Beast!
    expect(max.activeBoons.map((b) => b.def.name)).toEqual(["Doubled Durability", "Toughened Hide"]);
    expect(max.inactiveBoons).toEqual(["Alien Armor"]);
    expect(max.stats.ac).toBe("13");
    expect(max.addedFeatures.some((f) => f.name?.startsWith("Friends Till the End"))).toBe(true);

    const beastBoon = BOND_BOONS.find((b) => b.name === "Focused Senses")!;
    const dragonBoon = BOND_BOONS.find((b) => b.name === "Ancient Attunement")!;
    expect(boonQualifies(beastBoon, "Tiny [[Beast]]", max.scores)).toBe(true);
    expect(boonQualifies(dragonBoon, "Tiny [[Beast]]", max.scores)).toBe(false);
  });

  it("builds a clean adopted companion note with base link, handler, personality, boons, and training", () => {
    const md = buildAdoptedCompanionNote({
      petName: "Bubbles",
      speciesName: "Axolotl",
      baseLink: "[[Axolotl º]]",
      handler: "[[Jacqui Ilitul]]",
      personality: "Friendly",
      bond: 12,
      boons: ["Toughened Hide"],
      training: { str: 0, dex: 1, con: 1, int: 0, wis: 0, cha: 0 },
    });
    expect(md).toContain("```rpg stat.companion");
    expect(md).toContain('base: "[[Axolotl º]]"');
    expect(md).toContain('handler: "[[Jacqui Ilitul]]"');
    expect(md).toContain('personality: "Friendly"');
    expect(md).toContain("bond: 12");
    expect(md).toContain('  - "Toughened Hide"');
    expect(md).toContain("  dex: 1");
  });

  it("evaluates Egg Incubation, Taming progress, Magical Bond familiar HP, and Ability Training drill rules", () => {
    const dragonSpec = eggSpecForType("Tiny [[Dragon]]");
    expect(dragonSpec.kind).toBe("Dragon");
    expect(dragonSpec.ac).toBe("16");
    expect(dragonSpec.hp).toBe("8");
    expect(rollEggDays(dragonSpec, () => 0)).toBe(90); // 6*1 + 84

    const eggEval = evaluateCompanion(AXOLOTL, {
      stage: "egg",
      egg: { days: 4, targetDays: 9 },
    });
    expect(eggEval.stage).toBe("egg");
    expect(eggEval.headerBadge).toBe("Egg (4/9 d)");
    expect(eggEval.stats.ac).toBe("8");
    expect(eggEval.stats.hp).toBe("2");
    expect(eggEval.addedFeatures.some((f) => f.name?.startsWith("Incubation"))).toBe(true);

    const tamingEval = evaluateCompanion(AXOLOTL, {
      stage: "taming",
      tamingProgress: { successes: 1, failures: 0 },
    });
    expect(tamingEval.stage).toBe("taming");
    expect(tamingEval.headerBadge).toBe("Taming 1/2");
    expect(tamingEval.addedFeatures.some((f) => f.name?.startsWith("Unbonded"))).toBe(true);

    // Magical Bond adds +handlerLevel maximum HP to a familiar
    const famHp = evaluateCompanion(AXOLOTL, {
      familiar: true,
      magicalBond: true,
      handlerLevel: 5,
    });
    // Base HP 11 + 5 = 16 (2d4 + 11)
    expect(famHp.stats.hp).toBe("16 (2d4 + 11)");

    // Grooming exemptions for Construct / Ooze / Undead
    expect(needsGrooming("Tiny Beast")).toBe(true);
    expect(needsGrooming("Small [[Construct]]")).toBe(false);
    expect(needsGrooming("Tiny [[Ooze]]")).toBe(false);
    expect(needsGrooming("Small [[Undead]]")).toBe(false);

    // Training drill formulas
    expect(trainingDrillRule("str", AXOLOTL.scores, AXOLOTL.abilities).unit).toBe("weeks");
    expect(trainingDrillRule("str", AXOLOTL.scores, AXOLOTL.abilities).target).toBe(1);
    expect(trainingDrillRule("con", AXOLOTL.scores, AXOLOTL.abilities).target).toBe(3);
    expect(trainingDrillRule("int", AXOLOTL.scores, AXOLOTL.abilities, 3).checkLabel).toContain("DC 13");
    expect(trainingDrillRule("cha", AXOLOTL.scores, AXOLOTL.abilities).setbackLimit).toBe(3);
  });
});
