# Tables, Lists & Figures

Built-in layout and random-generation blocks turn Markdown tables, YAML reference lists, and Mermaid diagrams into interactive book-grade components without requiring a custom TypeScript system.

## Rollable & Extended Tables (`rpg table.<name>`)

`rpg table.<name>` upgrades a standard Markdown pipe table with in-place dice rolling, multi-column independent rolls, Mythic-style oracle thresholds, row and column spans, cell modifiers, and pagination.

![Rollable d100 table and callout sidebox](../images/rollable-table.webp){.dark-only}
![Rollable d100 table and callout sidebox](../images/rollable-table-light.webp){.light-only}

*A `d100` rollable table rendered alongside a `rule.side` callout.*

````md
```rpg table.creator-deity-epithet
@paginate 10 pages
| d8* | Prefix | Epithet |
| --- | --- | --- |
| 1 | The Ashen | Architect |
| 2 | The Silent | Weaver |
| 3 | The Golden | Shepherd |
| 4 | The Hollow | Watcher |
| 5 | The Unbound | Flame |
| 6 | The Sunken | Crown |
| 7 | The First | Judge |
| 8 | The Everlasting | Voice |
|= {{ roll each : prefix, epithet join=' ' }} =|
```
````

### Directives (Above the Header)

Place directives one per line before the first `|` header row:

| Directive | Effect |
| --- | --- |
| `@paginate <N> pages` | Splits long tables into pages of `N` rows (`prev-next` and `show-more` modes also supported). |
| `@wide` | Expands the table beyond the prose column width when the pane has room. |
| `@pack` | Packs narrow multi-column lookup tables tightly without wasted horizontal stretch. |
| `@reroll` | If a dice table's numbered rows have gaps, automatically rerolls results that land on a missing number. |

### Roll & Footer Rows (`|= … =|`)

- **Single-row roll:** Mark the die/range column header with `*` (for example `| d20* |` or `| d100* |`, matching ranges like `1–5` or `01–15`) and end the table with:
  ```
  |= {{ roll }} =|
  ```
- **Independent column rolls:** Roll each named column independently and combine the results:
  ```
  |= {{ roll each }} =|
  |= {{ roll each : prefix, epithet join=' ' }} =|
  ```
- **Oracle table:** Evaluate a `d100` roll against threshold cells (such as Mythic's Fate Chart cells holding exceptional/yes/no bands):
  ```
  |= {{ oracle dice=d100 }} =|
  ```
- **Captions:** Add `[Table 2-3: Epithets #css/class @title]` below the rows for a styled table caption.

### Spans & Cell Modifiers

- **Column spans (`||`):** An empty cell (`| Spanning Two || Next |`) extends the previous cell's `colspan` by one for each extra pipe. Multi-row headers above the `|---|---|` separator render as grouped `<thead>` rows.
- **Vertical row merges:** `^`, `^^`, `^v`, and `^-` merge cells vertically across adjacent rows.
- **Indentation:** A leading `>` in a cell indents sub-rows cleanly (such as equipment sub-categories).
- **Cell modifiers:** Append or prepend `@compact`, `@header`, `@middle`, `@middle-col`, `@middle-row`, `@middle-cross`, or `@highlight-col` / `@highlight-row` / `@highlight-cross` to control alignment and cross-hair emphasis.

### Referencing Tables Elsewhere

- Import a table into another note: `` `@[[Note]].table(creator-deity-epithet)` ``
- Roll a table from a GM card (`rpg feature.gm`): `table: { source: "@[[Note]].table(creator-deity-epithet)" }`
- Look up a progression cell inside a template (`::: v-pre`): <code v-pre>{{ table "Cleric:progression" row=LV col="cantrips" step=true }}</code>

---

## Newspaper Reference Lists (`rpg list.<name>`)

`rpg list.<name>` renders dense, multi-column reference indexes (such as spell lists by circle, creatures by Challenge Rating, or creatures by tag). Consecutive `rpg list.*` blocks merge automatically into a cohesive paginated flow.

![Arcane spell list rendered with paginated rpg list columns](../images/compendium-spell-list.webp){.dark-only}
![Arcane spell list rendered with paginated rpg list columns](../images/compendium-spell-list-light.webp){.light-only}

*Consecutive `rpg list.*` blocks merged into a paginated multi-column spell index by circle.*

````md
```rpg list.cantrips
name: ["0 Circle", "Cantrips"]
columns: auto
paginate: auto
entries:
  - call: "@[[worldbuilding/spells/cantrips/]].filter(source like /Arcane/).highlight().block(0)"
    format: "[[${$path}|${$name}]] _(${school})_"
```
````

| Property | Values | Description |
| --- | --- | --- |
| `name` | String or `[Left, Right]` | Section header bar (single title or two-sided banner such as `["CR 1/2", "100 XP"]`). |
| `subtitle` | String | Optional secondary label under the header. |
| `columns` | `1` · `2` · `3` · `auto` | Newspaper column count, collapsing to 1 column on narrow/phone viewports. |
| `paginate` | `true` · `auto` · `N` | Paginates large multi-list appendices cleanly. |
| `entries` | Array | Plain strings, `{ text }`, `{ items: [A, B] }` multi-cell rows, or `{ call: "@[[folder/]]…", format: "…" }` dynamic queries interpolating `${$name}`, `${$path}`, and block/frontmatter fields. Uses `officialSources` from settings to mark homebrew items. |

---

## Floatable Mermaid Figures (`rpg figure.mermaid`)

Obsidian strips trailing info-string tokens on standard ```` ```mermaid ```` fences, making it impossible to float a flowchart beside prose with a caption. `rpg figure.mermaid` wraps Obsidian's native Mermaid renderer in a configurable `<figure>`:

````md
```rpg figure.mermaid
align: right
width: 280px
caption: Scene Check flow against Chaos Factor
---
flowchart TD
  A["Roll d10 vs CF"] --> B{"> CF?"}
  B -- Yes --> C["Expected Scene"]
  B -- "No, odd" --> D["Altered Scene"]
  B -- "No, even" --> E["Interrupt Scene"]
```
````

- **`align`**: `right` (floats right of prose), `left` (floats left), `center`, or `full`. Collapses to full-width automatically on mobile screens.
- **`width`**: CSS width (for example `280px` or `45%`).
- **`caption`**: Optional `<figcaption>` rendered beneath the SVG.

![Floated rpg figure.mermaid diagram beside prose](../images/gm-feature-and-table.webp){.dark-only}
![Floated rpg figure.mermaid diagram beside prose](../images/gm-feature-and-table-light.webp){.light-only}

*A right-aligned `rpg figure.mermaid` flowchart floating beside prose under `Generating Random Events`.*

---

## Inline Note Projections (`rpg show`)

`rpg show` renders quick inline `cards`, `table`, or headed `entries` views from a `data` source and a list of `properties` (plus optional heading `level` for `entries`). For full vault queries with filtering, sorting, and infinite-scroll full-note rendering, see [Compilation (Obsidian Bases)](./compilation.md).
