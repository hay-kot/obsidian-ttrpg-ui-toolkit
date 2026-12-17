import { describe, expect, it } from "vitest";
import {
  analyzeBestiaryNiches,
  canonicalMonsterName,
  classifyMonsterSource,
  compareToOfficialCohort,
  evaluateMonsterBalance,
  extractClauseDamage,
  extractMovement,
  tovCrRow,
  type BalanceInput,
  type NicheCandidate,
} from "./monster-balance";
import { parseWrittenBalance, statblockBalance } from "./statblock-balance";

const ZERO_ABILITIES = { str: 0, dex: 0, con: 0, int: 0, wis: 0, cha: 0 };

function makeMonster(overrides: Partial<BalanceInput>): BalanceInput {
  return {
    name: "Test Monster",
    type: "Medium Monstrosity",
    cr: "5",
    source: 'From **Tales of the Valiant** "Monster Vault" by **Kobold Press**.',
    stats: {
      ac: "15",
      hp: "114",
      speed: "30 ft.",
      pas_perception: "12",
      pas_stealth: "12",
      resistant: "Monstrosity Resilience",
    },
    abilities: { ...ZERO_ABILITIES, str: 4, con: 3 },
    features: [
      {
        name: "Monstrosity Resilience",
        type: "trait",
        text: "The monstrosity is resistant to exhaustion and to the frightened condition.",
      },
      {
        name: "Multiattack",
        type: "action",
        text: "The monster makes two Claw attacks.",
      },
      {
        name: "Claw",
        type: "action",
        text: "*Melee Weapon Attack:* +7 to hit, reach 5 ft., one target. *Hit:* 20 (3d10 + 4) slashing damage.",
      },
    ],
    ...overrides,
  };
}

