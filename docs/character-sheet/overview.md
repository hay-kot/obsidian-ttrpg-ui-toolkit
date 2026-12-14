# Character Sheet Overview & Blocks

A character sheet in `obsidian-rpg-ui` is an ordinary Markdown note composed of `rpg character.<block>` fences. Rather than storing duplicated modifiers, proficiency bonuses, or copied feature prose, the sheet links to your vault's compendium notes (`[[Druid]]`, `[[Kobold]]`, `[[Quarterstaff]]`, `[[Thunderwave]]`) and computes everything live through the mapped TypeScript system (`<system>/config/index.ts`).

When you adjust HP, toggle a condition, spend a feature charge, pick a level-up choice, or switch weapon loadouts in Reading view, the plugin patches the owning YAML fence in place (`lib/utils/yaml-patcher.ts`) and re-renders sibling blocks on the sheet automatically.

![Character sheet upper blocks for Kowyn](../images/character-sheet-overview.webp){.dark-only}
![Character sheet upper blocks for Kowyn](../images/character-sheet-overview-light.webp){.light-only}

*Upper sheet (`header`, `health`, `stats`, `senses`, `skills`): banner and level crest, framed portrait, HP/AC/saves/exhaustion, ability & save hex pairs, passives, and skills.*

## Two Ways to Lay Out the Top of a Sheet

You can either split the top of the sheet into modular blocks (`header`, `health`, `stats`, `senses`, `skills`, `rolls`, `proficiencies`) or merge the header, health, and ability scores into a single `rpg character.sheet` fence.

### Modular Layout

````md
---
token: 🌿
source: From **Tales of the Valiant** "Player's Guide" by **Kobold Press**.
token_image: "![[Kowyn token 1.webp]]"
---
```rpg character.header
classes:
  - name: "[[Druid]]"
    level: 2
    subclass: "[[Shifter (Druid)]]"
lineage:
  file: "[[Kobold]]"
heritage:
  file: "[[Twisted Minion ᴴ]]"
  comment: of a Dragon
background:
  file: "[[Adherent]]"
  comment: to a Secret Cult
xp: 549
luck: 1
banner: "#ac8080"
```

```rpg character.health
portrait: "[[Kowyn 1.webp]]"
framed: true
max_hp: 17
current_hp: 17
temp_hp: 0
hit_dice:
  d8: { max: 2, current: 2 }
death_saves: { successes: 0, failures: 0 }
exhaustion: 0
conditions: []
initiative: { proficiency: 0, vantage: 0, bonus: 0 }
natural_ac: 10
speed: { value: 30, type: walking }
```

```rpg character.stats
STR: 8
DEX: 12
CON: 14
INT: 11
WIS: 18
CHA: 10
```

```rpg character.senses
```
```rpg character.skills
```
```rpg character.rolls
```
```rpg character.proficiencies
```
````

### Merged Top Block (`rpg character.sheet`)

`rpg character.sheet` combines `header`, `health`, `stats`, and the derived panels (`senses`, `skills`, `rolls`, `proficiencies`) into a single YAML fence—useful when you want fewer fences in source mode. Below it, place `character.features`, `character.spells`, `character.inventory`, and `character.description` under their own headings.

## Block Reference

