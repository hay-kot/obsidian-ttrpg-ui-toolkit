# Creating, Adapting & Scaling Statblocks (`Tales of the Valiant`)

This guide collects the rules, empirical baselines, and CLI tools developed while auditing and balancing all **1,431** bestiary statblocks across **25** _Tales of the Valiant_ (ToV) and adapted 5e sourcebooks. Use it when creating a new monster, adapting an imported PDF book, adjusting a creature's Challenge Rating (CR) at the table, or authoring fluid CR-parameterized statblocks.

---

## 1. Quick Tool Map

| Goal                                                                            | Command / File                                                                                      |
| ------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| Audit or repair freshly imported 5e / PDF statblocks & trait notes              | `python3 tools/bestiary/adapt_tov_statblocks.py <folder> [--check \| --write]` (in `testing-vault`) |
| Inspect a creature's resolved features, CR baseline rotation & spell guardrails | `rpg lookup "<note>"`                                                                               |
| Measure CR balance, baseline action rotation, flagged actions & peer cohorts    | `rpg sim balance [<note>…] [--source adapted] [--status undertuned] [--brief]`                      |
| Simulate encounters with CR-baseline action pacing vs. greedy max output        | `rpg sim run --monster "<note>" --pacing baseline --brief`                                          |
| Assign or inspect Monster Vault combat roles & subroles                         | `rpg sim roles [<note>…] [--write]`                                                                 |
| Scale any monster up or down on the fly (preserving its combat archetype)       | `rpg sim scale "<note>" --cr <target\|+N\|-N> [--name "<New>" --write] [--brief]`                   |
| Fight-test an easier or harder CR version live without creating a file          | `rpg sim run --monster "<note> at CR <C>[:<count>]"` (or `"<note>@cr=-2:3"`)                        |
| Create a templated or reflavored variant (`Zombie`, `Fey Champion`, `Role`)     | `rpg sim homebrew "<base>" --name "<New>" [--template <T>] [--role <R>] [--cr <C>] [--write]`       |
| Convert `Humanoid (Any Lineage)` NPCs with lineage traits                       | `rpg sim lineages [--write]`                                                                        |

---

## 2. Adapting Imported Statblocks (5e 2014 / 2024 & PDF Imports → ToV)

When importing a book with `scripts/pdf-import.mjs` or converting a 5e supplement, run `tools/bestiary/adapt_tov_statblocks.py --check` first, then apply these rules:

### A. Folder & Block Routing

1. **Generic NPCs vs. Humanoid Monsters**:
   - File generic, role-based, or `Humanoid (Any Lineage)` NPCs (`Bandit`, `Archmage`, `Guard Captain`, `Assassin`, `Frost Mage`) in `<system>/worldbuilding/bestiary/npcs/`. `lib/domains/pdf-import/organise.ts` routes these there automatically when `info.npc` is set or the type line contains `(Any Lineage)`.
   - Keep humanoid monster species (`Goblin`, `Bugbear`, `Gnoll`, `Kobold`, `Orc`, `Drow`, `Duergar`, `Trollkin`, `Lycanthropes`) and unique named campaign villains in `bestiary/families/humanoids/`.
2. **Formula-Scaled Summons (`CR —`)**:
   - Creatures with `CR —` whose AC, HP, or attacks scale with spell circle or summoner Proficiency Bonus (_Beast Spirit_, _Reaper Spirit_, _Ebony Fly_ from _Figurine of Wondrous Power_) belong in `rpg stat.summon`, not `rpg stat.monster`. `rpg sim balance` flags misplaced summons with `scaling-summon`.
3. **Deduplication & Niche Curation**:
   - Drop adapted creatures that duplicate an existing official ToV statblock by name (`duplicate-official`), adventure-specific boss organs/phases (`Brood Chrysalis`, `Tavern Mimic Brain`), and redundant 3-step condition clones (`Emaciated / Standard / Nourished`) unless each tier fills a distinct mechanical gap.
   - Keep adapted variants when they introduce a distinct hook (flight, teleportation, spellcasting, hard control, or an unfilled CR/creature-type slot).

### B. ToV Mechanical & Prose Conversions

1. **Terminology**:
   - Replace full ability save/check names with three-letter uppercase codes: `Dexterity saving throw` → `DEX save`, `Wisdom (Perception) check` → `WIS (Perception) check`.
   - Replace `blindsight` → `keensense`, `N-level spell` / `spell slots` → `N-circle spell`, `DM` / `Dungeon Master` → `GM`, and strip `(X,XXX XP)` from CR lines.
   - Strip legacy material weapon bypasses (`from nonmagical attacks that aren't silvered/adamantine` → `from nonmagical attacks`).
