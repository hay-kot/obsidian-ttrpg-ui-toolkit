# Statblocks, Templates & Summons

The `rpg stat.*` family renders creatures, NPCs, monster lore categories, vehicles, interactive creature templates, and formula-driven summons. In a note whose only content after its `# Heading` is a `stat.*` block, the plugin automatically hides the redundant note heading (`Settings › Systems & links › Hide the title of single-block notes`).

## Monster & NPC Statblocks (`rpg stat.monster`)

![Kobold Tinkerer monster statblock with Soldier role ribbon](../images/statblock-monster.webp){.dark-only}
![Kobold Tinkerer monster statblock with Soldier role ribbon](../images/statblock-monster-light.webp){.light-only}

_`rpg stat.monster` displaying the `SOLDIER` role ribbon, `rank and file` subrole, folder-styled wikilinks, traits, actions, and bonus actions._

````md
```rpg stat.monster
name: Kobold, Tinkerer
image: "![[kobold-tinkerer.webp]]"
type: Small Humanoid
cr: "1/2"
role: controller
subrole: zoner
category: "[[Kobolds]]"
habitat: Underground, Urban
stats:
  ac: 13 (leather armor)
  hp: 18 (4d6 + 4)
  speed: 30 ft.
  senses: darkvision 60 ft., passive Perception 10
  languages: Common, Draconic
abilities:
  str: -2
  dex: 2
  con: 1
  int: 2
  wis: 0
  cha: -1
features:
  - ref: "@[[Kobold Traits]]#Sunlight Sensitivity"
  - ref: "@[[Kobold Traits]]#Pack Tactics"
  - name: Alchemical Splash
    type: action
    text: "Ranged Weapon Attack: +4 to hit, range 20/60 ft., one target. Hit: 7 (2d4 + 2) acid damage."
```
````

### Shared Trait References (`features:`)

Creature traits, actions, bonus actions, reactions, and legendary actions can either be written inline or referenced from a shared traits note via `ref: "@[[Monster Traits]]#Feature Name"`. Placeholders like `{{ self.name() }}` in shared trait text resolve to the individual creature's name.

### Monster Roles & Subroles

Statblocks display a color-coded **role ribbon** (`controller`, `leader`, `soldier`, `striker`) in the header alongside CR, and the **subrole** (`zoner`, `ambusher`, `brute`, `healer`, …) on the type line:

- If `role:` / `subrole:` are written in the YAML, they render as solid ribbons.
- If omitted, the plugin scores the statblock's HP, AC, round damage, and features against the CR table and displays a dashed `?` guess chip (controlled by **Settings › Systems & links › Guessed monster roles**: `all`, `sure`, or `none`).
- Tap or press Enter on the role chip to read what the subrole means in combat—and, for guesses, see the confidence score and the `rpg statblock roles --set` command to make it permanent.

### Variable-CR Ranks, Themes & Live Scaling

A single `rpg stat.monster` note can group canonical CR tiers under `ranks:` (for example, Wyrmling / Young / Adult / Ancient dragons or `Apprentice` / `Mage` / `Archmage`) and lateral variants under `themes:` (for example, `Frost Mage` and `Pyromancer` alongside `Mage`):

- **Slim progression bar**: Multi-rank, multi-theme, and CR-gated statblocks show inline theme tabs, rank pills, and a `− / +` CR stepper directly below the type line, with superscript provenance glyphs (`ᴰ`, `ᴷ`, `º`, `ᴴ`) when a variant's `source:` differs from the host note.
- **Balance drawer adjuster**: Plain single-CR monsters stay clean at rest and offer an inline CR stepper inside the clickable `CR X` balance drawer.
- **Contextual calls & links**: `@[[Mage]].stat(Archmage)`, `@[[Bandit]].stat(cr=4, no-lore)`, `[[Archmage]]`, `![[Young Red Dragon]]`, and session-log foes like `[F:Bandit Veteran [[Bandit]]@cr=4]` resolve directly to the matching rank, theme, and CR.

