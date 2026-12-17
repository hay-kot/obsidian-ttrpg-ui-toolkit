import { describe, expect, it } from "vitest";

import {
  extraDamagesOf,
  splitAttackBodies,
  acReactionOf,
  areaTargets,
  attackReach,
  bindMultiattack,
  bonusMovesOf,
  chargeOf,
  classifyMonsterFeature,
  inflictOfHit,
  inflictOfSave,
  parseLairActions,
  parseMonsterSpellcasting,
  reactionFrom,
  saveReach,
  selfShroudOf,
  useLimitOf,
} from "./monster-actions";
import type { WeaponAttackAction } from "./types";

// Real prose from the Tales of the Valiant Monster Vault notes (feature.details bodies).
const LONGSWORD =
  "*Melee Weapon Attack:* +3 to hit, reach 5 ft., one target. *Hit:* 5 (1d8 + 1) slashing damage, or 6 (1d10 + 1) slashing damage if used with two hands.";
const LONGBOW = "*Ranged Weapon Attack:* +3 to hit, range 150/600 ft., one target. *Hit:* 5 (1d8 + 1) piercing damage.";
const MIMIC_BITE = "*Melee Weapon Attack:* +4 to hit, reach 5 ft., one target. *Hit:* 1 piercing damage.";
const HOBGOBLIN_MULTI = "The hobgoblin makes two Longsword or Longbow attacks.";
const LIGHTNING_BREATH =
  "The behir exhales lightning in a 30-foot line that is 5 feet wide. Each creature in that line must make a DC 16 Dexterity saving throw, taking 54 (12d8) lightning damage on a failed save, or half as much damage on a successful one.\n\n![[actions-3.webp]]";
const TACTICAL_ANALYSIS =
  "The hobgoblin briefly studies one creature it can see within 30 feet of it. It has advantage on the next attack roll it makes against that creature before the start of the hobgoblin’s next turn.";
const CONJURER_SPELLS =
  "The hobgoblin conjurer casts one of the following spells, using INT as the spellcasting ability (spell save DC 13).\n\nAt will: *light, mage hand, prestidigitation*";

describe("classifyMonsterFeature: attacks", () => {
  it("reads the Longsword: +3, first-listed 1d8+1 slashing, two-handed option ignored", () => {
    expect(classifyMonsterFeature({ name: "Longsword", type: "action", text: LONGSWORD })).toEqual({
      action: {
        kind: "weapon",
        name: "Longsword",
        hitBonus: 3,
        damage: { expr: "1d8+1", type: "slashing" },
        reach: { melee: 5 },
      },
    });
  });

  it("reads the Longbow: +3, 1d8+1 piercing", () => {
    expect(classifyMonsterFeature({ name: "Longbow", type: "action", text: LONGBOW })).toEqual({
      action: {
        kind: "weapon",
        name: "Longbow",
        hitBonus: 3,
        damage: { expr: "1d8+1", type: "piercing" },
        reach: { range: 150 },
      },
    });
  });

  it("reads flat damage: a +4 attack dealing a flat 1 piercing", () => {
    expect(classifyMonsterFeature({ name: "Bite", type: "action", text: MIMIC_BITE })).toEqual({
      action: {
        kind: "weapon",
        name: "Bite",
        hitBonus: 4,
        damage: { expr: "1", type: "piercing" },
        reach: { melee: 5 },
      },
    });
  });

  it("reads 'Melee or Ranged' phrasing, and keeps every damage group of a 'plus' pair", () => {
    const text =
      "*Melee or Ranged Weapon Attack:* +7 to hit, reach 5 ft. or range 20/60 ft., one target. *Hit:* 6 (1d4 + 4) piercing damage plus 7 (2d6) poison damage.";
    expect(classifyMonsterFeature({ name: "Dagger", type: "action", text }).action).toEqual({
      kind: "weapon",
      name: "Dagger",
      hitBonus: 7,
      damage: { expr: "1d4+4", type: "piercing" },
      extra: [{ expr: "2d6", type: "poison" }],
      // It can throw, but it closes in.
      reach: { melee: 5 },
    });
  });

  it("keeps a flat 'plus' group too, and skips one the engine cannot roll", () => {
    expect(extraDamagesOf("11 (2d8 + 2) slashing damage plus 4 fire damage")).toEqual([{ expr: "4", type: "fire" }]);
    expect(extraDamagesOf("5 (1d6 + 2) piercing damage")).toEqual([]);
    expect(
      extraDamagesOf("7 (1d8 + 3) piercing damage plus 13 (3d8) damage of the type determined by Artistic Expression.")
    ).toEqual([{ expr: "3d8" }]);
    expect(
      extraDamagesOf("10 (2d6 + 3) piercing damage plus 18 (4d8) cold, fire, lightning, poison, or thunder damage")
    ).toEqual([{ expr: "4d8", type: "cold" }]);
  });

  it("reads a flat first group even when dice follow it", () => {
    const text =
      "*Melee Weapon Attack:* +2 to hit, reach 5 ft., one target. *Hit:* 1 piercing damage plus 3 (1d6) poison damage.";
    expect(classifyMonsterFeature({ name: "Sting", type: "action", text }).action).toMatchObject({
      hitBonus: 2,
      damage: { expr: "1", type: "piercing" },
    });
  });

  it("reads a negative to-hit and a Hit marker on its own paragraph", () => {
    const text = "*Melee Weapon Attack:* -1 to hit, reach 5 ft., one target.\n\n*Hit:* 20 (3d10 + 4) piercing damage.";
    expect(classifyMonsterFeature({ name: "Bite", type: "action", text }).action).toMatchObject({
      hitBonus: -1,
      damage: { expr: "3d10+4", type: "piercing" },
    });
  });
});

