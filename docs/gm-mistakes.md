# GM mistakes, and what guards against them

A log of mistakes an LLM Game Master made while running a session with
`rpg gm`, kept so that each one turns into a change in the guide
(`cli/rpg/gm/guide.md`, printed by `rpg gm guide`), the `/gm` command
(`.claude/commands/gm.md`) or the CLI, and is not made again. Each entry says
what went wrong, why, and what now prevents it. An entry marked **open** has
no guard yet.

Add an entry when the player corrects a mistake that a tool, a check or a
line of the guide could have caught. A mistake of judgement the rules leave
to the GM is not one; a fact that was in the notes and was not read is.

## Session "01. Journey to Wisdom's Path" (Tales of the Valiant), December 2026

### 1. What the party carries, said from memory

- **What happened.** The GM told the player "the party has no healing items".
  Kowyn's Bag (`adventuring/collected/magic/Kowyn's Bag.md`) lists a Healing
  Draft, and the log records it salvaged and tagged into the bag
  (`[Inv:Kowyn's Bag/[[Healing Draft]]+1]`). Asked about it, the GM then said
  the bag's note did not list it, again without reading it.
- **Why.** Nothing put the party's things in front of the GM: `rpg gm brief`
  showed HP, conditions and resources but no items, and a container's
  contents are in a note of its own that no command read.
- **Now.** `rpg gm inventory <session> [--grep word]` (`cli/rpg/gm/inventory.ts`)
  lists each PC's `character.inventory`, every named container they carry (an
  `rpg item.container` note, its sections and contents) and the log's
  `[Inv:]` changes, net across every log of the note, each marked when the
  note already lists the item (so a change is not counted twice). The brief
  points at it, and the guide's contract ("Established facts hold") and
  `/gm` say to read it before stating what the party has or lacks.
  **Fixed.**

### 2. Held reactions skipped, and a reaction at 0 HP missed

- **What happened.** The player answered a round with "hold it" for Lilith's
  reaction, meaning "ask me when it can trigger". The GM read it as "not
  used" and moved past a foe's attack on someone else in her reach (her
  Vanguard talent) and a foe leaving her reach. Separately, when Jacqui
  dropped to 0 HP, the GM did not notice that his prepared Last Strike (cast
  as a reaction when he drops to 0 HP) could trigger.
- **Why.** The guide said to stop for reactions, but nothing listed which
  reactions each PC has or what sets them off; the GM had to remember a
  talent's text and a spell's casting time. Triggers on the party's own state
  (0 HP, half HP, damage of a type) were not named at all.
- **Now.** `rpg gm reactions <session>` (`cli/rpg/gm/reactions.ts`) lists each
  PC's reactions with their trigger text: the basic opportunity attack, every
  feature whose text spends a reaction, and every prepared spell cast as a
  reaction (its `casting:` line). While a fight is open, `rpg gm brief` names
  them. The guide's "Reactions" section says to go down the list after every
  foe's action and every hit on a PC, that a held reaction is one to ask
  about, and that triggers on the party's own state count. **Fixed** (the
  list); the check itself is still the GM's to make.

### 3. New Scene wrote "SS22"

- **What happened.** `rpg gm play <s> "New Scene" --set n=S22` wrote
  `=> SS22 …`: the card's template is `=> S{{n}} {{title}}`.
- **Now.** A free slot that the template writes right after letters of its own
  takes its value without them when a number follows (`withoutPrefix` in
  `cli/rpg/gm/play.ts`): `n=S22` and `n=22` both write `S22`. **Fixed.**

### 4. A roll for an action landed after its outcome

- **What happened.** The GM wrote an action and its outcome in one
  `rpg gm say` (`@(Talon) …` then `=> …`) and rolled after;
  `rpg gm roll … --into log` appends at the end of the log, so the roll stood
  after the `=>` line, and the GM had to move it by hand with
  `rpg block --move-after/--move-before`. Once a move was reported to have
  duplicated an `@` block.
- **Now.** `rpg gm roll … --after @` puts the roll with the log's last action,
  `--after @Talon` with Talon's last action: after the `@` line and the rolls
  already under it, before its first `=>` (`actionRollSpot` in
  `lib/domains/session-log/log-blocks.ts`). The guide shows it, and says to
  write in the order play happens (`@` line, rolls, `=>`). The duplicate did
  not reproduce: `moveBlock` was tried on every block and line of the
  session's two logs and on hand-made logs, and kept every line exactly once
  (the backups show moves, not duplicates; one possible cause is a copy made with
  `--after` whose `--delete` was then refused because the block holds dice).
  `rpg block --move-*` now refuses to write a move that would add or lose a
  line. **Fixed** (placement); the duplicate is **not reproduced**.

