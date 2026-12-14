---
layout: home

hero:
  name: "Obsidian RPG UI"
  text: "Play, prep, and build worlds in Markdown"
  tagline: "TypeScript-driven character sheets, Lonelog session logs, living @[[…]] compendiums, battle and hex maps, Monte Carlo encounter simulation, PDF book import, Image Studio, and a headless CLI for LLM Game Masters."
  actions:
    - theme: brand
      text: Quick Start
      link: /getting-started/quick-start
    - theme: alt
      text: Session Log & Play
      link: /session-log
    - theme: alt
      text: Compendium & Rules
      link: /components/rules-and-references
    - theme: alt
      text: Maps & Hexcrawls
      link: /maps/battle-maps

features:
  - title: Live Character Sheets
    details: Build multi-block or single-block sheets that collect features, choices, spells, and items from your compendium, with tap-to-roll dice, weapon loadouts, and a phone Play switch.
    link: /character-sheet/overview
  - title: Lonelog Session Log & Hotbar
    details: Play solo or at the table in plain-text Lonelog. Prose and dialogue sit beside a collapsible mechanics Log, PC and GM card drawers, combat tracking, journeys, and confirmed sheet bookkeeping.
    link: /session-log
  - title: Living Compendium & @[[…]] Calls
    details: Author canonical rules (rpg rule.*), rollable dice tables (rpg table.*), multi-column reference lists (rpg list.*), spells, items, and statblocks once—then query, filter, and paginate them anywhere.
    link: /components/rules-and-references
  - title: Battle Maps & Overworld Hex Maps
    details: Run tactical square grids with live combat replay beside the log, or build 3-scale overworld hex maps with terrain rules, road/river travel time, fog of war, texture packs, and hex flowers.
    link: /maps/battle-maps
  - title: Encounter Simulator & Catalog
    details: Measure party-vs-bestiary fights via seeded Monte Carlo simulation (rpg sim) with space, cover, concentration, reactions, death saves, and maps. Curate party-stamped encounter boards and creature templates.
    link: /encounter-catalog
  - title: PDF Compendium Importer
    details: Turn 5e-family rulebooks and random-table books into chapter notes, tabs, rollable rpg table blocks, sidebars, WebP art, and game entity notes—with OCR fallback and inline @review checklists.
    link: /pdf-import
  - title: Image Studio & Card Frames
    details: Generate WebP portraits, spell cards, item and creature cutouts, banners, battle maps, tokens, and BG3-style hotbar icons via Gemini or Ollama, framed with CSS, generated CSS, or custom frame art.
    link: /image-studio
  - title: Headless CLI, LLM GM & GM Link
    details: Evaluate sheets, logs, and maps from a terminal (rpg), let an LLM run a session with honest CLI-rolled dice (rpg gm), rewrite prose safely, or pass turns between mobile Obsidian and a cloud GM over GitHub.
    link: /rpg-cli
  - title: Vault Styling & Mobile Design
    details: Style wikilinks by target folder in Reading and Live Preview, render page banners, source footers, and creativity margin prompts, and play comfortably on a 390px phone screen.
    link: /getting-started/settings-and-styling
---

## At a Glance

![Lonelog session log with party roster, narrative prose, speech bubbles, and mechanics Log sidebar](./images/session-log-overview.webp){.dark-only}
![Lonelog session log with party roster, narrative prose, speech bubbles, and mechanics Log sidebar](./images/session-log-overview-light.webp){.light-only}

*`rpg log` — Narrative prose and character speech bubbles beside a collapsible mechanics Log, party roster, and action hotbar.*

![Live TypeScript-driven character sheet for Kowyn](./images/character-sheet-overview.webp){.dark-only}
![Live TypeScript-driven character sheet for Kowyn](./images/character-sheet-overview-light.webp){.light-only}

*`rpg character.*` — Live character sheet resolving class, lineage, heritage, background, saves, passives, and skills from vault notes.*

![Multi-scale overworld hex map of Pointy Woods](./images/hex-map-region.webp){.dark-only}
![Multi-scale overworld hex map of Pointy Woods](./images/hex-map-region-light.webp){.light-only}

*`rpg map` (`grid: hex`) — Multi-scale 30 mi / 5 mi / 1 mi overworld hex crawl with Play, Mark, and Build modes.*

## Everything the Plugin Does

Every interactive surface is backed by plain Markdown and YAML inside your vault—nothing is locked inside an opaque database. Notes remain readable without the plugin, diff cleanly in Git, and evaluate identically inside Obsidian and in the headless `rpg` CLI.

### Code Blocks (`rpg <type>`)

