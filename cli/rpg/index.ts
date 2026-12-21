/**
 * `rpg` — a headless, read-only CLI over the plugin's own calculations, for an
 * LLM (or you) in a terminal with the vault but no Obsidian.
 *
 *   rpg character "Talon Pallton"          the sheet, calculated: abilities, saves, skills, AC, HP, features, attacks…
 *   rpg log "01. Journey to Wisdom's Path" a session log's state: scenes, PCs' HP and conditions, combat, travel
 *   rpg map "Pointy Woods" --level 2 --around 33,-51 --radius 2
 *                                           a hex map's hexes (terrain, regions, places, marks); a battle map's squares
 *   rpg lookup "Kobolds"                   a compendium note: its blocks and text
 *   rpg search kobold                      notes whose names match
 *   rpg gm …                               run a session as its Game Master (rpg gm guide)
 *   rpg session …                          a session's files, and its lines of play
 *   rpg sim run|suggest|plan|catalog …     encounter simulator, suggestions and a party's encounter catalog (rpg sim --help)
 *
 * Reading commands write nothing. `rpg gm` writes a session's log and its GM
 * notebook; `rpg session` its saved lines (and, on switch, its notes).
 *
 * Options: --vault <path> (else $RPG_VAULT, else the vault the plugin sits in), --json.
 */

import { readFileSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { boot, type Ctx, findVault } from "./app";
import { blockCommand, listBlocks, renderBlock, renderBlocks } from "./commands/blocks";
import { characterSheet, renderCharacter } from "./commands/character";
import { renderTime, timeState } from "./commands/time";
import { renderUndo, undoNote } from "./commands/undo";
import { logState, renderLog } from "./commands/log";
import { lookupNote, renderLookup, searchNotes } from "./commands/lookup";
import { mapState, renderMap } from "./commands/map";
import { parseMark, parseRoute, renderRoute, routeReport, writeMapRender } from "./commands/map-render";
import {
  buildBattleMapArtifactFromNote,
  buildVttArtifactCommand,
  mountVttCommand,
  renderVttMount,
  renderVttSplit,
  renderVttUnmount,
  splitVttCommand,
  unmountVttCommand,
} from "./commands/vtt";
import {
  gmBrief,
  gmCards,
  gmMode,
  gmNote,
  gmNotebook,
  type GmOptions,
  gmPlay,
  gmPrep,
  gmReveal,
  gmRoll,
  gmSay,
} from "./gm/commands";
import { consult, renderPassages, renderShelf, shelf, systemRoot } from "./gm/consult";
import { partyInventory, renderInventory } from "./gm/inventory";
import { renderPicksMapPage } from "./gm/picks-map";
import { renderPicksPage } from "./gm/picks-page";
import { picksMapSetup } from "./gm/picks-map-setup";
import { squareName } from "lib/domains/battlemap/square-map";
import { applyOverlay, askSpec, campSpec, type PicksOverlay, turnSpec } from "./gm/picks";
import { partyReactions, renderReactions } from "./gm/reactions";
import GUIDE from "./gm/guide.md";
import { forkLine, listLines, listSessions, packSession, saveLine, switchLine, unpackSession } from "./session/lines";
import { manifest, renderManifest } from "./session/manifest";
import { simEntry } from "./sim";
import { giveTurn, tableLink, takeTurn } from "./session/table";

const HELP = `rpg — read your RPG vault as the plugin calculates it (read-only)

Usage:
  rpg character <note>                 the sheet, calculated
  rpg log <note> [--log N]             a session log's state (N: which log in the note, from 1)
  rpg map <note> [--level N] [--around q,r] [--radius N]
                                       a hex map's hexes, or a battle map's squares
  rpg map <note> --render map.html|map.svg|map.png [--level N] [--around q,r --radius N]
              [--mark "q,r=Text@red"]… [--route "q,r q,r …"] [--trail <session> [--log N]]
              [--title "…"] [--width 1600] [--packs <folder>]
                                       the map drawn as the plugin draws it, from the vault's hex
                                       packs: one HTML page (tiles and fonts embedded, ready to
                                       publish), an SVG, or a PNG (needs Playwright); --trail draws
                                       a session's [Mv: (q,r)] moves and marks the last one
  rpg map <note> --route "q,r q,r …" | --trail <session> [--level N]
                                       the route hex by hex, along the roads where they join two
                                       moves: terrain, height, road, what stands there, places
                                       near, and its six neighbours, to tell the journey truly
  rpg vtt mount <path> [--out file] [--png] [--recursive]
                                       assemble .dd2vtt bundle(s) on demand from .vtt.json + image
  rpg vtt unmount <path> [--force] [--recursive]
                                       delete mounted .dd2vtt bundle(s) that have a sibling .vtt.json
  rpg vtt split <path> [--image file] [--no-extract-image] [--remove] [--recursive]
                                       split .dd2vtt bundle(s) into lightweight .vtt.json + image
  rpg vtt artifact <path> [--out file.html] [--title "…"] [--token "[pc:|foe:]Name@C4"]…
                  [--view player|gm] [--vision 60] [--recursive]
                                       build a self-contained interactive HTML map with token movement,
                                       wall/door collision, clickable doors, and live Fog of War
  rpg lookup <note> [--full]           a note's blocks and text, as the compendium has it
  rpg search <words>                   notes whose names match
  rpg blocks <note> [--prose [--story]] [--scene S18] [--kind dialogue] [--last N] [--from b200] [--log N]
                                       a session log cut into blocks, each with an id (b12; a line: b12.3);
                                       --prose tells them as the prose view does (--story: prose only)
  rpg blocks <note> --grep "Doon"      only blocks whose lines hold the words (or /a regex/)
  rpg block <note> <id>                one block, its lines numbered, and its prose
  rpg block <note> <id> --explain      its rolls read back: faces, kept dice, modifier, natural d20,
                                       outcome, open effects, and anything that does not add up
  rpg block <note> <id> --move-after <id> | --move-before <id>
                                       move a block (or a line, b12.3) without changing it
  rpg block <note> <id> [--words "…"] [--text "…"] [--replace "…" --with "…"] [--tag "Time: +10m"]…
              [--untag Time]… [--delete] [--after "…"] [--before "…"] [--file <path>] [--dry] [--dice]
                                       change it in the note: --words keeps the line's lead and tags,
                                       --text replaces the line (or block), --tag sets a tag of that key;
                                       lines with dice are kept unless --dice (the log is the last one
                                       unless --log N)
  rpg time <note> [--log N]            the clock scene by scene, and scenes with no [Time:] tag
  rpg undo <note> [--list] [--to N] [--dry]
                                       the note as it was before the CLI's last write (the GM
                                       notebook too: its path under .gm/); again to redo

Game Master (the session's log and GM notebook are written; rpg gm guide explains):
  rpg gm guide                         how to run a session with these commands
  rpg gm brief <session>               where play stands, the GM's dials and lists, the notebook
  rpg gm cards <session> [words]       the GM Screen's cards, and their slots
  rpg gm play <session> <card> [--set name=value]… [--pick value]… --into log|"<prep title>"
                                       play a card: dice rolled here, lines written (--dry: its slots)
  rpg gm roll <session> <dice> [--label text] [--resist half|double] --into log|"<prep title>"
                                       2d6+3, d20+5 vs 14, 2d20kh1+6, 2d10*100; --resist: damage the target
                                       takes halved (resistance) or doubled (vulnerability)
              [--result N | --faces 12,3] --why "…" [--after b215]
                                       a roll not rolled here (the player's, or one forgotten): its
                                       faces chosen to come to N, or the faces given; marked "(by hand)",
                                       the reason kept in the notebook; --after puts it after that block
              [--after @ | --after @Talon]   with the last action's (or Talon's) rolls, before its =>
  rpg gm say <session> <line> | --file <path> [--after b12|b12.3|@|@Talon] [--dry]
                                       lines for the log (no dice in them); --after puts them after
                                       that block or line (or with an action's rolls); --dry shows them
  rpg gm picks <session> camp|turn|ask [--spec picks.json] [--out page.html] [--title "…"]
                                       a page of each PC's options to pick from, with a Copy picks
                                       button (camp: rest and Campcraft; turn: a round's actions;
                                       ask: questions from --spec); --json gives the spec to edit
  rpg gm picks <session> turn --map <level.vtt.json> [--token "[pc:|foe:]Name@C4"]… [--focus P15:AE28]
              [--vision 60] [--view gm]
                                       the turn page on the real battle map (fog of war, walls): tap
                                       "Move on map" or "Aim on map", then a square; tokens from the
                                       log's [Mv:] positions, --token for the rest (or to override)
  rpg gm consult <words> [--in folder]… [--limit N]
                                       passages of the books that hold the words
  rpg gm shelf <session>               what the vault holds, by folder
  rpg gm inventory <session> [--grep word]
                                       what the party carries: sheets, the containers they carry
                                       (Kowyn's Bag…) and the log's [Inv:] changes; read before you
                                       say what the party has or lacks
  rpg gm reactions <session>           each PC's reactions and what triggers them (features,
                                       prepared spells, opportunity attacks): check after every foe's action
  rpg gm prep <session> <title> [--note text]… [--when text] [--status idea|ready|used|dropped]
               [--attach note]… [--ask encounter|npc|scene|…] [--map note --level N --hex q,r]
                                       a prep draft in the notebook, made or changed
  rpg gm note <session> <text>         a standing note
  rpg gm notebook <session>            the notebook
  rpg gm mode <session> [secret|open]  where the notebook is kept
  rpg gm reveal <session> <title>|--all  hidden prep moved into the open notebook
  (rpg gm works on the note's last log block; --log N picks another, from 1)

Encounter simulator (seedable Monte Carlo over party notes and bestiary notes; rpg sim --help):
  rpg sim plan [<theme words>] [--habitat H] [--tag T]… [--limit N]
                                       a few encounters that fit: the catalog first, then a sweep (start here)
  rpg sim run --monster "<note>:<count>"… [--pc <note>]… [--brief] [--seed N] [--trials N] [--rounds N]
  rpg sim suggest [--difficulty easy|challenging|deadly] [--rank cr|outcome] [--base "<note>:<n>"]…
                  [--habitat H] [--type T] [--cr C] [--limit N] [--brief]
  rpg sim catalog init|draft|add|confirm|remove|check|suggest|list …
                                       a party's catalog of ready encounters, each stamped fit, too-easy or
                                       too-hard for the party (docs/encounter-catalog.md)
  rpg sim balance [<note>…] [--source official|adapted|wotc|kp5e|third-party]… [--status S]… [--niche K] [--brief]
                                       statblock balance against ToV CR benchmarks, official peers and niches

Sessions:
  rpg session list                     notes that are sessions
  rpg session manifest <session> [--full]
                                       what the session is made of, and what git does not carry
  rpg session save <session> [--note text]
  rpg session fork <session> <name> [--note text]
                                       start a line of play from here
  rpg session switch <session> <line>  put another line back in the vault
  rpg session lines <session>
  rpg session pack <session> [--line name] [--full] [--out file.zip]
  rpg session unpack <file.zip> [--force]

GM link (the player in Obsidian, a phone too; turns over the vault's GitHub branch; docs/gm-link.md):
  rpg table link <session> [--pr N]    the link the player pastes in the plugin's settings
  rpg table take <session>             after a pull: what the player said and added
  rpg table give <session> --note "what the GM tells the player"
                                       the turn given back (then commit and push)

Options:
  --vault <path>   the vault (default: $RPG_VAULT, else the one this plugin is in)
  --json           JSON instead of Markdown
  -h, --help       this help
`;

/** `sim` as the first token past the leading `--vault <v>` / `--vault=<v>` / `--json` globals, or -1. */
function simTokenIndex(argv: string[]): number {
  for (let i = 0; i < argv.length; i++) {
    const t = argv[i];
    if (t === "--json" || t.startsWith("--vault=")) continue;
    if (t === "--vault") {
      i++;
      continue;
    }
    return t === "sim" ? i : -1;
  }
  return -1;
}

async function main(): Promise<number> {
  // `rpg sim …` has its own strict flag parse (its usage errors exit 1): hand it every token but `sim`.
  const argv = process.argv.slice(2);
  const simAt = simTokenIndex(argv);
  if (simAt >= 0) {
    const log = console.log;
    console.log = console.debug = console.info = console.warn = () => {};
    return simEntry([...argv.slice(0, simAt), ...argv.slice(simAt + 1)], {
      out: (s) => log(s),
      err: (s) => process.stderr.write(s.endsWith("\n") ? s : s + "\n"),
    });
  }
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      vault: { type: "string" },
      json: { type: "boolean", default: false },
      level: { type: "string" },
      around: { type: "string" },
      radius: { type: "string" },
      log: { type: "string" },
      full: { type: "boolean", default: false },
      set: { type: "string", multiple: true },
      pick: { type: "string", multiple: true },
      into: { type: "string" },
      dry: { type: "boolean", default: false },
      label: { type: "string" },
      resist: { type: "string" },
      when: { type: "string" },
      status: { type: "string" },
      attach: { type: "string", multiple: true },
      ask: { type: "string" },
      map: { type: "string" },
      hex: { type: "string", multiple: true },
      note: { type: "string", multiple: true },
      file: { type: "string" },
      dice: { type: "boolean", default: false },
      all: { type: "boolean", default: false },
      in: { type: "string", multiple: true },
      limit: { type: "string" },
      line: { type: "string" },
      out: { type: "string" },
      force: { type: "boolean", default: false },
      pr: { type: "string" },
      prose: { type: "boolean", default: false },
      story: { type: "boolean", default: false },
      scene: { type: "string" },
      kind: { type: "string" },
      last: { type: "string" },
      from: { type: "string" },
      text: { type: "string" },
      words: { type: "string" },
      replace: { type: "string" },
      with: { type: "string" },
      tag: { type: "string", multiple: true },
      untag: { type: "string", multiple: true },
      delete: { type: "boolean", default: false },
      after: { type: "string" },
      before: { type: "string" },
      result: { type: "string" },
      faces: { type: "string" },
      why: { type: "string" },
      grep: { type: "string" },
      explain: { type: "boolean", default: false },
      render: { type: "string" },
      mark: { type: "string", multiple: true },
      route: { type: "string" },
      trail: { type: "string" },
      title: { type: "string" },
      spec: { type: "string" },
      where: { type: "string" },
      packs: { type: "string" },
      width: { type: "string" },
      "move-after": { type: "string" },
      "move-before": { type: "string" },
      list: { type: "boolean", default: false },
      to: { type: "string" },
      png: { type: "boolean", default: false },
      recursive: { type: "boolean", short: "r", default: false },
      image: { type: "string" },
      "no-extract-image": { type: "boolean", default: false },
      remove: { type: "boolean", default: false },
      token: { type: "string", multiple: true },
      view: { type: "string" },
      vision: { type: "string" },
      focus: { type: "string" },
      help: { type: "boolean", short: "h", default: false },
    },
  });
  const [command, ...rest] = positionals;
  if (values.help || !command) {
    process.stdout.write(HELP);
    return command || values.help ? 0 : 1;
  }
  const target = rest.join(" ").trim();
  // The plugin's code logs as it works: keep stdout for the answer.
  const log = console.log;
  console.log = console.debug = console.info = console.warn = () => {};
  const out = (value: unknown, md: () => string) => {
    log(values.json ? JSON.stringify(value, null, 2) : md());
  };

  if (command === "gm" && (rest[0] === "guide" || rest[0] === "help")) {
    log(GUIDE);
    return 0;
  }
  if (command === "vtt") {
    const [sub, ...more] = rest;
    const vttTarget = need(more.join(" ").trim(), "a file or folder");
    const vaultRoot = findVault(values.vault);
    switch (sub) {
      case "mount": {
        const mounted = mountVttCommand(vaultRoot, vttTarget, {
          out: values.out,
          png: values.png,
          recursive: values.recursive,
        });
        out(mounted, () => renderVttMount(mounted, vttTarget));
        return 0;
      }
      case "unmount": {
        const unmounted = unmountVttCommand(vaultRoot, vttTarget, {
          force: values.force,
          recursive: values.recursive,
        });
        out(unmounted, () => renderVttUnmount(unmounted, vttTarget));
        return 0;
      }
      case "split": {
        const split = splitVttCommand(vaultRoot, vttTarget, {
          image: values.image,
          noExtractImage: values["no-extract-image"],
          remove: values.remove,
          recursive: values.recursive,
        });
        out(split, () => renderVttSplit(split, vttTarget));
        return 0;
      }
      case "artifact": {
        const view = values.view === "gm" ? "gm" : "player";
        const art = buildVttArtifactCommand(vaultRoot, vttTarget, {
          out: values.out,
          title: values.title,
          tokens: values.token ?? [],
          view,
          vision: values.vision !== undefined ? Number(values.vision) : undefined,
          recursive: values.recursive,
        });
        out(
          art,
          () =>
            `Built interactive VTT artifact "${art.title}" (${art.levels} level${art.levels === 1 ? "" : "s"}, ${(art.bytes / 1e6).toFixed(2)} MB)\nWritten to ${art.output}`
        );
        return 0;
      }
      default:
        process.stderr.write(`Unknown: rpg vtt ${sub ?? ""}\n\n${HELP}`);
        return 1;
    }
  }
  const ctx: Ctx = boot(findVault(values.vault));
  if (command === "gm") {
    const [sub, a = "", ...more] = rest;
    const b = more.join(" ").trim();
    const o: GmOptions = {
      set: values.set ?? [],
      pick: values.pick ?? [],
      into: values.into,
      dry: values.dry,
      nth: Number(values.log ?? 0),
      label: values.label,
      resist: values.resist,
      when: values.when,
      status: values.status,
      attach: values.attach ?? [],
      ask: values.ask,
      map: values.map,
      level: values.level,
      hex: values.hex ?? [],
      note: values.note ?? [],
      file: values.file,
      dice: values.dice,
      all: values.all,
      result: values.result,
      faces: values.faces,
      why: values.why,
      after: values.after,
    };
    const session = () => need(a, "the session's note");
    let r: { value: unknown; text: string };
    switch (sub) {
      case "brief":
        r = await gmBrief(ctx, session(), o);
        break;
      case "cards":
        r = await gmCards(ctx, session(), b, o);
        break;
      case "play":
        r = await gmPlay(ctx, session(), need(b, "a card's name"), o);
        break;
      case "roll":
        r = await gmRoll(ctx, session(), need(b, "the dice (2d6+3)"), o);
        break;
      case "say":
        r = await gmSay(ctx, session(), b, o);
        break;
      case "prep":
        r = await gmPrep(ctx, session(), b, o);
        break;
      case "note":
        r = await gmNote(ctx, session(), b, o);
        break;
      case "notebook":
        r = await gmNotebook(ctx, session(), o);
        break;
      case "mode":
        r = await gmMode(ctx, session(), b);
        break;
      case "reveal":
        r = await gmReveal(ctx, session(), b, o);
        break;
      case "consult": {
        const found = consult(ctx, need(rest.slice(1).join(" "), "words to look for"), {
          under: values.in,
          limit: values.limit ? Number(values.limit) : undefined,
        });
        r = { value: found, text: renderPassages(found) };
        break;
      }
      case "inventory":
      case "items": {
        const inv = await partyInventory(ctx, session());
        r = { value: inv, text: renderInventory(inv, values.grep ?? (b || undefined)) };
        break;
      }
      case "reactions": {
        const rx = await partyReactions(ctx, session());
        r = { value: rx, text: renderReactions(rx) };
        break;
      }
      case "picks": {
        const kind = (b || "ask").toLowerCase();
        if (!["camp", "turn", "ask"].includes(kind))
          throw new Error(`rpg gm picks <session> camp|turn|ask (got "${kind}").`);
        if (values.where && !["wild", "settlement"].includes(values.where))
          throw new Error("--where takes wild or settlement.");
        let spec =
          kind === "camp"
            ? await campSpec(ctx, session(), { where: values.where as "wild" | "settlement" | undefined })
            : kind === "turn"
              ? await turnSpec(ctx, session())
              : await askSpec(ctx, session());
        if (values.spec) spec = applyOverlay(spec, JSON.parse(readFileSync(values.spec, "utf8")) as PicksOverlay);
        if (values.title) spec = { ...spec, title: values.title };
        if (values.json && !values.out) {
          r = { value: spec, text: "" };
          break;
        }
        let mapNote = "";
        let page: string;
        if (values.map) {
          if (kind !== "turn") throw new Error("--map goes with rpg gm picks <session> turn.");
          const setup = await picksMapSetup(ctx, session(), values.map, {
            tokens: values.token ?? [],
            focus: values.focus,
          });
          page = renderPicksMapPage(spec, {
            ...setup,
            view: values.view === "gm" ? "gm" : "player",
            vision: values.vision !== undefined ? Number(values.vision) : undefined,
          });
          mapNote = `On the map: ${setup.levels[0]?.tokens?.map((t) => `${t.name} ${t.side === "pc" ? "" : "(foe) "}@${squareName({ col: t.col, row: t.row })}`).join(", ") || "no tokens (give --token)"}.`;
        } else page = renderPicksPage(spec);
        const to = values.out ?? `picks-${kind}.html`;
        writeFileSync(to, page);
        const fields = spec.pcs.reduce((n, p) => n + p.fields.length, 0) + spec.questions.length;
        r = {
          value: { out: to, spec },
          text: `Wrote ${to}: ${spec.pcs.length} PC card${spec.pcs.length === 1 ? "" : "s"}, ${fields} fields, ${spec.questions.length} party question${spec.questions.length === 1 ? "" : "s"}. ${mapNote ? `${mapNote} ` : ""}Publish it as an artifact; the player pastes back what Copy picks writes.`,
        };
        break;
      }
      case "shelf": {
        const tree = shelf(ctx, systemRoot(ctx.note(session()).path));
        r = { value: tree, text: renderShelf(tree) };
        break;
      }
      default:
        process.stderr.write(`Unknown: rpg gm ${sub ?? ""}\n\n${HELP}`);
        return 1;
    }
    out(r.value, () => r.text);
    return 0;
  }
  if (command === "table") {
    const [sub, ...more] = rest;
    const ref = need(more.join(" ").trim(), "the session's note");
    let r: { value: unknown; text: string };
    if (sub === "link") r = tableLink(ctx, ref, values.pr ? Number(values.pr) : undefined);
    else if (sub === "take") r = takeTurn(ctx, ref);
    else if (sub === "give") r = giveTurn(ctx, ref, (values.note ?? []).join("\n\n"));
    else {
      process.stderr.write(`Unknown: rpg table ${sub ?? ""}\n\n${HELP}`);
      return 1;
    }
    out(r.value, () => r.text);
    return 0;
  }
  if (command === "session" || command === "sessions") {
    const [sub = "list", a = "", ...more] = rest;
    const b = more.join(" ").trim();
    const note = values.note?.[0];
    switch (sub) {
      case "list": {
        const found = listSessions(ctx);
        out(found, () => (found.length ? found.map((f) => `- ${f}`).join("\n") : "No session in this vault."));
        return 0;
      }
      case "manifest": {
        const m = manifest(ctx, need(a, "the session's note"));
        out(m, () => renderManifest(m, values.full));
        return 0;
      }
      case "save":
        log(saveLine(ctx, need(a, "the session's note"), note));
        return 0;
      case "fork":
        log(forkLine(ctx, need(a, "the session's note"), need(b, "a name for the new line"), note));
        return 0;
      case "switch":
        log(switchLine(ctx, need(a, "the session's note"), need(b, "the line to switch to")));
        return 0;
      case "lines":
        log(listLines(ctx, need(a, "the session's note")));
        return 0;
      case "pack":
        log(packSession(ctx, need(a, "the session's note"), { line: values.line, full: values.full, out: values.out }));
        return 0;
      case "unpack":
        log(unpackSession(ctx, need(a, "the zip"), values.force));
        return 0;
      default:
        process.stderr.write(`Unknown: rpg session ${sub}\n\n${HELP}`);
        return 1;
    }
  }
  switch (command) {
    case "character":
    case "char":
    case "sheet": {
      const sheet = await characterSheet(ctx, need(target, "a character note"));
      out(sheet, () => renderCharacter(sheet));
      return 0;
    }
    case "log":
    case "session": {
      const state = await logState(ctx, need(target, "a note with an rpg log"), Number(values.log ?? 1));
      out(state, () => renderLog(state));
      return 0;
    }
    case "blocks": {
      const o = {
        nth: values.log !== undefined ? Number(values.log) : undefined,
        prose: values.prose,
        story: values.story,
        scene: values.scene,
        kind: values.kind,
        last: values.last !== undefined ? Number(values.last) : undefined,
        from: values.from,
        grep: values.grep,
      };
      const v = listBlocks(ctx, need(target, "a note with an rpg log"), o);
      out(v, () => renderBlocks(v, o));
      return 0;
    }
    case "block": {
      const [note = "", id = ""] = rest;
      const o = {
        nth: values.log !== undefined ? Number(values.log) : undefined,
        text: values.text,
        words: values.words,
        replace: values.replace,
        with: values.with,
        tag: values.tag,
        untag: values.untag,
        delete: values.delete,
        after: values.after,
        before: values.before,
        file: values.file,
        dry: values.dry,
        dice: values.dice,
        explain: values.explain,
        moveAfter: values["move-after"],
        moveBefore: values["move-before"],
      };
      const v = blockCommand(ctx, need(note, "a note with an rpg log"), id, o);
      out(v, () => renderBlock(v, o));
      return 0;
    }
    case "time": {
      const v = timeState(
        ctx,
        need(target, "a note with an rpg log"),
        values.log !== undefined ? Number(values.log) : undefined
      );
      out(v, () => renderTime(v));
      return 0;
    }
    case "undo": {
      const o = { list: values.list, to: values.to !== undefined ? Number(values.to) : undefined, dry: values.dry };
      const v = undoNote(ctx, need(target, "the note to put back"), o);
      out(v, () => renderUndo(v, o));
      return 0;
    }
    case "map": {
      const around = values.around?.split(",").map((n) => parseInt(n, 10)) as [number, number] | undefined;
      if (values.render) {
        const mapRef = need(target, "a note with a map");
        if (/\.html?$/i.test(values.render)) {
          const battleArt = buildBattleMapArtifactFromNote(ctx, mapRef, values.render, {
            title: values.title,
            view: values.view === "gm" ? "gm" : "player",
            vision: values.vision !== undefined ? Number(values.vision) : undefined,
          });
          if (battleArt) {
            out(
              battleArt,
              () =>
                `Built interactive battle-map artifact "${battleArt.title}" (${(battleArt.bytes / 1e6).toFixed(2)} MB)\nWritten to ${battleArt.output}`
            );
            return 0;
          }
        }
        const drawn = await writeMapRender(ctx, mapRef, values.render, {
          level: values.level !== undefined ? Number(values.level) : undefined,
          around: around && around.length === 2 && around.every(Number.isFinite) ? around : undefined,
          radius: values.radius !== undefined ? Number(values.radius) : undefined,
          marks: (values.mark ?? []).map(parseMark),
          route: values.route ? parseRoute(values.route) : undefined,
          trail: values.trail,
          trailLog: values.log !== undefined ? Number(values.log) : undefined,
          title: values.title,
          packs: values.packs,
          width: values.width !== undefined ? Number(values.width) : undefined,
        });
        const summary = {
          file: drawn.file,
          note: drawn.note,
          level: drawn.level,
          hexes: drawn.hexes,
          tiles: drawn.tiles,
          problems: drawn.problems,
        };
        out(summary, () =>
          [
            `Drew ${drawn.note}${drawn.level ? ` (level ${drawn.level})` : ""}: ${drawn.hexes} hexes, ${drawn.tiles} tiles embedded.`,
            `Written to ${drawn.file}`,
            ...drawn.problems.map((p) => `- ${p}`),
          ].join("\n")
        );
        return 0;
      }
      if (values.route || values.trail) {
        const rep = await routeReport(ctx, need(target, "a note with a map"), {
          level: values.level !== undefined ? Number(values.level) : undefined,
          route: values.route ? parseRoute(values.route) : undefined,
          trail: values.trail,
          trailLog: values.log !== undefined ? Number(values.log) : undefined,
          packs: values.packs,
        });
        out(rep, () => renderRoute(rep));
        return 0;
      }
      const state = await mapState(ctx, need(target, "a note with a map"), {
        level: values.level !== undefined ? Number(values.level) : undefined,
        around: around && around.length === 2 && around.every(Number.isFinite) ? around : undefined,
        radius: values.radius !== undefined ? Number(values.radius) : undefined,
      });
      out(state, () => renderMap(state));
      return 0;
    }
    case "lookup":
    case "show": {
      const note = await lookupNote(ctx, need(target, "a note"), values.full);
      out(note, () => renderLookup(note));
      return 0;
    }
    case "search": {
      const found = searchNotes(ctx, need(target, "words to search for"));
      out(found, () => (found.length ? found.map((f) => `- ${f}`).join("\n") : "Nothing matches."));
      return 0;
    }
    default:
      process.stderr.write(`Unknown command "${command}".\n\n${HELP}`);
      return 1;
  }
}

function need(value: string, what: string): string {
  if (!value) throw new Error(`Give ${what}.`);
  return value;
}

main().then(
  // Exit once stdout has drained: a pipe takes writes asynchronously, and a large document (a run's
  // per-trial arrays) would otherwise be cut off at the pipe's buffer size.
  (code) => process.stdout.write("", () => process.exit(code)),
  (err) => {
    process.stderr.write(`rpg: ${err instanceof Error ? err.message : String(err)}\n`);
    process.exit(2);
  }
);
