# Character Note Frontmatter

On a modern character sheet (`rpg character.*`), level, classes, ability scores, and proficiencies live inside the `rpg character.header` (or `rpg character.sheet`) YAML block and resolve automatically through your system's compendium. Frontmatter on the character note holds note-level identity, battle-map tokens, and vault metadata.

## Character Note Properties

```yaml
---
token: 🌿
token_image: "![[Kowyn token 1.webp]]"
source: From **Tales of the Valiant** "Player's Guide" by **Kobold Press**.
banner: "![[pointy-woods-camp.webp]]"
banner-height: 220
---
```

| Property | Type | Purpose |
| --- | --- | --- |
| `token` | String | Fallback emoji or short initials shown on battle maps and hex maps when `token_image` is absent. |
| `token_image` | Wikilink / Path | Circular token portrait rendered on square battle maps (`rpg map`) and in the session log's combat pane. Right-clicking a token on any battle map can generate, upload, or pick this image automatically. |
| `source` | String | Attribution line rendered at the foot of the note when `source` is listed in **Settings › General › Page footer fields** (and used by `officialSources` homebrew badging). |
| `banner` | Wikilink / URL | Optional behind-title page banner image (field name configurable via `bannerField`, default `banner`). Note that `rpg character.header` also has its own `banner:` color/image for the sheet's status slab. |
| `bannerHeight` / `banner-height` | Number | Per-note override (in pixels) for the page banner height. |
| `cssclasses` | Array | Including `rpg-ui` enables `subtitle` rendering directly under Obsidian's inline note title. |
| `subtitle` | String | Subtitle displayed below the note's inline title when `cssclasses` contains `rpg-ui`. |

## Session Note Properties (Referencing Characters)

When you start a session note with `rpg log`, link your party's character notes in the session note's frontmatter:

```yaml
---
pcs:
  - "[[Jacqui Ilitul]]"
  - "[[Kowyn]]"
  - "[[Lilith]]"
  - "[[Talon Pallton]]"
gm: "[[00. GM Screen]]"
---
```

See [Session Log (`rpg log`)](../session-log.md) and [The GM Link](../gm-link.md) for all session-note properties (`gm-mode`, `gm-autonomy`, `gm-ask-first`, `gm-profile`, `session-files`).