See [Encounter Catalog & Simulator](../encounter-catalog.md#monster-roles-and-equivalents) for the full role taxonomy and CLI commands (`rpg statblock roles`, `rpg statblock equivalents`), and [Creating, Adapting & Scaling Statblocks](../statblock-adaptation-and-scaling.md) for ToV conversion rules, the 8 empirical Niche Archetype baselines (`rpg statblock balance`), on-the-go CR scaling (`rpg statblock scale`, `"<Monster> at CR <C>"`), and authoring `ranks:`, `themes:`, and `min_cr` / `max_cr` feature gates.

## Lore Categories & Vehicles

- **`rpg stat.category`** (`rpg stat.group` alias) — Header card for a monster family note (such as `Kobolds.md` or `Lycanthropes.md`), displaying `name`, `subtitle`, `habitat`, and `treasure` above the family's lore and member statblocks (`@[[…]].stat()`).
- **`rpg stat.vehicle`** — Statblock for land, water, and air vehicles (`Sand Skimmer`, `Galley`, `War Wagon`), displaying `size`, `type`, `dimensions`, crew, passengers, cargo capacity, AC, HP, damage threshold, speeds, and action stations.

## Creature Templates (`rpg stat.template`)

`rpg stat.template` represents a reusable creature or NPC lineage template—such as _Zombie_, _Shadow_, _Dragon Lich_, _Element-Infused_, _Minion_, the four _Role_ templates, or _Humanoid (Any Lineage)_ NPC conversions (`Dwarf`, `Kobold`, `Elf`).

````md
```rpg stat.template
name: Zombie
appliesTo:
  types: [Aberration, Beast, Dragon, Fey, Giant, Humanoid, Monstrosity]
changes:
  - { stat: type, set: Undead }
  - { stat: ac, delta: -2 }
  - { stat: hp, percent: 20 }
  - { stat: abilities, atMost: { int: -4, wis: -2, cha: -3 } }
  - { stat: immune, add: ["poison", "poisoned", "Undead Resilience"] }
features:
  - ref: "@[[Monster Template Traits]]#Zombie: Undead Fortitude"
```
````

In Reading view, `rpg stat.template` renders a differential sheet (gains in green, reductions in red, ability caps/floors, granted features, and manual notes) with an interactive **Try on** bar:

![Zombie creature template showing differential stat changes and Try on tab](../images/statblock-template.webp){.dark-only}
![Zombie creature template showing differential stat changes and Try on tab](../images/statblock-template-light.webp){.light-only}

_`rpg stat.template` differential sheet (`Changes` / `Try on`) highlighting stat modifications, ability caps, immunities, and added traits._

1. Search and pick any creature from your bestiary (plus any template choice such as an element, season, or humanoid lineage).
2. Preview the resulting statblock live with modified numbers highlighted, old values struck through, and added traits edged in green.
3. Click **Save as homebrew** (or **Save as NPC** for lineage templates) to write the finished creature note to `<system>/worldbuilding/bestiary/homebrew/<Name>.md`.

From the terminal, `rpg statblock templates`, `rpg statblock lineages`, and `rpg statblock homebrew "<Base>" --name "<New>" --template <T> --write` run the same engine.

## Formula-Driven Summons (`rpg stat.summon`)

`rpg stat.summon` models creatures whose statistics depend on the caster or spell circle—such as _Beast Spirit_, _Clockwork Companion_, _Animated Item_, _Leviathan Avatar_, or _Undead Thrall_:

````md
```rpg stat.summon
name: Beast Spirit
type: Small or Medium Beast
params:
  circle: { min: 2, max: 9, ordinal: true }
  ac_bonus: { default: 2 }
forms:
  Land: { speed: "30 ft., climb 30 ft." }
  Air:  { speed: "30 ft., fly 60 ft." }
stats:
  ac: "{{ 11 + circle }}"
  hp: "{{ 5 + 10 * circle }}"
```
````

- **Summoner & parameter bar:** Pick the summoning character note (providing `level`, `pb`, `level_<class>`, and `mod_<ability>`), adjust parameters (`circle`), and switch `forms` (`Land`, `Air`, `Water`) or `apply:` thrall templates.
- **Inspectable math:** Every computed number is underlined; tap it to inspect the underlying formula.