describe("classifyMonsterFeature: save area effects", () => {
  it("reads a shape as an area even without 'each creature', and keeps a named single target single", () => {
    // A breath worded "a creature in the cone" still catches the cone's share (3 of a 30-foot cone).
    const cone = classifyMonsterFeature({
      name: "Fire Breath (Recharge 6)",
      type: "action",
      text: "The dragon exhales fire in a 30-foot cone. A creature in the cone must make a DC 16 DEX save, taking 12d8 fire damage on a failure, or half as much damage on a success.",
    }).action;
    expect(cone).toMatchObject({ kind: "save", area: true, targets: 3, ability: "dex", dc: 16 });
    // One creature, no shape word: a single target, as before.
    const single = classifyMonsterFeature({
      name: "Beguile (1/Day)",
      type: "action",
      text: "One creature within 60 feet of it must succeed on a DC 14 Wisdom saving throw or take 18 (4d8) psychic damage.",
    }).action;
    expect(single).toMatchObject({ kind: "save", area: false });
    expect(single).not.toHaveProperty("targets");
  });

  it("reads Lightning Breath: DC 16 DEX, 12d8 lightning, half on success, area", () => {
    expect(
      classifyMonsterFeature({ name: "Lightning Breath (Recharge 5–6)", type: "action", text: LIGHTNING_BREATH })
    ).toEqual({
      action: {
        kind: "save",
        name: "Lightning Breath (Recharge 5–6)",
        dc: 16,
        ability: "dex",
        damage: { expr: "12d8", type: "lightning" },
        onSuccess: "half",
        area: true,
        targets: 1,
        reach: { range: 30 },
        circle: 0,
        limit: { recharge: 5 },
      },
    });
  });

  it("reads a use limit and the size of an area", () => {
    expect(useLimitOf("Fire Breath (Recharge 6)", "")).toEqual({ recharge: 6 });
    expect(useLimitOf("Stinking Cloud (1/Day)", "")).toEqual({ perDay: 1 });
    expect(useLimitOf("Bite", "")).toBeUndefined();
    expect(areaTargets("in a 15-foot cone")).toEqual({ targets: 2 });
    expect(areaTargets("in a 20-foot-radius sphere")).toEqual({ targets: 4 });
    expect(areaTargets("in a 60-foot line that is 5 feet wide")).toEqual({ targets: 2 });
    expect(areaTargets("each creature within 10 feet")).toEqual({});
  });

  it("leaves a feature that needs a partner unsupported", () => {
    const text =
      "Two kobolds within 5 feet of each other can combine their actions to split the earth in a 20-foot line. Each creature in that line must make a DC 13 Dexterity saving throw, taking 7 (2d6) bludgeoning damage.";
    expect(classifyMonsterFeature({ name: "Small but Fierce", type: "action", text })).toEqual({
      skip: "unsupported-feature",
    });
  });

  it("takes onSuccess none when the prose gives no half damage", () => {
    const text =
      "Each creature in the cloud must make a DC 13 Constitution saving throw, taking 10 (3d6) poison damage on a failed save.";
    expect(classifyMonsterFeature({ name: "Spores", type: "action", text }).action).toMatchObject({
      kind: "save",
      dc: 13,
      ability: "con",
      damage: { expr: "3d6", type: "poison" },
      onSuccess: "none",
    });
  });

  it("skips a save with no parseable damage", () => {
    const text = "The creature must succeed on a DC 14 Wisdom saving throw or be frightened for 1 minute.";
    expect(classifyMonsterFeature({ name: "Scare", type: "action", text })).toEqual({ skip: "unsupported-feature" });
  });
});

