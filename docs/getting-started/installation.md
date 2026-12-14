# Installation & Setup

Install `obsidian-rpg-ui` in your vault via BRAT or from a local build, then point the plugin at a system definition folder if you use custom character sheets and compendium entities.

## Install with BRAT (Recommended)

The plugin is distributed directly from GitHub releases (`main.js`, `manifest.json`, `styles.css`).

1. Open **Settings › Community plugins**, browse for **Obsidian42 - BRAT**, install it, and enable it.
2. Open **Settings › BRAT** and click **Add Beta plugin**.
3. Enter the repository: `ddspog/obsidian-rpg-ui`.
4. Click **Add Plugin**, then enable **Dnd UI Toolkit** under **Settings › Community plugins**.

> **Plugin ID note:** For backward compatibility with existing vaults and `.dnd-ui-toolkit-state.json` files, `manifest.json` retains `id: "dnd-ui-toolkit"` and `name: "Dnd UI Toolkit"` in Obsidian's Community Plugins list.

To update later, run **BRAT: Check for updates to all beta plugins and update** from the Command Palette.

## Install or Build from Source

For plugin development, custom system work, or running the headless `rpg` CLI:

```sh
git clone https://github.com/ddspog/obsidian-rpg-ui.git
cd obsidian-rpg-ui
pnpm install
pnpm run build
```

Copy `main.js`, `manifest.json`, `styles.css`, and `esbuild.wasm` into `<vault>/.obsidian/plugins/obsidian-rpg-ui/` (or `.obsidian/plugins/dnd-ui-toolkit/`), or set `PLUGIN_DIR` and use `task build`.

 Note: `esbuild.wasm` lets the plugin bundle TypeScript system definitions (`<system>/config/index.ts`) inside Obsidian on both desktop and mobile.

## Connect a System Folder

Built-in blocks—such as `rpg log`, `rpg table.*`, `rpg list.*`, `rpg rule.*`, `rpg map`, `rpg hexflower`, `rpg spell`, `rpg draft`, `rpg feature.gm`, and `rpg initiative`—work immediately in any vault without configuration.

Entity blocks (`rpg character.*`, `rpg stat.*`, `rpg item.*`, `rpg feature.*`) and custom `@[[…]]` views (`ruleViews`) come from a **TypeScript system folder** in your vault (for example, `tales-of-the-valiant/config`):

1. Open **Settings › Dnd UI Toolkit › Systems & links**.
2. Under **Systems**, add a mapping:
   - **Folder paths**: the vault folder(s) holding your campaign and compendium notes (for example `tales-of-the-valiant`, or empty `""` for the whole vault).
   - **System folder**: the folder containing `index.ts` (for example `tales-of-the-valiant/config`).
   - **Official sources** *(optional)*: source patterns with `%` wildcards (for example `From **Tales of the Valiant** "%" by **Kobold Press**.`) so list blocks and `.highlight()` calls automatically badge third-party or homebrew entries.

For TypeScript autocompletion when editing a system in VS Code or another editor, add a `tsconfig.json` at your vault root pointing `rpg-ui-toolkit` at the plugin's `api.d.ts`:

```json
{
  "compilerOptions": {
    "paths": {
      "rpg-ui-toolkit": [".obsidian/plugins/obsidian-rpg-ui/api.d.ts"]
    }
  }
}
```

## Optional Setup

- **Companion theme:** The plugin works with any light or dark Obsidian theme and pairs closely with `ddspog/obsidian-ribbons-theme`.
- **Image Studio & AI endpoints:** Configure Gemini or Ollama (image generation) and an Anthropic-compatible endpoint (prompt drafting, **Improve the wording**, PDF tab icons, generated CSS frames) in **Settings › Image studio**. All AI features are optional and off until configured.
- **Headless `rpg` CLI:** Run `pnpm run build:cli` in the plugin folder to build `cli/dist/rpg.cjs` for terminal queries, `rpg sim` encounter simulation, and `rpg gm` sessions. See [`rpg` CLI Reference](../rpg-cli.md).
- **GM link:** Off by default (`Settings › General › GM link`). Turn it on only when relaying session turns over GitHub with a remote GM. See [The GM Link](../gm-link.md).
