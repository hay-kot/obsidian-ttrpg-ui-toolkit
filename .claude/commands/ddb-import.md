---
description: Extract a D&D Beyond book into the vault as a compendium book with scripts/ddb-import.mjs using Playwright, cache its chapters and WebP artwork locally, and review any items needing judgement.
---

# Importing a D&D Beyond book

`scripts/ddb-import.mjs` crawls a D&D Beyond source book (`https://www.dndbeyond.com/sources/dnd/<slug>` or `<slug>`) with Playwright, caches raw HTML and full-resolution artwork in `~/.cache/rpg-ddb/`, and feeds the chapters through the same emitter, entity recogniser, worldbuilding filer, and review pipeline as `scripts/pdf-import.mjs`. `node scripts/ddb-import.mjs help` is the reference.

Arguments: $ARGUMENTS

## 1. Authenticate (owned books)

On macOS, when Dia (`/Applications/Dia.app`) is installed, `ddb-import.mjs` automatically syncs Dia's `Cookies` (read-only) into an isolated `~/.cache/rpg-ddb/dia-profile` and launches Dia with macOS Keychain cookie decryption. Check your session status or sign in once:

```bash
node scripts/ddb-import.mjs status
node scripts/ddb-import.mjs login tbomt
```

(You can also sign in inside your regular Dia browser on `dndbeyond.com` — the next `ddb-import.mjs` run picks up the updated `Cookies` automatically — or pass `--browser chrome` / `--cdp http://localhost:9222`.)

## 2. Inspect the Table of Contents

```bash
node scripts/ddb-import.mjs toc tbomt [--json]
```

## 3. Run the import

```bash
node scripts/ddb-import.mjs import tbomt ../testing-vault --json \
  --system tales-of-the-valiant --shelf rules \
  --game "D&D 5e" --publisher "Wizards of the Coast" --marker ᴰ \
  --banners "banners/D&D 5e" \
  --pictures "pictures/Compendium/D&D 5e/The Book of Many Things"
```

- `--chapters 2,3,sage` imports only matching chapters (by number or slug).
- `--dry-run` checks everything and writes nothing.
- Re-runs reuse `~/.cache/rpg-ddb/books/<slug>` offline (`--offline` enforces no network; `--refresh` re-fetches).
- D&D Beyond tooltips (`spell-tooltip`, `monster-tooltip`, `magic-item-tooltip`, `condition-tooltip`, `action-tooltip`, `skill-tooltip`) and intra-book chapter/section links convert automatically to `[[wikilinks]]` (`--links vault|all|none`).

## 4. Read the review

```bash
node scripts/ddb-import.mjs review ../testing-vault/.ddb-import/the-book-of-many-things.json --severity fix --json
```
