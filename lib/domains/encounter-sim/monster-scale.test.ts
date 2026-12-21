import { describe, expect, it } from "vitest";
import { scaleMonsterStatblock, synthesizeDamageDice } from "./monster-scale";

describe("synthesizeDamageDice", () => {
  it("synthesizes idiomatic polyhedral dice matching target averages", () => {
    const low = synthesizeDamageDice(5, 6, 2);
    expect(low.avg).toBe(5);
    expect(low.expr).toBe("1d6 + 2");

    const mid = synthesizeDamageDice(18, 8, 4);
    expect(Math.abs(mid.avg - 18)).toBeLessThanOrEqual(1);
    expect(mid.expr).toMatch(/^\d+d(?:6|8|10) \+ 4$/);

    const save = synthesizeDamageDice(27, 6, 0, { allowMod: false });
    expect(Math.abs(save.avg - 27)).toBeLessThanOrEqual(1);
    expect(save.expr).not.toContain("+");
  });
});

describe("scaleMonsterStatblock", () => {
  const goblin = {
    name: "Goblin",
    type: "Small Humanoid (Goblinoid)",
    cr: "1/4",
    role: "striker",
    subrole: "skirmisher",
    stats: {
      ac: "14 (leather armor, shield)",
      hp: "12",
      speed: "30 ft.",
      pas_perception: "9",
      pas_stealth: "16",
    },
    abilities: { str: -1, dex: 2, con: 0, int: 0, wis: -1, cha: -1 },
    features: [
      {
        name: "Nimble Escape",
        type: "bonus",
        text: "The goblin can take the Disengage or Hide action on each of its turns.",
      },
      {
        name: "Scimitar",
        type: "action",
        text: "*Melee Weapon Attack:* +4 to hit, reach 5 ft., one target. *Hit:* 5 (1d6 + 2) slashing damage.",
      },
      {
        name: "Shortbow",
        type: "action",
        text: "*Ranged Weapon Attack:* +4 to hit, range 80/320 ft., one target. *Hit:* 5 (1d6 + 2) piercing damage.",
      },
    ],
  };

  it("scales a CR 1/4 skirmisher up to CR 3 and CR 9, adding Multiattack and tier save proficiencies", () => {
    const cr3 = scaleMonsterStatblock(goblin, { cr: "3", name: "Goblin Raider" });
    expect(cr3.changes.toCr).toBe("3");
    expect(cr3.changes.addedFeatures).toContain("Multiattack (two attacks)");
    expect(cr3.after.status).toBe("balanced");
    expect(cr3.after.cr.effective).toBe("3");
    expect(cr3.features[0]?.text).toContain("The goblin raider");

    const cr9 = scaleMonsterStatblock(goblin, { cr: 9 });
    expect(cr9.changes.pb).toEqual({ from: 2, to: 4 });
    expect(cr9.changes.saveProficienciesAdded.length).toBeGreaterThanOrEqual(1);
    expect(cr9.after.status).toBe("balanced");
    expect(cr9.after.cr.effective).toBe("9");
  });

  it("scales a CR 6 multi-attack boss down to CR 1/4, shedding Multiattack, Legendary Resistance, and legendary actions", () => {
    const warlord = {
      name: "Iron Warlord",
      type: "Medium Humanoid",
      cr: "6",
      role: "soldier",
      subrole: "brute",
      stats: {
        ac: "16 (chain mail)",
        hp: "136",
        speed: "30 ft.",
        pas_perception: "14",
      },
      abilities: { str: 7, dex: 1, con: 6, int: 1, wis: 4, cha: 3 },
      features: [
        {
          name: "Legendary Resistance (2/Day)",
          type: "trait",
          text: "If the iron warlord fails a save, it can choose to succeed instead.",
        },
        {
          name: "Multiattack",
          type: "action",
          text: "The iron warlord makes three Greatsword attacks.",
        },
        {
          name: "Greatsword",
          type: "action",
          text: "*Melee Weapon Attack:* +7 to hit, reach 5 ft., one target. *Hit:* 14 (2d8 + 5) slashing damage.",
        },
        {
          name: "Commanding Swing",
          type: "legendary",
          text: "The iron warlord makes one Greatsword attack.",
        },
      ],
    };

    const minion = scaleMonsterStatblock(warlord, { cr: "1/4", name: "Iron Recruit" });
    expect(minion.changes.toCr).toBe("1/4");
    expect(minion.changes.shedFeatures).toEqual(
      expect.arrayContaining(["Legendary Resistance (2/Day)", "Multiattack", "Commanding Swing"])
    );
    expect(minion.changes.multiattackSwings.to).toBe(1);
    expect(minion.after.status).toBe("balanced");
    expect(minion.after.cr.effective).toBe("1/4");
  });

  it("prunes higher-circle spells when scaling a caster down and preserves glass-caster signature", () => {
    const archmage = {
      name: "Rift Mage",
      type: "Medium Humanoid (Any Lineage)",
      cr: "10",
      role: "striker",
      subrole: "artillery",
      stats: {
        ac: "13 (with mage armor)",
        hp: "145",
        speed: "30 ft.",
      },
      abilities: { str: 0, dex: 2, con: 2, int: 8, wis: 4, cha: 1 },
      features: [
        {
          name: "Multiattack",
          type: "action",
          text: "The rift mage makes three Arcane Burst attacks.",
        },
        {
          name: "Arcane Burst",
          type: "action",
          text: "*Ranged Spell Attack:* +8 to hit, range 120 ft., one target. *Hit:* 22 (4d8 + 4) force damage.",
        },
        {
          name: "Spellcasting",
          type: "action",
          text: [
            "The rift mage casts one of the following spells, using INT as the spellcasting ability (spell save DC 16):",
            "At will: [[Mage Hand]], [[Minor Illusion]]",
            "3/day each: [[Fireball]], [[Misty Step]]",
            "1/day each: [[Cone of Cold]], [[Chain Lightning]]",
          ].join("\n"),
        },
      ],
    };

    const apprentice = scaleMonsterStatblock(archmage, { cr: "2", name: "Rift Adept" });
    expect(apprentice.changes.maxSpellCircle).toBe(3);
    expect(apprentice.changes.shedSpells).toEqual(["Cone of Cold", "Chain Lightning"]);
    const spellFeat = apprentice.features.find((f) => f.name === "Spellcasting");
    expect(spellFeat?.text).toContain("[[Fireball]]");
    expect(spellFeat?.text).not.toContain("Chain Lightning");
    expect(apprentice.after.status).toBe("balanced");
    expect(apprentice.after.cr.effective).toBe("2");
  });

  it("activates and sheds min_cr / max_cr gated features on a fluid statblock", () => {
    const fluid = {
      name: "Draconic Sentinel",
      type: "Medium Construct",
      cr: "2",
      role: "soldier",
      subrole: "guardian",
      stats: {
        ac: "15 (natural armor)",
        hp: "57",
        speed: "30 ft.",
        immune: "Construct Resilience",
      },
      abilities: { str: 3, dex: 1, con: 2, int: 0, wis: 1, cha: 0 },
      features: [
        {
          name: "Construct Resilience",
          type: "trait",
          text: "The sentinel is immune to poison and psychic damage, and it is immune to exhaustion and the charmed, frightened, paralyzed, petrified, and poisoned conditions.",
        },
        {
          name: "Multiattack",
          type: "action",
          min_cr: 1,
          text: "The draconic sentinel makes two Halberd attacks.",
        },
        {
          name: "Halberd",
          type: "action",
          text: "*Melee Weapon Attack:* +5 to hit, reach 10 ft., one target. *Hit:* 9 (1d10 + 4) slashing damage.",
        },
        {
          name: "Force Breath (Recharge 5–6)",
          type: "action",
          min_cr: 5,
          text: "Each creature in a 30-foot cone must make a DC 14 DEX save, taking 28 (8d6) force damage on a failed save, or half as much damage on a successful one.",
        },
      ],
    };

    const up = scaleMonsterStatblock(fluid, { steps: 4 }); // CR 2 -> CR 6
    expect(up.changes.toCr).toBe("6");
    expect(up.changes.addedFeatures).toContain("Force Breath (Recharge 5–6)");
    expect(up.after.status).toBe("balanced");

    const down = scaleMonsterStatblock(fluid, { cr: "1/2" });
    expect(down.changes.shedFeatures).toContain("Multiattack");
    expect(down.after.status).toBe("balanced");
  });

  it("preserves exact canonical stats/HP/dice at stepDelta === 0 and freezes features on stats-only upscale", () => {
    const exact = scaleMonsterStatblock(goblin, {
      cr: "1/4",
      rankOverrides: { name: "Goblin Scout" },
    });
    expect(exact.data.name).toBe("Goblin Scout");
    expect((exact.data.stats as Record<string, string>).hp).toBe("12");
    expect((exact.data.stats as Record<string, string>).ac).toBe("14 (leather armor, shield)");
    expect(exact.features.find((f) => f.name === "Scimitar")?.text).toContain("5 (1d6 + 2)");

    // Stats-only upscale above maxAuthoredCr: numbers scale to target CR, but no Multiattack is invented
    const statsOnly = scaleMonsterStatblock(goblin, {
      cr: "4",
      upscaleMode: "stats-only",
      maxAuthoredCr: 0.25,
    });
    expect(statsOnly.features.some((f) => f.name === "Multiattack")).toBe(false);
    expect(statsOnly.changes.addedFeatures).toEqual([]);
    expect(statsOnly.after.cr.stepDelta).toBe(0);
    expect(statsOnly.changes.hp.to).toBeGreaterThan(statsOnly.changes.hp.from);
    expect(statsOnly.changes.dpr3Round.to).toBeGreaterThan(statsOnly.changes.dpr3Round.from);
  });

  it("separates save-proficiency additions from passive Perception and keeps 1st-circle At-will wards above CR 0", () => {
    const caster = {
      name: "Court Mage",
      type: "Medium Humanoid",
      cr: "6",
      role: "striker",
      subrole: "artillery",
      stats: {
        ac: "12 (15 with mage armor)",
        hp: "81",
        speed: "30 ft.",
        pas_perception: "11",
      },
      abilities: { str: -1, dex: 2, con: 1, int: 6, wis: 1, cha: 1 },
      features: [
        {
          name: "Multiattack",
          type: "action",
          text: "The court mage makes three Arcane Burst attacks.",
        },
        {
          name: "Arcane Burst",
          type: "action",
          text: "*Ranged Spell Attack:* +6 to hit, range 120 ft., one target. *Hit:* 13 (2d10 + 2) force damage.",
        },
        {
          name: "Spellcasting",
          type: "action",
          text: [
            "The court mage casts one of the following spells, using INT as the spellcasting ability (spell save DC 14):",
            "At will: [[Detect Magic]], [[Mage Armor]], [[Mage Hand]]",
            "2/day each: [[Fireball]], [[Fly]]",
            "1/day: [[Cone of Cold]]",
          ].join("\n"),
        },
      ],
    };

    // Scale up to CR 13 where WIS save proficiency is added: passive Perception should not gain +PB from save proficiency
    const cr13 = scaleMonsterStatblock(caster, { cr: "13", upscaleMode: "stats-only", maxAuthoredCr: 6 });
    expect(cr13.changes.saveProficienciesAdded).toContain("wis");
    const newPerc = Number((cr13.data.stats as Record<string, string>).pas_perception);
    expect(newPerc).toBeLessThanOrEqual(13);

    // Scale down to CR 1: Cone of Cold & Fireball shed, but 1st-circle At-will wards (Detect Magic, Mage Armor) stay
    const cr1 = scaleMonsterStatblock(caster, { cr: "1" });
    const spellText = cr1.features.find((f) => f.name === "Spellcasting")?.text ?? "";
    expect(spellText).toContain("[[Detect Magic]]");
    expect(spellText).toContain("[[Mage Armor]]");
    expect(spellText).not.toContain("Cone of Cold");
    expect(spellText).not.toContain("Fireball");
  });

  it("preserves exact authored Multiattack/single-attack action economy at rankCrs and avoids doubling rank suffixes", () => {
    const bugbear = {
      name: "Bugbear",
      type: "Medium Humanoid (Goblinoid)",
      cr: "1",
      role: "striker",
      subrole: "ambusher",
      stats: {
        ac: "14 (hide armor)",
        hp: "33",
        speed: "30 ft.",
      },
      abilities: { str: 2, dex: 2, con: 1, int: -1, wis: 0, cha: -1 },
      features: [
        {
          name: "Brutal",
          type: "trait",
          text: "A melee weapon deals one extra die of its damage when the bugbear hits with it.",
        },
        {
          name: "Multiattack",
          type: "action",
          min_cr: 3,
          text: "The bugbear champion makes two Spiked Club attacks and one Shield Smash attack.",
        },
        {
          name: "Spiked Club",
          type: "action",
          text: "*Melee Weapon Attack:* +4 to hit, reach 5 ft., one target. *Hit:* 11 (2d8 + 2) piercing damage.",
        },
      ],
    };

    // At exact authored rank CR 5 without Multiattack (single-attacker), no Multiattack is synthesized
    const singleAttackerAtRank = scaleMonsterStatblock(
      {
        ...bugbear,
        features: [bugbear.features[0], bugbear.features[2]],
      },
      {
        cr: "5",
        rankCrs: [1, 5],
        rankOverrides: { name: "Bugbear Brute", stats: { hp: "95", ac: "16" } },
      }
    );
    expect(singleAttackerAtRank.features.some((f) => f.name === "Multiattack")).toBe(false);

    // Rewrites "the bugbear" -> "the bugbear champion" without turning "the bugbear champion" into "the bugbear champion champion"
    const champion = scaleMonsterStatblock(bugbear, {
      cr: "5",
      rankCrs: [1, 5],
      rankOverrides: { name: "Bugbear Champion", stats: { hp: "102", ac: "17" } },
    });
    expect(champion.features.find((f) => f.name === "Brutal")?.text).toContain("the bugbear champion hits");
    const multiText = champion.features.find((f) => f.name === "Multiattack")?.text ?? "";
    expect(multiText).toContain("The bugbear champion makes two Spiked Club attacks");
    expect(multiText).not.toContain("champion champion");
  });
});