describe("classifyMonsterFeature: multiattack", () => {
  it("returns the parsed Multiattack", () => {
    expect(classifyMonsterFeature({ name: "Multiattack", type: "action", text: HOBGOBLIN_MULTI })).toEqual({
      multiattack: { count: 2, attacks: ["Longsword", "Longbow"] },
    });
  });

  it("skips a Multiattack that names no attacks", () => {
    expect(classifyMonsterFeature({ name: "Multiattack", type: "action", text: "The thing attacks wildly." })).toEqual({
      skip: "unsupported-feature",
    });
  });
});

describe("classifyMonsterFeature: skips", () => {
  it("reads Spellcasting's list for the loader, and skips a spellcasting feature with none", () => {
    expect(classifyMonsterFeature({ name: "Spellcasting", type: "action", text: CONJURER_SPELLS })).toEqual({
      spellcasting: { ability: "int", dc: 13, lists: [{ spells: ["light", "mage hand", "prestidigitation"] }] },
      skip: "monster-spellcasting",
    });
    expect(classifyMonsterFeature({ name: "Innate Spellcasting", type: "trait", text: "Anything." })).toEqual({
      skip: "monster-spellcasting",
    });
  });

  it("knows spellcasting by the 'casts one of the following spells' prose whatever the name", () => {
    expect(
      classifyMonsterFeature({ name: "Arcane Gift", type: "action", text: CONJURER_SPELLS }).spellcasting
    ).toBeDefined();
  });

  it("reads uses a day, wikilinked names and parentheses", () => {
    expect(
      parseMonsterSpellcasting(
        "The priest casts one of the following spells, using WIS as the spellcasting ability (spell save DC 13).\n\nAt will: *[[guidance]], [[lux|Lux]]*\n\n3/day each: *[[bane]]*, *invisibility* (self only)\n\n1/day: *[[dispel magic]]*"
      )
    ).toEqual({
      ability: "wis",
      dc: 13,
      lists: [
        { spells: ["guidance", "lux"] },
        { perDay: 3, spells: ["bane", "invisibility"] },
        { perDay: 1, spells: ["dispel magic"] },
      ],
    });
  });

  it("reads a bonus action's attack, and the moves a bonus action gives", () => {
    expect(classifyMonsterFeature({ name: "Longsword", type: "bonus", text: LONGSWORD }).bonus).toMatchObject({
      kind: "weapon",
      hitBonus: 3,
      reach: { melee: 5 },
    });
    expect(
      classifyMonsterFeature({
        name: "Nimble Escape",
        type: "bonus",
        text: "The goblin takes the Disengage or Hide action.",
      })
    ).toEqual({ bonusMoves: ["disengage", "hide"] });
  });

  it("skips trait and reaction features, even attack-shaped ones, and a bonus action it cannot play", () => {
    for (const type of ["trait", "reaction"]) {
      expect(classifyMonsterFeature({ name: "Longsword", type, text: LONGSWORD })).toEqual({
        skip: "unsupported-feature",
      });
    }
    expect(classifyMonsterFeature({ name: "Tactical Analysis", type: "bonus", text: TACTICAL_ANALYSIS })).toEqual({
      skip: "unsupported-feature",
    });
  });

  it("skips a type-less feature and unparseable action prose", () => {
    expect(classifyMonsterFeature({ name: "Longsword", text: LONGSWORD })).toEqual({ skip: "unsupported-feature" });
    expect(classifyMonsterFeature({ name: "Tactical Analysis", type: "action", text: TACTICAL_ANALYSIS })).toEqual({
      skip: "unsupported-feature",
    });
  });

  it("skips an attack roll with no damage", () => {
    const text = "*Melee Weapon Attack:* +5 to hit, reach 5 ft., one target. *Hit:* The target is grappled.";
    expect(classifyMonsterFeature({ name: "Grab", type: "action", text })).toEqual({ skip: "unsupported-feature" });
  });
});

