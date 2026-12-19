import { describe, expect, it } from "vitest";
import { evaluateActionGuidance } from "./action-guidance";
import { simulateTrial } from "./engine";
import { classifyMonsterFeature } from "./monster-actions";
import { evaluateMonsterBalance } from "./monster-balance";
import { createSeededRng } from "./rng";
import { statblockBalance } from "./statblock-balance";
import type { AbilityKey, AbilityStat, CombatActor } from "./types";

const abilities = (over: Partial<Record<AbilityKey, number>> = {}): Record<AbilityKey, AbilityStat> => {
  const base: Record<AbilityKey, number> = { str: 0, dex: 2, con: 1, int: 3, wis: 1, cha: 0, ...over };
  return Object.fromEntries(
    (Object.keys(base) as AbilityKey[]).map((k) => [k, { modifier: base[k], saveModifier: base[k] }])
  ) as Record<AbilityKey, AbilityStat>;
};

describe("parser edge cases in monster-actions and monster-balance", () => {
  it("recognizes '+N hit' missing 'to', prefixed Spellcasting, and multi-charge limits", () => {
    const bolt = classifyMonsterFeature({
      name: "Divine Bolt",
      type: "action",
      text: "*Ranged Spell Attack:* +5 hit, range 60 ft., one target. *Hit:* 10 (3d6) radiant damage.",
    });
    expect(bolt.action).toMatchObject({
      kind: "weapon",
      name: "Divine Bolt",
      hitBonus: 5,
      damage: { expr: "3d6", type: "radiant" },
    });

    const wyvernBreath = classifyMonsterFeature({
      name: "Alchemical Breath (Costs 2 Charges)",
      type: "action",
      text: "The wyvern expends 2 charges and exhales acid in a 30-foot cone. Each creature in that area must make a DC 14 DEX save, taking 28 (8d6) acid damage on a failed save, or half as much damage on a successful one.",
    });
    expect(wyvernBreath.action).toMatchObject({
      kind: "save",
      limit: { perDay: 1 },
    });

    const prefixedSpell = classifyMonsterFeature({
      name: "Mage: Spellcasting",
      type: "action",
      text: "The mage casts one of the following spells, using INT as the spellcasting ability (spell save DC 15):\nAt will: [[Light]], [[Mage Hand]]\n1/day: [[Cone of Cold]]",
    });
    expect(prefixedSpell.spellcasting).toBeDefined();
    expect(prefixedSpell.spellcasting?.dc).toBe(15);
    expect(prefixedSpell.spellcasting?.lists).toHaveLength(2);
  });

  it("treats 'if available' Recharge branches in Multiattack as Round 1 burst rather than sustained DPR", () => {
    const chimera = evaluateMonsterBalance({
      name: "Chimera",
      type: "Large Monstrosity",
      cr: "6",
      source: 'From **Tales of the Valiant** "Monster Vault" by **Kobold Press**.',
      stats: {
        ac: "14 (natural armor)",
        hp: "114",
        speed: "30 ft., fly 60 ft.",
        pas_perception: "15",
        pas_stealth: "10",
      },
      abilities: { str: 4, dex: 0, con: 4, int: -4, wis: 2, cha: 0 },
      features: [
        {
          name: "Multiattack",
          type: "action",
          text: "The chimera makes three attacks: one Bite attack, one Horns attack, and one Claws attack. Alternatively, it makes one Horns attack and one Claws attack, and can use Fire Breath, if available.",
        },
        {
          name: "Bite",
          type: "action",
          text: "*Melee Weapon Attack:* +7 to hit, reach 5 ft., one target. *Hit:* 11 (2d6 + 4) piercing damage.",
        },
        {
          name: "Horns",
          type: "action",
          text: "*Melee Weapon Attack:* +7 to hit, reach 5 ft., one target. *Hit:* 10 (1d12 + 4) bludgeoning damage.",
        },
        {
          name: "Claws",
          type: "action",
          text: "*Melee Weapon Attack:* +7 to hit, reach 5 ft., one target. *Hit:* 11 (2d6 + 4) slashing damage.",
        },
        {
          name: "Fire Breath (Recharge 5–6)",
          type: "action",
          text: "The chimera exhales fire in a 15-foot cone. Each creature in that area must make a DC 15 DEX save, taking 31 (7d8) fire damage on a failed save, or half as much damage on a successful one.",
        },
      ],
    });
    // Sustained 3 attacks = 11 + 10.5 + 11 = 32.5 -> 33 DPR; R1 Horns+Claws+Fire Breath stays cleanly within CR 6!
    expect(chimera.offense.sustainedDpr).toBe(33);
    expect(chimera.offense.dpr3Round).toBeLessThanOrEqual(48);
    expect(chimera.status).toBe("balanced");
  });
});