describe("monster-balance", () => {
  it("looks up official ToV CR table rows accurately", () => {
    expect(tovCrRow(0.25)).toMatchObject({ crText: "1/4", pb: 2, hp: 15, dprMin: 5, dprMax: 7 });
    expect(tovCrRow(5)).toMatchObject({ crText: "5", pb: 3, acMin: 14, acMax: 16, hp: 120, dprMin: 38, dprMax: 43 });
    expect(tovCrRow(20)).toMatchObject({ crText: "20", pb: 6, hp: 395, dprMin: 140, dprMax: 157 });
  });

  it("extracts single-hit damage with riders while ignoring versatile or half-HP fallbacks", () => {
    expect(
      extractClauseDamage(
        "*Melee Weapon Attack:* +9 to hit, reach 5 ft., one target. *Hit:* 32 (4d12 + 6) bludgeoning damage, or 19 (2d12 + 6) bludgeoning damage if the swarm has half of its HP or fewer."
      )
    ).toBe(32);
    expect(
      extractClauseDamage(
        "*Melee Weapon Attack:* +8 to hit, reach 5 ft., one target. *Hit:* 11 (1d8 + 7) bludgeoning damage, or 12 (1d10 + 7) bludgeoning damage if wielded with two hands."
      )
    ).toBe(11.5);
    expect(
      extractClauseDamage(
        "*Melee Weapon Attack:* +10 to hit, reach 5 ft., one target. *Hit:* 11 (1d10 + 6) bludgeoning damage plus 7 (2d6) psychic damage plus 9 (2d8) radiant damage."
      )
    ).toBe(27.5);
  });

  it("parses movement speeds, hover, teleport, and mobility traits", () => {
    const mov = extractMovement("30 ft., fly 60 ft. (hover), swim 40 ft.", [
      {
        name: "Flyby",
        type: "trait",
        text: "The owl doesn't provoke opportunity attacks when it flies out of an enemy's reach.",
      },
      { name: "Shadow Step", type: "bonus", text: "The creature teleports up to 40 feet to an unoccupied space." },
    ]);
    expect(mov).toEqual({
      walk: 30,
      fly: 60,
      hover: true,
      swim: 40,
      climb: 0,
      burrow: 0,
      teleport: 40,
      traits: ["flyby"],
    });
  });

  it("scores a balanced official ToV CR 5 monster as balanced", () => {
    const res = evaluateMonsterBalance(makeMonster({}));
    expect(res.status).toBe("balanced");
    expect(res.offense.attackCount).toBe(2);
    expect(res.offense.attacksTwiceOrMore).toBe(true);
    expect(res.offense.dpr3Round).toBe(41);
    expect(res.cr.effective).toBe("5");
    expect(res.flags).toEqual([]);
  });

  it("applies ToV Hit Points Adjustment rules (Gelatinous Cube style)", () => {
    const cube = evaluateMonsterBalance({
      name: "Gelatinous Cube",
      type: "Large Ooze",
      cr: "2",
      source: 'From **Tales of the Valiant** "Monster Vault" by **Kobold Press**.',
      stats: {
        ac: "6",
        hp: "75",
        speed: "15 ft.",
        vulnerable: "cold",
        immune: "acid, lightning | blinded, charmed, deafened, exhaustion, frightened, prone",
      },
      abilities: { str: 2, dex: -4, con: 5, int: -5, wis: -2, cha: -5 },
      features: [
        { name: "Ooze Resilience", type: "trait", text: "Resistant to grappled and restrained." },
        {
          name: "Pseudopod",
          type: "action",
          text: "*Melee Weapon Attack:* +4 to hit, reach 5 ft., one creature. *Hit:* 21 (6d6) acid damage.",
        },
        {
          name: "Skewer Prey",
          type: "reaction",
          text: "Halves the attack's damage against it.",
        },
      ],
    });
    // +35% AC (7 below 13), +5% speed (<30), +8% cold vuln, -5% conds, -8% 2 dmg immunities, -10% reaction = +25% -> 60 * 1.25 = 75!
    expect(cube.stats.hp.adjustmentPct).toBe(25);
    expect(cube.stats.hp.expected).toBe(75);
    expect(cube.stats.hp.ratio).toBe(1);
    expect(cube.status).toBe("balanced");
  });

  it("parses legacy 5e Multiattack phrasings and flags undertuned adapted monsters", () => {
    const archon = evaluateMonsterBalance({
      name: "Weak Adapted Archon",
      type: "Large Celestial",
      cr: "11",
      source:
        'Adapted to **Tales of the Valiant** from **D&D 5e** "Caliya\'s Chronicle of Runes" by **Spectre Creations**.',
      stats: {
        ac: "16",
        hp: "130",
        speed: "30 ft.",
      },
      abilities: { str: 4, dex: 1, con: 3, int: 2, wis: 4, cha: 4 },
      features: [
        {
          name: "Innate Spellcasting",
          type: "action",
          text: "At will: light",
        },
        {
          name: "Multiattack",
          type: "action",
          text: "The archon makes two attacks: one with its Bite and one with its Claws.",
        },
        {
          name: "Bite",
          type: "action",
          text: "*Melee Weapon Attack:* +8 to hit, reach 5 ft., one target. *Hit:* 11 (2d6 + 4) piercing damage.",
        },
        {
          name: "Claw",
          type: "action",
          text: "*Melee Weapon Attack:* +8 to hit, reach 5 ft., one target. *Hit:* 13 (2d8 + 4) slashing damage.",
        },
      ],
    });
    expect(archon.sourceKind).toBe("third-party-5e");
    expect(archon.offense.attackCount).toBe(2);
    expect(archon.offense.dpr3Round).toBe(24);
    expect(archon.status).toBe("undertuned");
    expect(archon.flags.map((f) => f.code)).toContain("undertuned-hp");
    expect(archon.flags.map((f) => f.code)).toContain("undertuned-dpr");
    expect(archon.flags.map((f) => f.code)).toContain("innate-spellcasting");
  });

  it("detects free turn-denying lockdown and applies ToV -10% HP adjustment + +5% DPR", () => {
    const ghoul = evaluateMonsterBalance(
      makeMonster({
        cr: "1",
        stats: { ac: "13", hp: "36", speed: "30 ft.", immune: "poison | poisoned" },
        features: [
          {
            name: "Claws",
            type: "action",
            text: "*Melee Weapon Attack:* +4 to hit, reach 5 ft., one target. *Hit:* 12 (2d8 + 3) slashing damage. If the target is not an Undead, it must succeed on a DC 12 CON save or be paralyzed for 1 minute.",
          },
        ],
      })
    );
    expect(ghoul.control.canLock).toBe(true);
    expect(ghoul.control.freeLock).toBe(true);
    expect(ghoul.control.hardConditions).toContain("paralyzed");
    expect(ghoul.stats.hp.adjustments.some((a) => a.reason.includes("lockdown"))).toBe(true);
  });

  it("flags truncated 0-action statblocks, slotted spellcasting, missing resilience, and scaling summons", () => {
    const broken = evaluateMonsterBalance(
      makeMonster({
        source: 'Adapted to **Tales of the Valiant** from **D&D 5e** "Test".',
        type: "Large Giant",
        stats: { ac: "15", hp: "100", speed: "40 ft." },
        features: [{ name: "Keen Sight", type: "trait", text: "Advantage on sight checks." }],
      })
    );
    expect(broken.status).toBe("broken");
    expect(broken.flags.map((f) => f.code)).toContain("missing-actions");
    expect(broken.flags.map((f) => f.code)).toContain("missing-type-resilience");

    const tortoise = evaluateMonsterBalance(
      makeMonster({
        name: "Tortoise",
        type: "Tiny Beast",
        cr: "0",
        stats: { ac: "15 (natural armor)", hp: "1", speed: "5 ft." },
        features: [{ name: "Heightened Smell", type: "trait", text: "Advantage on Perception checks by smell." }],
      })
    );
    expect(tortoise.status).toBe("balanced");
    expect(tortoise.flags.map((f) => f.code)).not.toContain("missing-actions");

    const slotted = evaluateMonsterBalance(
      makeMonster({
        source: 'Adapted to **Tales of the Valiant** from **D&D 5e** "Test".',
        type: "Medium Humanoid",
        cr: "6",
        stats: { ac: "15", hp: "130", speed: "30 ft." },
        features: [
          {
            name: "Spellcasting",
            type: "action",
            text: "The mage is a 9th-level spellcaster (spell save DC 15). 1st level (4 slots): magic missile. 5th level (1 slot): cone of cold.",
          },
        ],
      })
    );
    expect(slotted.flags.map((f) => f.code)).toContain("slotted-spellcasting");

    const summon = evaluateMonsterBalance(
      makeMonster({
        cr: "—",
        stats: { ac: "11 + the spell's circle", hp: "40 + 10 for each spell circle above 4th", speed: "30 ft." },
      })
    );
    expect(summon.status).toBe("non-cr");
    expect(summon.flags.map((f) => f.code)).toContain("scaling-summon");
  });

  it("compares against official cohorts and flags duplicate/crowded/novelty niches", () => {
    expect(canonicalMonsterName("Bard, A")).toBe("bard");
    expect(canonicalMonsterName("Bard ᴷ")).toBe("bard");
    expect(canonicalMonsterName("Honey Bee, Giant")).toBe("giant honey bee");
    expect(classifyMonsterSource('Adapted to **Tales of the Valiant** from **D&D 5e (2024)** "Monster Manual".')).toBe(
      "wotc-2024"
    );

    const makeCand = (basename: string, source: string, folder = "families/humanoids"): NicheCandidate => {
      const bal = evaluateMonsterBalance(makeMonster({ name: basename, source, type: "Medium Humanoid", cr: "1" }));
      return {
        note: `bestiary/${folder}/${basename}.md`,
        basename,
        name: basename,
        folder,
        creatureType: "humanoid",
        habitat: ["Urban"],
        balance: bal,
      };
    };

    const off1 = makeCand("Bard, A", 'From **Tales of the Valiant** "Monster Vault 2" by **Kobold Press**.');
    const off2 = makeCand("Guard, Veteran", 'From **Tales of the Valiant** "Monster Vault" by **Kobold Press**.');
    const off3 = makeCand("Bandit Thug", 'From **Tales of the Valiant** "Monster Vault" by **Kobold Press**.');
    const dupAdapted = makeCand("Bard ᴷ", 'From **D&D 5e** "Cities & Towns" by **Kobold Press**.');
    const crowded = makeCand("Plain Footman º", 'Adapted to **Tales of the Valiant** from **D&D 5e** "Test".');
    const pun = makeCand(
      "Icosahedrooze º",
      'Adapted to **Tales of the Valiant** from **D&D 5e** "Test".',
      "families/oozes"
    );

    const pool = [off1, off2, off3, dupAdapted, crowded, pun];
    const niches = analyzeBestiaryNiches(pool);

    expect(niches.get(dupAdapted.note)?.map((n) => n.kind)).toContain("duplicate-official");
    expect(niches.get(crowded.note)?.map((n) => n.kind)).toContain("crowded-niche");
    expect(niches.get(pun.note)?.map((n) => n.kind)).toContain("novelty");

    const reviewedPun: NicheCandidate = { ...pun, balance: { ...pun.balance, status: "reviewed" } };
    expect(analyzeBestiaryNiches([reviewedPun]).get(reviewedPun.note)).toBeUndefined();

    const cohort = compareToOfficialCohort(crowded, [off1, off2, off3]);
    expect(cohort?.peerCount).toBe(3);
    expect(cohort?.hpVsCohortRatio).toBe(1);
  });

  it("supports written and live statblockBalance readouts", () => {
    expect(parseWrittenBalance("reviewed: boss solo tuning")).toEqual({
      status: "reviewed",
      note: "boss solo tuning",
    });
    const m = makeMonster({});
    const sb = statblockBalance({
      name: m.name,
      type: m.type,
      cr: m.cr,
      stats: m.stats,
      abilities: m.abilities,
      features: m.features,
      balance: { status: "reviewed", note: "Checked against MV1" },
    });
    expect(sb?.status).toBe("reviewed");
    expect(sb?.written).toBe(true);
    expect(sb?.detailLine).toBe("Checked against MV1");
    expect(sb?.metricsLine).toContain("3r DPR 41");
  });

  it("classifies niche archetypes (stacked-defender, glass-caster, swarm-troop) and applies empirical baselines", () => {
    // Stacked-defender (Shield Guardian style: AC 17, Regen 10, Construct immunities, defensive reaction at CR 7)
    const guardian = evaluateMonsterBalance(
      makeMonster({
        name: "Shield Guardian",
        type: "Large Construct",
        cr: "7",
        role: "soldier",
        subrole: "guardian",
        stats: {
          ac: "17 (natural armor)",
          hp: "139",
          speed: "30 ft.",
          immune: "poison, psychic | charmed, exhaustion, frightened, paralyzed, petrified, poisoned",
        },
        features: [
          {
            name: "Regeneration",
            type: "trait",
            text: "The shield guardian regains 10 HP at the start of its turn if it has at least 1 HP.",
          },
          {
            name: "Multiattack",
            type: "action",
            text: "The shield guardian makes two Runed Fist attacks.",
          },
          {
            name: "Runed Fist",
            type: "action",
            text: "*Melee Weapon Attack:* +7 to hit, reach 5 ft., one target. *Hit:* 31 (4d12 + 5) bludgeoning damage.",
          },
          {
            name: "Shield",
            type: "reaction",
            text: "Halves the attack's damage.",
          },
        ],
      })
    );
    expect(guardian.archetype?.id).toBe("stacked-defender");
    expect(guardian.status).toBe("balanced");

    // Swarm with half-HP clause followed by poison save rider
    const snakes = evaluateMonsterBalance(
      makeMonster({
        name: "Swarm of Poisonous Snakes",
        type: "Medium Swarm of Tiny Beasts",
        cr: "2",
        role: "soldier",
        subrole: "brute",
        stats: {
          ac: "14",
          hp: "48",
          speed: "30 ft., swim 30 ft.",
          resistant: "bludgeoning, piercing, slashing, poison | poisoned",
          immune: "charmed, frightened, grappled, paralyzed, petrified, prone, restrained, stunned",
        },
        features: [
          {
            name: "Bites",
            type: "action",
            text: "*Melee Weapon Attack:* +6 to hit, reach 0 ft., one creature in the swarm's space. *Hit:* 10 (4d4) piercing damage, or 5 (2d4) piercing damage if the swarm has half of its HP or fewer. The target must make a DC 14 CON save, taking 18 (4d8) poison damage on a failed save, or half as much damage on a successful one.",
          },
        ],
      })
    );
    expect(snakes.archetype?.id).toBe("swarm-troop");
    expect(snakes.offense.dpr3Round).toBe(23.5);
    expect(snakes.status).toBe("balanced");
  });
});
