---
description: Create, adapt, audit, balance, or CR-scale Tales of the Valiant monster, NPC, and summon statblocks (`rpg stat.monster`, `rpg stat.summon`) using `rpg statblock balance`, `rpg statblock scale`, `adapt_tov_statblocks.py`, and `docs/statblock-adaptation-and-scaling.md`.
---

# Creating, Adapting & Scaling Statblocks

Arguments: $ARGUMENTS

Read `docs/statblock-adaptation-and-scaling.md` for the full ToV conversion rules, the 8 empirical Niche Archetype baselines, on-the-go CR scaling, and the fluid statblock specification.

## 1. Adapt or Audit Imported Statblocks

1. From the vault root, run the automated ToV prose & PDF-artifact script:
   ```sh
   python3 tools/bestiary/adapt_tov_statblocks.py <traits-or-bestiary-path> --check
   python3 tools/bestiary/adapt_tov_statblocks.py <traits-or-bestiary-path> --write
   ```
2. Route generic / `Humanoid (Any Lineage)` NPCs to `<system>/worldbuilding/bestiary/npcs/`, keep humanoid monster species & named villains in `bestiary/families/humanoids/`, and convert `CR —` formula summons to `rpg stat.summon`.
3. Assign roles and measure CR balance:
   ```sh
   node cli/dist/rpg.cjs statblock roles "<note-or-folder>" --write
   node cli/dist/rpg.cjs statblock balance "<note-or-folder>" --brief
   ```

## 2. Scale a Monster's CR on the Go

```sh
# Dry-run scaled statblock & before/after balance check (target CR or signed step shift):
node cli/dist/rpg.cjs statblock scale "<note>" --cr <target|+N|-N> --brief

# Write a permanent scaled draft to worldbuilding/bestiary/homebrew/<New Name>.md:
node cli/dist/rpg.cjs statblock scale "<note>" --cr <target> --name "<New Name>" --write

# Simulate an encounter with live CR scaling (no file written):
node cli/dist/rpg.cjs sim run --monster "<note> at CR <C>[:<count>]" --brief
```

## 3. Author Fluid Statblocks

- Gate features by CR band with `min_cr` and `max_cr` on `features:` entries.
- Use `{{ self.pb }}` and `{{ self.cr_num }}` in feature prose (`+{{ self.pb + self.abilities.str }} to hit`, `DC {{ 8 + self.pb + self.abilities.wis }}`).
- Pair `auto: "cr"` with range keys (`0-1`, `2-4`, `5-8`, `9+`) in shared `rpg feature.details` `tiers:`.
