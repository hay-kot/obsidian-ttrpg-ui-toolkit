/**
 * Core dispatcher for `rpg`: strict per-command flag validation, scoped `--help`,
 * Markdown output by default (`--json` for JSON), and clear redirect hints for
 * relocated commands.
 */

import { readFileSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { squareName } from "lib/domains/battlemap/square-map";
import { boot, type Ctx, findVault } from "./app";
import { catalogEntry } from "./catalog";
import { blockCommand, listBlocks, renderBlock, renderBlocks } from "./commands/blocks";
import { characterSheet, renderCharacter } from "./commands/character";
import { logState, renderLog } from "./commands/log";
import { lookupNote, renderLookup, searchNotes } from "./commands/lookup";
import { mapState, renderMap } from "./commands/map";
import { parseMark, parseRoute, renderRoute, routeReport, writeMapRender } from "./commands/map-render";
import { renderTime, timeState } from "./commands/time";
import { renderUndo, undoNote } from "./commands/undo";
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
import { consult, renderPassages, renderShelf, resolveShelfRoot, shelf } from "./gm/consult";
import GUIDE from "./gm/guide.md";
import { partyInventory, renderInventory } from "./gm/inventory";
import { applyOverlay, askSpec, campSpec, type PicksOverlay, turnSpec } from "./gm/picks";
import { renderPicksMapPage } from "./gm/picks-map";
import { picksMapSetup } from "./gm/picks-map-setup";
import { renderPicksPage } from "./gm/picks-page";
import { partyReactions, renderReactions } from "./gm/reactions";
import {
  CHARACTER_HELP,
  CONSULT_HELP,
  GM_HELP,
  HANDOFF_HELP,
  LOG_HELP,
  LOOKUP_HELP,
  MAP_HELP,
  ROOT_HELP,
  SEARCH_HELP,
  SESSION_HELP,
  SHELF_HELP,
  UNDO_HELP,
  VTT_HELP,
  WORLD_HELP,
} from "./help";
import { forkLine, listLines, listSessions, packSession, saveLine, switchLine, unpackSession } from "./session/lines";
import { manifest, renderManifest } from "./session/manifest";
import { giveTurn, tableLink, takeTurn } from "./session/table";
import { simEntry, type SimIo } from "./sim";
import { spellEntry } from "./spell";
import { statblockEntry } from "./statblock";
import { worldEntry } from "./world";

export class CliUsageError extends Error {
  readonly help: string;
  readonly scope: string;
  constructor(scope: string, message: string, help: string) {
    super(message);
    this.name = "CliUsageError";
    this.scope = scope;
    this.help = help;
  }
}

const CLI_OPTIONS = {
  vault: { type: "string" },
  json: { type: "boolean" },
  level: { type: "string" },
  around: { type: "string" },
  radius: { type: "string" },
  log: { type: "string" },
  full: { type: "boolean" },
  set: { type: "string", multiple: true },
  pick: { type: "string", multiple: true },
  into: { type: "string" },
  dry: { type: "boolean" },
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
  dice: { type: "boolean" },
  all: { type: "boolean" },
  in: { type: "string", multiple: true },
  limit: { type: "string" },
  line: { type: "string" },
  out: { type: "string" },
  force: { type: "boolean" },
  pr: { type: "string" },
  prose: { type: "boolean" },
  story: { type: "boolean" },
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
  delete: { type: "boolean" },
  after: { type: "string" },
  before: { type: "string" },
  result: { type: "string" },
  faces: { type: "string" },
  why: { type: "string" },
  grep: { type: "string" },
  explain: { type: "boolean" },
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
  list: { type: "boolean" },
  to: { type: "string" },
  png: { type: "boolean" },
  recursive: { type: "boolean", short: "r" },
  image: { type: "string" },
  "no-extract-image": { type: "boolean" },
  remove: { type: "boolean" },
  token: { type: "string", multiple: true },
  view: { type: "string" },
  vision: { type: "string" },
  focus: { type: "string" },
  help: { type: "boolean", short: "h" },
} as const;

const COMMON = ["vault", "json", "help"] as const;
const LOG_SUBCOMMANDS = new Set(["state", "blocks", "block", "edit", "move", "explain", "time"]);
const MAP_SUBCOMMANDS = new Set(["inspect", "show", "route", "render", "vtt"]);

/** Finds the index of the primary command token past leading `--vault` / `--json` globals. */
function primaryCommandIndex(argv: string[]): number {
  for (let i = 0; i < argv.length; i++) {
    const t = argv[i];
    if (t === "--json" || t.startsWith("--vault=")) continue;
    if (t === "--vault") {
      i++;
      continue;
    }
    if (t.startsWith("-")) continue;
    return i;
  }
  return -1;
}

/** Normalizes negative coordinate/number arguments (`--around -3,5`) so strict `parseArgs` does not treat `-3` as a flag. */
function normalizeSignedFlagValues(argv: string[]): string[] {
  const numericValueFlags = new Set(["--around", "--hex", "--to", "--result", "--faces"]);
  const out: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    if (numericValueFlags.has(argv[i]) && i + 1 < argv.length && /^-\d/.test(argv[i + 1])) {
      out.push(`${argv[i]}=${argv[i + 1]}`);
      i++;
    } else {
      out.push(argv[i]);
    }
  }
  return out;
}

