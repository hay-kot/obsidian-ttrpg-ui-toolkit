# State Storage

`obsidian-rpg-ui` stores state in two places, choosing the right home depending on whether the data is **authoritative game content** or **ephemeral UI / device state**:

1. **Directly in your Markdown notes** — Character HP, conditions, choices, spent feature charges, spell lists, loadouts, hex and battle map edits, encounter catalogs, and session logs live inside the note's YAML/Lonelog fences. They sync across devices with your vault and diff cleanly in Git.
2. **In the JSON state file (`.dnd-ui-toolkit-state.json`)** — Ephemeral UI state and session baselines live in a key-value JSON file at the root of your vault (configurable in **Settings › General › State File Path**).

## What Lives in the JSON State File

| Feature | State Key Shape | What Is Remembered |
| --- | --- | --- |
| **Session Log UI & toggles** | `<note>#log1:log-sidebar-open`, `<log>:toggles` | Whether the Log sidebar/drawer is open, and which `toggle: true` character features (such as *Rage*) are currently switched on in that log. |
| **Session Log bookkeeping baseline** | `<note>#log1:sheet-baseline` | Snapshot of party sheets so **Update sheet** computes exact HP, slot, charge, XP, and inventory deltas. (`rpg session pack` / `fork` preserves these entries alongside session notes.) |
| **Hex map fog of war** | Scoped per map note | Explored hexes remembered across sessions so **Fog** starts from what the party has already seen. |
| **Rollable tables** | `<filePath>#<tableName>` | Last rolled result on `rpg table.*` blocks (content-hashed for unnamed tables nested inside tabs). |
| **Standalone `rpg initiative`** | Custom `state_key` | Current round, turn index, combatant HP pools, and per-round consumable checkboxes. |

## Custom `state_key` Uniqueness

Blocks that accept an explicit `state_key` (such as standalone `rpg initiative`, or `rpg log` when overriding its default per-note key) share a global namespace in `.dnd-ui-toolkit-state.json`. Prefix custom keys with the note or encounter name so two blocks don't overwrite each other—unless you intentionally want two views to mirror the same state:

```yaml
state_key: "combe_ambush_initiative"
```
