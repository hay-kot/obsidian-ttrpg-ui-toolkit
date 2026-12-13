# Session Log (`rpg log`)

`rpg log` turns a plain-text [Lonelog](https://zeruhur.itch.io/lonelog) journal into a live play surface: narrative prose and left/right dialogue bubbles in the reading column, a collapsible **Log** sidebar for dice, oracle rolls, and persistent tags, an interactive **Actions** drawer for the party and Game Master, live battle-map and hex-journey panes, and confirmed **Bookkeeping** write-back to character sheets.

Everything that happens in play stays inside the note's Markdown fence—so the session reads cleanly without the plugin, diffs line by line in Git, and folds identically in the headless `rpg log` CLI.

![Session log showing party roster, narrative prose, speech bubbles, and mechanics Log sidebar](./images/session-log-overview.webp){.dark-only}
![Session log showing party roster, narrative prose, speech bubbles, and mechanics Log sidebar](./images/session-log-overview-light.webp){.light-only}

*A Lonelog session note in Reading mode: party roster on the left, journal prose and speech bubbles in the center, and mechanics cards in the Log sidebar.*

## Setting Up a Session Note

Declare the party's character sheets (`pcs:`) and GM Screen note (`gm:`) in the session note's frontmatter, then write an `rpg log` fence. An optional YAML header above `---` can override `state_key`, `scene`, `gm`, `entities`, or inline `maps`:

````md
---
title: Slitter's Paragon
pcs:
  - "[[Jacqui Ilitul]]"
  - "[[Kowyn]]"
  - "[[Lilith]]"
  - "[[Talon Pallton]]"
gm: "[[00. GM Screen]]"
---
# 01. Journey to Wisdom's Path

```rpg log
? Does the expected mountain-pass scene happen?
gen: Testing the Expected Scene
  Alterations: d10=8 vs CF -> Expected Scene
=> S01 After the Landslide

Rain poured in cold sheets, dimming the day before its time.

PC(Lilith): Curse this storm… we're stranded, aren't we?
N(Kobold): Mercy! Please — I mean no harm!

@(Talon) @[[Talon Pallton|Talon]].action("Search"): Checking if the kobold is lying
d: d20+[[Insight]]=11 vs DC 10 -> Success
=> Scared, yes, but honest. [Talon/XP+25]
```
````

## Lonelog Line Grammar

| Syntax | Meaning | How It Renders |
| --- | --- | --- |
| `S01 Title` · `T1-S01 Title` · `=> S01 Title` | Scene boundary (optional thread/keyed scene prefix) | Scene heading with scene ID badge and folded setup/scene bookkeeping. |
| Plain paragraph | Narrative prose | Clean journal paragraphs. A bare `++` line joins adjacent prose blocks across mechanics. |
| `PC(Name): …` · `N(Name): …` | Dialogue line | Warm parchment speech bubbles on the left for PCs and clay speech bubbles on the right for NPCs. |
| `@(Actor) …` · `@(A > B)` · `@(A+B)` | Character, assist, or combined action | Linked via a margin provenance dot to its mechanics card in the Log sidebar. |
| `@[[Sheet\|Name]].action("…")` | Sheet action call (`.bonus(...)`, `.reaction(...)`, `with @[[…]].action("…")` riders) | Evaluates the named weapon, spell, tool, or feature card from the actor's sheet. |
| `? [CF:5] Question` | Oracle or rules question | Paired with `o:` (oracle roll), `->` (direct answer), or `gen:`. |
| `o: Fate Chart (likely) d100=22 -> Yes` | Mythic-style oracle consultation | Editable roll and likelihood dropdown in the Log sidebar; re-resolves automatically when rerolled. |
| `d: d20+5=17 vs DC 14 -> Success` · `d(Stealth): …` | Dice check, save, attack, or damage roll | Click any die result in the Log sidebar to reroll or type a physical table roll; staged until **Save**. |
| `tbl: Table Name d20=14 -> Result` | Table lookup | Links to the vault `rpg table.*` block; rerollable in the Log sidebar. |
| `gen: Generator Name` + indented lines | Multi-step generator | Folds indented working steps under one generator card with editable step dropdowns and dice. |
| `=> Consequence` | Outcome line | Prose consequence (or scene opener) carrying outcome pills and state tags. |
| `! World event` | Random / world event | Highlighted world-turn interruption. |
| `(note: …)` · `(rule: …)` · `(hook: …)` · `(post: …)` | Aside annotations | Styled callout notes and rule citations inside the Log. |
| `(effect: …)` · `(effect-end: …)` | Standing effects | Tracks active ongoing spells, zones, or buffs until ended. |
| `T1`, `T2` … and `R(Name)` | Combat round and creature turn slot | Unified round dividers and turn grouping inside `[COMBAT] … [/COMBAT]`. |

## Persistent State Tags

Tags placed at the end of a line (or on a tag line of their own) fold top-to-bottom across the log to compute current HP, conditions, positions, resources, inventory, time, and weather:

| Tag Form | Examples | What It Tracks |
| --- | --- | --- |
| **Foes & NPCs** | `[F:[[Kobold, Elite]]\|HP 26]` · `[F:Kobold 1\|HP-6\|+prone\|dead]` · `[#F:Name]` | Introduces foes from bestiary statblocks, tracks current HP, conditions (`+cond` / `-cond`), and defeat (`dead`, `fled`). |
| **PC state** | `[PC:Talon\|HP-4\|+poisoned]` · `[Talon/XP+87]` · `[Talon/Wild Shape-1]` | Tracks damage, healing, temp HP, conditions, XP, spell slots, and per-character feature resources against each sheet's baseline. |
| **Session resources & lists** | `[CF+1]` · `[CF=5]` · `[CF?]` · `[TP:0/15]` · `[Threads+ Find the temple]` · `[Characters@]` | Moves declared session dials, clocks, tracks, and timers (`resources:` on GM tools), and updates or rolls on Mythic `Threads` and `Characters` lists. |
| **Inventory & wealth** | `[Inv:[[Healing Potion]]+1]` · `[Inv:Kowyn/Pouch/[[Ruby]]+1]` · `[Wealth:gp+15]` | Routes gained or spent items to a character (or specific container) and tracks party/character currency deltas. |
| **Combat & tactical grid** | `[COMBAT: [[Kobold Ambush]]]` · `[Init: Talon d20+3=17 @C4; …]` · `[Pos: Lilith D4]` · `[Mv: G4>F4>E4]` · `[Fx: Fog Cloud\|sphere 20@F2\|until -]` · `[/COMBAT]` | Opens/closes combat (or a [Single Combat Contest](./dungeon-master/single-combat.md)), sets initiative and grid squares, records movement paths and spell areas, and drives the battle-map pane. |
| **Hex travel & world** | `[Group: Party = Talon, Kowyn]` · `[TRAVEL: [[Pointy Woods]] level 2]` · `[Mv: Party (3,-1) \| lost (2,0)]` · `[Mark: Camp\|pin[red]@(2,0)\|until long rest]` · `[Time: +8h]` · `[Weather: Heavy rain]` · `[/TRAVEL]` | Tracks party groups across overworld hex maps, believed vs. true lost positions, temporary map pins, elapsed clock time, weather modifiers, and *Uncharted Journeys* roles/outcomes. |
| **Prepared encounters** | `[Enc:[[catalog#^id\|8 Baboons]]\|8 [[Baboon]]\|prepared]` | Queues a measured encounter from the [Encounter Catalog](./encounter-catalog.md) for **Start Combat**, marking it `fought S##` once used. |

## Playing in the Interface

### Prose & the Log Sidebar

- **Clean reading column:** By default, mechanics lines (`?`, `o:`, `d:`, `tbl:`, `gen:`) tuck into the **Log** sidebar while narrative prose, scene headers, and speech bubbles stay uncluttered.
- **Provenance dots:** Every passage produced by an action or oracle carries a subtle margin dot; click it to highlight and inspect its roll card in the Log.
- **Interactive roll editing & staging:** Click any die in the Log sidebar to reroll it, type over a number with physical dice rolled at the table, or change a generator/oracle choice. Edits stage cleanly with **Save** and **Undo** chips so nothing rewrites your note mid-thought.

### The Actions Drawer & Hotbar

Press **A** on desktop (or tap **Actions** in the 44px phone bottom bar) to unfold the drawer at the foot of the log:

![Session log Actions drawer showing character portrait, weapon slots, and action hotbar icons](./images/session-log-drawer.webp){.dark-only}
![Session log Actions drawer showing character portrait, weapon slots, and action hotbar icons](./images/session-log-drawer-light.webp){.light-only}

*The Actions drawer unfolded for Talon: portrait, HP/AC, active weapon loadout, action/bonus-action/spell pips, hotbar tiles, category filters, and rest control.*

- **Roster & HUD:** Switch between party members, active foes (during `[COMBAT]`), **Party** moves, and the **GM** Screen. Faces show live HP, conditions, single-combat points, and equipped items. Click **Gear** to swap a character's `loadouts:` on the fly.
- **PC cards (`SessionActions`):** Automatically generated from each character's sheet—weapon attacks, weapon options, prepared spells and cantrips (with slot tracking, upcasting, and in-hand V/S/M component checks), tool checks, class tactics, rider prompts, active toggles, and passives.
- **Round economy & roll advice:** During `[COMBAT]`, the hotbar tracks used Action, Bonus Action, and Reaction per turn, highlights advantage/disadvantage from active conditions (such as *Prone*, *Pack Tactics*, or *Restrained*), tracks ranged ammunition, and frames multiattacks cleanly.
- **Party & Journey cards:** Short Rest, Long Rest, Loot/Shop, Hex Travel (pre-filled with the current hex's terrain and weather navigation DC), 5-mile overarching terrain rolls, and *Uncharted Journeys* preparation/role/encounter cards.
- **GM Screen cards:** Every tool listed in your `00. GM Screen.md` (`gm-tools:` frontmatter) organized by stack and group—oracles, meaning tables, NPC behaviors, random events, scene checks, single-combat starters, and worldbuilding generators.

### Confirmed Sheet Bookkeeping

The session log never mutates your character sheets behind your back. Instead, it compares the log's running deltas against a saved baseline (`<note>#log1:sheet-baseline`) and shows pending changes in the **Bookkeeping** panel:

- Review exact HP, temp HP, hit dice, spell slot, feature charge, condition, XP, currency, and container-routed inventory changes per character.
- Click **Write** (per character) or **Write all** to confirm and patch the character notes, or **Rewrite** if you edited earlier log lines.

## Companion Session Tools

- **[GM Screen & GM Features](./components/feature-gm.md)** — Author custom oracles, tables, generators, session dials/tracks, and multi-card `rpg feature.gm` blocks.
- **[Single Combat Contests](./dungeon-master/single-combat.md)** — Duels, ranged duels, wrestling, jousts, and trials by combat inside `[COMBAT: duel …]`.
- **[`rpg draft`](./draft-block.md)** — Adventure prep scratchpad combining Lonelog rolls, attached vault notes, and hex picks into a structured LLM prompt.
- **[Improve the Wording](./reword.md)** — Rewrite selected prose passages with an LLM while guaranteeing every roll, tag, speaker, and `[[wikilink]]` stays untouched.
- **[An LLM as Game Master](./game-master.md) & [The GM Link](./gm-link.md)** — Play with a terminal or cloud LLM GM over `rpg gm` and GitHub branch hand-offs.
