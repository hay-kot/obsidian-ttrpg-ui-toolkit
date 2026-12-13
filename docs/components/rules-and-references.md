# Rules & `@[[…]]` References

In `obsidian-rpg-ui`, rules, spells, creatures, items, and tables live in canonical single-source-of-truth notes and are composed into chapter pages, glossaries, and character sheets through `rpg rule.*` blocks and `@[[…]]` inline references.

When a referenced note changes, every open view and cached value invalidates and updates automatically.

## The `rpg rule.*` Block Family

| Fence | Role | Behavior on `@[[…]]` Import |
| --- | --- | --- |
| `rpg rule.content` | Canonical rule prose, optionally keyed by `id:` and `name:` | Harvested and rendered by `@[[File]].fn()` calls; indexed globally by `id` for `getRuleValue()`. |
| `rpg rule.side` | Margin sidebar, floating box, callout, commentary, or full-width spread | Rendered in place (or emitted via side views like `.float()` / `.callout()`). |
| `rpg rule.tab` | Interactive tab panel; consecutive `rule.tab` blocks merge into one tab bar | Rendered as tabs; folders of notes can also render as tabs via `.tab()`. |
| `rpg rule.related` | "See also" cross-reference footer on the canonical rule note | **Stripped automatically** when the note is imported via `@[[…]]`. See [Rule: Related](./rule-related.md). |
| `rpg rule.notes` | Author / designer notes on the canonical page | **Stripped automatically** when imported via `@[[…]]`. |

### `rpg rule.content`

Optional YAML metadata sits above `---`; Markdown rule text sits below:

````md
```rpg rule.content
id: summary
name: Grappling
source: From **Tales of the Valiant** "Player's Guide" by **Kobold Press**.
---
Using at least one free hand, you try to seize a target no more than one size larger than you by making an unarmed strike…
```
````

A single note can hold multiple `rpg rule.content` blocks with distinct `id:` keys (`summary`, `escaping`, `moving`), allowing callers to pull either the whole note or a single rule (`@[[Grappling]].h3(escaping)`).

### `rpg rule.side`

`rpg rule.side` renders sidebars, rule callouts, designer commentary, or two-column spreads. Write either pure YAML (`content:`) or a YAML header + `---` + Markdown body:

````md
```rpg rule.side
kind: float
type: rules
direction: right
title: Variant: Climbing Onto a Bigger Creature
icon: mountain
---
If one creature wants to jump onto another creature, treat the larger creature's space as difficult terrain…
```
````

- **`kind`**: `float` (default; glues into the reading gutter when wide enough, collapsing cleanly on mobile), `callout`, `commentary`, `spread`, or `note`.
- **`type`** *(preset)*: `rules`, `note`, `info`, `tip`, `success`, `question`, `warning`, `danger`, `example`, or `quote`.
- **`direction`**: `right` or `left` (for `float`).
- **`title`**, **`subtitle`**, **`icon`**, **`color`**, **`source`**.

### `rpg rule.tab`

Consecutive `rpg rule.tab` fences merge into a single accessible tab bar. When a tab's body itself contains triple-backtick `rpg` blocks, wrap the outer `rule.tab` fence in **four backticks** (` ````rpg rule.tab `):

`````md
````rpg rule.tab
name: Light Armor
icon: shield
color: teal
---
Made from supple and thin materials, light armor favors agile adventurers.

`@[[worldbuilding/items/armor/light/]].row()`
````

````rpg rule.tab
name: Medium Armor
icon: shield-half
---
Medium armor offers more protection than light armor, at the cost of speed or stealth.
````
`````

When a folder of notes is rendered via `@[[chapter/]].shallow().tab()`, each note can also specify `tab-name`, `tab-icon`, `tab-color`, and `tab-order` in its frontmatter.

![Merged rpg rule.tab bar and rule.side callout on the Druid class page](../images/compendium-class-tabs.webp){.dark-only}
![Merged rpg rule.tab bar and rule.side callout on the Druid class page](../images/compendium-class-tabs-light.webp){.light-only}

