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
    notes: Glows faintly near undead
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