| Family | Fences | Purpose |
| --- | --- | --- |
| **Character sheet** | `rpg character.header` · `.health` · `.stats` · `.senses` · `.skills` · `.rolls` · `.proficiencies` · `.features` · `.spells` · `.inventory` · `.description` · `.sheet` | Live character sheets driven by your vault's TypeScript system definition (`config/index.ts`), resolving classes, subclasses, lineages, heritages, backgrounds, talents, spells, and equipment. See [Character Sheet](./character-sheet/overview.md). |
| **Session play** | `rpg log` · `rpg feature.gm` · `rpg draft` · `rpg initiative` | Interactive Lonelog session play with prose + collapsible mechanics sidebar, PC/GM action hotbars, Mythic-style oracles and generators, single-combat contests, adventure drafting prompts, and standalone initiative tracking. See [Session Log](./session-log.md) and [GM Features](./components/feature-gm.md). |
| **Rules & layout** | `rpg rule.content` · `rule.side` · `rule.tab` · `rule.related` · `rule.notes` | Source-of-truth rule blocks, margin/callout sidebars, auto-merging tab bars, strip-on-import cross-references, and author notes. See [Rules & `@[[…]]` References](./components/rules-and-references.md). |
| **Tables, lists & figures** | `rpg table.<name>` · `rpg list.<name>` · `rpg figure.mermaid` | Rollable dice and oracle tables with row/column spans and pagination, multi-column newspaper reference lists, and floatable Mermaid diagrams. See [Tables, Lists & Figures](./components/tables-and-lists.md). |
| **Statblocks, spells & items** | `rpg stat.monster` · `stat.category` · `stat.vehicle` · `stat.template` · `stat.summon` · `rpg spell` · `rpg item.element` · `item.magic` · `item.personal` · `item.container` | Creature and vehicle statblocks with monster role ribbons, interactive "Try on" creature templates, formula-driven summons, spell cards with derived rolls, and layered item/container cards. See [Statblocks](./components/statblocks.md) and [Spells & Items](./components/spell-components.md). |
| **Maps & exploration** | `rpg map` (`grid: square` or `grid: hex`) · `rpg hexflower` | Tactical square battle maps (ASCII or image-backed) bound to `[COMBAT]` with turn-by-turn replay, 3-level overworld hex maps with Play/Mark/Build modes and travel math, and 19-hex walking tables. See [Battle Maps](./maps/battle-maps.md) and [Overworld Hex Maps](./maps/hex-maps.md). |
| **Encounters & queries** | `rpg encounter-catalog` · `rpg encounter` · `rpg show` · Bases `Compilation` | Party-calibrated encounter boards with one-click session preparation, inline note projections, and full-content Compilation views in Obsidian `.base` files. See [Encounter Catalog](./encounter-catalog.md) and [Compilation](./components/compilation.md). |

### Inline Syntax & Vault Enhancements

- **Value references** (`@[[Longsword]].item.element.cost`) — Pull live values from another note's `rpg` blocks or frontmatter into prose.
- **View & folder calls** (`` `@[[Combat]].h3(grapple)` ``, `` `@[[worldbuilding/spells/]].filter(circle == 1).highlight().spell()` ``) — Render canonical rules, statblocks, spells, magic items, tabs, or table rows inline, with automatic search and facet pagination across folders.
- **Folder link styles** — Color, underline, badge, or prefix `[[wikilinks]]` based on the folder their target note lives in, across both Reading view and Live Preview.
- **Page banners, footers & margin prompts** — Render behind-title art from frontmatter, append citation footers (`source:`) automatically outside embeds, hide redundant headings on single-block notes, and print vertical strips of inspiration words in the margin of table books.

### Commands & Headless Tooling

| Tool | What it provides |
| --- | --- |
| **Import PDF as compendium book** | Command + `scripts/pdf-import.mjs` CLI that extracts chapters, tabs, rollable tables, sidebars, WebP images, and 5e-family entities, filing them into a system's `compendium/` and `worldbuilding/` trees with an **Import review** checklist. |
| **Open image studio** | Command + right-click actions to generate WebP art (portraits, spell cards, item/creature cutouts keyed off magenta, banners, maps, tokens, hotbar icons) via Gemini or Ollama, with Anthropic prompt drafting and custom [Card Frames](./card-frames.md). |
| **New battle map note** | Command that detects grid cell size and offset on a battle map image and scaffolds a reusable map note ready for token placement and `[COMBAT: [[Map]]]`. |
| **Improve the wording** | Selects narrative passages from a session log, drafts tighter prose with an Anthropic endpoint while strictly preserving rolls, tags, speakers, and `[[links]]`, and lets you review line by line. |
| **`rpg` CLI & `rpg gm`** | Headless Node CLI (`rpg character`, `rpg log`, `rpg map`, `rpg lookup`, `rpg search`, `rpg gm`, `rpg session`, `rpg table`, `rpg sim`) running the plugin's exact TypeScript system and domain engines from a terminal. |
| **The GM link** | Turn-based relay over a GitHub branch (`obsidian://rpg-gm`, **Hand over** / **GM's turn?**) so a player on desktop or mobile Obsidian can play seamlessly with a remote or cloud LLM Game Master. |