2. **Spell Names**:
   - Map 5e-only spell titles to their ToV vault notes (`Hold Person` → `[[Hold]]`, `Charm Person` → `[[Charm]]`, `Lesser Restoration` → `[[Restoration]]`, `Locate Creature` → `[[Locate]]`, `Dominate Person` → `[[Dominate]]`, `Dominate Monster` → `[[Greater Dominate]]`, `Tasha's Hideous Laughter` → `[[Hideous Laughter]]`, `Otiluke's Resilient Sphere` → `[[Resilient Sphere]]`).
3. **Action-Based Spellcasting (No Class-Level Slot Tables)**:
   - ToV monsters never track PC spell slots (`1st level (4 slots): …`). Convert 2014 caster blocks into an action `Spellcasting` feature grouped by `At will:`, `3/day each:`, `2/day each:`, and `1/day each:` within the GMG _Spellcasting Template_ circle ceiling (see Section 4), and give artillery casters a repeatable `Arcane Burst` or `Divine Bolt` attack action (`Multiattack` + 2–3 bolts/bursts) so their 3-round DPR meets their CR without burning every spell on turn 1.
4. **Creature Type Resilience Traits**:
   - Standardize Construct, Elemental, Ooze, Plant, Swarm, and Undead immunities onto ToV's shared Resilience traits (`Construct Resilience`, `Elemental Resilience`, `Ooze Resilience`, `Plant Resilience`, `Swarm Resilience`, `Undead Resilience`) listed in `stats.immune` / `stats.resistant`.
5. **Ability Saves & Passives**:
   - ToV statblocks print one modifier per ability (`str`..`cha`), folding save proficiency directly into that modifier rather than printing a separate `Saving Throws` line.
   - `pas_perception` and `pas_stealth` are explicit stat rows (`10 + WIS [+ PB]` and `10 + DEX [+ PB]`, adjusted `-5` if wearing heavy armor without stealth proficiency).

### C. Common PDF-Import & OCR Bugs to Check

- **Running-header margin stutters**: Vertical A–Z margin tabs in Kobold Press PDFs can double an initial capital (`*HHHit:*`, `IIMagic Resistance`, `UULegendary Resistance`, `DDdamage`).
- **Heavy-armor stat spillover**: Multi-line `AC 18 (plate)` parentheticals in two-column layouts can push `Perception`, `Stealth`, `Immune`, and `Resistant` outside the `stat.monster` YAML into raw prose below the fence.
- **Bled subfeatures & legendary preambles**: A trait or action whose body contains another `***Subfeature.***` heading (or `The X can take 3 legendary actions…` followed by `***Option.***` paragraphs) must be split into individual `rpg feature.details` blocks (`type: action | bonus | reaction | legendary`) and referenced in `features:`.

---

## 3. Empirical ToV CR Math & Niche Archetype Baselines

`lib/domains/encounter-sim/monster-balance.ts` implements the _Game Master's Guide_ Chapter 8 (_Homebrewer's Toolbox_) CR 0–30 table, all HP adjustment percentages, and 3-round DPR valuation (Round 1 peak recharge/limited action + Rounds 2–3 sustained `Multiattack`, bonus actions, legendary actions, on-hit retaliation, AoE target assumptions, and advantage/condition multipliers).

Measuring all **831** official ToV creatures at `CR ≥ 1/2` proved that Kobold Press intentionally designs **8 distinct combat archetypes** whose healthy HP and DPR bounds differ from a generic brute:

