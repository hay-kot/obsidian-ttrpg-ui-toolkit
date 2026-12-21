---
description: Build a page of each PC's options for the player to pick from (a round in a fight, what each does on a rest, questions a scene leaves open), with a Copy picks button, and show it as an artifact. Invoke when the player asks for an artifact or page of choices, or when a GM turn ends on a choice with many options per character.
argument-hint: "<session note> camp|turn|ask [what the scene asks]"
---

# /picks — a page of choices for the player

Arguments: $ARGUMENTS

The player decides faster from a page than from a list in chat: one card per
PC with every option the rules and their sheet allow, what each does, and a
**Copy picks** button whose text they paste back. `rpg gm picks` builds that
page from the vault. Below, `rpg` means `./rpg` at the vault's root.

## The three kinds

- **camp**: a long rest. Light activities (the vault's Long Rest rule:
  reading, talking, eating, standing watch, at most 2 hours; an hour of
  strenuous activity starts it over), every Campcraft activity under a
  "Campcraft Activities" folder (one a long rest) with its check worked out
  with the PC's own bonus and marked when the PC lacks what it requires (a
  tool, a settlement, a Contact; `--where settlement` in a town), the PC's
  ritual spells, and the features that offer a choice on a long rest (a
  changed spell list, Amalgam's form swap).
- **turn**: a round in a fight. Movement, the action (attacks, spells by
  their casting time, the basic actions), a target from the open fight's
  foes, the bonus action, the reaction (the `rpg gm reactions` list, "keep
  it; ask me" first), words said, notes.
  **When the fight has a battle map, build the turn page on it** (the
  owner's pick, 2026-12-21; it replaces a separate map artifact beside a
  plain page): `rpg gm picks "<s>" turn --map <level>.vtt.json [--token
"Kowyn@W21"]… [--focus P15:AE28] --out …`. One page, phone first: the real
  map (artwork, walls, fog of war, 60 ft darkvision by `--vision`) above a
  card a PC in initiative order. Everything is by tap: **Move on map** then a
  square walks that PC's token there round walls (the card and the copied
  text show the path and the feet, `move: W21 > Y20 (10 ft)`, Undo puts it
  back); **Aim on map** then a creature or a square sets the target and its
  square (an area's point of origin), marked on the map; the other fields are
  selects. While a card is armed a banner on the map says so (with Cancel);
  once the tap is done the page goes back to the card. A tap on the map with
  no card armed moves nothing. One strip under the map gives the initiative
  order and each square (a PC's chip goes to its card); the Copy bar sticks to
  the bottom with how many PCs have an action. The fog stays on (the header
  keeps only the vision select), the map takes 55% of a phone so a card
  peeks, and Says and Notes wait behind "+ Words or a note" (owner's picks,
  2026-12-21). Drag pans, pinch or +/− zooms,
  ⌖ fits `--focus` (else the tokens).
  Tokens come from the log's `[Mv:]` positions; give `--token` for anyone
  who has not moved yet, or to put someone elsewhere (the side is the log's:
  a party member is a PC). A creature bigger than Medium takes its size after the square,
  `--token "Kowyn@U22:L"` (T, S, M, L, H, G or squares a side): its token fills
  2×2 from that top-left square, and a `[Mv:]` for it names that square. The command's answer lists who stands where: check
  it against the fight before publishing. Foes cannot be moved from the page.
  Without a Dungeon Alchemist map the plain page stays.
- **ask**: questions only, all from `--spec` (the seals questionnaire kind).

## Steps

1. Build it bare and read what it made: `rpg --json gm picks "<s>" <kind>`.
2. Write an overlay with what this scene asks and the sheets can't know
   (`PicksOverlay` in `cli/rpg/gm/picks.ts`), in a scratch file:

   ```json
   {
     "title": "The long rest under the oaks (S23)",
     "subtitle": "where and when",
     "intro": ["**Where it stands:** …", "**Already chosen:** …"],
     "pcs": {
       "Talon": {
         "fields": [
           {
             "id": "noon",
             "short": "At noon",
             "label": "Now, on watch: …",
             "kind": "many",
             "free": true,
             "options": [{ "label": "Keep watching", "detail": "…" }]
           }
         ]
       },
       "Kowyn": {
         "fields": [
           { "id": "light", "label": "…", "kind": "many", "default": "Study a magic item for an hour", "options": [] }
         ]
       }
     },
     "questions": [
       {
         "id": "tisk-food",
         "short": "Tisk eats",
         "label": "Whose ration feeds Tisk?",
         "kind": "one",
         "free": true,
         "options": []
       }
     ],
     "dropQuestions": ["food"],
     "sections": [
       { "title": "What comes back at the end of the rest", "items": [{ "name": "Jacqui", "detail": "HP 9 → 15 · …" }] }
     ]
   }
   ```

   A field is `one` (a single choice), `many` (any of them) or `text`;
   `free: true` adds "Other (write it)"; `default` ticks what is already
   chosen (`many`: options joined by `|`); `blocked: "why"` greys an option
   but leaves it pickable; `recommended: true` marks one. A PC's new fields go
   at the top of its card; one with a built field's id replaces it where it
   stands; `drop` removes built fields. `short` is the label in the copied
   text.

3. `rpg gm picks "<s>" <kind> --spec overlay.json --out <scratchpad>/picks/index.html`.
4. Look at it before showing it: a screenshot at 390 px and at desktop width,
   and no console errors (Playwright is installed). For the map page, also
   tap Move on map and a square once and read `#pk-out`.
5. Show it as a private artifact (publish the file as `index.html`). For the
   same scene, republish to the same artifact so the link the player has
   keeps working; a new scene or a new rest gets a new one. Tell the player you
   **created** or **updated** it, never "published".
6. When the picks come back, play them in the order the rules put them (a
   watch before the next watch, a reaction at its trigger), through
   `rpg gm play|roll|say`, never by editing the log.

## What it must not do

- In secret mode the page is the player's: no prep, no hidden rolls, no
  reasoning from the notebook. State only what the characters know and what
  the rules say.
- Do not offer what the rules forbid without saying so: a spell whose
  components the party lacks (check `rpg gm inventory`), an activity needing a
  tool nobody has. Grey it with `blocked` and the reason. The camp page does
  this for tools itself: each card's tools line and each activity's "Your
  tools" say whether the PC is proficient and where the party carries one
  (carried, in a bag someone carries, with another PC, or none in the party's
  gear), and an activity whose only tools are known but not carried is greyed.
- Read the PCs' numbers from the brief and the log (`rpg log`), not memory:
  the sheet's slots are the maximum, the log's spent tags are what is left.
