/**
 * Concise, scoped help strings for `rpg` and each top-level command group.
 */

export const ROOT_HELP = `rpg — headless CLI over your RPG vault (Markdown by default; --json for JSON)

Compendium & Character Sheets (read-only):
  rpg character <note>                 calculated PC sheet (aliases: char, sheet)
  rpg lookup <note> [--full]           note frontmatter, rpg blocks, prose & CR baseline (alias: show)
  rpg search <words>                   find notes whose names/paths match
  rpg consult <words> [--in folder]…   search passages by heading across the vault
  rpg shelf [<session-or-folder>]      list what the vault holds, folder by folder

Authoring & Auditing (dry run by default; --write saves):
  rpg statblock <cmd> …                show | scale | balance | roles | homebrew | equivalents | templates | lineages
                                       (aliases: stat, monster; see: rpg statblock --help)
  rpg spell <cmd> …                    show | rolls | adjust
                                       (alias: spells; see: rpg spell --help)
  rpg world [audit] [<folder>] …       read-only causality audit & mobile feedback HTML (see: rpg world --help)

Encounters & Simulation:
  rpg sim <cmd> …                      plan | run | suggest | build | calibrate  (see: rpg sim --help)
  rpg catalog <action> …               init | list | suggest | check | draft | add | adjust | confirm | prepare | use…
                                       (party encounter catalog; see: rpg catalog --help)

Session Logs, Maps & Live Play:
  rpg log [<cmd>] <session> …          [state] | blocks | block | edit | move | explain | time  (see: rpg log --help)
  rpg map [<cmd>] <note> …             [inspect] | route | render | vtt  (alias: rpg vtt; see: rpg map --help)
  rpg gm <cmd> <session> …             guide | brief | cards | play | roll | say | picks | inventory | reactions | prep…
                                       (see: rpg gm --help, or rpg gm guide for the full GM contract)
  rpg session <cmd> …                  list | manifest | save | fork | switch | lines | pack | unpack  (rpg session --help)
  rpg handoff <cmd> <session> …        link | take | give  (GitHub turn relay; alias: table; rpg handoff --help)
  rpg undo <note> [--list] [--to N]    restore a note from .rpg-backups/cli (undo again to redo)

Global options:
  --vault <path>   vault root (default: $RPG_VAULT, else the vault this plugin sits in)
  --json           output JSON instead of Markdown
  -h, --help       show help for rpg or any command group (e.g. rpg statblock --help)
`;

export const CHARACTER_HELP = `rpg character (aliases: char, sheet) — calculated character sheet

Usage:
  rpg character "<note>" [--vault <path>] [--json]
`;

export const LOOKUP_HELP = `rpg lookup (alias: show) — read a vault note's frontmatter, rpg blocks, prose, and monster baseline

Usage:
  rpg lookup "<note>" [--full] [--vault <path>] [--json]
`;

export const SEARCH_HELP = `rpg search — find vault notes whose path or name matches all words

Usage:
  rpg search <words> [--vault <path>] [--json]
`;

export const CONSULT_HELP = `rpg consult — full-text passage search by heading across the vault

Usage:
  rpg consult <words> [--in <folder>]… [--limit <n>] [--vault <path>] [--json]
`;

export const SHELF_HELP = `rpg shelf — overview of vault folders and note counts

Usage:
  rpg shelf [<session-or-folder>] [--vault <path>] [--json]
`;

export const UNDO_HELP = `rpg undo — restore a note from the CLI's .rpg-backups/cli history (or redo)

Usage:
  rpg undo "<note>" [--list] [--to <n>] [--dry] [--vault <path>] [--json]
`;

export const LOG_HELP = `rpg log — inspect or edit session log blocks, rolls, and scene clocks
(Defaults to the note's last rpg log block; pass --log N to pick another, from 1.)

Usage:
  rpg log [state] "<session>" [--log N]
    folded session state: scenes, party HP/AC/conditions/spent resources, foes, combat, journey, clock, tail
  rpg log blocks "<session>" [--prose [--story]] [--scene S18] [--kind dialogue] [--last N] [--from b200] [--grep "…"] [--log N]
    log cut into blocks with ids (b12; line: b12.3); --prose formats as prose view (--story omits mechanics)
  rpg log block "<session>" <id> [--log N]
    inspect one block (b12 or b12.3), its numbered lines, and its prose
  rpg log explain "<session>" <id> [--log N]
    read back a block's rolls: faces, kept dice, modifier, natural d20, outcome, open effects, and mismatches
  rpg log move "<session>" <id> (--after <target-id> | --before <target-id>) [--dry] [--log N]
    move a block or line without changing its text
  rpg log edit "<session>" <id> [--words "…"] [--text "…"] [--replace "…" --with "…"] [--tag "Time: +10m"]…
               [--untag Time]… [--delete] [--after "…"] [--before "…"] [--file <path>] [--dry] [--dice] [--log N]
    edit a block or line in place (refuses lines with dice unless --dice; backed up for rpg undo)
  rpg log time "<session>" [--log N]
    scene-by-scene clock and scenes missing a [Time:] tag
`;