describe("bindMultiattack", () => {
  const longsword: WeaponAttackAction = {
    kind: "weapon",
    name: "Longsword",
    hitBonus: 3,
    damage: { expr: "1d8+1", type: "slashing" },
  };
  const longbow: WeaponAttackAction = {
    kind: "weapon",
    name: "Longbow",
    hitBonus: 3,
    damage: { expr: "1d8+1", type: "piercing" },
  };

  it("binds 'two Longsword or Longbow attacks' to two Longsword swings (tie goes to the first listed)", () => {
    const parsed = classifyMonsterFeature({ name: "Multiattack", type: "action", text: HOBGOBLIN_MULTI }).multiattack!;
    const bound = bindMultiattack(
      parsed,
      new Map([
        ["Longsword", longsword],
        ["Longbow", longbow],
      ])
    );
    expect(bound).toEqual({ kind: "multiattack", name: "Multiattack", swings: [longsword, longsword] });
  });

  it("takes the alternative with the higher average, not the first listed", () => {
    const strong: WeaponAttackAction = { ...longbow, damage: { expr: "2d8+1", type: "piercing" } };
    const bound = bindMultiattack(
      { count: 2, attacks: ["Longsword", "Longbow"] },
      { Longsword: longsword, Longbow: strong }
    );
    expect(bound).toEqual({ kind: "multiattack", name: "Multiattack", swings: [strong, strong] });
  });

  it("matches names case-insensitively and ignores attacks the monster lacks", () => {
    const bound = bindMultiattack({ count: 3, attacks: ["BOW", "longbow"] }, { Longbow: longbow });
    expect(bound).toMatchObject({ kind: "multiattack", swings: [longbow, longbow, longbow] });
  });

  it("is unsupported when no named attack is bound", () => {
    expect(bindMultiattack({ count: 2, attacks: ["Bite"] }, { Longsword: longsword })).toEqual({
      skip: "unsupported-feature",
    });
    expect(bindMultiattack({ count: 2, attacks: ["Bite"] }, new Map())).toEqual({ skip: "unsupported-feature" });
  });

  it("plays the written mix when every counted attack is there", () => {
    const club: WeaponAttackAction = {
      ...longsword,
      name: "Spiked Club",
      damage: { expr: "2d6+2", type: "bludgeoning" },
    };
    const smash: WeaponAttackAction = {
      ...longsword,
      name: "Shield Smash",
      damage: { expr: "1d6+2", type: "bludgeoning" },
    };
    const bound = bindMultiattack(
      {
        count: 3,
        attacks: ["Spiked Club", "Shield Smash", "Javelin"],
        picks: [
          { name: "Spiked Club", count: 2 },
          { name: "Shield Smash", count: 1 },
        ],
      },
      { "Spiked Club": club, "Shield Smash": smash, Longsword: longsword }
    );
    // The stronger Javelin alternative stays out: the first wording is the mix.
    expect(bound).toEqual({ kind: "multiattack", name: "Multiattack", swings: [club, club, smash] });
  });

  it("is unsupported when the written mix names an attack the monster lacks", () => {
    expect(
      bindMultiattack(
        {
          count: 3,
          attacks: ["Bite", "Claw"],
          picks: [
            { name: "Bite", count: 1 },
            { name: "Claw", count: 2 },
          ],
        },
        { Claw: longsword }
      )
    ).toEqual({ skip: "unsupported-feature" });
  });
});