describe("evaluateActionGuidance: spellcasting statblocks", () => {
  it("separates pre-combat wards, utility spells, Multiattack spell-replacements, and AoE spikes", () => {
    const guidance = evaluateActionGuidance({
      name: "Battle Mage",
      type: "Medium Humanoid (Any Lineage)",
      cr: "6",
      role: "controller",
      subrole: "disabler",
      stats: { ac: "12 (15 with mage armor)", hp: "81", speed: "30 ft." },
      abilities: { str: -1, dex: 2, con: 2, int: 4, wis: 1, cha: 0 },
      features: [
        {
          name: "Multiattack",
          type: "action",
          text: "The mage makes three Arcane Burst attacks. It can replace one Arcane Burst attack with a use of Spellcasting.",
        },
        {
          name: "Arcane Burst",
          type: "action",
          text: "*Melee or Ranged Spell Attack:* +7 to hit, reach 5 ft. or range 120 ft., one target. *Hit:* 13 (2d8 + 4) force damage.",
        },
        {
          name: "Spellcasting",
          type: "action",
          text: "The mage casts one of the following spells, requiring no material components and using INT as the spellcasting ability (spell save DC 15):\nAt will: [[Detect Magic]], [[Light]], [[Mage Armor]], [[Mage Hand]], [[Prestidigitation]]\n2/day each: [[Fireball]], [[Hold]], [[Misty Step]]\n1/day: [[Cone of Cold]]",
        },
      ],
    });

    expect(guidance.impossibleToStayUnderBaseline).toBe(false);
    expect(guidance.spellcasting).toBeDefined();
    expect(guidance.spellcasting?.replacesMultiattackSwing).toBe(true);
    // Mage armor recognized as pre-combat setup on unarmored low-AC caster
    expect(guidance.spellcasting?.preCombatSetup.some((s) => /mage armor/i.test(s))).toBe(true);
    // Non-combat utility spells excluded from combat rotation
    expect(guidance.spellcasting?.nonCombatSpells).toEqual(
      expect.arrayContaining(["Detect Magic", "Light", "Mage Hand", "Prestidigitation"])
    );
    expect(guidance.rotation.rounds.join(" ")).not.toMatch(/Detect Magic|Light|Mage Hand|Prestidigitation/i);

    // Multiattack + Hold recommended as a baseline-safe combo; Multiattack + Cone of Cold / Fireball flagged as spike!
    expect(guidance.options.some((o) => o.category === "spell-combo" && /Hold/i.test(o.name))).toBe(true);
    expect(guidance.flaggedActions.some((f) => f.cause === "multiattack-spell-spike")).toBe(true);
    expect(guidance.rotation.rawDpr3Round).toBeLessThanOrEqual(guidance.baseline.ceilingDpr);
  });

  it("flags over-circle spells, upcast multi-locks, and save-or-die spells", () => {
    const cultist = evaluateActionGuidance({
      name: "Overloaded Cultist",
      type: "Medium Humanoid",
      cr: "3",
      role: "striker",
      subrole: "artillery",
      stats: { ac: "13", hp: "54", speed: "30 ft." },
      abilities: { str: 0, dex: 2, con: 1, int: 3, wis: 1, cha: 2 },
      features: [
        {
          name: "Multiattack",
          type: "action",
          text: "The cultist makes two Shadow Bolt attacks.",
        },
        {
          name: "Shadow Bolt",
          type: "action",
          text: "*Ranged Spell Attack:* +5 to hit, range 90 ft., one target. *Hit:* 11 (2d8 + 2) necrotic damage.",
        },
        {
          name: "Spellcasting",
          type: "action",
          text: "The cultist casts one of the following spells (spell save DC 13):\nAt will: [[Thaumaturgy]], [[Zone of Truth]]\n1/day each: [[Hold]] (5th-circle version), [[Disintegrate]], [[Cloudkill]]",
        },
      ],
    });

    // CR 3 max circle is 3: Cloudkill (C5), Hold (5th-circle version, multi-lock), and Disintegrate (C6 save-or-die) are all flagged!
    const causes = cultist.flaggedActions.map((f) => `${f.name}:${f.cause}`);
    expect(causes.some((c) => c.includes("Disintegrate:save-or-die"))).toBe(true);
    expect(causes.some((c) => c.includes("Cloudkill:over-circle-spell"))).toBe(true);
    expect(causes.some((c) => c.includes("Hold (5th-circle version):over-circle-spell"))).toBe(true);
    // Rotation uses safe Shadow Bolt routine (22 DPR, right on CR 3 21-26 DPR baseline) and ignores flagged spells!
    expect(cultist.impossibleToStayUnderBaseline).toBe(false);
    expect(cultist.rotation.rawDpr3Round).toBe(22);
    expect(cultist.rotation.rounds[0]).toContain("Shadow Bolt");
  });
});

