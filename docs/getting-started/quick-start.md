# Quick Start

Every UI surface in `obsidian-rpg-ui` is a fenced `rpg <type>` code block or an inline `@[[…]]` expression inside an ordinary Markdown note. This guide walks through the core blocks you will use first.

First install the plugin via [Installation & Setup](./installation.md) (`ddspog/obsidian-rpg-ui` in BRAT).

## 1. Rollable Tables (`rpg table.*`)

Wrap any Markdown pipe table in `rpg table.<id>`, mark the roll column with `*`, and add a `|= {{ roll }} =|` footer row to make it interactive right in Reading view:

````md
```rpg table.forest-encounters
| d6* | Encounter |
| --- | --- |
| 1–2 | Fresh kobold tracks crossing the mud |
| 3–4 | An overturned merchant cart under wet canvas |
| 5   | Two scouts watching from the ridge |
| 6   | A shrine stone warm to the touch |
|= {{ roll }} =|
```
````

Click the roll row to roll in place; results stay keyed per note and table name. Tables also support `{{ roll each }}` independent column rolls, `@paginate`, spans, and Mythic oracle cells—see [Tables, Lists & Figures](../components/tables-and-lists.md).

![Rollable d100 Event Focus table alongside a rule.side callout](../images/rollable-table.webp){.dark-only}
![Rollable d100 Event Focus table alongside a rule.side callout](../images/rollable-table-light.webp){.light-only}

*A `d100` table rendered alongside a `rule.side` callout and an `rpg feature.gm` Log ribbon.*

## 2. Rules, Tabs & `@[[…]]` References

Author canonical rules once inside `rpg rule.content` blocks, organize long pages with `rpg rule.tab` (consecutive tabs merge automatically into one tab bar), and pull rules or data anywhere with `@[[…]]`:

````md
```rpg rule.content
id: flanking
name: Flanking
---
When you and an ally stand on opposite sides of a foe, melee attacks gain advantage.
```
````

In another note, pull that rule inline or query an entire folder of compendium notes with automatic search and pagination:

```md
`@[[Combat Rules]].h3(flanking)`

`@[[worldbuilding/spells/1st-circle/]].highlight().spell()`
```

See [Rules & `@[[…]]` References](../components/rules-and-references.md) and [Folder Calls](../components/folder-calls.md).

## 3. Character Sheets (`rpg character.*`)

With a TypeScript system folder mapped in **Settings › Systems & links** (such as `tales-of-the-valiant/config`), a character sheet note links directly to your vault's class, lineage, heritage, background, spell, and item notes. You can write a compact merged top block (`rpg character.sheet`) or separate blocks (`header`, `health`, `stats`, `senses`, `skills`, `rolls`, `proficiencies`, `features`, `spells`, `inventory`, `description`):

````md
---
token: 🌿
token_image: "![[Kowyn token.webp]]"
---
```rpg character.sheet
classes:
  - name: "[[Druid]]"
    level: 2
lineage:
  file: "[[Kobold]]"
heritage:
  file: "[[Twisted Minion ᴴ]]"
background:
  file: "[[Adherent]]"
xp: 549
luck: 1
banner: "#ac8080"
portrait: "[[Kowyn.webp]]"
framed: true
max_hp: 17
current_hp: 17
hit_dice:
  d8: { max: 2, current: 2 }
STR: 8
DEX: 12
CON: 14
INT: 11
WIS: 18
CHA: 10
```

```rpg character.features
choices:
  Druid:
    Proficiencies: ["[[Perception]]", "[[Survival]]"]
```

```rpg character.spells
casters:
  Druid:
    cantrips: ["[[Create Bonfire]]", "[[Shape Water]]"]
    prepared:
      "1": ["[[Entangle]]", "[[Thunderwave]]"]
```