describe("splitAttackBodies", () => {
  // The Orc Warlord's "Stalwart": one body holding its whole melee (a Multiattack and two attacks).
  const STALWART =
    "As the orc.\n\n***Multiattack***. The orc warlord makes two Longsword attacks and one Skull Club attack, or it makes three Longbow attacks.\n\n***Longsword***. *Melee Weapon Attack:* +6 to hit, reach 5 ft., one target. *Hit:* 13 (2d8 + 4) slashing damage.\n\n***Skull Club***. *Melee Weapon Attack:* +6 to hit, reach 5 ft., one target. *Hit:* 9 (2d4 + 4) piercing damage.";

  it("splits a body of several definitions, the lead-in prose dropped", () => {
    expect(splitAttackBodies("Stalwart", STALWART)).toEqual([
      {
        name: "Multiattack",
        type: "action",
        text: "The orc warlord makes two Longsword attacks and one Skull Club attack, or it makes three Longbow attacks.",
      },
      {
        name: "Longsword",
        type: "action",
        text: "*Melee Weapon Attack:* +6 to hit, reach 5 ft., one target. *Hit:* 13 (2d8 + 4) slashing damage.",
      },
      {
        name: "Skull Club",
        type: "action",
        text: "*Melee Weapon Attack:* +6 to hit, reach 5 ft., one target. *Hit:* 9 (2d4 + 4) piercing damage.",
      },
    ]);
  });

  it("names a cue-carrying lead-in after the feature (the lycanthrope's two forms)", () => {
    const parts = splitAttackBodies(
      "Shortsword (Humanoid or Hybrid Form Only)",
      "*Melee Weapon Attack:* +4 to hit, reach 5 ft., one target. *Hit:* 5 (1d6 + 2) piercing damage.\n\n***Hand Crossbow (Humanoid or Hybrid Form Only).*** *Ranged Weapon Attack:* +4 to hit, range 30/120 ft., one target. *Hit:* 5 (1d6 + 2) piercing damage."
    );
    expect(parts?.map((p) => p.name)).toEqual([
      "Shortsword (Humanoid or Hybrid Form Only)",
      "Hand Crossbow (Humanoid or Hybrid Form Only)",
    ]);
  });

  it("is no split for one attack or for a body without headings", () => {
    expect(
      splitAttackBodies("Bite", "*Melee Weapon Attack:* +4 to hit, reach 5 ft. *Hit:* 5 (1d6 + 2) piercing.")
    ).toBeUndefined();
    expect(splitAttackBodies("Stalwart", "As the orc.")).toBeUndefined();
  });
});

describe("conditions in monster prose", () => {
  it("reads a hit's condition with its own save", () => {
    expect(
      inflictOfHit(
        "7 (1d8 + 3) bludgeoning damage. If the target is a creature, it must succeed on a DC 13 Strength saving throw or be knocked prone."
      )
    ).toEqual({ condition: "prone", save: { ability: "str", dc: 13 }, lasts: "start" });
  });

  it("reads a condition a hit brings, and how long", () => {
    expect(
      inflictOfHit("5 (1d6 + 2) piercing damage, and the target is poisoned until the end of its next turn.")
    ).toEqual({
      condition: "poisoned",
      lasts: "end",
    });
    expect(inflictOfHit("6 (1d8 + 2) bludgeoning damage, and the target is grappled (escape DC 13).")).toBeUndefined();
    expect(inflictOfHit("8 (1d10 + 3) slashing damage.")).toBeUndefined();
  });

  it("reads what a failed save brings", () => {
    expect(
      inflictOfSave(
        "Each creature in that line must make a DC 13 Dexterity saving throw. On a failure, a creature takes 7 (2d6) bludgeoning damage and is knocked prone."
      )
    ).toEqual({ condition: "prone", lasts: "start" });
    expect(
      classifyMonsterFeature({
        name: "Frightful Shriek",
        type: "action",
        text: "Each creature within 30 feet must succeed on a DC 12 Wisdom saving throw, taking 5 (2d4) psychic damage on a failed save and becoming frightened for 1 minute.",
      }).action
    ).toMatchObject({ kind: "save", inflicts: { condition: "frightened", lasts: "fight" } });
  });
});

describe("the Monster Vault's short saves and legendary actions", () => {
  const WING =
    "The dragon beats its wings. Each creature within 15 feet of the dragon must succeed on a DC 23 DEX save or take 22 (4d6 + 8) bludgeoning damage and be knocked prone.";

  it("reads 'a DC 23 DEX save' like 'a Dexterity saving throw'", () => {
    expect(
      classifyMonsterFeature({
        name: "Fire Breath (Recharge 5–6)",
        type: "action",
        text: "The dragon exhales fire in a 60-foot cone. Each creature in that area must make a DC 21 DEX save, taking 63 (18d6) fire damage on a failed save, or half as much damage on a successful one.",
      }).action
    ).toMatchObject({
      kind: "save",
      dc: 21,
      ability: "dex",
      damage: { expr: "18d6", type: "fire" },
      targets: 6,
      limit: { recharge: 5 },
    });
  });

  it("reads a legendary action with its cost: its own save, or one of the monster's attacks", () => {
    expect(
      classifyMonsterFeature({ name: "Wing Attack (Costs 2 Actions)", type: "legendary", text: WING })
    ).toMatchObject({
      legendary: { cost: 2, action: { kind: "save", dc: 23, ability: "dex", inflicts: { condition: "prone" } } },
    });
    expect(
      classifyMonsterFeature({ name: "Tail Attack", type: "legendary", text: "The dragon makes a Tail attack." })
    ).toMatchObject({
      legendary: { cost: 1, attackRef: "Tail" },
    });
    expect(
      classifyMonsterFeature({
        name: "Detect",
        type: "legendary",
        text: "The dragon automatically detects every creature within 60 feet.",
      })
    ).toEqual({ skip: "unsupported-feature" });
  });
});

