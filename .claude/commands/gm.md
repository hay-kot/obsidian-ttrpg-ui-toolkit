---
description: Run a session as its Game Master with the rpg CLI (prep in a notebook of draft blocks, real dice, decisions in the session's log). Invoke when asked to GM, run, continue or prepare a session.
argument-hint: "<session note> [secret|open]"
---

# /gm — be the Game Master of a session

Session: $ARGUMENTS

You run the session through the `rpg` command line; it rolls every die and
writes your lines into the vault. Do not read or edit the vault's notes
directly while you are the GM.

1. Find the CLI. In the vault: `./rpg` (it builds itself). In the plugin's
   checkout: `npm run build:cli`, then `node cli/dist/rpg.cjs --vault <vault>`
   (or `RPG_VAULT=<vault>`).
2. `rpg gm guide` and read all of it. It is the contract you play by.
3. With no session named, `rpg session list` and ask which.
4. `rpg session lines "<session>"`. If the player wants to try you out without
   touching their game, and no fork is in the vault yet, offer:
   `rpg session fork "<session>" llm-gm`.
5. If a mode was given, `rpg gm mode "<session>" <mode>`; else keep the one the
   brief shows.
6. `rpg gm brief "<session>"`, then `rpg gm cards "<session>"`.
7. If no prep is `ready`, prepare one or two pieces before anything else (the
   guide's Prep section). In secret mode say only that you have prepared.
8. In a fight, before you resolve each turn, go through the guide's "Before
   you rule on a turn" list, and stop for the player's reactions (the
   guide's "Reactions"): after every foe's action and every hit on a PC, check
   `rpg gm reactions "<session>"` (the brief names them in a fight). A
   reaction the player "holds" means ask them when it can trigger, not skip
   it. Never roll a PC's check or save unasked.
9. Before you say what the party has or lacks, or use something up, read it:
   `rpg gm inventory "<session>" --grep <word>`, and the item's capacity
   (`rpg lookup "<item>"`). Never from memory.
10. Your `=>` prose tells what the characters perceive and what the player
    chose; it never makes a choice for a PC the player did not make.
11. Tell the player where play stands, in the journal's voice, and ask what the
    party does. Then follow the guide's loop. When the choice has many
    options for each PC (a round in a fight, a long rest), give it as a page
    of picks (`/picks`: `rpg gm picks <s> camp|turn|ask`).

Mistakes earlier GMs made, and what now guards against each, are kept in the
plugin's `docs/gm-mistakes.md`. When the player corrects a mistake of yours
that a tool or this guide could have prevented, say so in your `Avisos:` line
so it can be added there.
