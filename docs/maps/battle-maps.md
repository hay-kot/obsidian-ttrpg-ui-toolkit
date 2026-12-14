# Battle Maps (Square Grid)

`rpg map` with `grid: square` (the default for square grids) defines a tactical 5-foot-square battle board inside its own reusable note—either drawn as text characters with a terrain legend or calibrated over an illustrated map image.

A map note stands on its own (with **Place tokens** and full-screen **Expand**), links from places on an [Overworld Hex Map](./hex-maps.md), feeds spatial simulations in [`rpg sim run --map`](../encounter-catalog.md), and binds to fights in [`rpg log`](../session-log.md) via `[COMBAT: [[Map]]]` for live scroll-synced tactical replay.

![Image-backed square battle map note with party and foe tokens](../images/battle-map-note.webp){.dark-only}
![Image-backed square battle map note with party and foe tokens](../images/battle-map-note-light.webp){.light-only}

*An image-backed battle map note (`Kowyn Encounter`) showing chessboard coordinates, party and foe tokens, **Place tokens**, and **Expand**.*

## Two Ways to Build a Battle Map

### 1. Text-Painted Grid + Legend

Draw squares directly with single-character symbols. Columns read left-to-right like a chessboard (**A, B, C…**) and rows read top-to-bottom (**1, 2, 3…**):

````md
```rpg map
grid: square
title: Kobold Ambush
scale: 5
size: 12x6
legend:
  ".": { terrain: grass }
  "^": { terrain: rocks, cover: half }
  "~": { terrain: stream, difficult: true }
  "#": { terrain: cliff, blocks: true }
tokens:
  "[[Talon Pallton]]": C4
  "[[Lilith]]": D4
  "[[Kobold, Elite]]": I2
  "[[Kobold, A]]": J3
---
# # # # # # # # # # # #
# . . . ^ . . ~ ~ . . #
# . . . ^ ^ . ~ ~ . . #
# . . . . . . ~ ~ . . #
# . . . . . . . . . . #
# # # # # # # # # # # #
```
````

Legend rules (`cover: half | three-quarters | total`, `difficult: true`, `blocks: true`) render tactical overlays on the board and also drive pathfinding, line of sight, and cover in `rpg sim run --map <note>`. Set `diagonals: alternate` for 5–10–5 diagonal counting.

### 2. Image-Backed Map (`New battle map note`)

Run the Command Palette command **New battle map note**:

1. Enter a title, choose a battle map picture in your vault, and pick a destination folder (defaults to `maps` if present).
2. The plugin automatically detects the picture's grid cell size and pixel offset (`lib/services/map-picture-grid.ts`) and scaffolds a complete location note with an `rpg map` block plus sections for starting positions, cover/terrain, hazards, loot, and GM notes:

````md
```rpg map
grid: square
title: The Combe
image: "[[01s04-the-combe-clean.png]]"
cell: 56
offset: 6, 0
size: 24x18
tokens:
  "[[Kowyn]]": E10
```
````

## Interactive Controls on a Map Note

- **Place tokens:** Opens visual token editing right on the board. Drag tokens to squares (or tap a token then tap a square on mobile; arrow keys nudge and Delete removes), add party members or creatures from vault notes, or type coordinates (`J14`) directly. Click **Done** to write updated `tokens:` back to the fence.
- **Expand:** Opens the map full-screen with pan, pinch/wheel zoom, fit-to-screen, and full **Place tokens** editing.
- **Token portraits (`token_image`):** Tokens linked to a character sheet or statblock note (`"[[Kowyn]]"`, `Fat [[Kobold, A]]`) automatically display that note's `token_image` inside a side-colored ring (falling back to `token` emoji, then initials). Right-click any token on a map to:
  - **Generate token image…** (opens [Image Studio](../image-studio.md) pre-filled from the creature's sheet/statblock),
  - **Upload token image…** (saved to **Settings › Maps › Battle map tokens** folder),
  - **Choose token image from vault…**, or
  - **Remove token image**.

## Combat & Tactical Replay in `rpg log`

Bind a map note to any fight in your [Session Log](../session-log.md) (or pick it in the **Start Combat** card):

```
[Init: Talon d20+3=18 @C4; Lilith d20+2=15 @D4; [[Kobold, Elite]] d20+2=14 @I2]
[COMBAT: [[Kobold Ambush]]]
T1
R(Talon)
@(Talon) [Mv: E3] @[[Talon Pallton|Talon]].action("Longbow") → Kobold, Elite
d: Attack | d20+5=19 vs AC 14 -> Hit
d: Damage | 1d8+3=9 piercing [F:Kobold, Elite|HP-9]

R(Kobold, Elite)
@(Kobold, Elite) [Mv: I2>H3>G3] Alchemical Splash → Lilith [Fx: Splash|sphere 10@D4]
…
[/COMBAT]
```

- **Notation:**
  - `[Pos: Talon C4; Lilith D4]` (or `@C4` inside `[Init: …]`) places combatants.
  - `[Mv: E3]` moves in a straight line; `[Mv: I2>H3>G3]` traces a specific route square-by-square; `[Mv: Lilith D5]` moves another creature (forced movement).
  - Attack arrows (`→ Target`) draw automatically from the action line.
  - `[Fx: Name|sphere 20@F2|until -]` draws `sphere`/`cylinder`, `cube`, `cone`, or `line` templates (removed later with `[Fx: -Name]`).
- **Map pane & timeline:** While scrolling through a `[COMBAT]` section, the sticky map pane (`map: right | left | background`) updates tokens, HP rings, condition badges, movement arrows, and spell templates to match the exact line in view. Use the round/turn timeline scrubber (`|< < Play > >|`) underneath to step through the battle turn by turn.