| Fence | Stored YAML | What It Renders & Computes |
| --- | --- | --- |
| `rpg character.header` | `classes` (`[{ name, level, subclass }]`), `lineage`, `heritage`, `background` (`{ file, comment }`), `xp`, `luck`, `banner` (hex color or image link) | Character name, class/level line, lineage/heritage/background links, XP progress bar (Signal Gold on black), Luck pips, and banner scrim. |
| `rpg character.health` | `portrait`, `framed`, `max_hp`, `current_hp`, `temp_hp`, `hit_dice`, `death_saves`, `exhaustion`, `conditions`, `initiative`, `natural_ac`, `speed` | Framed portrait, interactive HP/Temp HP adjuster, derived AC (from equipped armor, shield, natural AC, and trait modifiers), initiative diamond, speed, hit dice, death-save dots, condition pills, and sticky vitals strip on scroll. |
| `rpg character.stats` | Ability scores (`STR`, `DEX`, `CON`, `INT`, `WIS`, `CHA`) | Overlapping ability-modifier and saving-throw hex pairs, with save proficiency rings and advantage/disadvantage pills resolved from class and lineage traits. |
| `rpg character.senses` | *(empty or overrides)* | Passive Perception, Investigation, and Insight, plus Darkvision and special senses granted by lineage, heritage, or items. |
| `rpg character.skills` | *(empty or overrides)* | Every system skill with proficiency/expertise dots, passive score, advantage/disadvantage markers, tap-to-roll popover, and `ⓘ` link to the skill's rule note. |
| `rpg character.rolls` | *(empty or custom roll entries)* | Derived weapon attacks (respecting active loadout, versatile two-handed grip, finesse, magical bonuses, and weapon options), attack/save spells, and rollable features, each with one-tap attack and damage rolling. |
| `rpg character.proficiencies` | *(empty or overrides)* | Armor, weapon, tool, and language proficiencies grouped by category, marking proficiencies currently in use. |
| `rpg character.features` | `choices`, `spent`, `trivialized`, `additional` | Accordion tree of features collected from classes, subclasses, lineage, heritage, background, selected talents, and magic items—with interactive choice pickers and resource tracking. See [Features, Choices & Resources](./features.md). |
| `rpg character.spells` | `style`, `casters.<Class>.{ cantrips, prepared, known, rituals }` | Spellcasting ability, Spell Save DC, Spell Attack bonus, interactive spell slot trackers (derived from caster progression tables including multiclassing), and expandable spell cards. |
| `rpg character.inventory` | `items`, `loadouts`, `currency` | Equipped slots, named hand loadouts, container trees (bags of holding, pouches), weight/encumbrance bar, and currency. See [Inventory & Loadouts](./inventory.md). |
| `rpg character.description` | `appearance` (`art`, `side_props`, `body`, `clothes`), `backstory` (`homeland`, `text`, `highlights`), `allies`, `enemies`, `organizations`, `motivation` | Full-body character art, physical details, homeland link, backstory highlights, and NPC/faction relationship cards. |
| `rpg character.sheet` | Combined fields of `header` + `health` + `stats` | Renders the complete upper sheet and derived stat/skill/roll/proficiency panels from one fence. |

![Character sheet spellcasting section](../images/character-sheet-spells-inventory.webp){.dark-only}
![Character sheet spellcasting section](../images/character-sheet-spells-inventory-light.webp){.light-only}

*`rpg character.spells` displaying derived spellcasting ability, Save DC, and expandable cantrips and circle spells.*

![Character sheet description tabs and quote cards](../images/character-sheet-description.webp){.dark-only}
![Character sheet description tabs and quote cards](../images/character-sheet-description-light.webp){.light-only}

*`rpg character.description` organizing Appearance, Backstory, Allies & Enemies, Organizations, and Motivation tabs.*

## How the Sheet Connects to the Rest of the Plugin

- **Compendium hot-reload:** Editing a class, subclass, lineage, talent, spell, or item note in your system folder automatically invalidates the cached compendium bundle and re-renders open character sheets.
- **Session Log hotbar (`SessionActions`):** When a character is listed in a session note's `pcs:` frontmatter, `rpg log` reads the character's sheet and populates their hotbar with weapon attacks (for the active loadout), weapon options, spells (with slot circles and upcasting), tool checks, class tactics, toggles, and passives.
- **Bookkeeping write-back:** Damage taken, healing, conditions, spent spell slots and charges, looted items, currency deltas, and XP earned in `rpg log` fold against the sheet and write back on confirmation (**Update sheet**).
- **Headless CLI:** `rpg character "<Note>"` runs the exact same entity expressions from a terminal and prints the calculated stats, saves, skills, cantrips, prepared spells, rituals, actions, features, unresolved choices, and inventory as Markdown or `--json`.
