# Obsidian RPG UI (`obsidian-rpg-ui`)

An Obsidian plugin that turns Markdown notes into a complete tabletop RPG tabletop and compendium environment: live TypeScript-defined character sheets, a Lonelog session log with PC and GM action drawers, `@[[…]]` compendium rules and rollable dice tables, tactical square battle maps and multi-scale overworld hex maps, a Monte Carlo encounter simulator and catalog, a PDF rulebook importer, an AI-assisted Image Studio and card-frame system, and a headless `rpg` CLI for running or playing alongside an LLM Game Master.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/session-log-overview.webp">
  <source media="(prefers-color-scheme: light)" srcset="docs/images/session-log-overview-light.webp">
  <img alt="Session log with party roster, journal prose, dialogue bubbles, and mechanics Log sidebar" src="docs/images/session-log-overview-light.webp">
</picture>

## Documentation

**[https://ddspog.github.io/obsidian-rpg-ui/](https://ddspog.github.io/obsidian-rpg-ui/)**

- **[Quick Start](https://ddspog.github.io/obsidian-rpg-ui/getting-started/quick-start.html)** — Install the plugin, connect a system folder, and render your first sheet, table, map, and session log
- **[Character Sheet](https://ddspog.github.io/obsidian-rpg-ui/character-sheet/overview.html)** — `rpg character.*` blocks, compendium feature collection, loadouts, tap-to-roll dice, and mobile Play mode
- **[Compendium, Rules & `@[[…]]` References](https://ddspog.github.io/obsidian-rpg-ui/components/rules-and-references.html)** — `rpg rule.*`, `@[[…]]` views and paginated folder calls, rollable `rpg table.*` blocks, newspaper `rpg list.*` columns, statblocks, spells, and items
- **[Session Log & GM Screen](https://ddspog.github.io/obsidian-rpg-ui/session-log.html)** — `rpg log` Lonelog play, action hotbars, single-combat contests, `rpg feature.gm` cards, `rpg draft`, and bookkeeping write-back
- **[Battle Maps & Overworld Hex Maps](https://ddspog.github.io/obsidian-rpg-ui/maps/battle-maps.html)** — Square tactical boards with combat replay, 3-level hex maps with terrain/weather travel, and `rpg hexflower` procedural tables
- **[Encounter Catalog & Simulator](https://ddspog.github.io/obsidian-rpg-ui/encounter-catalog.html)** — `rpg sim` Monte Carlo combat evaluation, encounter building, creature templates (`stat.template`), summons (`stat.summon`), and monster roles
- **[PDF Book Import](https://ddspog.github.io/obsidian-rpg-ui/pdf-import.html)** — Convert rulebooks and random-table tomes into structured chapters, tabs, rollable tables, entities, and WebP art
- **[Image Studio & Card Frames](https://ddspog.github.io/obsidian-rpg-ui/image-studio.html)** — Generate portraits, spell cards, item/creature cutouts, banners, maps, and hotbar icons with Gemini or Ollama
- **[Headless `rpg` CLI, LLM Game Master & GM Link](https://ddspog.github.io/obsidian-rpg-ui/rpg-cli.html)** — Query sheets/logs/maps from a terminal, run an honest LLM GM (`rpg gm`), and relay turns over GitHub (`GM link`)
- **[TypeScript System Definitions](https://ddspog.github.io/obsidian-rpg-ui/concepts/system-architecture.html)** — Author custom RPG systems in your vault with `CreateSystem`, `CreateEntity`, and `ruleViews`

## Development

```sh
pnpm install
pnpm run test          # Vitest test suite
pnpm run typecheck     # TypeScript check
pnpm run build         # Production plugin bundle (main.js, styles.css)
pnpm run build:cli     # Headless CLI bundle (cli/dist/rpg.cjs)
pnpm run docs:dev      # Local VitePress documentation server
pnpm run docs:build    # Production VitePress build
```

Forked originally from [hay-kot/obsidian-dnd-ui-toolkit](https://github.com/hay-kot/obsidian-dnd-ui-toolkit) and expanded into a multi-system TTRPG environment for Obsidian.
