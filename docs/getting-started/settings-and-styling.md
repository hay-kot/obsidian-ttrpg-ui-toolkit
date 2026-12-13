# Settings & Vault Styling

Beyond `rpg` code blocks, the plugin provides vault-wide reading and editing enhancements—styled wikilinks by folder, automatic page banners and citation footers, margin creativity prompts, single-block title hiding, and shareable settings—managed across five tabs in **Settings › Dnd UI Toolkit**.

## Obsidian Commands

Open the Command Palette (`Cmd/Ctrl + P`) to run:

| Command | What It Does |
| --- | --- |
| **Open image studio** | Opens the [Image Studio](../image-studio.md) modal pre-targeted at the active note. |
| **New battle map note** | Detects grid cell size/offset on a picture (or creates a text board) and scaffolds a [Battle Map](../maps/battle-maps.md) note. |
| **Import PDF as compendium book** | Imports a rulebook or table book PDF into chapters, tabs, rollable tables, art, and entities. See [PDF Book Import](../pdf-import.md). |
| **Improve the wording of this session's log** | Rewrites selected prose lines in the active `rpg log` while preserving dice, tags, speakers, and links. See [Improve the Wording](../reword.md). |
| **Reload systems & re-render active views** | Forces an immediate re-bundle of mapped TypeScript system folders and refreshes open Markdown panes. |
| **GM link: set up / how the GM runs the session / hand over / check / take back** | Available when **Use the GM link** is enabled in **Settings › General**. See [The GM Link](../gm-link.md). |
| **Debug: dump rule.side layout info** | Logs computed gutter geometry for `.rpg-rule-side` blocks to the developer console. |

---

## Vault-Wide Reading & Editor Enhancements

### Folder Link Styles (**Systems & links › Folder link styles**)

Color-code and decorate `[[wikilinks]]` automatically based on which vault folder the target note lives in—for example, violet links with a wand icon for `worldbuilding/spells/`, amber for `worldbuilding/items/`, crimson for `worldbuilding/bestiary/`.

- Works identically in **Reading mode** and **Live Preview** (via a CodeMirror 6 editor extension), including popout windows.
- Each rule configures `folderPaths` (longest matching folder prefix wins across all rules), `color`, `background`, `borderStyle` (`none`, `solid`, `dashed`, `dotted`, `underline`), `borderColor`, `iconPrefix`, `bold`, and `italic`.

### Page Banners

Any note carrying a `banner:` frontmatter property (vault wikilink, vault path, or external URL; field name configurable via `bannerField`) renders a full-bleed behind-title banner image at `bannerHeight` pixels (default `200`, overridable per note with `bannerHeight` or `banner-height` in frontmatter).

### Page Footers (**General › Page footer fields**)

Configure frontmatter keys (such as `source` with label `Source:`) to render automatically as a clean citation footer at the bottom of every Reading-view note that carries that property. Page footers are hidden automatically inside `![[transclusions]]` so embedded notes never pollute their host page.

### Margin Prompts (**General › Margin prompts**)

Inspired by printed random-table tomes (*Tome of Adventure Design*) that run columns of spark words down the outer page margin, **Margin prompts** maps a vault folder to a `wordsFile` note (one prompt per line) and renders a quiet strip of inspiration prompts beside notes under that folder.

### Single-Block Note Title Hiding (**Systems & links**)

When **Hide the title of single-block notes** (`hideSingleBlockTitle`, on by default) is enabled, any note whose first element after its `# Heading` is its sole `rpg` block of a self-titled kind (`stat.*`, `item.magic`, `feature.*`) hides the duplicate note heading, inline title, and embed title in Reading view, hover previews, and transclusions. Lore written *after* the block is preserved; introductory text *before* the block keeps the note's title visible.

### Subtitles (`cssclasses: [rpg-ui]`)

Adding `cssclasses: [rpg-ui]` and `subtitle: "…"` to a note's frontmatter renders a styled subtitle directly underneath Obsidian's `.inline-title`.

---

## Settings Tabs Overview

1. **General**
   - **Storage & behaviour:** `State File Path` (`.dnd-ui-toolkit-state.json`) and `Scroll restore window (ms)` (prevents scroll jumps when async React blocks re-render on long sheets).
   - **GM link:** Toggle `Use the GM link`, launch setup, configure session GM preferences, hand over, or check turns.
   - **Share settings:** One-click **Copy settings** (base64 string, omitting API tokens) and **Paste settings** to move configurations across devices or headless cloud Obsidian runs.
   - **Page footer fields** & **Margin prompts**.
2. **Systems & links**
   - **Systems:** Map campaign/vault folders to TypeScript system folders (`<system>/config`) and declare `officialSources` patterns (`%` wildcards) so list blocks and `.highlight()` calls identify homebrew/third-party material.
   - **Statblocks and block notes:** `Guessed monster roles` (`all`, `sure`, `none`) and `Hide the title of single-block notes`.
   - **Folder link styles**.
3. **Appearance**
   - **Theme & Colors:** Select a theme preset, reset styles, or customize all 19 CSS color tokens across Background, Text, Border, and Accent groups.
   - **Card frames:** Configure the frames folder (`Frames`) and per-kind (`spell`, `portrait`, `item`, `creature`, `banner`) plain CSS, AI-generated CSS, or transparent WebP image frames. See [Card Frames](../card-frames.md).
4. **Image studio**
   - Choose `gemini` or `ollama` for image generation, set Gemini/Ollama/Anthropic URLs, API keys, and models, and configure default folders and style prompts for portraits and hotbar icons. See [Image Studio](../image-studio.md).
5. **Maps**
   - **Battle map tokens:** Default vault folder for uploaded/generated circular token art.
   - **Hex map packs & display:** Packs folder, default pack (`basic` / `flat`), grid lines, coordinate mode, label scale, and max viewport height.
   - **Terrain types, Hex pack browser & Custom tiles:** Override travel pace and DCs per terrain type, classify pack folders into terrain types, preview packs, and register custom hex tiles.