```rpg character.inventory
items:
  - name: "[[Quarterstaff]]"
    slot: main_hand
  - name: "[[Leather]]"
    slot: armor
  - name: "[[Shield]]"
loadouts:
  Staff & Shield: { main_hand: "[[Quarterstaff]]", shield: "[[Shield]]" }
  Staff:          { main_hand: "[[Quarterstaff]]" }
currency: { pp: 0, gp: 10, sp: 0, cp: 0 }
```
````

Derived stats (AC, saves, skill modifiers, passive scores, spell slots, attack and damage rows) calculate automatically from your compendium notes and active toggles. Tap any skill or attack to roll, or flip to **Play** view on a phone. See [Character Sheet Overview](../character-sheet/overview.md).

![Character sheet upper layout](../images/character-sheet-overview.webp){.dark-only}
![Character sheet upper layout](../images/character-sheet-overview-light.webp){.light-only}

*A live character sheet computed from linked class, lineage, heritage, background, spell, and item notes.*

## 4. Session Logs (`rpg log`)

Create a session note listing your party (`pcs`) and GM Screen (`gm`) in frontmatter, then open an `rpg log` block:

````md
---
pcs:
  - "[[Kowyn]]"
  - "[[Talon Pallton]]"
gm: "[[00. GM Screen]]"
---

```rpg log
? [CF:5] Is the bridge still intact after the landslide?
o: Fate Chart (likely) d100=22 -> Yes
=> S01 The Broken Span

Rain sheets off the slate cliffs as we reach the gorge.

PC(Talon): Rope first. Nobody crosses alone.

@(Talon) @[[Talon Pallton|Talon]].action("Search"): Inspecting the wet timbers
d: d20+[[Investigation]]=16 vs DC 12 -> Success
=> The east cable is frayed halfway through. [Talon/XP+25]
```
````

In Reading mode:
- Narrative prose and left/right dialogue bubbles read cleanly while dice, oracle rolls, and tags fold into the **Log** sidebar.
- Press **A** (or tap **Actions** on mobile) to open the drawer of PC actions, spells, loadouts, party moves, and GM Screen cards.
- Click **Update sheet** in the bookkeeping bar to review and write HP, spell slot, inventory, currency, and XP changes back to your character notes.

See [Session Log (`rpg log`)](../session-log.md).

## 5. Battle Maps & Overworld Hex Maps (`rpg map`)

Draw a tactical square battle map from characters or from a map image (`Command: New battle map note`), or build a multi-scale overworld hex map with `grid: hex`:

````md
```rpg map
grid: square
title: Gorge Crossing
size: 8x5
legend:
  ".": { terrain: stone }
  "~": { terrain: torrent, difficult: true }
  "^": { terrain: boulder, cover: half }
tokens:
  "[[Talon Pallton]]": B3
  "[[Kobold, Elite]]": G2
---
. . ^ . ~ ~ . .
. . . . ~ ~ . .
. . . . . . . .
. ^ . . ~ ~ . .
. . . . ~ ~ . .
```
````

Bind it to a fight in your session log with `[COMBAT: [[Gorge Crossing]]]` to get a live tactical pane and turn-by-turn replay beside your prose. See [Battle Maps](../maps/battle-maps.md) and [Overworld Hex Maps](../maps/hex-maps.md).

![Tactical square battle map note with party and foe tokens](../images/battle-map-note.webp){.dark-only}
![Tactical square battle map note with party and foe tokens](../images/battle-map-note-light.webp){.light-only}

*An image-backed `rpg map` (`grid: square`) with party and foe tokens, chessboard coordinates, **Place tokens**, and **Expand**.*

## Where to Go Next

- **Import your books:** [Import a PDF as a Compendium Book](../pdf-import.md)
- **Balance & prep encounters:** [Encounter Catalog & Simulator](../encounter-catalog.md)
- **Generate art & icons:** [Image Studio](../image-studio.md) and [Card Frames](../card-frames.md)
- **Play with an LLM GM:** [`rpg` CLI](../rpg-cli.md), [An LLM as Game Master](../game-master.md), and [The GM Link](../gm-link.md)
