# TypeScript System Definitions

`obsidian-rpg-ui` separates **plugin infrastructure** (Markdown post-processing, state persistence, Lonelog parsing, maps, tables, PDF import, CLI execution) from **game-system mechanics** (ability scores, proficiency formulas, character-sheet layout, entity blocks, compendium lookups, and custom `@[[…]]` views).

A game system lives right inside your vault as a TypeScript folder—such as `tales-of-the-valiant/config/`—bundled on the fly in Obsidian (desktop and mobile) via `esbuild-wasm` and cached in `.system-bundle-cache/` keyed by plugin version. When no custom system is mapped for a folder, the plugin falls back to its built-in D&D 5e baseline (`lib/systems/dnd5e.ts`).

## Folder Mapping & IDE Setup

1. Create a folder in your vault with an `index.ts` entry point (for example `my-system/config/index.ts`).
2. In **Settings › Dnd UI Toolkit › Systems & links › Systems**, map your campaign/compendium folder paths to `my-system/config`.
3. Add a `tsconfig.json` at your vault root so your editor resolves `"rpg-ui-toolkit"` types (`api.d.ts`):

```json
{
  "compilerOptions": {
    "jsx": "react",
    "paths": {
      "rpg-ui-toolkit": [".obsidian/plugins/obsidian-rpg-ui/api.d.ts"]
    }
  }
}
```

Whenever any Markdown note inside a mapped system folder changes, the plugin invalidates that system's bundle and re-renders open character sheets automatically. You can also force a rebuild anytime with the command **Reload systems & re-render active views**.

---

## Defining a System (`CreateSystem`)

`index.ts` exports `system = CreateSystem(...)` and optionally `export { ruleViews }`:

```ts
import { CreateSystem, CreateEntity } from "rpg-ui-toolkit";
import attributes from "./attributes";
import character from "./entities/character";
import item from "./entities/item";
import stat from "./entities/stat";
export { ruleViews } from "./rule-views";

export const system = CreateSystem(async ({ wiki }) => ({
  name: "Tales of the Valiant",
  attributes,
  skills: await wiki.folder("glossary/skills"),
  conditions: await wiki.folder("glossary/conditions"),

  entities: {
    character,
    item,
    stat,
    class: CreateEntity(() => ({
      frontmatter: [{ name: "hit_die", type: "string", default: "d8" }],
    })),
    subclass: CreateEntity(() => ({
      frontmatter: [{ name: "parent_class", type: "string", default: "" }],
    })),
    lineage: CreateEntity(() => ({
      frontmatter: [
        { name: "size", type: "string", default: "medium" },
        { name: "speed", type: "number", default: 30 },
      ],
    })),
    heritage: CreateEntity(() => ({ frontmatter: [] })),
    background: CreateEntity(() => ({ frontmatter: [] })),
  },

  features: {
    categories: [
      { id: "action", label: "Action", icon: "⚔️" },
      { id: "bonus_action", label: "Bonus Action", icon: "⚡" },
      { id: "reaction", label: "Reaction", icon: "🛡️" },
      { id: "free_action", label: "Free Action", icon: "✨" },
      { id: "passive", label: "Passive", icon: "📋" },
      { id: "resource", label: "Resource" },
    ],
    providers: ["class", "subclass", "lineage", "heritage", "background"],
    collectors: ["character", "monster"],
  },

  spellcasting: {
    circles: [
      { id: "cantrip", label: "Cantrip", icon: "0" },
      { id: "1", label: "1st Level", icon: "1" },
      // … up to 9th circle
    ],
    lists: [
      { id: "cleric", label: "Cleric Spells" },
      { id: "druid", label: "Druid Spells" },
      { id: "wizard", label: "Wizard Spells" },
    ],
    providers: ["class", "subclass"],
    collectors: ["character", "monster"],
    casters: {
      full: { name: "Full Caster", levelConversion: (l) => l },
      half: { name: "Half Caster", levelConversion: (l) => Math.floor(l / 2) },
      third: { name: "Third Caster", levelConversion: (l) => Math.floor(l / 3) },
    },
  },
}));
```

### The `wiki` Vault Reader

Inside `CreateSystem` and `CreateEntity`, `wiki.file(path)` and `wiki.folder(path)` read Markdown notes from the system's vault tree and return rich descriptors with frontmatter keys promoted to top-level properties alongside `$path`, `$name`, `$contents`, `$tags`, and `$aliases`.

---

## Defining Entities, Expressions & Blocks (`CreateEntity`)

Each entity (`character`, `item`, `stat`, `feature`) defines:

- **`lookup` / `lookups`**: Pre-indexed compendium maps built from `wiki.folder(...)` (classes, subclasses, lineages, talents, spells, weapons, armor, magic items, containers).
- **`expressions`**: Pure derived calculations shared across blocks, the session log, and the `rpg` CLI—such as `CharacterLevel`, `ProficiencyBonus`, `ArmorClass`, `HitPoints`, `Modifier(name)`, `SpellSlots(caster)`, and `SessionActions`.
- **`blocks`**: React components (`CreateComponent`) dispatched whenever a note renders `rpg <entity>.<block>` (for example `rpg character.header`, `rpg item.magic`, `rpg stat.monster`).

### Component Props & Live YAML Patching

Every entity block component receives:

| Prop | What It Provides |
| --- | --- |
| `self` | Parsed YAML of this fence, plus setter helpers that rewrite keys back into the note via `patchYamlBlock` and refresh sibling blocks. |
| `blocks` | Parsed YAML of all sibling `rpg <entity>.*` blocks in the same note (so `character.rolls` reads `character.inventory` and `character.stats`). |
| `system` | System attributes, skills, conditions, and traits. |
| `sourcePath`, `app`, `trigger` | Host note path, Obsidian `App` handle, and per-note entity event bus. |
| Lookups & `expressions` | Bound compendium indexes and computed entity expressions. |

### `SessionActions`: Bridging Sheets to the Session Log

When an entity defines a `SessionActions` expression (`character` and `stat`), [`rpg log`](../session-log.md) calls it automatically for every party member and combat foe—turning equipped weapons, loadouts, weapon options, prepared spells, tools, class tactics, toggles, and passives into interactive cards in the log's hotbar without duplicating rules.

---

## Custom `@[[…]]` Views (`ruleViews`)

Exporting `ruleViews` from `config/index.ts` registers custom inline rendering functions (`h1`–`h6`, `bare`, `float`, `callout`, `spread`, `commentary`, `row`, `tab`, `banner`, `stat`, `spell`, `magic`, `danger`, or your own views) for [`@[[File]].view(args)`](../components/rules-and-references.md).

`"rpg-ui-toolkit"` exports ready-made UI primitives and domain helpers—including `Markdown`, `RuleSide`, `StatblockMonster`, `StatblockVehicle`, `StatblockGroup`, `ItemMagicCard`, `SpellCard`, `resolveStatFeatures`, `getRuleValue`, and `resolveVaultImage`—so system definitions stay concise.

## Read-Only Markdown System Blocks

For inspecting or prototyping standalone system specs in prose, the plugin also renders `rpg system`, `rpg system.attributes`, `rpg system.skills`, `rpg system.expressions`, and `rpg system.conditions` as read-only reference cards (`lib/views/SystemViews.tsx`).
