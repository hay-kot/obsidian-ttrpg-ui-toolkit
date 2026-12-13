# Simulators & DevTools

When developing custom systems, testing UI components on mobile viewports, or debugging CSS and block rendering, the repository includes standalone browser simulators, an Obsidian DevTools CLI (`rpg-dev`), and a headless Electron screenshot/benchmark runner.

## Browser HTML Simulators (`simulators/`)

Each simulator bundles a slice of the plugin's real TypeScript and `styles.css`—plus selected Markdown notes from your vault—into a **single self-contained HTML file** with the `obsidian` module stubbed in memory. You can open it in any desktop or phone browser without running Obsidian.

```sh
pnpm run build                                              # build styles.css first
RPG_VAULT_ROOT=/path/to/vault pnpm run sim:build            # builds simulators/dist/<id>.html
RPG_VAULT_ROOT=/path/to/vault pnpm run sim:build lonelog-log
pnpm run sim:check                                          # smoke-check all simulators in headless Chromium
pnpm run sim:new my-piece "My Piece"                        # scaffold a new simulator
```

Included simulators:
- **`lonelog-log`** — Interactive `rpg log`, GM/PC cards, roll editing, and Save cycle.
- **`rpg-table`** — Live editor and renderer for `rpg table.*` blocks against vault tables.
- **`tome-generators`** — Multi-step table and generator cards.

Set `"system": true` in a simulator's `simulator.json` to bundle your vault's TypeScript system so full character sheets and PC cards run inside the standalone HTML page. Set `THEME_DIR=/path/to/theme` to include your Obsidian theme's `theme.css`.

---

## Obsidian DevTools CLI (`rpg-dev`)

`cli/rpg-dev.mjs` wraps a live running Obsidian instance (with your vault open) to inspect rendered output and catch regressions:

```sh
node cli/rpg-dev.mjs compile-html -i ../testing-vault/Sandbox/Tests/03-TEST-SKILLS.md
node cli/rpg-dev.mjs capture-logs -i <path>
node cli/rpg-dev.mjs css-report -i <path>       # snapshots computed CSS per .selectors companion file
node cli/rpg-dev.mjs dom-snapshot -i <path>     # structural DOM tree as YAML
node cli/rpg-dev.mjs perf-timing -i <path>      # post-processor render timing
node cli/rpg-dev.mjs state-inspect -i <path>    # dump KV store + frontmatter state
```

All commands unfold collapsed sections automatically before capture and write artifacts to `tmp/rpg-dev/`.

---

## Storybook & Headless Obsidian Screenshots

- **Storybook:** `pnpm run storybook` launches Storybook (`stories/`) over `portless` for isolated component work.
- **Headless Obsidian screenshots:** `node scripts/cloud-obsidian.mjs start | screenshot "<note path>" out.png ["heading"] | stop` runs real Obsidian headlessly over Playwright/CDP (supporting `MOBILE=1 VIEWPORT=390x844`, `THEME_DIR`, and `PLUGIN_SETTINGS_B64` copied from **Settings › General › Share settings**).
- **Open-note benchmarks:** `node scripts/perf-log-bench.mjs "<note path>" [runs] [--profile out.cpuprofile]` measures time-to-first-content, time-to-settled, long tasks, and scroll frame times.