describe("evaluateActionGuidance: impossible-over-baseline, pacing, and legendary caps", () => {
  it("flags impossible-floor and chooses lowest-overshoot action when every combat action exceeds CR ceiling", () => {
    const brokenBrute = evaluateActionGuidance({
      name: "Misprinted Ogre",
      type: "Large Giant",
      cr: "1",
      role: "soldier",
      subrole: "brute",
      stats: { ac: "12", hp: "45", speed: "30 ft." },
      abilities: { str: 4, dex: -1, con: 3, int: -3, wis: -1, cha: -2 },
      features: [
        {
          name: "Iron Maul",
          type: "action",
          text: "*Melee Weapon Attack:* +6 to hit, reach 5 ft., one target. *Hit:* 32 (4d12 + 6) bludgeoning damage.",
        },
        {
          name: "Boulder Toss",
          type: "action",
          text: "*Ranged Weapon Attack:* +6 to hit, range 60/240 ft., one target. *Hit:* 24 (4d8 + 6) bludgeoning damage.",
        },
      ],
    });

    expect(brokenBrute.status).toBe("impossible-over");
    expect(brokenBrute.impossibleToStayUnderBaseline).toBe(true);
    // Picks Boulder Toss (24 DPR) over Iron Maul (32 DPR) as lowest overshoot and flags it
    expect(brokenBrute.flaggedActions[0]).toMatchObject({
      name: "Boulder Toss",
      cause: "impossible-floor",
      dpr: 24,
    });
    expect(brokenBrute.rotation.rawDpr3Round).toBe(24);
  });

  it("paces an overtuned Multiattack down onto baseline when a single attack is available", () => {
    const pacedWolf = evaluateActionGuidance({
      name: "Fierce Wolf",
      type: "Medium Beast",
      cr: "1/2",
      role: "striker",
      subrole: "skirmisher",
      stats: { ac: "13", hp: "22", speed: "40 ft." },
      abilities: { str: 2, dex: 2, con: 1, int: -4, wis: 1, cha: -2 },
      features: [
        {
          name: "Multiattack",
          type: "action",
          text: "The wolf makes two Bite attacks.",
        },
        {
          name: "Bite",
          type: "action",
          text: "*Melee Weapon Attack:* +4 to hit, reach 5 ft., one target. *Hit:* 7 (2d4 + 2) piercing damage.",
        },
      ],
    });

    // Unpaced 2x Bite = 14 DPR (> CR 1/2 ceiling 9.5); alternating 1x Multiattack (14) + 2x Bite (7, 7) = 9.3 DPR!
    expect(pacedWolf.impossibleToStayUnderBaseline).toBe(false);
    expect(pacedWolf.status).toBe("paced-to-baseline");
    expect(pacedWolf.rotation.unpacedDpr3Round).toBe(14);
    expect(pacedWolf.rotation.rawDpr3Round).toBeLessThanOrEqual(pacedWolf.baseline.ceilingDpr);
    expect(pacedWolf.rotation.rawDpr3Round).toBeGreaterThanOrEqual(pacedWolf.baseline.floorDpr);
  });

  it("flags unpaced 1-cost heavy legendary attacks and computes a recommended legendary DPR cap", () => {
    const titan = evaluateActionGuidance({
      name: "Storm Titan",
      type: "Gargantuan Giant",
      cr: "16",
      role: "soldier",
      subrole: "brute",
      stats: { ac: "18", hp: "250", speed: "50 ft." },
      abilities: { str: 8, dex: 1, con: 7, int: 2, wis: 4, cha: 4 },
      legendaryPoints: 3,
      features: [
        {
          name: "Multiattack",
          type: "action",
          text: "The titan makes two Greatsword attacks.",
        },
        {
          name: "Greatsword",
          type: "action",
          text: "*Melee Weapon Attack:* +13 to hit, reach 15 ft., one target. *Hit:* 46 (8d8 + 10) slashing damage.",
        },
        {
          name: "Slam",
          type: "legendary",
          text: "The titan makes one Greatsword attack.",
        },
        {
          name: "Thunderous Step",
          type: "legendary",
          text: "The titan moves up to half its speed without provoking opportunity attacks.",
        },
      ],
    });

    // 2x Greatsword = 92 DPR; 3x 1-cost Greatsword legendary = +138 DPR (230 total vs CR 16 ceiling ~111)
    expect(titan.legendary).toBeDefined();
    expect(titan.legendary!.unpacedMaxDpr).toBe(138);
    expect(titan.legendary!.recommendedDpr).toBeLessThan(titan.legendary!.unpacedMaxDpr);
    expect(titan.flaggedActions.some((f) => f.cause === "unpaced-legendary")).toBe(true);

    // Also verify statblockBalance exposes rotationLine, guardrailLine, and flaggedActionsLine
    const sb = statblockBalance({
      name: "Storm Titan",
      type: "Gargantuan Giant",
      cr: "16",
      stats: { ac: "18", hp: "250", speed: "50 ft." },
      abilities: { str: 8, dex: 1, con: 7, int: 2, wis: 4, cha: 4 },
      features: [
        { name: "Multiattack", type: "action", text: "The titan makes two Greatsword attacks." },
        {
          name: "Greatsword",
          type: "action",
          text: "*Melee Weapon Attack:* +13 to hit, reach 15 ft., one target. *Hit:* 46 (8d8 + 10) slashing damage.",
        },
        { name: "Slam", type: "legendary", text: "The titan makes one Greatsword attack." },
      ],
    });
    expect(sb?.rotationLine).toContain("Greatsword");
    expect(sb?.guardrailLine).toContain("Cap damaging legendary");
    expect(sb?.flaggedActionsLine).toContain("Flagged actions:");
  });
});

