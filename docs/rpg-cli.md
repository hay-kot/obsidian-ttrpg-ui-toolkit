# `rpg` — the headless CLI

A command line over the plugin's own calculations, for playing with
an LLM in a terminal (a cloud one too) that has the vault but no Obsidian.
It loads the TTRPG system from the vault the way the plugin does (bundling
`tales-of-the-valiant/config` with esbuild), then answers with what the
plugin would show: not the raw Markdown, the calculated values.

## Setup

```sh
cd .obsidian/plugins/obsidian-rpg-ui
npm install            # esbuild is needed to load the system
npm run build:cli      # writes cli/dist/rpg.cjs
node cli/dist/rpg.cjs --help
```

The vault is found by itself (the one the plugin sits in). Elsewhere, pass
`--vault <path>` or set `RPG_VAULT`. Every command prints Markdown by default
(`--json` prints JSON, `--brief` prints compact summaries where supported, and
`rpg <group> --help` prints scoped help for that group).

Most commands are read-only: the CLI's vault refuses direct writes. Writes go
only through explicit flags or session/GM/catalog actions (`rpg gm`,
`rpg session`, `rpg handoff`, `rpg log edit|move`, `rpg undo`, `rpg catalog
init|draft --accept|add|adjust --accept`, `rpg sim suggest|build --accept`,
`rpg statblock scale|roles|templates|lineages|homebrew --write`, and
`rpg spell rolls|adjust --write`), backed up first to `.rpg-backups/cli/` via
`cli/rpg/write.ts`.

With no plugin settings in the vault (a clone: the plugin's folder is not in
git), a top folder holding `config/index.ts` is taken as the system of its own
notes.

## Command Groups

| Command                                                                                         | What it gives                                                                                                                                                                                                                                                                                                                                                                                                            |
| ----------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `rpg character <note>`                                                                          | The sheet, calculated: level, PB, AC, HP, initiative, speed; abilities with modifiers and saves (proficiency from the resolved traits); every skill; traits; spellcasting (slots, cantrips, prepared spells and rituals per caster); actions (weapons as the Rolls block derives them, plus basic actions); features by source (class, lineage, heritage, background, talents, items); choices still to make; inventory. |
| `rpg log <session> [--log N]`                                                                   | A session's active (last) log block folded (`--log 1` picks an earlier one): scenes; the party's HP, AC, conditions and resources spent; foes in play with HP and state; the last fight; the journey; the clock; and the last 25 lines. Subcommands: `log blocks`, `log block <id>`, `log edit <id>`, `log move <id>`, `log explain <id>`, `log time`.                                                                   |
| `rpg map <note> [--level N] [--around q,r] [--radius N]`                                        | A hex map at a level, merged with its imports, or a square battle map's grid. Subcommands: `map route` (hex-by-hex road/terrain report), `map render` (HTML/SVG/PNG), and `map vtt mount\|unmount\|split\|artifact` (alias `rpg vtt`).                                                                                                                                                                                   |
| `rpg consult <words> [--in folder]`, `rpg shelf [<session>]`                                    | Passage search by heading across the vault's books, and a folder-by-folder map of what the vault holds (aliases `rpg gm consult`, `rpg gm shelf`).                                                                                                                                                                                                                                                                       |
| `rpg lookup <note> [--full]`, `rpg search <words>`                                              | A note's frontmatter, its `rpg` blocks as data (statblocks, items, features, spells) and its prose; or notes whose paths hold all the words.                                                                                                                                                                                                                                                                             |
| `rpg undo <note> [--list] [--to N]`                                                             | Restores a note from `.rpg-backups/cli/` (running again redoes).                                                                                                                                                                                                                                                                                                                                                         |
| `rpg statblock <cmd>` (aliases `stat`, `monster`)                                               | Statblock toolkit (`show`, `scale`, `balance`, `roles`, `equivalents`, `homebrew`, `templates`, `lineages`): see below and `docs/statblock-adaptation-and-scaling.md`.                                                                                                                                                                                                                                                   |
| `rpg spell <cmd>` (alias `spells`)                                                              | Spell toolkit (`show`, `rolls`, `adjust`): derive structured `roll:` blocks from prose or run occurrence-precise dice, upcast-ladder, and 5e→ToV terminology adjustments.                                                                                                                                                                                                                                                |
| `rpg sim <cmd>`                                                                                 | Monte Carlo encounter simulator (`plan`, `run`, `suggest`, `build`, `calibrate`): see below and `docs/encounter-catalog.md`.                                                                                                                                                                                                                                                                                             |
| `rpg catalog <action>`                                                                          | Per-party encounter catalog (`init`, `draft`, `add`, `confirm`, `remove`, `tag`, `use`, `prepare`, `adjust`, `session`, `check`, `suggest`, `list`): `docs/encounter-catalog.md`.                                                                                                                                                                                                                                        |
| `rpg gm <cmd>`, `rpg session <cmd>`, `rpg handoff <cmd>` (alias `table`)                        | LLM Game Master runtime, saved lines of play, and Obsidian GM-link turn handoff (`docs/game-master.md`, `docs/gm-link.md`).                                                                                                                                                                                                                                                                                              |

## Statblocks & Spells: `rpg statblock` and `rpg spell`