function scopedHelpOf(command?: string, sub?: string): string {
  switch (command) {
    case "character":
    case "char":
    case "sheet":
      return CHARACTER_HELP;
    case "lookup":
    case "show":
      return LOOKUP_HELP;
    case "search":
      return SEARCH_HELP;
    case "consult":
      return CONSULT_HELP;
    case "shelf":
      return SHELF_HELP;
    case "undo":
      return UNDO_HELP;
    case "log":
      return LOG_HELP;
    case "vtt":
      return VTT_HELP;
    case "map":
      return sub === "vtt" ? VTT_HELP : MAP_HELP;
    case "gm":
      return GM_HELP;
    case "session":
    case "sessions":
      return SESSION_HELP;
    case "handoff":
    case "table":
      return HANDOFF_HELP;
    case "world":
      return WORLD_HELP;
    default:
      return ROOT_HELP;
  }
}

function need(value: string, what: string, scope: string, help: string): string {
  if (!value.trim()) throw new CliUsageError(scope, `Give ${what}.`, help);
  return value.trim();
}

function checkFlags(given: string[], allowed: readonly string[], scope: string, help: string): void {
  const set = new Set([...COMMON, ...allowed]);
  for (const flag of given) {
    if (!set.has(flag)) {
      throw new CliUsageError(scope, `--${flag} is not a flag of \`${scope}\`.`, help);
    }
  }
}

function runVtt(
  vaultPath: string | undefined,
  sub: string | undefined,
  more: string[],
  values: Record<string, any>,
  given: string[],
  out: (val: unknown, md: () => string) => void
): number {
  const scope = "rpg map vtt";
  if (!sub || sub === "help") {
    throw new CliUsageError(scope, "Give a vtt action: mount, unmount, split or artifact.", VTT_HELP);
  }
  const vttTarget = need(more.join(" "), "a file or folder", `${scope} ${sub}`, VTT_HELP);
  const vaultRoot = findVault(vaultPath);
  switch (sub) {
    case "mount": {
      checkFlags(given, ["out", "png", "recursive"], `${scope} mount`, VTT_HELP);
      const mounted = mountVttCommand(vaultRoot, vttTarget, {
        out: values.out,
        png: Boolean(values.png),
        recursive: Boolean(values.recursive),
      });
      out(mounted, () => renderVttMount(mounted, vttTarget));
      return 0;
    }
    case "unmount": {
      checkFlags(given, ["force", "recursive"], `${scope} unmount`, VTT_HELP);
      const unmounted = unmountVttCommand(vaultRoot, vttTarget, {
        force: Boolean(values.force),
        recursive: Boolean(values.recursive),
      });
      out(unmounted, () => renderVttUnmount(unmounted, vttTarget));
      return 0;
    }
    case "split": {
      checkFlags(given, ["image", "no-extract-image", "remove", "recursive"], `${scope} split`, VTT_HELP);
      const split = splitVttCommand(vaultRoot, vttTarget, {
        image: values.image,
        noExtractImage: Boolean(values["no-extract-image"]),
        remove: Boolean(values.remove),
        recursive: Boolean(values.recursive),
      });
      out(split, () => renderVttSplit(split, vttTarget));
      return 0;
    }
    case "artifact": {
      checkFlags(given, ["out", "title", "token", "view", "vision", "recursive"], `${scope} artifact`, VTT_HELP);
      const view = values.view === "gm" ? "gm" : "player";
      const art = buildVttArtifactCommand(vaultRoot, vttTarget, {
        out: values.out,
        title: values.title,
        tokens: values.token ?? [],
        view,
        vision: values.vision !== undefined ? Number(values.vision) : undefined,
        recursive: Boolean(values.recursive),
      });
      out(
        art,
        () =>
          `Built interactive VTT artifact "${art.title}" (${art.levels} level${art.levels === 1 ? "" : "s"}, ${(art.bytes / 1e6).toFixed(2)} MB)\nWritten to ${art.output}`
      );
      return 0;
    }
    default:
      throw new CliUsageError(scope, `Unknown subcommand "${sub}" (use mount, unmount, split or artifact).`, VTT_HELP);
  }
}

