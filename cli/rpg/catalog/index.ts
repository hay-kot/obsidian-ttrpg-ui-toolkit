/**
 * `rpg catalog` — curate, check, adjust, and prepare a party's encounter catalog.
 */

import { boot, type Ctx, findVault } from "../app";
import { briefJson } from "../sim/brief";
import { simCatalog } from "../sim/catalog";
import type { SimHandler, SimIo } from "../sim/dispatch";
import { CATALOG_HELP, parseSimArgv, UsageError, validateForSubcommand } from "../sim/flags";
import { renderCatalogMarkdown } from "../sim/render-md";

export interface CatalogDeps {
  context(vault?: string): Ctx;
  catalog: SimHandler;
}

export async function catalogMain(tokens: string[], io: SimIo, deps: CatalogDeps): Promise<number> {
  const usage = (message: string): number => {
    io.err(`rpg catalog: ${message}\n\n${CATALOG_HELP}`);
    return 1;
  };
  try {
    if (tokens.length === 0 || tokens[0] === "help" || tokens.some((t) => t === "-h" || t === "--help")) {
      io.out(CATALOG_HELP);
      return 0;
    }
    // Check if only global flags like `--json` or `--vault X` were given with no action.
    const parsed = parseSimArgv(["catalog", ...tokens]);
    if (parsed.help || parsed.options.action === undefined || parsed.options.action === "help") {
      io.out(CATALOG_HELP);
      return 0;
    }
    validateForSubcommand("catalog", parsed.options);
    const { doc } = await deps.catalog(deps.context(parsed.options.vault), parsed.options);
    if (parsed.options.json) {
      io.out(parsed.options.brief ? briefJson(doc) : JSON.stringify(doc, null, 2));
    } else {
      io.out(renderCatalogMarkdown(parsed.options.action, doc));
    }
    return 0;
  } catch (err) {
    if (err instanceof UsageError) return usage(err.message);
    throw err;
  }
}

export function catalogEntry(tokens: string[], io: SimIo): Promise<number> {
  return catalogMain(tokens, io, {
    context: (vault) => boot(findVault(vault)),
    catalog: simCatalog,
  });
}