| Command                                                                                                                | What it gives                                                                                                                                                                                                                                                                                                                          |
| ---------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `rpg statblock scale "<note>" --cr <C\|+N\|-N> [--name "<n>" --write] [--brief]`                                       | Scales any statblock up or down preserving its Niche Archetype: PB, proficient saves, passives, Multiattack swings, spell circle caps, attack bonus, save DC, idiomatic damage dice, and ToV expected HP. Pass `--monster "<note> at CR <C>"` (`@cr=±N`) to `rpg sim run` to fight-test on the fly (`docs/statblock-adaptation-and-scaling.md`). |
| `rpg statblock balance [<note>…] [--source S] [--status S] [--niche K] [--brief] [--write]`                            | Audits statblocks against ToV CR benchmarks, the 8 Niche Archetype baselines, 5e→ToV conversion rules, official cohorts, and bestiary redundancy (`docs/statblock-adaptation-and-scaling.md`).                                                                                                                                         |
| `rpg statblock roles [<note>…] [--write]`, `rpg statblock equivalents "<note>" [--role R] [--steps N]`                 | Monster roles (`controller`, `leader`, `soldier`, `striker` and subroles), written or guessed; equivalents by role near a CR.                                                                                                                                                                                                          |
| `rpg statblock homebrew "<base>" --name "<n>" [--role R] [--template T] [--cr C] [--write]`                            | A new creature: reflavoured, a role template, a creature template (`rpg statblock templates` lists them; `rpg statblock lineages` builds the lineage ones), or a new CR.                                                                                                                                                               |
| `rpg spell rolls [<note-or-folder>…] [--write]`                                                                        | Derives a `roll:` block for each spell note that has none from its prose — shared by character sheets, session-log cards, and the simulator.                                                                                                                                                                                           |
| `rpg spell adjust <note-or-folder>… [--dice <from>=<to>[:occ]]… [--upcast-step 1\|2\|3] [--fix-terms] [--write]`       | Mechanical spell edits: occurrence-precise damage dice swaps, flatter upcast ladders (prose and YAML together), and 5e→ToV terminology sweeps.                                                                                                                                                                                         |

## The encounter simulator: `rpg sim` and `rpg catalog`

A seeded Monte Carlo of party vs monsters, so an LLM or GM can measure an
encounter instead of eyeballing CR: `run` fights the groups you name,
`suggest` sweeps the bestiary, `plan` and `rpg catalog` keep the measured ones
per party (`docs/encounter-catalog.md`). Every command prints Markdown by
default (`--json` for JSON, `--brief` for compact single-screen summaries, and
`rpg sim --help` / `rpg catalog --help` for every flag).

| Command                                                                                                                         | What it gives                                                                                                                                                                                                                                                                                                                                                                               |
| ------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `rpg sim plan [<theme words>] [--tag t]… [--habitat H] [--limit N]`                                                             | The one call at the table: the catalog's current `fit` entries first, a `suggest` sweep to fill three options, `notes` on what to do next. Writes nothing.                                                                                                                                                                                                                                  |
| `rpg sim run --monster "<note>[:<n>]"… [--pc <note>]…`                                                                          | The fight, fought: win/TPK/stalemate rates, rounds and HP per trial, KO and death rates, the ToV difficulty label, and a `fidelity` list of what was modelled or skipped. A map with `--map <note>`; the day so far with `--resources <share>`; an ambush with `--surprise party\|monsters`; space, lairs and weather with `--distance`, `--lair`, `--terrain`, `--cover`, `--high-ground`. |
| `rpg sim suggest [<theme words>] [--rank outcome\|cr] [--tiers same\|lower\|all] [--base "<note>[:<n>]"]… [--fit s]… [--brief]` | The bestiary swept by outcome: each candidate's fit (`fit`, `too-easy`, `too-hard`) and `avgHpLost`, best first. Theme words match a monster's name, type, family and source book; `--accept` / `--write [--pick N]` keeps one in the catalog as a draft.                                                                                                                                   |
| `rpg sim build [<theme words>] [--model single\|double\|boss\|matched\|horde]… [--accept [--pick N]]`                           | New encounters from the Monster Vault's models, filled by role and simulated.                                                                                                                                                                                                                                                                                                               |
| `rpg sim calibrate [<session note or folder>…]`                                                                                 | The simulator against real play: each logged fight (`[COMBAT]`…`[/COMBAT]`, its `[F:…]` foes) placed among the simulated ones. Read-only.                                                                                                                                                                                                                                                   |
| `rpg catalog <action>`                                                                                                          | The per-party encounter catalog (`init`, `draft`, `add`, `confirm`, `remove`, `tag`, `use`, `prepare`, `adjust`, `session`, `check`, `suggest`, `list`): `docs/encounter-catalog.md`.                                                                                                                                                                                                       |

## Playing with an LLM

Give the LLM the commands and let it ask: `rpg log "<session>"` to see where
play stands, `rpg character "<PC>"` before a check, `rpg map "<map>" --level
2 --around q,r` to know the terrain around the party, `rpg lookup "<monster>"`
for a statblock. Hex coordinates are axial (q east, r south-east), the same
the log's `[Pos:]` and `[Mv:]` tags use.

## How it works

`cli/rpg/` holds the sources: `vault.ts` (the vault and metadata cache over
the file system, with Obsidian's link resolution), `obsidian-node.ts` (the
`obsidian` module for Node: the plugin's test shim plus real file classes),
`app.ts` (settings from `data.json`, the system registry), and one module per
command. `npm run build:cli` bundles them with the plugin's `lib/` code.

Not yet: battle map captions (what's on each square — walls, cover — for an
LLM to read), the `@[[File]].fn()` rule calls, and the bookkeeping baseline
the log block keeps in its state file.
