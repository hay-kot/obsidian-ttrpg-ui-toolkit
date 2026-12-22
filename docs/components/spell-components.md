# Spells & Items

Compendium spells and equipment live in individual Markdown notes (or grouped catalogs) using `rpg spell` and `rpg item.*` blocks. Character sheets (`character.spells`, `character.inventory`, `character.rolls`), `@[[…]]` folder calls, and the session log read these blocks directly.

## Spells (`rpg spell`)

`rpg spell` renders a compendium spell card. Fields can live either in the fence's YAML header or in the host note's frontmatter, with the spell's Markdown description after `---`:

![Blood Print ritual spell card with embedded illustration](../images/spell-card.webp){.dark-only}
![Blood Print ritual spell card with embedded illustration](../images/spell-card-light.webp){.light-only}

*`rpg spell` rendering circle, color-coded magic sources, casting metadata, upcast rules, and embedded spell art.*

````md
```rpg spell
circle: 1
source: Arcane, Wyrd
school: Evocation
casting: 1 action
range: Self (15-foot cone)
components: V, S
duration: Instantaneous
image: "![[thunderwave.webp]]"
framed: true
summary: Wave of thunderous force pushes creatures 10 ft. and deals 2d8 thunder.
roll:
  form: save
  save:
    ability: CON
    on_success: half
  effects:
    - kind: damage
      dice: 2d8
      type: thunder
  upcast:
    dice_per_circle: 1d8
---
A wave of thunderous force sweeps out from you. Each creature in a 15-foot cube originating from you must make a CON save…
```
````

### Properties

| Property | Purpose |
| --- | --- |
| `circle` | `0` / `cantrip` through `9` (circle / level). |
| `source` | Tradition or spell lists (`Arcane, Divine`, `Wizard, Sorcerer`). |
| `school` | Magic school (`Evocation`, `Abjuration`, `Necromancy`, …). |
| `casting` / `casting_time` | Action cost (`1 action`, `1 bonus action`, `1 reaction`, `10 minutes`). Rituals are surfaced automatically on sheets and in `rpg character`. |
| `range` | Range and area (`60 feet`, `Touch`, `Self (15-foot cone)`). |
| `components` | Verbal, Somatic, and Material components (`V, S, M (a pinch of sulfur)`). Checked against what a character holds in hand during combat! |
| `duration` | Duration and concentration (`Concentration, up to 1 minute`, `Instantaneous`). |
| `image`, `framed`, `frame-name` | Optional spell illustration rendered inside the `spell` [Card Frame](../card-frames.md). |
| `summary` | Short one-line summary shown in compact spell tables and pickers. |
| `roll` | Structured attack/save, damage/heal dice, conditions inflicted, cantrip scaling (`leveled`), and higher-circle scaling (`upcast`). When omitted, `deriveSpellRoll` derives attacks, saves, damage, and healing from the prose automatically (`rpg spell rolls --write` can persist derived rolls). |

To list spells across a folder with live search and circle/school filters, use a folder call:

```md
`@[[worldbuilding/spells/1st-circle/]].highlight().spell()`
```

---

## Items (`rpg item.*`)

The `item` entity family provides four specialized blocks that layer cleanly from mundane gear up to personalized party artifacts and containers.

### `rpg item.element` — Mundane Weapons, Armor, Tools & Gear

````md
```rpg item.element
name: Quarterstaff
type: Simple Melee Weapon
cost: 2 sp
weight: 4 lb.
image: "![[quarterstaff.webp]]"
weapon:
  damage: 1d6 bludgeoning
  properties:
    - "[[Versatile]] (1d8)"
  options:
    - "[[Topple]]"
shop:
  availability: common
---
A sturdy length of ash or oak shod with iron caps.
```
````

- **`weapon:`** — Damage dice/type, weapon property links (`[[Finesse]]`, `[[Light]]`, `[[Heavy]]`, `[[Two-Handed]]`, `[[Versatile]]`, `[[Ammunition]]`, `[[Reach]]`), and weapon mastery/option links.
- **`armor:`** — Base AC, DEX cap (`light`, `medium`, `heavy`, or shield `+2`), STR requirement, and Stealth property.
- **`container:`** — Carrying capacity (weight and volume) for backpacks, pouches, chests, and sacks.
- **`shop:`** — Price bands and availability used by commerce and shopping GM tools.

### `rpg item.magic` — Magic Items, Enchantments & Packs

````md
```rpg item.magic
name: Cloak of Protection
type: Wondrous Item
rarity: Uncommon
cost: 1,000 gp
attunement: true
image: "![[cloak-of-protection.webp]]"
traits:
  - ac: "+1"
  - saves: "+1"
---
You gain a +1 bonus to AC and saving throws while you wear this cloak.
```
````

Supports `rarity` (`Common` … `Artifact`), `attunement`, `applies_to` (`kinds` / `families` for weapon or armor enchantments), `variants` tables, and inline rendering via `@[[worldbuilding/enchantments/]].magic()`.

### `rpg item.personal` — Unique Party Items

Overlays a base mundane or magic item (`base: "[[Glaive]]"`) with custom name, lore, magical enchantments (`magic: ["[[Flame Tongue]]"]`), charges, or bespoke traits for signature items found in play (`adventuring/collected/`).

### `rpg item.container` — Custom & Extradimensional Containers

Models containers with their own inventory sections and special weight behavior (such as *Kowyn's Bag* or a *Bag of Holding*): `base`, `magic`, `hide` rules, and `sections` (`[{ name, items: [{ name, qty, notes }] }]`).