| Archetype ID        | Example Official Peers                               | HP Floor – Ceiling                           | DPR Floor – Ceiling | Design Trade-off                                                                                                                                                                            |
| ------------------- | ---------------------------------------------------- | -------------------------------------------- | ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `standard`          | _Owlbear_, _Veteran_, _Frost Giant_                  | `0.80x – 1.35x` (subrole floor `0.72–0.85x`) | `0.72x – 1.85x`     | Balanced front-line or ranged combatant on the GMG curve.                                                                                                                                   |
| `stacked-defender`  | _Shield Guardian_, _Golems_, _Adult/Ancient Dragons_ | `0.72x – 1.60x`                              | `0.65x – 1.85x`     | Stacks ≥25% defensive HP taxes (high AC, Magic Resistance, Legendary Resistance, immunities) or ally damage transfer; raw HP is intentionally lower, or burst comes from a recharge breath. |
| `glass-caster`      | _Mage_, _Archmage_, _Frost Mage_                     | `0.58x – 1.35x`                              | `0.72x – 2.00x`     | Low unarmored AC (`10–13`, raised with _mage armor_/_shield_) and fragile HP traded for high burst AoE and spell control.                                                                   |
| `mobile-skirmisher` | _Goblin_, _Shadow_, _Spy_, _Phase Spider_            | `0.58x – 1.35x`                              | `0.68x – 1.85x`     | Evasive mobility (`Flyby`, `Nimble Escape`, `Shadow Stealth`, teleportation, ambush) substitutes for raw hit points.                                                                        |
| `command-summoner`  | _Knight_, _Bandit Captain_, _Priest_, _Druid_        | `0.72x – 1.35x`                              | `0.45x – 1.85x`     | Personal DPR is lower because actions grant ally attacks, `Bless`/healing, or summoned creatures.                                                                                           |
| `engulf-ooze`       | _Gelatinous Cube_, _Black Pudding_, _Ochre Jelly_    | `0.75x – 1.40x`                              | `0.55x – 1.85x`     | Very low AC (`6–9`) and speed (`10–20 ft.`) offset by large HP pools, engulf/restraint, and acid retaliation.                                                                               |
| `swarm-troop`       | _Swarm of Bats_, _Swarm of Poisonous Snakes_         | `0.75x – 1.35x`                              | `0.65x – 1.85x`     | Physical weapon resistance + condition immunities; single swarm attack halves its dice at bloodied HP.                                                                                      |
| `utility-companion` | _Owl_, _Pseudodragon_, _Imp_, _Pegasus_ (`CR ≤ 2`)   | `0.72x – 1.35x`                              | `0.55x – 1.85x`     | Familiar, steed, or scout built around flight, keen senses, invisibility, or magic resistance.                                                                                              |

### Key Structural Guardrails

- **Multiattack Swing Counts**:
  - `CR 0 – 1/4`: `1` attack (`Multiattack` is rare outside two light pokes).
  - `CR 1/2`: transitional (`1` strong attack or `2` light attacks).
  - `CR 1 – 4`: `2` attacks standard (`65–82%` of martial statblocks).
  - `CR 5 – 10`: `2–3` attacks (`87–95%`).
  - `CR 11+`: `3–4` attacks (`95%+`).
- **Legendary Action Costs**:
  - A creature has `3` legendary points per round. If a high-CR monster (`CR 15+`) has a single attack dealing `50–65` damage and exposes that full attack as a **1-action** legendary option, 3 legendary uses add `150–195` DPR on top of `Multiattack` (`> 200%` of CR budget, as seen on the printed _Jotun_). Price full heavy weapon/rock attacks as **`(Costs 2 Actions)`**, and keep 1-action options to movement, cantrips, perception, or light secondary jabs.
- **When to Tune vs. Re-CR vs. Stamp `reviewed`**:
  - **Tune stats to CR** (`adapt`): When adapting a 5e creature whose lore/tier expects its printed CR (e.g., an under-HP 2014 brute or slot-caster). Raise/lower HP to `expectedHp` and rescale attack dice so `stepDelta` reaches `0`.
  - **Re-CR to Effective CR** (`recr`): When a statblock's numbers already form a cohesive creature at another CR and changing its HP/damage would distort its design.
  - **Mark `balance: "reviewed: <reason>"`**: When `effectiveCr` matches `cr` (`stepDelta: 0`), `status` is flagged only for intentional extreme offense/defense asymmetry (e.g. a CR 5 glass-cannon mage with Def CR 2 / Off CR 8), and you want `rpg sim balance` to record the sign-off.

### Action Roleplay Guidance, Spellcasting Guardrails & `--pacing baseline`

`lib/domains/encounter-sim/action-guidance.ts` (`evaluateActionGuidance`) turns each creature's CR, role/subrole, and Niche Archetype into turn-by-turn GM guidance (shown in `<StatblockMonster />`'s balance drawer, `rpg lookup "<note>"`, and `rpg sim balance`):

1. **Two-Step Baseline Selection**:
   - Computes `floorDpr`, `targetDpr`, `ceilingDpr`, and `singleRoundCap` from the creature's printed CR, defensive asymmetry (`glass-caster` / `mobile-skirmisher`), and archetype tolerances.
   - Filters out actions that surpass `ceilingDpr` or `singleRoundCap` (marking AoEs and recharge bursts as `paced` with target/round caps, and over-budget/over-circle options as `surpasses-baseline`).
   - When _every_ viable combat action exceeds `ceilingDpr` (`impossibleToStayUnderBaseline`), selects the lowest-overshoot option and flags the offending action (`impossible-floor`) for statblock scaling or effective-CR budgeting.
   - Builds a 3-round combat rotation (`R1 -> R2 -> R3`) from the safe/paced combat pool that lands closest to `targetDpr`.