describe("reactions and Legendary Resistance", () => {
  it("reads a reaction that raises the creature's own AC, not one that shields another", () => {
    expect(acReactionOf("The veteran adds 2 to its AC against one melee attack that would hit it.")).toEqual({
      ac: 2,
      untilTurn: false,
    });
    expect(
      acReactionOf(
        "When a creature the fenrosk can see attacks it, the fenrosk can curl into a tight ball, increasing its AC by 2 until the start of its next turn."
      )
    ).toEqual({ ac: 2, untilTurn: true });
    expect(
      acReactionOf(
        "When a friendly creature the guard can see within 5 feet of it is the target of an attack, the friendly creature adds 2 to its AC against that attack."
      )
    ).toBeUndefined();
  });

  it("reads Legendary Resistance's uses and a Parry from a reaction feature", () => {
    expect(
      classifyMonsterFeature({
        name: "Legendary Resistance (3/Day)",
        type: "trait",
        text: "If the dragon fails a save, it can choose to succeed instead.",
      })
    ).toMatchObject({ legendaryResistance: 3 });
    expect(
      classifyMonsterFeature({
        name: "Parry",
        type: "reaction",
        text: "The veteran adds 2 to its AC against one melee attack that would hit it.",
      })
    ).toMatchObject({ reaction: { ac: 2 } });
  });
});

describe("reach, bonus moves and lair actions", () => {
  it("reads where an attack reaches", () => {
    expect(attackReach("*Melee Weapon Attack:* +5 to hit, reach 10 ft., one target.")).toEqual({ melee: 10 });
    expect(attackReach("_Ranged Weapon Attack:_ +4 to hit, range 80/320 ft., one target.")).toEqual({ range: 80 });
    expect(attackReach("*Melee or Ranged Weapon Attack:* +4 to hit, reach 5 ft. or range 20/60 ft.")).toEqual({
      melee: 5,
    });
    expect(attackReach("+4 to hit, one target.")).toBeUndefined();
  });

  it("reads how far a save effect reaches from its user", () => {
    expect(saveReach("a point it can see within 120 feet of it")).toEqual({ range: 120 });
    expect(saveReach("The dragon exhales fire in a 30-foot cone.")).toEqual({ range: 30 });
    expect(saveReach("Each creature in the area must make a DC 13 DEX save.")).toBeUndefined();
  });

  it("reads the moves a bonus action gives", () => {
    expect(bonusMovesOf("The goblin takes the Disengage or Hide action.")).toEqual(["disengage", "hide"]);
    expect(bonusMovesOf("It can take the Dash, Disengage, or Hide action.")).toEqual(["dash", "disengage", "hide"]);
    expect(bonusMovesOf("The hobgoblin briefly studies one creature.")).toEqual([]);
  });

  it("reads a lair's actions from its note, and leaves out what it cannot play", () => {
    const note = [
      "## A Red Dragon's Lair",
      "### Lair Actions",
      "On initiative count 20 (losing initiative ties), the dragon can take a lair action:",
      "- **Collapse.** Each creature in a 20-foot square area must succeed on a DC 15 DEX save or be knocked prone.",
      "- **Swirling Ash.** Each creature within 30 feet of that point must make a DC 15 CON save. On a failure, a",
      "creature takes 10 (3d6) fire damage.",
      "- **Whispers.** The dragon speaks into every mind in the lair.",
      "### Regional Effects",
      "- **Heat.** Water near the lair is hot.",
    ].join("\n");
    const lair = parseLairActions(note);
    expect(lair.map((a) => a.name)).toEqual(["Collapse", "Swirling Ash"]);
    expect(lair[0]).toMatchObject({ kind: "save", dc: 15, ability: "dex", damage: { expr: "0" } });
    expect(lair[0]).toMatchObject({ inflicts: { condition: "prone" } });
    expect(lair[1]).toMatchObject({ kind: "save", ability: "con", damage: { expr: "3d6", type: "fire" } });
    expect(parseLairActions("# A note with no lair")).toEqual([]);
  });
});

