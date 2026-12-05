import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { buildEntityContext, entityTypeOf } from "lib/services/entity-context";
import type { Ctx } from "../app";
import { codeBlocksOf } from "../fences";
import { DEFAULT_PARTY } from "../sim/party";
import { initSystemLoader, makeCtx } from "../sim/test-support";
import { characterSheet } from "./character";

const VAULT = process.env.RPG_VAULT_ROOT ?? resolve(__dirname, "../../../../testing-vault");
const SYSTEM_DIR = "tales-of-the-valiant";

// A card or a log line names a save as `[[WIS save]]` (the Dread card's `d20+[[WIS save]]`): the
// sheet's Modifier has to answer it with the save the stats block shows, proficiency and all.
describe.skipIf(!existsSync(join(VAULT, SYSTEM_DIR, "config", "index.ts")))("a save named in a roll", () => {
  let ctx: Ctx;

  beforeAll(async () => {
    await initSystemLoader();
    ctx = makeCtx(VAULT);
  }, 180_000);

  it("is worth the sheet's save, for every PC and ability", async () => {
    for (const note of DEFAULT_PARTY) {
      const sheet = await characterSheet(ctx, note);
      const file = ctx.note(note);
      const system = (await ctx.systemFor(file.path))!;
      const codeBlocks = codeBlocksOf(ctx.vault.readSync(file));
      const { expressions } = buildEntityContext(
        system,
        entityTypeOf(system, codeBlocks) ?? "character",
        codeBlocks,
        ctx.metadataCache.frontmatterOf(file) ?? {}
      );
      expect(sheet.abilities).toHaveLength(6);
      for (const a of sheet.abilities) {
        const short = a.ability.slice(0, 3).toUpperCase();
        expect(a.save, `${sheet.name} ${a.ability}`).toEqual(expect.any(Number));
        expect(expressions.Modifier(`${short} save`), `${sheet.name} ${short} save`).toBe(a.save);
        expect(expressions.Modifier(`${a.ability} saving throw`), `${sheet.name} ${a.ability}`).toBe(a.save);
      }
    }
    // Loads four sheets from the vault: over the 5 s default on a busy CI runner, as the sim specs are.
  }, 120_000);
});