2. **Spellcasting Statblock Guardrails**:
   - Separates pre-combat wards (_mage armor_, _barkskin_, _false life_), combat spells (`blast`, `control`, `support`, `defense`), and non-combat utility spells (_light_/_lux_, _druidcraft_, _detect magic_, _zone of truth_) so utility spells never dilute combat turns.
   - Credits non-damaging `control`, `support`, and `defense` spells with CR-equivalent tactical weight so controllers and leaders open with signature spells instead of looking like 0-DPR turns.
   - Evaluates `Multiattack` "replace one attack with a use of Spellcasting" combos: recommends pairing reduced weapon attacks with control/defense/support spells, and flags `Multiattack + AoE blast` spikes (`multiattack-spell-spike`) when they breach `ceilingDpr`.
   - Flags spells that exceed `maxSpellCircleForCr(cr)` (`over-circle-spell`) or bypass CR HP curves (`save-or-die`: _disintegrate_, _forcecage_, _power word kill_).
3. **Simulator Baseline Pacing (`--pacing baseline|max`)**:
   - Pass `--pacing baseline` to `rpg sim run`, `suggest`, `plan`, `build`, `calibrate`, or `catalog check|suggest|adjust` so monsters cap AoE targets, pace burst turns, respect legendary DPR caps, and hold back flagged over-circle spells to match table roleplay.

---

## 4. Adjusting CR on the Go (`rpg sim scale` & `at CR <N>`)

When a creature fits a scene thematically—say, a _Dire Wolf_ (`CR 1`) for a Tier 2 party, or a _Frost Giant_ (`CR 8`) weakened into a young exile (`CR 5`)—use the signature-preserving scaler (`lib/domains/encounter-sim/monster-scale.ts`):

```sh
# Inspect a scaled statblock (dry run) by target CR or signed CR-ladder step delta:
rpg sim scale "Dire Wolf" --cr 5 --brief
rpg sim scale "Mage" --cr -2 --brief

# Save a permanent variant to worldbuilding/bestiary/homebrew/:
rpg sim scale "Dire Wolf" --cr 5 --name "Alpha Dire Wolf" --write

# Simulate an encounter with on-the-fly CR scaling (no file written):
rpg sim run --monster "Dire Wolf at CR 4:2" --brief
rpg sim run --monster "Goblin@cr=2:4" --monster "Hobgoblin Captain@cr=+1" --brief
```

### What `scaleMonsterStatblock` Adjusts Automatically

1. **Preserves the Niche Archetype Signature**: Keeps the base creature's `NicheArchetype`, relative HP ratio, DPR ratio, and AC offset within healthy bounds—so scaling a `glass-caster` up or down keeps it a glass caster, and scaling a `stacked-defender` keeps its high-AC tank profile.
2. **PB, Proficient Saves & Passives**: Updates Proficiency Bonus (`+2` at CR 0–4 through `+9` at CR 29–30), adds secondary save proficiencies when crossing into higher tiers (`CR 5+: ≥1`, `CR 9+: ≥2`, `CR 13+: ≥3`, `CR 17+: ≥4`), sheds excess save proficiencies when scaling down into `CR 0–4`, and shifts `pas_perception` / `pas_stealth`.
3. **Action-Economy & Skill Tiering**:
   - Sheds `Multiattack` when scaling down to `CR 0–1/4`; synthesizes `Multiattack` (2 swings) when scaling a single-attack martial creature up into `CR 2+`; scales swing counts (`2 ↔ 3`) across Tiers 2–4.
   - Prunes spells above the GMG _Spellcasting Template_ maximum circle (`CR 0–1: 1st`, `CR 2–4: 3rd`, `CR 5–8: 4th`, `CR 9–12: 6th`, `CR 13–16: 7th`, `CR 17–20: 8th`, `CR 21+: 9th`) when scaling down, and notes newly unlocked spell circles when scaling up.
   - Sheds `Legendary Resistance` and `legendary` actions when scaling a boss (`CR 5+`) down below `CR 3`.