export const VTT_HELP = `rpg map vtt (alias: rpg vtt) — Universal VTT (.dd2vtt / .vtt.json) bundles and interactive battle maps

Usage:
  rpg map vtt mount <path> [--out file] [--png] [--recursive]
    assemble .dd2vtt bundle(s) on demand from .vtt.json + image
  rpg map vtt unmount <path> [--force] [--recursive]
    delete mounted .dd2vtt bundle(s) that have a sibling .vtt.json
  rpg map vtt split <path> [--image file] [--no-extract-image] [--remove] [--recursive]
    split .dd2vtt bundle(s) into lightweight .vtt.json + image
  rpg map vtt artifact <path> [--out file.html] [--title "…"] [--token "[pc:|foe:]Name@C4"]… [--view player|gm] [--vision 60] [--recursive]
    build a self-contained interactive HTML battle map with walls, doors, tokens, and Fog of War
`;

export const MAP_HELP = `rpg map — inspect hex/battle maps, trace travel routes, render maps, or manage VTT bundles

Usage:
  rpg map [inspect] "<note>" [--level N] [--around q,r] [--radius N]
    read a hex map's hexes (terrain, height, paths, regions, places) or a battle map's grid
  rpg map route "<note>" (--route "q,r q,r …" | --trail "<session>" [--log N]) [--level N] [--packs <folder>]
    describe a route hex by hex along roads: terrain, height, features, nearby places, and neighbours
  rpg map render "<note>" <out.html|out.svg|out.png> [--level N] [--around q,r --radius N]
                 [--mark "q,r=Text@red"]… [--route "q,r q,r …"] [--trail "<session>" [--log N]]
                 [--title "…"] [--width 1600] [--packs <folder>] [--view player|gm] [--vision 60]
    render a self-contained HTML page, SVG, or PNG (Playwright) from the vault's hex packs or battle map
  rpg map vtt mount|unmount|split|artifact <path> [flags]
    manage .dd2vtt / .vtt.json battle-map bundles and HTML artifacts (also: rpg vtt …)
`;

export const GM_HELP = `rpg gm — run a session as its Game Master (writes the session log and GM notebook)
Read \`rpg gm guide\` first for the full Game Master contract and workflow.

Usage:
  rpg gm guide                         full instructions and contract for running a session
  rpg gm brief "<session>"             mode, prefs, dials, lists, open effects, notebook, and folded log
  rpg gm cards "<session>" [words]     search the GM Screen's cards and their slots
  rpg gm play "<session>" "<card>" [--set name=value]… [--pick value]… --into log|"<prep title>" [--dry]
  rpg gm roll "<session>" "<dice>" [--label "…"] [--resist half|double] --into log|"<prep title>"
              [--result N | --faces 12,3] [--why "…"] [--after b215|@|@Talon]
  rpg gm say "<session>" "<line>" | --file <path> [--into log|"<prep title>"] [--after b12|b12.3|@|@Talon] [--dry] [--dice]
  rpg gm picks "<session>" camp|turn|ask [--spec picks.json] [--out page.html] [--title "…"] [--where wild|settlement]
  rpg gm picks "<session>" turn --map <level.vtt.json> [--token "[pc:|foe:]Name@C4"]… [--focus P15:AE28] [--vision 60] [--view gm]
  rpg gm inventory "<session>" [--grep word]   party sheets, carried containers, and [Inv:] changes (alias: items)
  rpg gm reactions "<session>"                 each PC's reactions and triggers
  rpg gm prep "<session>" "<title>" [--note "…"]… [--when "…"] [--status idea|ready|used|dropped]
              [--attach "<note>"]… [--ask encounter|npc|scene|…] [--map "<note>" --level N --hex q,r]
  rpg gm note "<session>" "<text>"             append a standing note to the notebook
  rpg gm notebook "<session>"                  read the GM notebook
  rpg gm mode "<session>" [secret|open]        inspect or switch notebook mode
  rpg gm reveal "<session>" "<title>"|--all    move hidden prep into the open notebook
  rpg gm consult <words> [--in folder]…        alias for \`rpg consult\`
  rpg gm shelf ["<session>"]                   alias for \`rpg shelf\`
  (Defaults to the note's last rpg log block; --log N picks another, from 1.)
`;

export const SESSION_HELP = `rpg session (alias: sessions) — manage session files, saved lines of play, and zip archives

Usage:
  rpg session list
  rpg session manifest "<session>" [--full]
  rpg session save "<session>" [--note "…"]
  rpg session fork "<session>" <name> [--note "…"]
  rpg session switch "<session>" <line>
  rpg session lines "<session>"
  rpg session pack "<session>" [--line <name>] [--full] [--out file.zip]
  rpg session unpack <file.zip> [--force]
`;

export const HANDOFF_HELP = `rpg handoff (alias: table) — turn handoff over a GitHub branch (GM link; see docs/gm-link.md)

Usage:
  rpg handoff link "<session>" [--pr N]              the link the player pastes in Obsidian settings
  rpg handoff take "<session>"                       after git pull: what the player said and added
  rpg handoff give "<session>" --note "GM message"   hand the turn back (then commit and push)
`;

export const WORLD_HELP = `rpg world — read-only causality-first worldbuilding audit (The Grainbound framework)
Reads existing atlas notes and merged \`rpg map\` hex grids without modifying canon files.

Usage:
  rpg world [audit] [<folder-or-note>] [--map "<note>"] [--level <N>] [--html <out.html>] [--title "…"] [--topic <id>] [--packs <folder>] [--json]
`;
