# Overworld Hex Maps

`rpg map` with `grid: hex` renders interactive, multi-scale overworld hex maps directly from plain text: layered terrain, elevation slabs, roads and rivers, settlements, named regions, map labels, pins, fog of war, travel-time measurement, and procedural hex-flower painting.

Every edit you make in **Play**, **Mark**, or **Build** mode writes cleanly back into the note's `rpg map` block.

![Multi-scale overworld hex map of Pointy Woods at 1-mile detail](../images/hex-map-region.webp){.dark-only}
![Multi-scale overworld hex map of Pointy Woods at 1-mile detail](../images/hex-map-region-light.webp){.light-only}

*Multi-scale `rpg map` (`grid: hex`) zoomed to the 1-mile scale over parent 30-mile hexes, with breadcrumb scale switcher and Play/Mark/Build controls.*

## Example (`rpg map` with `grid: hex`)

````md
```rpg map
grid: hex
title: Pointy Woods
pack: basic
seed: 7
scale: 6 mi
step: 100 m
coords: hover
travel: miles
origin: [0, 0]
import:
  - note: "[[Bellscarp Range]]"
    show: faint
regions:
  Pointy Woods:
    color: "#2e6f40"
    link: "[[Pointy Woods]]"
    population: low
---
0m:
  * t(0,0): (Carnsperbourne) [[Carnsperbourne]] plains @Pointy Woods
  * s(0,0): village
  * p(0,0): roads
  * p(1,0): roads
  * t(1,0): forest[lush] @Pointy Woods
  * t(2,0): forest[dense] [[Kowyn Encounter]] @Pointy Woods
100m: base=rocky
  * t(2,-1): hills
  * t(3,-1): mountain[snowy]
m(1,-1): pedestal-gold[ruins] (Collapsed Watchtower) secret
l(1.5,0.5): (The Old King's Road) title-1 size=0.9 rot=-8
```
````

## Header & Layer Syntax

### Header Options

| Key | Purpose |
| --- | --- |
| `grid: hex` | Selects the overworld hex renderer and editor. |
| `title` | Map title shown in the header bar. |
| `pack` | Texture pack folder under **Settings › Maps › Hex map packs** (`basic`, or `flat` for clean vector colors). |
| `seed` | Deterministic seed for tile variants and scattered `xN` props. |
| `scale` · `travel` | Hex size (such as `6 mi`) and travel mode (`miles` for 8-hour mileage days, or `hexes` for whole-hex counting). |
| `step` | Elevation step per height group (`100 m` default). |
| `coords` | Coordinate display (`off`, `hover`, or `always`). Axial `(q, r)` coordinates match `[Pos:]` and `[Mv:]` in `rpg log` and `rpg map` CLI. |
| `regions` | Named regions with `color`, `tint`, `tintOpacity`, `demark` (`outline`, `fill`, `none`), `label` / `labelAt`, `link`, `parent`, and `population` (`low`, `medium`, `high`). |
| `origin` · `import` · `of` | Compose regional atlases: `import` brings neighboring maps in (optionally `show: faint` for context), and `of: "[[Parent Map]]"` links a zoomed detail map into the vault's `hexAtlas`. |
| `view` | Initial `{ level, at: [q, r], zoom }` camera state. |
| `classify` | Custom rules mapping tile folders (`"land/forest/dead": badlands`) to gameplay terrain types. |
| `generate` | Default `rpg hexflower` note, title, and tile overrides for Build mode's procedural **Generate** tool. |

### Body Layers (Axial `q,r`)

- **Height groups (`0m:`, `100m: base=rocky`)** and **scale levels (`level 2:`, `level 3:`)** — Three nested hex scales with automatic far-art baking so world, duchy, and local hexes live seamlessly in one system.
- **`t(q,r):`** — Terrain tile (`forest[lush]`, `water[swamp]`), optional `(Label)`, `[[Place Note]]` link (if that note holds a square [Battle Map](./battle-maps.md), hovering offers click-through straight to the tactical board), `@Region` membership, `+ #color` tint, `terrain=hills` gameplay override, and look tweaks (`size=`, `shift=`, `hue=`, `sat=`, `bright=`).
- **`s(q,r):`** — Prop stacks (`trees x4`, `buildings x3`, `ruins`).
- **`p(q,r):`** — Autotiled continuous paths (`roads`, `trail`, `rivers`, `stream`).
- **`b(q,r):` & `e(q,r):`** — Elevation base slabs and shoreline/cliff edges.
- **`m(q,r):`** — Point markers and pins (`pedestal-gold[tower] (Name) [[Note]]`), optionally `secret` (hidden under Fog until explored).
- **`l(q,r):`** — Floating or curved cartographic banners at fractional coordinates (`arc`, `rot`, `size`, `tspace`).

## Three Interactive Modes

![Play mode on a 30-mile duchy hex map showing region outlines and travel bar](../images/hex-map-overworld.webp){.dark-only}
![Play mode on a 30-mile duchy hex map showing region outlines and travel bar](../images/hex-map-overworld-light.webp){.light-only}

*Play mode on a 30-mile duchy map (`Balestream`) showing imported neighbor maps, curved region labels, and the Move / Measure / Path / Pace / Weather bar.*

Switch modes in the map toolbar (or click **Expand** to work full-screen):

1. **Play Mode**
   - Move party/token pieces, toggle **Trail** and persistent **Fog** (remembered per map across session logs), and pick **Slow / Normal / Fast** pace plus current **Weather**.
   - **Measure** computes exact travel distance and hours across terrain caps, difficult ground, road speed boosts, unbridged river fords, water hexes, and navigation DCs (`"4 hexes · 24 mi · Normal · 1 d 2 h · 2 by road · 1 ford · nav DC 15"`).
2. **Mark Mode**
   - **Place**, **Edit**, **Move**, **Erase**, and **Pick** map pins, adventure sites, and typographic labels without disturbing underlying terrain.
3. **Build Mode**
   - **Paint**, **Erase**, **Fill**, **Select**, **Pick**, **Look** (per-tile scale/hue/offset), **Region** painter, **Height** tool, and **Generate** (drag across empty hexes or click a hex to procedurally roll surrounding terrain from a vault `rpg hexflower`).

## Texture Packs, Travel Logs & CLI

- **Settings › Maps:** Configure default packs, grid lines, coordinate visibility, label scaling, terrain travel/DC overrides, custom tiles, and the built-in **Hex Pack Studio** (`cli/import-hex-pack.mjs` imports external packs).
- **Session Log journeys:** `[TRAVEL: [[Pointy Woods]] level 2]`, `[Group: Party = …]`, `[Mv: Party (3,-1) | lost (2,0)]`, and `[Mark: …]` render an interactive journey view in `rpg log`, pre-fill terrain/population choices on GM cards, and offer 5-mile overarching terrain rolls. See [Hexcrawl, Terrain & Hex Flowers](../hexcrawl-exploration.md).
- **Headless CLI:** `rpg map "<Note>" --level 2 --around 33,-51 --radius 3` prints surrounding hexes, terrain rules, paths, places, and regions for an LLM Game Master.
