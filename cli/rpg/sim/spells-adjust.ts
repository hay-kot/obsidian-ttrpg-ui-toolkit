/**
 * `rpg sim spells adjust <note or folder>… [--dice <from>=<to>[:occ]]… [--upcast-step 1|2|3]
 * [--fix-terms] [--write]`: the balance pass's mechanical edits, applied
 * reproducibly: a damage dice buff, a flatter upcast ladder, the slot/circle
 * phrasing sweep. A dry run (default) lists each change with its before/after;
 * `--write` writes the notes. Bespoke ladders (array damage, mixed rows) and
 * multi-variant fences are refused with why, for a hand edit.
 */

import { adjustSpellFenceBody, parseDiceSwap, type AdjustSpec } from "lib/domains/spells/sim-adjust";
import type { Ctx } from "../app";
import { readNote, writeNote } from "../write";
import { notesOf } from "./catalog-draft";
import type { SimHandler } from "./dispatch";
import { UsageError, type SimOptions } from "./flags";

const FENCE = /^((`{3,})\s*rpg\s+spell\b[^\n]*)\n([\s\S]*?)\n\2[ \t]*$/m;

export const simSpellsAdjust: SimHandler = async (ctx: Ctx, options: SimOptions) => {
  if (!options.dice.length && options.upcastStep === undefined && !options.fixTerms)
    throw new UsageError("nothing to do: pass --dice <from>=<to>[:occ], --upcast-step 1|2|3, or --fix-terms.");

  const dice = options.dice.map((arg) => {
    const swap = parseDiceSwap(arg);
    if (typeof swap === "string") throw new UsageError(swap);
    return swap;
  });
  const step = options.upcastStep === undefined ? undefined : (Number(options.upcastStep) as 1 | 2 | 3);
  if (step !== undefined && !(step === 1 || step === 2 || step === 3))
    throw new UsageError(
      `--upcast-step takes 1, 2 or 3 ("for each slot above", "for every two slots above", …); got "${options.upcastStep}".`
    );
  const spec: AdjustSpec = { dice, upcastStep: step, fixTerms: options.fixTerms };

  const notes = (options.args.length ? options.args : []).flatMap((a) => notesOf(ctx, a));
  if (!notes.length) throw new UsageError("`spells adjust` needs a spell note (or folder) to work on.");

  const adjusted: Array<{ note: string; changes: Array<{ where: string; from: string; to: string }> }> = [];
  const refused: Array<{ note: string; error: string }> = [];
  for (const path of options.given.includes("limit") ? notes.slice(0, options.limit) : notes) {
    const text = readNote(ctx.root, path);
    const body = text?.match(FENCE);
    if (!text || !body) {
      refused.push({ note: path, error: "no `rpg spell` fence" });
      continue;
    }
    const result = adjustSpellFenceBody(body[3], spec);
    if (!result.ok) {
      refused.push({ note: path, error: result.error });
      continue;
    }
    adjusted.push({ note: path, changes: result.changes });
    if (options.write)
      writeNote(
        ctx.root,
        path,
        text.replace(body[0], () => `${body[1]}\n${result.text}\n${body[2]}`)
      );
  }

  return {
    doc: {
      dryRun: !options.write,
      adjusted,
      refused,
      notes: options.write
        ? [
            `Wrote ${adjusted.length} spell${adjusted.length === 1 ? "" : "s"}; re-run the balance analyzer to see the new state.`,
          ]
        : [
            "Dry run: pass --write to put these changes in the notes.",
            "Refused notes are bespoke (array damage, mixed rows, === theme: sections): adjust those by hand.",
          ],
    },
  };
};