### 5. Narration that decided for the player

- **What happened.** The GM's `=>` prose decided what the party did with
  things the player had not mentioned: "We took the beef down", "We left it
  where it was".
- **Why.** The contract said never to decide what a PC does, but the prose was
  not named: a closing line of narration felt like description, not a choice.
- **Now.** The guide's contract (item 4) and `/gm` say the prose tells what
  the characters perceive and what the player chose, never a choice the player
  did not make; stop the line before it and ask. **Guide only.**

### 6. A container's volume assumed

- **What happened.** The GM had a "jar of lamp oil" used up refilling three
  lanterns, without checking how much the jar held or how much a lantern
  takes.
- **Why.** The vault's container item notes (Jug or Pitcher, Flask or
  Tankard, Bottle, glass) carry no capacity, and the guide did not say to
  check one.
- **Now.** The guide says to check a container's capacity before something in
  it is used up (its item note, the rules), to say the figure assumed when
  none is written, and to write what is left; it gives the 5e SRD's container
  capacities for when the notes say nothing (jug or pitcher 1 gallon, bottle
  1½ pints, flask or tankard 1 pint, vial 4 ounces, waterskin 4 pints; a
  lantern burns 6 hours on a pint of oil). **Guide only.** **Open (vault):**
  the container item notes should carry their capacity, so `rpg lookup` and
  `rpg gm inventory` can show it; that is a change to the vault's notes, not
  to the plugin.

### 7. A place described from imagination

- **What happened.** The party reached Oakkeep Ruins. The GM described it as a
  tower of four storeys with a roof garden and a glass window, and prepared a
  dungeon in it, without reading the vault's site note
  (`atlas/slitters/caulkin/sites/Oakkeep Ruins.md`): a cracked tower against a
  mountain wall, two storeys standing, roofless, its basement joined to a
  passage into the mountain, with a map. The player corrected it; the line
  was rewritten and the prep dropped.
- **Why.** The guide told the GM to look up rules and statblocks, not places;
  the site was attached to no prep, so nothing put its note in front of the
  GM.
- **Now.** The guide's contract (item 5) says a place the party reaches has a
  note, to read before its first description or any prep in it. **Guide
  only.**

### 8. A whole log's fights given no XP

- **What happened.** In the session's second log three fights (Bram's Rock,
  the Gully Haze, Under the Oaks) closed with no XP written, though every
  fight of the first log had its tags. The player asked whether XP tracking
  was lost.
- **Why.** Nothing reminded the GM: the guide's "Running a fight" ended at the
  last blow, and the brief did not look back at closed fights.
- **Now.** `rpg gm brief` lists the note's fights that closed with no
  `[Name/XP+N]` tag before the next fight or scene (`fightsWithoutXp` in
  `cli/rpg/gm/commands.ts`), and the guide says how to award it. **Fixed.**

### 9. A spell offered without its priced components

- **What happened.** The GM offered Kowyn _Identify_ on the oak-leaf brooch.
  The spell needs a pearl worth 100 gp and an owl feather, cast as a ritual
  or not; nobody in the party has either. The player had to be told after.
- **Why.** The GM read the spell's effect, not its components, and did not
  hold them against what the party carries.
- **Now.** The guide's contract (item 3) says to check a spell's priced
  components against `rpg gm inventory` before offering it, and `/picks`
  says to grey an option the party cannot afford, with the reason. **Guide
  only.** **Open:** the picks page could read each spell's `components` and
  mark a priced one the party's inventory lacks.

### 10. A rest's recovery said from memory

- **What happened.** Planning the long rest at Oakkeep, the GM said every PC
  gets all their Hit Dice back. The vault's Long Rest rule
  (`topics/life-and-death/Healing.md`) gives back half the maximum, minimum
  one.
- **Why.** The GM searched the rules folders for the rest rules, did not find
  them there, and filled the gap from memory instead of searching the vault.
- **Now.** The guide's contract (item 3) names the Long Rest rule and the
  search for it, and `rpg gm picks <s> camp` states it on the page. **Guide
  only.**

### 11. `rpg gm say` ignored `--dry` and `--after`

- **What happened.** `rpg gm say <s> --file lines.txt --after b726.11 --dry`
  wrote the lines, and at the end of the log rather than after that line:
  `say` read neither option, though `rpg gm roll` takes `--after`.
- **Now.** `say` honours both: `--dry` prints the lines and where they would
  go and writes nothing; `--after b12`, `b12.3`, `@` or `@Talon` puts them
  where `roll --after` would. A test covers each. **Fixed.**
