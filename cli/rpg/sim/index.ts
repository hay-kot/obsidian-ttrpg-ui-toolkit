/**
 * `rpg sim` — encounter simulator & encounter sweeps (run, plan, suggest, build, calibrate).
 */

import { boot, findVault } from "../app";
import { simBuild } from "./build";
import { simCalibrate } from "./calibrate";
import { simMain, type SimIo } from "./dispatch";
import { simPlan } from "./plan";
import { simRun } from "./run";
import { simSuggest } from "./suggest";

export type { SimIo };

/** Runs `rpg sim …` over the tokens after `sim`; resolves to the process exit code. */
export function simEntry(tokens: string[], io: SimIo): Promise<number> {
  return simMain(tokens, io, {
    context: (vault) => boot(findVault(vault)),
    run: simRun,
    suggest: simSuggest,
    plan: simPlan,
    build: simBuild,
    calibrate: simCalibrate,
  });
}
