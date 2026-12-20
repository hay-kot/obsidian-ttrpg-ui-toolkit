export interface VariantSpellSample {
  id: string;
  title: string;
  vaultPath: string;
  sourceFooter: string;
  about: string;
  fence: string;
}

export const VARIANT_SPELL_SAMPLES: VariantSpellSample[] = [
  {
    id: "polymorph",
    title: "Polymorph",
    vaultPath: "tales-of-the-valiant/worldbuilding/spells/4th-circle/Polymorph.md",
    sourceFooter: 'From **Tales of the Valiant** "Player\'s Guide" & "Labyrinth Worldbook" by **Kobold Press**.',
    about:
      "Two 4th-Circle Transmutation themes (Beast vs Ooze / Amorphous Form) with distinct range, components, duration, save, mental-stat rules, and upcast ladder.",
    fence: `circle: 4th-Circle
school: Transmutation
casting: "1 action"

=== theme: Beast
source:
  - "[[Arcane]]"
  - "[[Primordial]]"
range: "60 feet"
components:
  - "V"
  - "S"
  - "M (a caterpillar cocoon)"
duration: "Concentration, up to 1 hour"
style:
  - Alkemancy
  - Fey
summary: "You transform a creature into a beast."
roll:
  form: save
  circle: 4
  range: 60 ft.
  save:
    ability: WIS
    on_success: negates
---
This spell transforms a creature that you can see within range into a new form. The new form can be any Beast whose challenge rating is equal to or less than the target’s challenge rating (or the target’s level, if it doesn’t have a challenge rating). The target’s game statistics, including INT, WIS, and CHA, are replaced by those of the chosen Beast. It retains its personality.

An unwilling creature must make a WIS save to avoid the effect. The spell has no effect on a creature with the Shapechanger tag or a creature with 0 HP. The transformation lasts for the duration, until the target drops to 0 HP, or until it dies.

The target has the maximum hit points of its new form. When it reverts to its normal form, the creature returns to the number of hit points it had before it transformed. If it reverts as a result of dropping to 0 HP, any excess damage carries over to its normal form. As long as the excess damage doesn’t reduce the creature’s normal form to 0 HP, it isn’t knocked unconscious.

The creature is limited by the nature of its new form. It can’t speak, cast spells, or take any action that requires hands or speech. The target’s gear melds into the new form. The creature can’t activate, use, wield, or otherwise benefit from any of its equipment.

=== theme: Ooze
name: Amorphous Form
source:
  - "[[Arcane]]"
  - "[[Primordial]]"
range: "Touch"
components:
  - "V"
  - "S"
  - "M (a drop of ooze)"
duration: "Concentration, up to 10 minutes"
style:
  - Alkemancy
summary: "You transform a creature into an ooze."
roll:
  form: save
  circle: 4
  range: Touch
  save:
    ability: CON
    on_success: negates
---
A Large or smaller creature you touch becomes a gray ooze. For the duration, the target’s game statistics, except for its INT, WIS, and CHA, are replaced by those of a **gray ooze.** The target retains its personality. If you concentrate on this spell for the full duration, the transformation lasts until it’s dispelled.

An unwilling creature must make a CON save to avoid the effect. A willing creature can become unwilling at any point and can make a CON save at the end of each of its turns after becoming unwilling, ending the spell on itself on a success. This spell has no effect on a creature with the Shapechanger tag or a creature with 0 HP. The transformation lasts for the duration, until the target drops to 0 HP, or until it dies.

The target has the maximum hit points of its new form. When it reverts to its normal form, the creature returns to the number of hit points it had before it transformed. If it reverts as a result of dropping to 0 HP, any excess damage carries over to its normal form. As long as the excess damage doesn’t reduce the creature’s normal form to 0 HP, it isn’t knocked unconscious.

The creature is limited by the nature of the ooze’s form. It can’t speak, cast spells, or take any action that requires hands or speech. The target’s gear melds into the new form. The creature can’t activate, use, wield, or otherwise benefit from any of its equipment.

*At Higher Circles.* When you cast this spell using a spell slot of 6th circle or higher, the target transforms into your choice of a **gelatinous cube** or an **ochre jelly** instead. If you cast this spell using a spell slot of 8th circle or higher, the target becomes a **black pudding** instead.`,
  },
  {
    id: "darkness",
    title: "Darkness",
    vaultPath: "tales-of-the-valiant/worldbuilding/spells/2nd-circle/Darkness.md",
    sourceFooter:
      'From **Tales of the Valiant** "Player\'s Guide" & **D&D 5e** "Deep Magic Volume 2" by **Kobold Press**.',
    about:
      "2nd-Circle Darkness with an appended 1st-Circle downcast (Gloaming): accessible at Lv. 1–2 before 2nd Circle unlocks, and castable at 1st Circle when 2nd-Circle slots run dry.",
    fence: `circle: 2nd-Circle
source:
  - "[[Arcane]]"
  - "[[Wyrd]]"
school: Evocation
casting: "1 action"
range: "60 feet"
components:
  - "V"
  - "M (bat fur and a drop of pitch or piece of coal)"
duration: "Concentration, up to 10 minutes"
style:
  - Fiendish
  - Dream
summary: "You conjure a globe of magical darkness."
roll:
  form: save
  circle: 2
  range: 60 ft. (15-ft. sphere)
  notes: "Heavily obscures; blocks darkvision"
---
Magical darkness spreads from a point you choose within range to fill a 15-foot-radius sphere for the duration. The darkness spreads around corners. A creature with darkvision can’t see through this darkness, and nonmagical light can’t illuminate it.

If the point you choose is on an object you are holding or one that isn’t being worn or carried, the darkness emanates from the object and moves with it. Completely covering the source of the darkness with an opaque object, such as a bowl or a helm, blocks the darkness.

If any of this spell’s area overlaps with an area of light created by a 2nd circle spell or lower, the spell that created the light is dispelled.

=== downcast: Gloaming
name: Gloaming
circle: 1st-Circle
source:
  - "[[Arcane]]"
  - "[[Wyrd]]"
range: "60 feet"
components:
  - "V"
  - "M (a piece of smoked glass)"
duration: "Concentration, up to 1 minute"
style:
  - Shadow
summary: "You weave a 50-foot sphere of twilight gloom that hinders ranged attacks."
roll:
  form: save
  circle: 1
  range: 60 ft. (50-ft. sphere)
  notes: "Ranged attacks through gloom have disadvantage"
---
Magical gloom spreads from a point you choose within range to fill a 50-foot-radius sphere for the duration. The fading twilight spreads around corners. A creature with darkvision can see through this darkness, and nonmagical light can illuminate it. Ranged attacks made through the gloaming have disadvantage. If the point you choose is an object being worn or carried, the effect emanates from the object and moves with it. Completely covering the source of the gloaming with an opaque object, such as a bowl or a helm, blocks the darkness.

If any of this spell’s area overlaps with an area of magical light created by a spell of 1st circle or lower, that effect is dispelled.`,
  },
  {
    id: "construct",
    title: "Create Construct",
    vaultPath: "tales-of-the-valiant/worldbuilding/spells/5th-circle/Create Construct.md",
    sourceFooter: 'From **Tales of the Valiant** "Player\'s Guide 2" by **Kobold Press**.',
    about:
      "Cross-tradition, cross-circle themes: 5th-Circle Arcane Construct (90 ft., 500 gp gem) vs 6th-Circle Primordial Giant (60 ft., V/S).",
    fence: `school: Transmutation
casting: "1 action"
duration: "Concentration, up to 1 hour"

=== theme: Construct
circle: 5th-Circle
source:
  - "[[Arcane]]"
range: "90 feet"
components:
  - "V"
  - "S"
  - "M (a Medium-sized pile of raw wood, metal, or similar material and a gemstone worth at least 500 gp)"
style:
  - Ring
  - Alkemancy
summary: "Using raw materials, you create a powerful Construct ally."
---
You create a Construct servant that appears in an unoccupied space you can see within range. Choose a Construct of CR 5 or lower that appears. (The GM has the creature’s statistics.) This spell can’t create creatures with legendary actions. The creature disappears when it drops to 0 HP or when the spell ends.

The Construct is an ally to you and your companions for the duration. In combat, the Construct acts on your initiative and takes its turn immediately after yours. It obeys any verbal commands that you issue to it (no action required by you). If you don’t issue any commands to the Construct, it defends itself from hostile creatures but otherwise takes no actions.

*At Higher Circles.* When you cast this spell using a spell slot of 6th circle or higher, you can choose to create a Construct of a CR equal to or lower than the circle of the expended slot. For example, expending an 8th-circle slot allows you to create a Construct creature of CR 8 or lower.

=== theme: Giant
name: Conjure Giant
circle: 6th-Circle
source:
  - "[[Primordial]]"
range: "60 feet"
components:
  - "V"
  - "S"
style:
  - Fey
summary: "You compel a fey spirit to appear as a giant."
---
You summon a Fey spirit that takes the form of a Giant and appears in an unoccupied space you can see within range. Choose a Giant of CR 6 or lower to appear. The GM has the creature’s statistics. This spell can’t summon creatures with legendary actions. The creature disappears when it drops to 0 HP or when the spell ends.

The Giant is friendly to you and your companions for the duration. In combat, the Giant acts on your initiative and takes its turn immediately after yours. It obeys any verbal commands that you issue to it (no action required by you). If you don’t issue any commands to the Giant, it defends itself from hostile creatures but otherwise takes no actions.

*At Higher Circles.* When you cast this spell using a spell slot of 7th circle or higher, you can choose to summon a Giant of a CR equal to or below the circle of the expended slot. For example, expending a 9th-circle slot allows you to summon a Giant of CR 9 or lower (such as a cloud giant or fire giant).`,
  },
  {
    id: "revivify",
    title: "Revivify",
    vaultPath: "tales-of-the-valiant/worldbuilding/spells/3rd-circle/Revivify.md",
    sourceFooter:
      'From **Tales of the Valiant** "Player\'s Guide" & **D&D 5e** "Deep Magic Volume 1" by **Kobold Press**.',
    about:
      "3rd-Circle Divine/Wyrd Revivify (300 gp diamonds) with a 2nd-Circle Primordial downcast (Revive Beast, 100 gp emeralds).",
    fence: `school: Necromancy
casting: "1 action"
range: "Touch"
duration: "Instantaneous"

=== theme: Revivify
circle: 3rd-Circle
source:
  - "[[Divine]]"
  - "[[Wyrd]]"
components:
  - "V"
  - "S"
  - "M (diamonds worth 300 gp, which the spell consumes)"
style:
  - Spirit
  - Saint
summary: "You restore a recently slain creature to life."
---
You touch a creature that has died within the last minute. That creature returns to life with 1 HP. This spell can’t return to life a creature that has died of old age, nor can it restore any missing body parts.

=== downcast: Revive Beast
name: Revive Beast
circle: 2nd-Circle
source:
  - "[[Primordial]]"
components:
  - "V"
  - "S"
  - "M (emeralds worth 100 gp, which the spell consumes)"
style:
  - Fey
  - Hedge
summary: "You restore a recently slain beast to life."
---
You touch a beast that has died within the last minute. That beast returns to life with 1 HP. This spell can’t return to life a beast that has died of old age, nor can it restore any missing body parts.`,
  },
  {
    id: "smite",
    title: "Eldritch Smite",
    vaultPath: "tales-of-the-valiant/worldbuilding/spells/2nd-circle/Eldritch Smite.md",
    sourceFooter: 'From **Tales of the Valiant** "Player\'s Guide 2" & "Labyrinth Worldbook" by **Kobold Press**.',
    about:
      "Two 2nd-Circle Divine/Wyrd smite themes: Eldritch (2d8 force + CON save, negates invisibility) vs Luminous (2d6 radiant rider, no save to end).",
    fence: `circle: 2nd-Circle
source:
  - "[[Divine]]"
  - "[[Wyrd]]"
school: Evocation
casting: "1 bonus action"
range: "Self"
components:
  - "V"
  - "M (a melee weapon)"
duration: "Concentration, up to 1 minute"

=== theme: Eldritch
style:
  - Mythos
  - Battle
summary: "You empower your weapon with eldritch force that makes foes easier to hit."
roll:
  form: save
  circle: 2
  range: Self
  save:
    ability: CON
    on_success: no damage
  damage:
    roll: 2d8
    type: force
  upcast:
    3: { damage: { roll: 3d8, type: force } }
    4: { damage: { roll: 4d8, type: force } }
    5: { damage: { roll: 5d8, type: force } }
---
You cast this spell on a weapon you’re wielding. The first time you hit a creature with that weapon before this spell ends, the attack deals an extra 2d8 force damage. In addition, the target is limned in colorful light, shedding dim light in a 10-foot radius until the spell ends. Any attack roll against an affected creature has advantage if the attacker can see the light, and it gains no benefit from being invisible. At the end of each of its turns, an affected target can make a CON save, ending the effect on itself on a success.

*At Higher Circles.* When you cast this spell using a spell slot of 3rd circle or higher, the extra damage increases by 1d8 for each slot above 2nd.

=== theme: Luminous
name: Luminous Smite
style:
  - Illumination
  - Battle
summary: "You empower a weapon with damaging radiance that makes foes easier to hit."
roll:
  form: rider
  circle: 2
  range: Self
  damage:
    roll: 2d6
    type: radiant
  upcast:
    3: { damage: { roll: 3d6, type: radiant } }
    4: { damage: { roll: 4d6, type: radiant } }
    5: { damage: { roll: 5d6, type: radiant } }
---
You cast this spell on a weapon you are wielding. The first time you successfully hit a creature with a melee attack before the spell ends, the attack deals an extra 2d6 radiant damage to the target. In addition, the target becomes outlined in colorful light, shedding dim light in a 10-foot radius until the spell ends. Any attack roll against an affected creature has advantage if the attacker can see the light.

*At Higher Circles.* If cast using a spell slot of 3rd circle or higher, the extra damage dealt by the attack increases by 1d6 for each slot above 2nd.`,
  },
];

export const WIZARD_CLASS_SEED = `# Wizard

\`\`\`rpg feature.details
name: Spellcasting
subtitle: "1st-Level Wizard Feature"
level: 1
spellcasting:
  ability: INT
  type: prepared
  tier: full
  pool: "[[Arcane]]"
  cantrips: 3
  rituals: 2
  prepared_max: "INT_MOD + LV"
traits:
  Spellcasting: "INT [[Arcane]]: Prepared Full-Caster"
---
As a student of Arcane magic, you prepare and cast Arcane spells using Intelligence.
\`\`\`
`;
