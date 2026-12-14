# Legacy Block History & Migration

`obsidian-rpg-ui` began as a fork of `hay-kot/obsidian-dnd-ui-toolkit` and evolved through three generations of code blocks into a multi-system TTRPG environment.

## What Changed

### 1. Unified `rpg <type>` Code Fence Namespace

All plugin blocks now live under a single `rpg` code-block language with a meta type (including 4+ backtick fences when nesting blocks inside `rpg rule.tab` or `rpg feature.gm`):

````md
```rpg spell
circle: 1
school: Evocation
casting: 1 action
range: 60 feet
components: V, S
duration: Instantaneous
```
````

Only ```` ```initiative ```` is still registered as a bare non-`rpg` legacy fence alias (`LEGACY_MAPPINGS` in `lib/plugin/view-registry.ts`); prefer ```` ```rpg initiative ```` in new notes.

### 2. Removal of First-Generation Standalone Sheet Widgets

Earlier versions of the toolkit used standalone hardcoded 5e YAML blocks (`ability` / `rpg attributes`, `rpg skills`, `rpg stats`, `rpg badges`, `rpg healthpoints`, `rpg consumable`, `rpg events` / `event-btns`, and `sections:`-based `rpg inventory`).

Those standalone widget views were retired in favor of **TypeScript system entity blocks** (`rpg character.*`, `rpg item.*`, `rpg stat.*`, `rpg feature.*`), which compute modifiers, saves, AC, skills, proficiencies, spell slots, and action cards directly from your vault's compendium notes rather than duplicating numbers across disconnected YAML blocks.

| Retired Block | Current Replacement |
| --- | --- |
| `ability` / `rpg attributes` | `rpg character.stats` (or `rpg character.sheet`) — see [Character Sheet Overview](./character-sheet/overview.md) |
| `skills` / `rpg skills` | `rpg character.skills` (proficiencies & expertise flow automatically from class, background, lineage, and talent choices) |
| `stats` / `rpg badges` | `rpg character.health`, `rpg character.senses`, and `rpg character.rolls` |
| `healthpoints` / `rpg healthpoints` | `rpg character.health` (or `rpg character.sheet`) with persistent HP, temp HP, hit dice, death saves, conditions, and exhaustion |
| `consumable` / `rpg consumable` | `resources:` / `uses:` on `rpg feature.details` (tracked in `character.features` `spent:` and in `rpg log` via `[PC/Resource-1]`) |
| `event-btns` / `rpg events` | Rest and downtime cards in the [Session Log](./session-log.md) Party drawer, plus sheet bookkeeping write-back |
| `spell-components` | `rpg spell` (standalone spell card) and `rpg character.spells` (caster cantrips, prepared spells, slots, and rituals) |
| `rpg inventory` (`sections:` shape) | `rpg character.inventory` (compendium-linked `items:`, `loadouts:`, nested container `contents:`, and `currency:`) or standalone `rpg inventory` (`items:` list) |

### 3. Markdown System Blocks → TypeScript System Folders

Markdown-based system definitions (`rpg system`, `system.attributes`, `system.skills`, `system.expressions`, `system.conditions`) remain readable as read-only display blocks, while active game systems are authored as TypeScript modules (`<system>/config/index.ts`) bundled on load via `esbuild-wasm`. See [TypeScript System Definitions](./concepts/system-architecture.md).