describe("simulateTrial: --pacing baseline vs max", () => {
  it("caps AoE blast targets, holds back flagged spells, and paces legendary output in baseline mode", () => {
    const party: CombatActor[] = [1, 2, 3, 4].map((i) => ({
      key: `pc-${i}`,
      name: `Hero ${i}`,
      side: "party",
      level: 5,
      proficiencyBonus: 3,
      armorClass: 16,
      maxHp: 44,
      initiativeModifier: 2,
      abilities: abilities({ dex: 2, con: 2, wis: 1 }),
      slots: [],
      actions: [{ kind: "weapon", name: "Longsword", hitBonus: 7, damage: { expr: "2d8+4", type: "slashing" } }],
    }));

    const archCultist: CombatActor = {
      key: "cultist",
      name: "Overloaded Cultist",
      side: "monsters",
      level: 0,
      proficiencyBonus: 2,
      armorClass: 14,
      maxHp: 95,
      initiativeModifier: 2,
      abilities: abilities({ int: 4 }),
      slots: [],
      actions: [
        {
          kind: "save",
          name: "Meteor Blast",
          dc: 15,
          ability: "dex",
          damage: { expr: "12d6", type: "fire" },
          onSuccess: "half",
          area: true,
          targets: 4,
          circle: 0,
          limit: { perDay: 2 },
        },
        {
          kind: "multiattack",
          name: "Multiattack",
          swings: [
            { kind: "weapon", name: "Arcane Bolt", hitBonus: 6, damage: { expr: "2d8+3", type: "force" } },
            { kind: "weapon", name: "Arcane Bolt", hitBonus: 6, damage: { expr: "2d8+3", type: "force" } },
          ],
        },
        { kind: "weapon", name: "Arcane Bolt", hitBonus: 6, damage: { expr: "2d8+3", type: "force" } },
      ],
      legendary: {
        points: 3,
        actions: [
          {
            cost: 1,
            action: { kind: "weapon", name: "Bolt Flick", hitBonus: 6, damage: { expr: "2d8+3", type: "force" } },
          },
        ],
      },
      baseline: {
        floorDpr: 22,
        targetDpr: 30,
        ceilingDpr: 38,
        singleRoundCap: 52,
        role: "controller",
        legendaryDprCap: 12,
        flaggedActions: ["meteor blast"],
      },
    };

    let maxHpRemainingSum = 0;
    let baselineHpRemainingSum = 0;
    const trials = 60;
    for (let s = 1; s <= trials; s++) {
      const rMax = simulateTrial([...party, archCultist], createSeededRng(s), 15, {
        rules: { distance: 30, deathSaves: true, pacing: "max" },
      });
      const rBase = simulateTrial([...party, archCultist], createSeededRng(s), 15, {
        rules: { distance: 30, deathSaves: true, pacing: "baseline" },
      });
      maxHpRemainingSum += rMax.partyHpRemaining;
      baselineHpRemainingSum += rBase.partyHpRemaining;
    }

    // Baseline pacing holds back the flagged Meteor Blast and caps legendary spam, leaving the party with substantially more HP!
    expect(baselineHpRemainingSum / trials).toBeGreaterThan(maxHpRemainingSum / trials + 25);
  });

  it("still acts using the lowest-overshoot attack when staying under baseline is impossible", () => {
    const hero: CombatActor = {
      key: "pc",
      name: "Tank",
      side: "party",
      level: 5,
      proficiencyBonus: 3,
      armorClass: 16,
      maxHp: 130,
      initiativeModifier: 0,
      abilities: abilities(),
      slots: [],
      actions: [{ kind: "weapon", name: "Mace", hitBonus: 8, damage: { expr: "2d8+4", type: "bludgeoning" } }],
    };
    const impossibleFoe: CombatActor = {
      key: "foe",
      name: "Misprinted Brute",
      side: "monsters",
      level: 0,
      proficiencyBonus: 2,
      armorClass: 12,
      maxHp: 45,
      initiativeModifier: 0,
      abilities: abilities(),
      slots: [],
      actions: [
        { kind: "weapon", name: "Mega Smash", hitBonus: 8, damage: { expr: "6d10+5", type: "bludgeoning" } },
        { kind: "weapon", name: "Lesser Smash", hitBonus: 8, damage: { expr: "3d10+5", type: "bludgeoning" } },
      ],
      baseline: {
        floorDpr: 8,
        targetDpr: 11,
        ceilingDpr: 14,
        singleRoundCap: 20,
        role: "soldier",
      },
    };

    const resBase = simulateTrial([hero, impossibleFoe], createSeededRng(42), 10, {
      rules: { distance: 30, pacing: "baseline" },
    });
    const resMax = simulateTrial([hero, impossibleFoe], createSeededRng(42), 10, {
      rules: { distance: 30, pacing: "max" },
    });
    // Monster still deals damage (does not stall), and picks Lesser Smash (~21.5) instead of Mega Smash (~38)
    expect(resBase.partyHpRemaining).toBeLessThan(80);
    expect(resBase.partyHpRemaining).toBeGreaterThan(resMax.partyHpRemaining);
  });
});