describe("reactionFrom", () => {
  it("reads a counterattack, naming its attack or not", () => {
    expect(
      reactionFrom(
        "Reflexive Strike",
        "When the warlord is hit by an attack roll, it can make one Battle Axe attack against the attacker."
      )
    ).toMatchObject({ kind: "counter", attackRef: "Battle Axe" });
    expect(
      reactionFrom(
        "Counterattack (Recharge 6)",
        "When a creature the alseid can see hits it with an attack, the alseid can make one melee or ranged attack against the attacker."
      )
    ).toEqual({ kind: "counter", name: "Counterattack (Recharge 6)", limit: { recharge: 6 } });
  });

  it("reads damage back, with a save or without", () => {
    expect(
      reactionFrom(
        "Blasphemous Word",
        "When a creature the void angel can see hits it with an attack, the angel can utter a dark word. The attacker takes 4 (1d8) necrotic damage."
      )
    ).toMatchObject({ kind: "retaliate", damage: { expr: "1d8", type: "necrotic" } });
    expect(
      reactionFrom(
        "Stunning Jolt",
        "When a creature within 5 feet of it hits it with a melee attack, the creature must succeed on a DC 15 CON save or be stunned until the end of its next turn."
      )
    ).toMatchObject({
      kind: "retaliate",
      within: 5,
      meleeOnly: true,
      save: { ability: "con", dc: 15 },
      inflicts: { condition: "stunned" },
    });
  });

  it("reads disadvantage, halving and a counterspell", () => {
    expect(
      reactionFrom(
        "Fin Flare",
        "When a creature the xypth can see attacks it, the xypth flares its fins. The attacker has disadvantage on the attack roll."
      )
    ).toMatchObject({ kind: "disadvantage" });
    expect(
      reactionFrom(
        "Huddle",
        "When a creature the ankylosaurus can see hits it with a weapon attack, it halves the attack's damage against it."
      )
    ).toMatchObject({ kind: "halve" });
    expect(
      reactionFrom(
        "Counter Spell",
        "When a creature the archmage can see within 30 feet of it casts a spell, the archmage can counter the spell, interrupting the casting."
      )
    ).toMatchObject({ kind: "counterspell", within: 30, upTo: 3 });
  });

  it("reads a reaction that protects an ally: its AC raised, or disadvantage", () => {
    expect(
      reactionFrom(
        "Protector's Parry",
        "When a friendly creature the guard can see within 5 feet of it is the target of an attack, the guard can interpose its weapon between the creature and the attacker. The friendly creature adds 2 to its AC against that attack."
      )
    ).toMatchObject({ kind: "protect", within: 5, ac: 2 });
    const spoil = reactionFrom(
      "Protective Interference",
      "When a friendly creature the shadow fey guardian can see within 5 feet of it is the target of an attack, the guardian can impose disadvantage on the attack roll."
    );
    expect(spoil).toMatchObject({ kind: "protect", within: 5 });
    expect(spoil?.ac).toBeUndefined();
  });

  it("reads a reaction that moves: away when missed or hurt, toward an enemy that moves", () => {
    expect(
      reactionFrom(
        "Nimble Dodge",
        "When a creature the musculi can see misses it with an attack, the musculi can move up to half its speed without provoking opportunity attacks."
      )
    ).toMatchObject({ kind: "move", trigger: "missed" });
    expect(
      reactionFrom(
        "Rescue Step",
        "When Mott takes damage from an attack, he can teleport up to 30 feet to an unoccupied space he can see."
      )
    ).toMatchObject({ kind: "move", trigger: "damaged", feet: 30 });
    expect(
      reactionFrom(
        "Slithering Pursuit",
        "When a hostile creature the spawn can see within 30 feet of it moves, the spawn can move up to half its speed toward that creature. This movement doesn't provoke opportunity attacks."
      )
    ).toMatchObject({ kind: "move", trigger: "approached", toward: true, within: 30 });
    // A move to guard its ward is not a move of its own.
    expect(
      reactionFrom(
        "Defensive Transport",
        "When the barquil's ward takes damage from an attack or effect the barquil can see, the barquil can teleport up to 30 feet toward the ward into an unoccupied space."
      )?.kind
    ).not.toBe("move");
  });

  it("leaves out a reaction that halves only some damage", () => {
    expect(
      reactionFrom(
        "Energy Absorption",
        "Whenever the trail snail takes acid, cold, fire, lightning, or thunder damage, it can halve the damage taken."
      )
    ).toBeUndefined();
    expect(
      reactionFrom(
        "Self-Destruct",
        "If the servant takes damage that would reduce its HP to 0, it can explode. Each creature within 15 feet must make a DEX save; on a success, a creature takes only half damage."
      )?.kind
    ).not.toBe("halve");
  });
});

