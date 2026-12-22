/**
 * `rpg statblock` (aliases: `stat`, `monster`) — inspect, CR-scale, balance-audit,
 * role-tag, homebrew, or template creature statblocks.
 */

import { boot, type Ctx, findVault } from "../app";
import { lookupNote, renderLookup } from "../commands/lookup";
import { simBalance } from "../sim/balance";
import { briefJson } from "../sim/brief";
import type { SimHandler, SimIo } from "../sim/dispatch";
import { parseSimArgv, STATBLOCK_HELP, UsageError, validateForSubcommand } from "../sim/flags";
import { simHomebrew } from "../sim/homebrew";
import { simLineages } from "../sim/lineages";
import { renderStatblockMarkdown } from "../sim/render-md";
import { simEquivalents, simRoles } from "../sim/roles";
import { simScale } from "../sim/scale";
import { simTemplates } from "../sim/templates";

export interface StatblockDeps {
  context(vault?: string): Ctx;
  scale?: SimHandler;
  balance?: SimHandler;
  roles?: SimHandler;
  equivalents?: SimHandler;
  homebrew?: SimHandler;
  templates?: SimHandler;
  lineages?: SimHandler;
}

export async function statblockMain(tokens: string[], io: SimIo, deps: StatblockDeps): Promise<number> {
  const usage = (message: string): number => {
    io.err(`rpg statblock: ${message}\n\n${STATBLOCK_HELP}`);
    return 1;
  };
  try {
    const { subcommand, help, options } = parseSimArgv(tokens);
    if (help || subcommand === undefined || subcommand === "help") {
      io.out(STATBLOCK_HELP);
      return 0;
    }
    if (subcommand === "show" || subcommand === "inspect") {
      validateForSubcommand("show", options);
      const ctx = deps.context(options.vault);
      const res = await lookupNote(ctx, options.args[0], options.full);
      io.out(options.json ? JSON.stringify(res, null, 2) : renderLookup(res));
      return 0;
    }
    const handler =
      subcommand === "scale"
        ? deps.scale
        : subcommand === "balance"
          ? deps.balance
          : subcommand === "roles"
            ? deps.roles
            : subcommand === "equivalents"
              ? deps.equivalents
              : subcommand === "homebrew"
                ? deps.homebrew
                : subcommand === "templates"
                  ? deps.templates
                  : subcommand === "lineages"
                    ? deps.lineages
                    : undefined;
    if (!handler) {
      return usage(
        `Unknown subcommand "${subcommand}" (use show, scale, balance, roles, homebrew, equivalents, templates or lineages).`
      );
    }
    validateForSubcommand(subcommand, options);
    const { doc } = await handler(deps.context(options.vault), options);
    if (options.json) {
      io.out(options.brief || subcommand === "templates" ? briefJson(doc) : JSON.stringify(doc, null, 2));
    } else {
      io.out(renderStatblockMarkdown(subcommand, doc, options));
    }
    return 0;
  } catch (err) {
    if (err instanceof UsageError) return usage(err.message);
    throw err;
  }
}

export function statblockEntry(tokens: string[], io: SimIo): Promise<number> {
  return statblockMain(tokens, io, {
    context: (vault) => boot(findVault(vault)),
    scale: simScale,
    balance: simBalance,
    roles: simRoles,
    equivalents: simEquivalents,
    homebrew: simHomebrew,
    templates: simTemplates,
    lineages: simLineages,
  });
}