4. **Idiomatic Dice & Closed-Loop HP**: Rewrites `+X to hit`, `DC Y`, and `avg (NdS + mod)` damage expressions into clean polyhedral dice (`d4..d12`) so 3-round DPR lands inside `[dprMin, dprMax]`, then solves ToV `expectedHp` in closed loop so `effectiveCr` matches the target CR (`stepDelta = 0`).

> **Scope rule (_GMG_ p. 216):** Mathematical and tier scaling works best within **±5 CR steps** of the baseline statblock. Across wider jumps (e.g. `CR 1/4 → CR 12`), review `changes.notes` and consider adding a signature AoE, reaction, or higher-circle spell appropriate to the new tier.

---

## 5. Fluid Statblocks: Foundation & Authoring Spec

The plugin's feature resolver (`lib/domains/statblocks/resolve-features.ts`), field mapper (`lib/domains/statblocks/monster-fields.ts`), and CR scaler (`lib/domains/encounter-sim/monster-scale.ts`) now include the core building blocks for **fluid statblocks**—single creature notes authored at a baseline CR that adapt their skills, actions, and numbers when called at another CR.

### Available Today in `rpg stat.monster` & `rpg feature.details`

1. **Per-Feature CR Gates (`min_cr` / `max_cr`)**:
   Any entry in `features:` (either a `ref:` or an inline feature) may declare `min_cr` and/or `max_cr` (`"1/4"`, `2`, `9`, etc.). Both `<StatblockMonster />` in Obsidian and `rpg sim` (`run`, `balance`, `scale`) automatically include the feature only when the statblock's active `cr` falls within `[min_cr, max_cr]`:

   ```yaml
   features:
     - ref: "@[[Bandit Traits]]#Dagger"
       max_cr: 1
     - name: Multiattack
       type: action
       min_cr: 2
       text: "The bandit makes {{ self.cr_num >= 8 ? 'three' : 'two' }} Scimitar attacks."
     - ref: "@[[Bandit Traits]]#Scimitar"
       min_cr: "1/2"
     - name: Smoke Bomb (Recharge 5–6)
       type: bonus
       min_cr: 5
       text: "The bandit hurls a smoke bomb (save DC {{ 8 + self.pb + self.abilities.dex }})."
   ```

2. **Automatic `self.cr_num` & `self.pb` Formula Variables**:
   Whenever a `stat.monster` has a numeric `cr`, `resolveStatFeatures` injects `self.cr_num` (`0.125`, `0.25`, `0.5`, `1..30`) and `self.pb` (`2..9`) into `{{ … }}` expressions across both inline features and shared `rpg feature.details` blocks—so attack bonuses (`+{{ self.pb + self.abilities.dex }} to hit`) and save DCs (`DC {{ 8 + self.pb + self.abilities.wis }}`) scale dynamically without hardcoding numbers.

3. **CR-Band `tiers:` Keys in `rpg feature.details`**:
   Shared `feature.details` blocks with `auto: "cr"` support range keys (`"0-1"`, `"2-4"`, `"5-8"`, `"9-12"`, `"13+"`, `"<=1/2"`) in addition to exact tier keys:

   ````markdown
   ```rpg feature.details
   name: Arcane Bolt
   type: action
   auto: "cr"
   tiers:
     0-1: { dice: "1d10" }
     2-4: { dice: "2d10" }
     5-8: { dice: "3d10" }
     9+:  { dice: "4d10" }
   ---
   *Ranged Spell Attack:* +{{ self.pb + self.abilities.int }} to hit, range 120 ft., one target. *Hit:* {{ dice }} force damage.
   ```
   ````

### Next-Phase UI Roadmap for Fluid Statblocks

With `scaleMonsterStatblock`, `min_cr`/`max_cr`, `self.cr_num`/`self.pb`, and `"<Monster> at CR <C>"` already working end-to-end in the domain and CLI layers, adding interactive fluid rendering in Obsidian requires only two thin UI/call surfaces:

1. **Call-site CR Override**: Allow `@[[Bandit]].stat(cr=4)` in notes and `[F:Bandit Veteran [[Bandit]]@cr=4]` in session logs to pass `{ cr: "4" }` into `scaleMonsterStatblock` before rendering `<StatblockMonster />`.
2. **Interactive CR Stepper on Fluid Cards**: Opt-in `fluid_cr: { min: "1/4", max: 8 }` on `rpg stat.monster` rendering a compact CR stepper bar (reusing `StatblockSummon`'s `controls` slot in `<StatblockMonster />`) that runs `scaleMonsterStatblock` live in memory as the GM steps CR up or down.
