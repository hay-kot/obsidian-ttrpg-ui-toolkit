# Features, Choices & Resources

Character abilities, class progressions, lineage traits, talents, and hazards are authored once in compendium notes (`rpg feature.*`) and collected automatically onto character sheets (`rpg character.features`) and into the session log hotbar.

## Provider / Collector Flow

1. **Provider notes** (classes, subclasses, lineages, heritages, backgrounds, talents) declare `rpg feature.details`, `rpg feature.choice`, `rpg feature.level`, or `rpg feature.unlock` blocks.
2. **Collector notes** (`rpg character.features` on a character sheet) resolve every feature earned at the character's current level, apply mechanical traits (proficiencies, expertise, darkvision, resistances, AC formulas, speed, save proficiencies), surface unresolved choices, and track spent charges.

```
Druid.md (class provider)       → Spellcasting, Druidic, Wild Shape (level 2)
Kobold.md (lineage provider)    → Darkvision, Kobold Lineage Traits (choice: Pack / Crafty / Draconic)
Adherent.md (background)        → Skill Proficiencies, Tool Proficiency, Talent choice → [[Ritualist]]
         ↓
Kowyn.md (character collector)  → Displays all features, applies skills/senses/saves, tracks Wild Shape uses
```

## Compendium Feature Blocks (`rpg feature.*`)

### `rpg feature.details`

The primary block for class features, lineage/heritage traits, talents, monster traits/actions, and basic actions. Metadata sits above `---`; Markdown rules prose sits below `---`.

````md
```rpg feature.details
name: Wild Shape
subtitle: 2nd-Level Druid Feature
level: 2
resources:
  - charges:
      id: wild-shape
      name: Wild Shape
      max: 2
      recovery: short rest
bonus:
  name: Assume Beast Form
choose:
  id: Wild Shape
  name: Known Beast Forms
  pick: 4
  from: "@[[worldbuilding/bestiary/creatures/druid-forms/]]"
---
As a bonus action, magically assume the shape of a beast you have seen before.
```
````

Key properties on `rpg feature.details`:

| Property | Purpose |
| --- | --- |
| `name`, `subtitle`, `heading` | Feature title, source/level subtitle, and heading level when rendered in its compendium note. |
| `level`, `levels` | Minimum class/character level, or tiered upgrades at higher levels. |
| `traits` | Mechanical grants applied to the collector: skill/save/tool/weapon/armor proficiencies, expertise, darkvision, resistances, immunities, speed, or AC formulas. |
| `action`, `bonus`, `reaction`, `active`, `passive` | Action-economy aspects that determine how the feature categorizes on the sheet and emits cards in `rpg log`. Supports `toggle: true` and `modifies:`—see [Passives & Toggles](../passives-and-toggles.md). |
| `roll` | Attack, save DC, damage, or healing specification surfaced in `character.rolls` and session-log action cards. |
| `resources` / `uses` + `recovery` | Tracked charges, clocks, tracks, or dials (`short rest`, `long rest`, `1/day`), synchronized between the sheet and `[PC/Resource-1]` tags in `rpg log`. |
| `choose` | Interactive selection prompt (`pick` count, inline options, or `@[[folder/]]` query for skills, languages, talents, spells, or beast forms). |
| `spellcasting` | Declares caster progression (`full`, `half`, `third`), spellcasting ability, ritual casting, and spell list. |

### Other `rpg feature.*` Variants

- **`rpg feature.choice`** — Standalone selectable option group (such as lineage sub-options, fighting styles, or pact boons).
- **`rpg feature.level`** — Level-gated milestone block in class notes summarizing grants and choices at a specific class level.
- **`rpg feature.danger`** — Environmental hazard, trap, or haunt card (`worldbuilding/dangers/`) with trigger, effect, save/countermeasure, and XP/CR metadata; renderable inline via `@[[Extreme Cold]].danger()`.
- **`rpg feature.unlock`** — Conditional feature unlocked by story events, boons, or prerequisites.
- **`rpg feature.gm`** — Game Master Screen cards (oracles, tables, generators, world events, scenes); see [GM Screen & GM Features](../components/feature-gm.md).

## On the Character Sheet (`rpg character.features`)

`rpg character.features` stores only the character's **decisions and state**, never copies of compendium prose:

````md
```rpg character.features
choices:
  Druid:
    Proficiencies:
      - "[[Perception]]"
      - "[[Survival]]"
    Wild Shape:
      - "[[Snake, Constrictor]]"
  Kobold:
    Kobold Lineage Traits:
      - Pack
  Adherent:
    Talent:
      - "[[Ritualist]]"
trivialized:
  Adherent:
    Ritualist:
      - passive:0
spent:
  "Druid:Wild Shape:resource": 1
additional:
  - "[[Boon of the Mountain]]"
```
````

- **`choices:`** — Keyed by provider note and choice ID. Picking or changing an option in Reading view updates this map directly and immediately recalculates skills, languages, talents, or attacks.
- **`spent:`** — Tracks expended uses of limited-use features across sessions.
- **`trivialized:`** — Folds away passive reminders you already know by heart (such as "you can read and write Common") behind a quiet toggle so active play features stay prominent.
- **`additional:`** — Links extra feature, talent, or boon notes granted outside normal class/lineage progression.

![Character sheet features grouped by action economy](../images/character-sheet-features.webp){.dark-only}
![Character sheet features grouped by action economy](../images/character-sheet-features-light.webp){.light-only}

*`rpg character.features` grouping collected class, lineage, and heritage abilities with resource indicators and expandable rules text.*

## Standalone `rpg features` Block

For system-independent notes without a TypeScript system mapping, the standalone `rpg features` view renders categorized feature lists directly from inline YAML (`categories`, `features` with `level`, `type`, `description`, `uses`, `reset_on`, `detailed`, and `requires`).