describe("charges, shrouds and Magic Resistance", () => {
  it("reads a Pounce: the run, the attack, the save to stay standing and the bonus attack", () => {
    expect(
      chargeOf(
        "Pounce",
        "If the tiger moves at least 20 feet straight toward a creature and then hits it with a Claws attack on the same turn, that target must succeed on a DC 13 STR save or be knocked prone. If the target is prone, the tiger can make one Bite attack against it as a bonus action."
      )
    ).toEqual({
      name: "Pounce",
      attack: "Claws",
      feet: 20,
      inflicts: { condition: "prone", save: { ability: "str", dc: 13 }, lasts: "start" },
      bonusRef: "Bite",
    });
  });

  it("reads a Charge's extra damage, and a push before the fall", () => {
    expect(
      chargeOf(
        "Charge",
        "If the minotaur moves at least 10 feet straight toward a target and then hits it with a Gore attack on the same turn, the target takes an extra 7 (2d6) piercing damage. If the target is a creature, it must succeed on a DC 14 STR save or be pushed up to 10 feet away from the minotaur and knocked prone."
      )
    ).toEqual({
      name: "Charge",
      attack: "Gore",
      feet: 10,
      extra: { expr: "2d6", type: "piercing" },
      inflicts: { condition: "prone", save: { ability: "str", dc: 14 }, lasts: "start" },
    });
  });

  it("reads a template's linked words, and leaves a dive that is no hit alone", () => {
    expect(
      chargeOf(
        "Pounce",
        "If the {{ self.name() }} moves at least 20 feet straight toward a creature and then hits it with a Claws attack on the same turn, the target must succeed on a DC 12 STR save or be [[prone|knocked prone]]."
      )?.inflicts?.save
    ).toEqual({ ability: "str", dc: 12 });
    expect(
      chargeOf(
        "Dive",
        "While flying, the hippogriff dives onto a creature below it. The hippogriff moves at least 20 feet in a straight line toward a creature it can see. The target must succeed on a DC 13 STR save or take 7 (2d6) bludgeoning damage and be knocked prone."
      )
    ).toBeUndefined();
  });

  it("classifies a charge trait, and Magic Resistance", () => {
    expect(
      classifyMonsterFeature({
        name: "Trampling Charge",
        type: "trait",
        text: "If the elk moves at least 20 feet straight toward a creature and then hits it with a Ram attack on the same turn, that target must succeed on a DC 13 STR save or be knocked prone. If the target is prone, the elk can make one Hooves attack against it as a bonus action.",
      }).charge?.bonusRef
    ).toBe("Hooves");
    expect(
      classifyMonsterFeature({
        name: "Magic Resistance",
        type: "trait",
        text: "The Nyxborn has advantage on saves against spells and other magical effects.",
      })
    ).toEqual({ magicResistance: true });
  });

  it("reads Cloak of Stars as a shroud on itself, once a day", () => {
    const text =
      "The Nyxborn wraps itself in starlight and becomes a silhouette cut from the night sky. For 1 minute, attack rolls against it have disadvantage.";
    expect(selfShroudOf("Cloak of Stars (1/Day)", text)).toEqual({
      kind: "buff",
      name: "Cloak of Stars",
      circle: 0,
      on: "self",
      targets: 1,
      attackedWithDisadvantage: true,
      limit: { perDay: 1 },
    });
    expect(classifyMonsterFeature({ name: "Cloak of Stars (1/Day)", type: "action", text }).action?.kind).toBe("buff");
  });
});