*Merged `rpg rule.tab` bar (`Basic`, `Main Features`, `High Level`) above class feature rules and an `rpg rule.side` callout.*

---

## Inline Path References (`@[[Note]].path`)

Pull individual data fields out of another note's `rpg` blocks or frontmatter directly into prose (in inline code or bare text):

```md
A longsword costs `@[[Longsword]].item.element.cost` and deals `@[[Longsword]].item.element.weapon.damage`.
```

Path steps support dot keys (`.weapon.damage`), array indices (`[0]`), quoted keys (`["Armor Class"]`), and `.metadata.<field>` for frontmatter. Values re-render live whenever the source note changes.

---

## View Calls (`@[[Target]].view(args)`)

A call expression renders a note, a specific `#Heading` section, a keyed `rule.content` block, an image, or an entire folder through a named view:

```md
`@[[Grappling]].h3()`
`@[[Grappling]].h4(escaping)`
`@[[06. Playing the Game#Downtime Activities]].bare()`
`@[[kobold-ambush-art.webp]].banner(tall, top)`
```

### Built-In & System `ruleViews`

Systems export a `ruleViews` map from `<system>/config/rule-views.tsx` alongside built-in views:

| View | Output |
| --- | --- |
| `.bare([id])` | Renders the rule content directly with no added heading wrapper. |
| `.h1([id])` … `.h6([id])` | Wraps the imported rule in an `<h1>`–`<h6>` using `frontmatter.name` or the note's title. |
| `.p([id])` · `.inline([id])` · `.item([id])` | Paragraph, inline span, or bulleted list-item projection. |
| `.float()` · `.callout()` · `.commentary()` · `.spread()` | Renders the target rule inside a sidebar, callout, commentary box, or spread. |
| `.tab()` | Turns a note or folder of notes into a merged tab bar. |
| `.table(tableId)` | Imports a specific `rpg table.<tableId>` block from the target note. |
| `.row()` | Emits `<tr>` rows that **automatically merge into the preceding Markdown table** via the global table-row merger. |
| `.stat()` | Renders `rpg stat.monster`, `stat.vehicle`, or `stat.category` statblocks. |
| `.spell()` | Renders `rpg spell` cards. |
| `.magic()` | Renders `rpg item.magic` cards. |
| `.danger()` | Renders `rpg feature.danger` hazard/trap cards. |
| `.banner([short\|normal\|tall\|hero], [top\|center\|bottom])` | Renders a vault image as a cropped chapter/section banner. |

### Chaining Modifiers & Folder Calls

Calls on folders (`@[[worldbuilding/spells/]]…`) and notes can chain filter, source-highlighting, omission, and pagination steps before or after the view:

```md
`@[[worldbuilding/bestiary/creatures/druid-forms/]].filter(cr like /^(1\/4|1\/2)$/).highlight().stat()`
`@[[worldbuilding/traits/lineages/]].omit(npc).highlight().tab()`
```

- **`.highlight([label], [color])`** — Compares the imported note's `source:` against the calling note's `source:` (and your system's `officialSources` setting) and adds a subtle origin badge when a third-party or homebrew entry appears inside a core chapter.
- **`.omit(id)`** — Excludes `rpg` blocks in the target note whose YAML carries `id: <id>` (for example `.omit(npc)` hides the NPC lineage template block at the bottom of a player lineage note).
- **`.filter(expr)`**, **`.shallow()`**, **`.paginate(n)`**, **`.facets(a, b)`** — See [Folder Calls & Filtering](./folder-calls.md).

## Inline Block Review Notices (`# @review`)

Any `rpg` fence can carry one or more `# @review` YAML comment lines at the top of its body (written automatically by [PDF Book Import](../pdf-import.md#reviews-in-the-blocks) or by hand):

````md
```rpg stat.monster
# @review check/ocr: Ability scores were read by OCR (p. 48). What to do: Check STR–CHA against the page.
name: Shadow Mastiff
…
```
````

Because `# @review …` is a comment, YAML and CLI parsers read the block normally, while the plugin strips the line before rendering and shows a compact expandable **Import review** bar at the foot of the block until the comment is deleted.
