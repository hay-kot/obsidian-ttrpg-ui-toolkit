/**
 * `rpg spell` (alias: `spells`) — inspect spell notes, derive missing `roll:` YAML,
 * or apply reproducible spell balance edits.
 */

import { boot, type Ctx, findVault } from "../app";
import { lookupNote, renderLookup } from "../commands/lookup";
import type { SimHandler, SimIo } from "../sim/dispatch";
import { parseSimArgv, SPELL_HELP, UsageError, validateForSubcommand } from "../sim/flags";
import { renderSpellMarkdown } from "../sim/render-md";
import { simSpells } from "../sim/spells";
import { simSpellsAdjust } from "../sim/spells-adjust";

export interface SpellDeps {
  context(vault?: string): Ctx;
  rolls?: SimHandler;
  adjust?: SimHandler;
}

export async function spellMain(tokens: string[], io: SimIo, deps: SpellDeps): Promise<number> {
  const usage = (message: string): number => {
    io.err(`rpg spell: ${message}\n\n${SPELL_HELP}`);
    return 1;
  };
  try {
    const { subcommand, help, options } = parseSimArgv(tokens);
    if (help || subcommand === undefined || subcommand === "help") {
      io.out(SPELL_HELP);
      return 0;
    }
    if (subcommand === "show" || subcommand === "inspect") {
      validateForSubcommand("show", options);
      const ctx = deps.context(options.vault);
      const res = await lookupNote(ctx, options.args[0], options.full);
      io.out(options.json ? JSON.stringify(res, null, 2) : renderLookup(res));
      return 0;
    }
    const handler = subcommand === "rolls" ? deps.rolls : subcommand === "adjust" ? deps.adjust : undefined;
    if (!handler) {
      return usage(`Unknown subcommand "${subcommand}" (use show, rolls or adjust).`);
    }
    validateForSubcommand(subcommand, options);
    const { doc } = await handler(deps.context(options.vault), options);
    io.out(options.json ? JSON.stringify(doc, null, 2) : renderSpellMarkdown(subcommand, doc));
    return 0;
  } catch (err) {
    if (err instanceof UsageError) return usage(err.message);
    throw err;
  }
}

export function spellEntry(tokens: string[], io: SimIo): Promise<number> {
  return spellMain(tokens, io, {
    context: (vault) => boot(findVault(vault)),
    rolls: simSpells,
    adjust: simSpellsAdjust,
  });
}
