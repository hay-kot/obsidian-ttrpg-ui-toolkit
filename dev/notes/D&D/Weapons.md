---
level: 5
proficiency_bonus: 3
---
# Weapons

Tests the `weapons` code block. Attack bonus = ability mod + proficiency + magic bonus. Damage adds ability mod + magic bonus.

```ability
abilities:
  strength: 16
  dexterity: 14
  constitution: 14
  intelligence: 10
  wisdom: 12
  charisma: 8
```

Expected: Longsword +1 hits +7 for 1d8+4 (1d10+4 two-handed). Rapier uses STR because STR 16 beats DEX 14: +6 for 1d8+3. Longbow +5 for 1d8+2. Club is not proficient: +3 for 1d4+3.

```weapons
items:
  - name: Longsword +1
    damage: 1d8
    damage_type: slashing
    versatile: 1d10
    bonus: 1
    range: 5 ft
    properties: [Versatile]
    description: Glows faintly near undead.
  - name: Rapier
    damage: 1d8
    damage_type: piercing
    range: 5 ft
    properties: [Finesse]
  - name: Longbow
    ability: dexterity
    damage: 1d8
    damage_type: piercing
    range: 150/600 ft
    properties: [Ammunition, Heavy, Two-Handed]
  - name: Club
    damage: 1d4
    damage_type: bludgeoning
    proficient: false
```

## Magic Items (SRD 5.1, paraphrased)

Rows layout with markdown descriptions, extra damage, and tracked ability uses. Tick a box, run a long rest from an `event-btns` block, and the box should clear. Expected: Dagger of Venom +7 (STR, finesse tie-break picks STR) for 1d4+4, Holy Avenger +9 for 1d8+6.

```weapons
state_key: dev-weapons-magic
items:
  - name: Dagger of Venom
    type: dagger
    rarity: rare
    bonus: 1
    damage: 1d4
    damage_type: piercing
    range: 20/60 ft
    properties: [Finesse, Light, Thrown]
    description: A black-bladed dagger that can call up poison on command. See [[Consumables]].
    abilities:
      - name: Venom
        uses: 1
        recharge: dawn
        save: { ability: con, dc: 15 }
        description: "**Action:** coat the blade in poison. The next creature you hit takes **2d10 poison** damage and is *poisoned* on a failed save."
  - name: Trident of Fish Command
    type: trident
    rarity: uncommon
    attunement: true
    damage: 1d6
    damage_type: piercing
    abilities:
      - name: Dominate Beast
        uses: 3
        recharge: regains 1d3 at dawn
        reset_on: [{ event: long-rest, amount: 2 }]
        save: { ability: wis, dc: 15 }
        description: Charm a beast with a swimming speed within 30 feet.
  - name: Holy Avenger
    type: any sword
    rarity: legendary
    attunement: by a paladin
    bonus: 3
    damage: 1d8
    damage_type: slashing
    versatile: 1d10
    extra_damage:
      - { damage: 2d10, type: radiant, condition: vs fiends and undead }
    abilities:
      - name: Aura of Protection
        description: You and allies within 10 feet have advantage on saves against spells.
```

## Item Card Layout

Same data as a traditional item card.

```weapons
layout: cards
items:
  - name: Flame Tongue
    type: longsword
    rarity: rare
    attunement: true
    damage: 1d8
    damage_type: slashing
    versatile: 1d10
    extra_damage:
      - { damage: 2d6, type: fire, condition: while ignited }
    properties: [Versatile]
    abilities:
      - name: Ignite
        description: Bonus action to light or douse the blade. While lit it sheds bright light for 40 feet.
```

```event-btns
items:
  - name: Short Rest
    value: short-rest
  - name: Long Rest
    value: long-rest
```
