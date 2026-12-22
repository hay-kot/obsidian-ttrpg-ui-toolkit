import type { Ctx } from "../app";
import { briefJson } from "./brief";
import { parseSimArgv, SIM_HELP, type SimOptions, UsageError, validateForSubcommand } from "./flags";
import { renderSimMarkdown } from "./render-md";

export type SimHandler = (ctx: Ctx, options: SimOptions) => Promise<{ doc: unknown }>;

export interface SimIo {
  out(s: string): void;
  err(s: string): void;
}

export interface SimDeps {
  /** Boots the vault; called only when a subcommand is about to run. */
  context(vault?: string): Ctx;
  run: SimHandler;
  suggest: SimHandler;
  plan?: SimHandler;
  build?: SimHandler;
  calibrate?: SimHandler;
}

const MOVED_TO_STATBLOCK = new Set(["scale", "balance", "roles", "equivalents", "homebrew", "templates", "lineages"]);

/**
 * Runs `rpg sim <tokens>` and returns the exit code: 0 for help and a printed document,
 * 1 for a usage error or relocated command redirect. Any other error propagates (the caller exits 2).
 */
export async function simMain(tokens: string[], io: SimIo, deps: SimDeps): Promise<number> {
  const usage = (message: string): number => {
    io.err(`rpg sim: ${message}\n\n${SIM_HELP}`);
    return 1;
  };
  // Check relocated subcommands before flag validation so users get a direct 1-line redirect hint.
  const firstPositional = tokens.find((t, i) => {
    if (t === "-h" || t === "--help") return false;
    if (t.startsWith("-")) return false;
    const prev = i > 0 ? tokens[i - 1] : "";
    return prev !== "--vault";
  });
  if (firstPositional && !tokens.includes("-h") && !tokens.includes("--help")) {
    if (MOVED_TO_STATBLOCK.has(firstPositional)) {
      io.err(
        `rpg sim: "${firstPositional}" moved to \`rpg statblock ${firstPositional}\` (see \`rpg statblock --help\`).`
      );
      return 1;
    }
    if (firstPositional === "spells") {
      io.err('rpg sim: "spells" moved to `rpg spell rolls` and `rpg spell adjust` (see `rpg spell --help`).');
      return 1;
    }
    if (firstPositional === "catalog") {
      io.err('rpg sim: "catalog" moved to `rpg catalog` (see `rpg catalog --help`).');
      return 1;
    }
  }

  try {
    const { subcommand, help, options } = parseSimArgv(tokens);
    if (help || subcommand === undefined || subcommand === "help") {
      io.out(SIM_HELP);
      return 0;
    }
    const handler =
      subcommand === "run"
        ? deps.run
        : subcommand === "suggest"
          ? deps.suggest
          : subcommand === "plan"
            ? deps.plan
            : subcommand === "build"
              ? deps.build
              : subcommand === "calibrate"
                ? deps.calibrate
                : undefined;
    if (!handler) {
      return usage(`Unknown subcommand "${subcommand}" (use run, plan, suggest, build or calibrate).`);
    }
    validateForSubcommand(subcommand, options);
    const { doc } = await handler(deps.context(options.vault), options);
    if (options.json) {
      io.out(
        options.brief || subcommand === "plan" || subcommand === "build" ? briefJson(doc) : JSON.stringify(doc, null, 2)
      );
    } else {
      io.out(renderSimMarkdown(subcommand, doc, options));
    }
    return 0;
  } catch (err) {
    if (err instanceof UsageError) return usage(err.message);
    throw err;
  }
}