export async function runCli(
  argv: string[],
  io: SimIo = {
    out: (s) => {
      process.stdout.write(s.endsWith("\n") ? s : `${s}\n`);
    },
    err: (s) => {
      process.stderr.write(s.endsWith("\n") ? s : `${s}\n`);
    },
  },
  ctxOverride?: Ctx
): Promise<number> {
  const savedLog = console.log;
  const savedDebug = console.debug;
  const savedInfo = console.info;
  const savedWarn = console.warn;
  console.log = console.debug = console.info = console.warn = () => {};

  const safeIo: SimIo = {
    out: (s) => io.out(s),
    err: (s) => io.err(s),
  };

  try {
    const cmdIdx = primaryCommandIndex(argv);
    const primary = cmdIdx >= 0 ? argv[cmdIdx] : undefined;
    const stripped = cmdIdx >= 0 ? [...argv.slice(0, cmdIdx), ...argv.slice(cmdIdx + 1)] : argv;

    // Dedicated strict domain entrypoints
    if (primary === "sim") return await simEntry(stripped, safeIo);
    if (primary === "statblock" || primary === "stat" || primary === "monster") {
      return await statblockEntry(stripped, safeIo);
    }
    if (primary === "spell" || primary === "spells") return await spellEntry(stripped, safeIo);
    if (primary === "catalog") return await catalogEntry(stripped, safeIo);
    if (primary === "world") return await worldEntry(stripped, safeIo, ctxOverride);

    // Relocated top-level commands: emit a direct 1-line redirect hint
    if (primary === "blocks") {
      safeIo.err('rpg: "blocks" moved to `rpg log blocks <session>` (see `rpg log --help`).');
      return 1;
    }
    if (primary === "block") {
      safeIo.err('rpg: "block" moved to `rpg log block|edit|move|explain <session> <id>` (see `rpg log --help`).');
      return 1;
    }
    if (primary === "time") {
      safeIo.err('rpg: "time" moved to `rpg log time <session>` (see `rpg log --help`).');
      return 1;
    }

    const wantsHelp = argv.includes("-h") || argv.includes("--help");
    if (argv.length === 0) {
      safeIo.out(ROOT_HELP);
      return 1;
    }
    if (wantsHelp && !primary) {
      safeIo.out(ROOT_HELP);
      return 0;
    }
    if (primary === "help") {
      const topic = stripped.find((t) => !t.startsWith("-"));
      safeIo.out(scopedHelpOf(topic));
      return 0;
    }

    // Scoped --help wins before flag validation so `rpg gm --help` or `rpg map vtt -h` always succeeds.
    if (wantsHelp && primary) {
      const sub = stripped.find((t) => !t.startsWith("-"));
      safeIo.out(scopedHelpOf(primary, sub));
      return 0;
    }

    let parsed;
    try {
      parsed = parseArgs({
        args: normalizeSignedFlagValues(argv),
        allowPositionals: true,
        strict: true,
        options: CLI_OPTIONS,
      });
    } catch (err) {
      const sub = stripped.find((t) => !t.startsWith("-"));
      const scope = primary ? `rpg ${primary}` : "rpg";
      const msg = err instanceof Error ? err.message : String(err);
      safeIo.err(`${scope}: ${msg}\n\n${scopedHelpOf(primary, sub)}`);
      return 1;
    }

    const values = parsed.values as Record<string, any>;
    const given = Object.entries(values)
      .filter(([, v]) => v !== undefined)
      .map(([k]) => k);
    const [command, ...rest] = parsed.positionals;

    if (!command) {
      safeIo.out(ROOT_HELP);
      return 0;
    }

    const out = (value: unknown, md: () => string) => {
      safeIo.out(values.json ? JSON.stringify(value, null, 2) : md());
    };
    const getCtx = (): Ctx => ctxOverride ?? boot(findVault(values.vault));

    // Bare group invocations (`rpg gm`, `rpg gm help`, `rpg map`, `rpg log`, `rpg handoff`) print scoped help
    if (command === "gm") {
      const [sub, a = "", ...more] = rest;
      if (!sub || sub === "help") {
        safeIo.out(GM_HELP);
        return 0;
      }
      if (sub === "guide") {
        checkFlags(given, [], "rpg gm guide", GM_HELP);
        safeIo.out(GUIDE);
        return 0;
      }
      const b = more.join(" ").trim();
      const ctx = getCtx();
      const o: GmOptions = {
        set: values.set ?? [],
        pick: values.pick ?? [],
        into: values.into,
        dry: Boolean(values.dry),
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
        dice: Boolean(values.dice),
        all: Boolean(values.all),
        result: values.result,
        faces: values.faces,
        why: values.why,
        after: values.after,
      };
      const session = () => need(a, "the session's note", `rpg gm ${sub}`, GM_HELP);
      let r: { value: unknown; text: string };
      switch (sub) {
        case "brief":
          checkFlags(given, ["log"], "rpg gm brief", GM_HELP);
          r = await gmBrief(ctx, session(), o);
          break;
        case "cards":
          checkFlags(given, ["log"], "rpg gm cards", GM_HELP);
          r = await gmCards(ctx, session(), b, o);
          break;
        case "play":
          checkFlags(given, ["set", "pick", "into", "dry", "log"], "rpg gm play", GM_HELP);
          r = await gmPlay(ctx, session(), need(b, "a card's name", "rpg gm play", GM_HELP), o);
          break;
        case "roll":
          checkFlags(
            given,
            ["label", "resist", "into", "result", "faces", "why", "after", "log"],
            "rpg gm roll",
            GM_HELP
          );
          r = await gmRoll(ctx, session(), need(b, "the dice (2d6+3)", "rpg gm roll", GM_HELP), o);
          break;
        case "say":
          checkFlags(given, ["file", "into", "after", "dry", "dice", "log"], "rpg gm say", GM_HELP);
          r = await gmSay(ctx, session(), b, o);
          break;
        case "prep":
          checkFlags(
            given,
            ["note", "when", "status", "attach", "ask", "map", "level", "hex", "log"],
            "rpg gm prep",
            GM_HELP
          );
          r = await gmPrep(ctx, session(), b, o);
          break;
        case "note":
          checkFlags(given, ["log"], "rpg gm note", GM_HELP);
          r = await gmNote(ctx, session(), b, o);
          break;
        case "notebook":
          checkFlags(given, ["log"], "rpg gm notebook", GM_HELP);
          r = await gmNotebook(ctx, session(), o);
          break;
        case "mode":
          checkFlags(given, [], "rpg gm mode", GM_HELP);
          r = await gmMode(ctx, session(), b);
          break;
        case "reveal":
          checkFlags(given, ["all", "log"], "rpg gm reveal", GM_HELP);
          r = await gmReveal(ctx, session(), b, o);
          break;
        case "consult": {
          checkFlags(given, ["in", "limit"], "rpg gm consult", CONSULT_HELP);
          const found = consult(ctx, need(rest.slice(1).join(" "), "words to look for", "rpg consult", CONSULT_HELP), {
            under: values.in,
            limit: values.limit ? Number(values.limit) : undefined,
          });
          r = { value: found, text: renderPassages(found) };
          break;
        }
        case "shelf": {
          checkFlags(given, [], "rpg gm shelf", SHELF_HELP);
          const tree = shelf(ctx, resolveShelfRoot(ctx, rest.slice(1).join(" ")));
          r = { value: tree, text: renderShelf(tree) };
          break;
        }
        case "inventory":
        case "items": {
          checkFlags(given, ["grep", "log"], `rpg gm ${sub}`, GM_HELP);
          const inv = await partyInventory(ctx, session());
          r = { value: inv, text: renderInventory(inv, values.grep ?? (b || undefined)) };
          break;
        }
        case "reactions": {
          checkFlags(given, ["log"], "rpg gm reactions", GM_HELP);
          const rx = await partyReactions(ctx, session());
          r = { value: rx, text: renderReactions(rx) };
          break;
        }
        case "picks": {
          checkFlags(
            given,
            ["spec", "out", "title", "where", "map", "token", "focus", "vision", "view", "log"],
            "rpg gm picks",
            GM_HELP
          );
          const kind = (b || "ask").toLowerCase();
          if (!["camp", "turn", "ask"].includes(kind)) {
            throw new CliUsageError("rpg gm picks", `Expected camp, turn or ask (got "${kind}").`, GM_HELP);
          }
          if (values.where && !["wild", "settlement"].includes(values.where)) {
            throw new CliUsageError("rpg gm picks", "--where takes wild or settlement.", GM_HELP);
          }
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
            if (kind !== "turn") {
              throw new CliUsageError("rpg gm picks", "--map goes with `rpg gm picks <session> turn`.", GM_HELP);
            }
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
          } else {
            page = renderPicksPage(spec);
          }
          const to = values.out ?? `picks-${kind}.html`;
          writeFileSync(to, page);
          const fields = spec.pcs.reduce((n, p) => n + p.fields.length, 0) + spec.questions.length;
          r = {
            value: { out: to, spec },
            text: `Wrote ${to}: ${spec.pcs.length} PC card${spec.pcs.length === 1 ? "" : "s"}, ${fields} fields, ${spec.questions.length} party question${spec.questions.length === 1 ? "" : "s"}. ${mapNote ? `${mapNote} ` : ""}Publish it as an artifact; the player pastes back what Copy picks writes.`,
          };
          break;
        }
        default:
          throw new CliUsageError("rpg gm", `Unknown subcommand "${sub}".`, GM_HELP);
      }
      out(r.value, () => r.text);
      return 0;
    }

    if (command === "handoff" || command === "table") {
      const [sub, ...more] = rest;
      if (!sub || sub === "help") {
        safeIo.out(HANDOFF_HELP);
        return 0;
      }
      const ctx = getCtx();
      const ref = need(more.join(" "), "the session's note", `rpg handoff ${sub}`, HANDOFF_HELP);
      let r: { value: unknown; text: string };
      if (sub === "link") {
        checkFlags(given, ["pr"], "rpg handoff link", HANDOFF_HELP);
        r = tableLink(ctx, ref, values.pr ? Number(values.pr) : undefined);
      } else if (sub === "take") {
        checkFlags(given, [], "rpg handoff take", HANDOFF_HELP);
        r = takeTurn(ctx, ref);
      } else if (sub === "give") {
        checkFlags(given, ["note"], "rpg handoff give", HANDOFF_HELP);
        r = giveTurn(ctx, ref, (values.note ?? []).join("\n\n"));
      } else {
        throw new CliUsageError("rpg handoff", `Unknown subcommand "${sub}" (use link, take or give).`, HANDOFF_HELP);
      }
      out(r.value, () => r.text);
      return 0;
    }

    if (command === "session" || command === "sessions") {
      const [sub = "list", a = "", ...more] = rest;
      if (sub === "help") {
        safeIo.out(SESSION_HELP);
        return 0;
      }
      const b = more.join(" ").trim();
      const note = values.note?.[0];
      const ctx = getCtx();
      switch (sub) {
        case "list": {
          checkFlags(given, [], "rpg session list", SESSION_HELP);
          const found = listSessions(ctx);
          out(found, () => (found.length ? found.map((f) => `- ${f}`).join("\n") : "No session in this vault."));
          return 0;
        }
        case "manifest": {
          checkFlags(given, ["full"], "rpg session manifest", SESSION_HELP);
          const m = manifest(ctx, need(a, "the session's note", "rpg session manifest", SESSION_HELP));
          out(m, () => renderManifest(m, Boolean(values.full)));
          return 0;
        }
        case "save": {
          checkFlags(given, ["note"], "rpg session save", SESSION_HELP);
          const msg = saveLine(ctx, need(a, "the session's note", "rpg session save", SESSION_HELP), note);
          out({ message: msg }, () => msg);
          return 0;
        }
        case "fork": {
          checkFlags(given, ["note"], "rpg session fork", SESSION_HELP);
          const msg = forkLine(
            ctx,
            need(a, "the session's note", "rpg session fork", SESSION_HELP),
            need(b, "a name for the new line", "rpg session fork", SESSION_HELP),
            note
          );
          out({ message: msg }, () => msg);
          return 0;
        }
        case "switch": {
          checkFlags(given, [], "rpg session switch", SESSION_HELP);
          const msg = switchLine(
            ctx,
            need(a, "the session's note", "rpg session switch", SESSION_HELP),
            need(b, "the line to switch to", "rpg session switch", SESSION_HELP)
          );
          out({ message: msg }, () => msg);
          return 0;
        }
        case "lines": {
          checkFlags(given, [], "rpg session lines", SESSION_HELP);
          const msg = listLines(ctx, need(a, "the session's note", "rpg session lines", SESSION_HELP));
          out({ lines: msg }, () => msg);
          return 0;
        }
        case "pack": {
          checkFlags(given, ["line", "full", "out"], "rpg session pack", SESSION_HELP);
          const msg = packSession(ctx, need(a, "the session's note", "rpg session pack", SESSION_HELP), {
            line: values.line,
            full: Boolean(values.full),
            out: values.out,
          });
          out({ message: msg }, () => msg);
          return 0;
        }
        case "unpack": {
          checkFlags(given, ["force"], "rpg session unpack", SESSION_HELP);
          const msg = unpackSession(ctx, need(a, "the zip", "rpg session unpack", SESSION_HELP), Boolean(values.force));
          out({ message: msg }, () => msg);
          return 0;
        }
        default:
          throw new CliUsageError("rpg session", `Unknown subcommand "${sub}".`, SESSION_HELP);
      }
    }

    if (command === "vtt") {
      if (!rest.length || rest[0] === "help") {
        safeIo.out(VTT_HELP);
        return 0;
      }
      return runVtt(values.vault, rest[0], rest.slice(1), values, given, out);
    }

    if (command === "map") {
      if (!rest.length || rest[0] === "help") {
        safeIo.out(MAP_HELP);
        return 0;
      }
      if (rest[0] === "vtt") {
        if (rest.length === 1 || rest[1] === "help") {
          safeIo.out(VTT_HELP);
          return 0;
        }
        return runVtt(values.vault, rest[1], rest.slice(2), values, given, out);
      }

      const sub = MAP_SUBCOMMANDS.has(rest[0]) ? rest[0] : "inspect";
      const args = MAP_SUBCOMMANDS.has(rest[0]) ? rest.slice(1) : rest;
      const around = values.around?.split(",").map((n: string) => parseInt(n, 10)) as [number, number] | undefined;

      if (sub === "route") {
        checkFlags(given, ["route", "trail", "log", "level", "packs"], "rpg map route", MAP_HELP);
        if (!values.route && !values.trail) {
          throw new CliUsageError("rpg map route", 'Pass --route "q,r q,r …" or --trail "<session>".', MAP_HELP);
        }
        const ctx = getCtx();
        const rep = await routeReport(ctx, need(args.join(" "), "a note with a map", "rpg map route", MAP_HELP), {
          level: values.level !== undefined ? Number(values.level) : undefined,
          route: values.route ? parseRoute(values.route) : undefined,
          trail: values.trail,
          trailLog: values.log !== undefined ? Number(values.log) : undefined,
          packs: values.packs,
        });
        out(rep, () => renderRoute(rep));
        return 0;
      }

      if (sub === "render") {
        checkFlags(
          given,
          [
            "out",
            "render",
            "level",
            "around",
            "radius",
            "mark",
            "route",
            "trail",
            "log",
            "title",
            "width",
            "packs",
            "view",
            "vision",
          ],
          "rpg map render",
          MAP_HELP
        );
        let outFile: string | undefined = values.out ?? values.render;
        const noteParts = [...args];
        if (!outFile && noteParts.length >= 2 && /\.(html?|svg|png)$/i.test(noteParts[noteParts.length - 1])) {
          outFile = noteParts.pop();
        }
        const mapRef = need(noteParts.join(" "), "a note with a map", "rpg map render", MAP_HELP);
        const dest = need(outFile ?? "", "an output file (map.html, map.svg or map.png)", "rpg map render", MAP_HELP);
        const ctx = getCtx();
        if (/\.html?$/i.test(dest)) {
          const battleArt = buildBattleMapArtifactFromNote(ctx, mapRef, dest, {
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
        const drawn = await writeMapRender(ctx, mapRef, dest, {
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

      // `rpg map [inspect] <note>`
      if (given.includes("render")) {
        throw new CliUsageError(
          "rpg map",
          '--render moved to `rpg map render "<note>" <out.html|out.svg|out.png>`.',
          MAP_HELP
        );
      }
      if (given.includes("route") || given.includes("trail")) {
        throw new CliUsageError(
          "rpg map",
          '--route and --trail moved to `rpg map route "<note>" --route "…" | --trail "<session>"`.',
          MAP_HELP
        );
      }
      checkFlags(given, ["level", "around", "radius"], "rpg map", MAP_HELP);
      const ctx = getCtx();
      const state = await mapState(ctx, need(args.join(" "), "a note with a map", "rpg map", MAP_HELP), {
        level: values.level !== undefined ? Number(values.level) : undefined,
        around: around && around.length === 2 && around.every(Number.isFinite) ? around : undefined,
        radius: values.radius !== undefined ? Number(values.radius) : undefined,
      });
      out(state, () => renderMap(state));
      return 0;
    }

    if (command === "log") {
      if (!rest.length || rest[0] === "help") {
        safeIo.out(LOG_HELP);
        return 0;
      }
      const sub = LOG_SUBCOMMANDS.has(rest[0]) ? rest[0] : "state";
      const args = LOG_SUBCOMMANDS.has(rest[0]) ? rest.slice(1) : rest;
      const nth = values.log !== undefined ? Number(values.log) : undefined;
      const ctx = getCtx();

      if (sub === "state") {
        checkFlags(given, ["log"], "rpg log", LOG_HELP);
        const state = await logState(
          ctx,
          need(args.join(" "), "a note with an rpg log", "rpg log", LOG_HELP),
          nth ?? 0
        );
        out(state, () => renderLog(state));
        return 0;
      }

      if (sub === "blocks") {
        checkFlags(
          given,
          ["log", "prose", "story", "scene", "kind", "last", "from", "grep"],
          "rpg log blocks",
          LOG_HELP
        );
        const o = {
          nth,
          prose: Boolean(values.prose),
          story: Boolean(values.story),
          scene: values.scene,
          kind: values.kind,
          last: values.last !== undefined ? Number(values.last) : undefined,
          from: values.from,
          grep: values.grep,
        };
        const v = listBlocks(ctx, need(args.join(" "), "a note with an rpg log", "rpg log blocks", LOG_HELP), o);
        out(v, () => renderBlocks(v, o));
        return 0;
      }

      if (sub === "time") {
        checkFlags(given, ["log"], "rpg log time", LOG_HELP);
        const v = timeState(ctx, need(args.join(" "), "a note with an rpg log", "rpg log time", LOG_HELP), nth);
        out(v, () => renderTime(v));
        return 0;
      }

      // Block-id commands: `block`, `explain`, `move`, `edit`
      const noteArg = args.length >= 2 ? args.slice(0, -1).join(" ") : (args[0] ?? "");
      const idArg = args.length >= 2 ? args[args.length - 1] : "";

      if (sub === "block") {
        if (given.includes("explain")) {
          throw new CliUsageError(
            "rpg log block",
            'Use `rpg log explain "<session>" <id>` to explain rolls.',
            LOG_HELP
          );
        }
        const editOrMoveFlags = [
          "words",
          "text",
          "replace",
          "with",
          "tag",
          "untag",
          "delete",
          "after",
          "before",
          "file",
          "move-after",
          "move-before",
        ];
        if (given.some((f) => editOrMoveFlags.includes(f))) {
          throw new CliUsageError(
            "rpg log block",
            'Editing and moving moved to `rpg log edit "<session>" <id> …` and `rpg log move "<session>" <id> …`.',
            LOG_HELP
          );
        }
        checkFlags(given, ["log"], "rpg log block", LOG_HELP);
        const v = blockCommand(
          ctx,
          need(noteArg, "a note with an rpg log", "rpg log block", LOG_HELP),
          need(idArg, "a block id (e.g. b12 or b12.3)", "rpg log block", LOG_HELP),
          { nth }
        );
        out(v, () => renderBlock(v, { nth }));
        return 0;
      }

      if (sub === "explain") {
        checkFlags(given, ["log"], "rpg log explain", LOG_HELP);
        const o = { nth, explain: true };
        const v = blockCommand(
          ctx,
          need(noteArg, "a note with an rpg log", "rpg log explain", LOG_HELP),
          need(idArg, "a block id (e.g. b12 or b12.3)", "rpg log explain", LOG_HELP),
          o
        );
        out(v, () => renderBlock(v, o));
        return 0;
      }

      if (sub === "move") {
        checkFlags(given, ["log", "after", "before", "move-after", "move-before", "dry"], "rpg log move", LOG_HELP);
        const moveAfter = values.after ?? values["move-after"];
        const moveBefore = values.before ?? values["move-before"];
        if (!moveAfter && !moveBefore) {
          throw new CliUsageError("rpg log move", "Pass --after <target-id> or --before <target-id>.", LOG_HELP);
        }
        if (moveAfter && moveBefore) {
          throw new CliUsageError("rpg log move", "Pass --after or --before, not both.", LOG_HELP);
        }
        const o = { nth, moveAfter, moveBefore, dry: Boolean(values.dry) };
        const v = blockCommand(
          ctx,
          need(noteArg, "a note with an rpg log", "rpg log move", LOG_HELP),
          need(idArg, "a block id (e.g. b12 or b12.3)", "rpg log move", LOG_HELP),
          o
        );
        out(v, () => renderBlock(v, o));
        return 0;
      }

      if (sub === "edit") {
        const editAllowed = ["words", "text", "replace", "with", "tag", "untag", "delete", "after", "before", "file"];
        checkFlags(given, ["log", "dry", "dice", ...editAllowed], "rpg log edit", LOG_HELP);
        if (!given.some((f) => editAllowed.includes(f))) {
          throw new CliUsageError(
            "rpg log edit",
            "Pass at least one edit flag (--words, --text, --replace/--with, --tag, --untag, --after, --before, --file, or --delete).",
            LOG_HELP
          );
        }
        const o = {
          nth,
          text: values.text,
          words: values.words,
          replace: values.replace,
          with: values.with,
          tag: values.tag,
          untag: values.untag,
          delete: Boolean(values.delete),
          after: values.after,
          before: values.before,
          file: values.file,
          dry: Boolean(values.dry),
          dice: Boolean(values.dice),
        };
        const v = blockCommand(
          ctx,
          need(noteArg, "a note with an rpg log", "rpg log edit", LOG_HELP),
          need(idArg, "a block id (e.g. b12 or b12.3)", "rpg log edit", LOG_HELP),
          o
        );
        out(v, () => renderBlock(v, o));
        return 0;
      }
    }

    const target = rest.join(" ").trim();
    const ctx = getCtx();
    switch (command) {
      case "character":
      case "char":
      case "sheet": {
        checkFlags(given, [], "rpg character", CHARACTER_HELP);
        const sheet = await characterSheet(ctx, need(target, "a character note", "rpg character", CHARACTER_HELP));
        out(sheet, () => renderCharacter(sheet));
        return 0;
      }
      case "lookup":
      case "show": {
        checkFlags(given, ["full"], "rpg lookup", LOOKUP_HELP);
        const note = await lookupNote(ctx, need(target, "a note", "rpg lookup", LOOKUP_HELP), Boolean(values.full));
        out(note, () => renderLookup(note));
        return 0;
      }
      case "search": {
        checkFlags(given, [], "rpg search", SEARCH_HELP);
        const found = searchNotes(ctx, need(target, "words to search for", "rpg search", SEARCH_HELP));
        out(found, () => (found.length ? found.map((f) => `- ${f}`).join("\n") : "Nothing matches."));
        return 0;
      }
      case "consult": {
        checkFlags(given, ["in", "limit"], "rpg consult", CONSULT_HELP);
        const found = consult(ctx, need(target, "words to look for", "rpg consult", CONSULT_HELP), {
          under: values.in,
          limit: values.limit ? Number(values.limit) : undefined,
        });
        out(found, () => renderPassages(found));
        return 0;
      }
      case "shelf": {
        checkFlags(given, [], "rpg shelf", SHELF_HELP);
        const tree = shelf(ctx, resolveShelfRoot(ctx, target || undefined));
        out(tree, () => renderShelf(tree));
        return 0;
      }
      case "undo": {
        checkFlags(given, ["list", "to", "dry"], "rpg undo", UNDO_HELP);
        const o = {
          list: Boolean(values.list),
          to: values.to !== undefined ? Number(values.to) : undefined,
          dry: Boolean(values.dry),
        };
        const v = undoNote(ctx, need(target, "the note to put back", "rpg undo", UNDO_HELP), o);
        out(v, () => renderUndo(v, o));
        return 0;
      }
      default:
        throw new CliUsageError("rpg", `Unknown command "${command}".`, ROOT_HELP);
    }
  } catch (err) {
    if (err instanceof CliUsageError) {
      safeIo.err(`${err.scope}: ${err.message}\n\n${err.help}`);
      return 1;
    }
    throw err;
  } finally {
    console.log = savedLog;
    console.debug = savedDebug;
    console.info = savedInfo;
    console.warn = savedWarn;
  }
}
