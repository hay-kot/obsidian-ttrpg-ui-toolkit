/**
 * `rpg sim scale "<monster>" --cr <target|+N|-N> [--name "<new name>"] [--write]`:
 *
 * Scales an existing bestiary statblock up or down to any target CR (`0`..`30` or
 * signed step shift `+2` / `-2`), preserving its Niche Archetype combat signature
 * while adjusting PB, proficient saves, passives, Multiattack swing count, spell
 * circle caps, attack bonus, save DC, idiomatic damage dice, and ToV expected HP.
 *
 * Dry run prints the scaled `rpg stat.monster` YAML alongside before/after balance
 * metrics and tiered feature changes; `--write --name "<New Name>"` saves it as a
 * draft in `<system>/worldbuilding/bestiary/homebrew/<New Name>.md`.
 */

import { stringify as stringifyYaml } from "yaml";
import {
  scaleMonsterStatblock,
  type ScalableFeature,
  type ScaleMonsterOptions,
  type ScaleMonsterResult,
} from "lib/domains/encounter-sim/monster-scale";
import { parseRole, parseSubrole, roleOfSubrole } from "lib/domains/encounter-sim/monster-role";
import { homebrewNoteText, homebrewPath } from "lib/domains/statblocks/homebrew-note";
import { mapMonster, normalizeFeatureEntry, parseCrNumeric } from "lib/domains/statblocks/monster-fields";
import { resolveStatFeatures } from "lib/domains/statblocks/resolve-features";
import { isStatFeatureRef } from "lib/domains/statblocks/types";
import {
  authoredRankCrsOf,
  maxAuthoredCrOfMonster,
  resolveRankOverridesForCr,
} from "lib/domains/statblocks/variable-cr";
import type { Ctx } from "../app";
import { readNote, writeNote } from "../write";
import { noteRef } from "./brief";
import type { SimHandler } from "./dispatch";
import { UsageError, type SimOptions } from "./flags";
import { readStatblock } from "./homebrew";
import { readMonsterNote } from "./monsters";

/** Fast lookup of spell name -> circle (`0`..`9`) from vault spell folder paths. */
export function vaultSpellCircles(ctx: Ctx): Map<string, number> {
  const map = new Map<string, number>();
  for (const f of ctx.vault.getMarkdownFiles()) {
    const p = f.path;
    if (!p.includes("/worldbuilding/spells/")) continue;
    let circle: number | null = null;
    if (p.includes("/spells/cantrips/")) {
      circle = 0;
    } else {
      const m = p.match(/\/spells\/(\d+)(?:st|nd|rd|th)-circle\//i);
      if (m) circle = parseInt(m[1], 10);
    }
    if (circle === null) continue;
    const clean = f.basename.replace(/[ᴷᴰº]/g, "").trim().toLowerCase();
    if (clean && !map.has(clean)) map.set(clean, circle);
  }
  return map;
}

export function parseCrOrSteps(raw: string): { cr?: string; steps?: number } {
  const trimmed = raw.trim();
  if (/^[+-]\d+$/.test(trimmed)) {
    return { steps: parseInt(trimmed, 10) };
  }
  return { cr: trimmed };
}

/**
 * Resolves all features on a statblock (including fluid `min_cr`/`max_cr` entries that may be
 * inactive at baseline CR) so `scaleMonsterStatblock` can activate or shed them at the target CR.
 */
export async function resolveAllScalableFeatures(
  ctx: Ctx,
  filePath: string,
  yaml: Record<string, unknown>,
  targetCr?: string
): Promise<ScalableFeature[]> {
  const mapped = mapMonster(yaml);
  const rawList = mapped.allFeatures ?? (Array.isArray(yaml.features) ? yaml.features : []);
  (globalThis as Record<string, unknown>).app = ctx.app;

  const entries = rawList
    .map((raw) => normalizeFeatureEntry(raw))
    .filter((e): e is NonNullable<typeof e> => e !== null);

  const mainCr = mapped.mainCr ?? mapped.cr;
  const baseProps: Record<string, unknown> = {
    ...yaml,
    name: (mapped.name || String(yaml.name ?? "")).toLowerCase(),
    type: mapped.type,
    cr: mainCr,
    abilities: mapped.abilities,
    stats: mapped.stats,
    _keepGated: true,
  };
  const resolvedMain = await resolveStatFeatures(entries, filePath, baseProps);
  const targetCrNum = targetCr ? parseCrNumeric(targetCr) : null;
  const targetRankOv =
    targetCrNum !== null ? resolveRankOverridesForCr(mapped.ranks, targetCrNum).overrides : undefined;
  const resolvedTarget =
    targetCr && targetCr !== mainCr
      ? await resolveStatFeatures(entries, filePath, {
          ...baseProps,
          name: (targetRankOv?.name ?? mapped.name ?? String(yaml.name ?? "")).toLowerCase(),
          type: targetRankOv?.type ?? mapped.type,
          cr: targetCr,
          abilities: { ...mapped.abilities, ...(targetRankOv?.abilities ?? {}) },
          stats: { ...mapped.stats, ...(targetRankOv?.stats ?? {}) },
        })
      : null;

  return resolvedMain.map((r, idx) => {
    const t = resolvedTarget?.[idx];
    const dynamicChanged = Boolean(t && t.text !== r.text);
    const orig = entries[idx] as unknown as Record<string, unknown>;
    const fallbackName = isStatFeatureRef(entries[idx])
      ? (entries[idx].ref.split("#").pop() ?? entries[idx].ref)
      : (entries[idx].name ?? "Feature");
    return {
      name: (dynamicChanged ? t?.name : r.name)?.trim() || fallbackName,
      ...(r.type ? { type: r.type } : {}),
      text: dynamicChanged ? (t?.text ?? r.text) : r.text,
      ...(orig.min_cr !== undefined ? { min_cr: orig.min_cr as string | number } : {}),
      ...(orig.max_cr !== undefined ? { max_cr: orig.max_cr as string | number } : {}),
      ...(dynamicChanged && targetCr ? { authored_cr: targetCr } : {}),
      ...(r.source ? { source: r.source } : {}),
    };
  });
}

export async function scaleNoteInVault(
  ctx: Ctx,
  filePath: string,
  yaml: Record<string, unknown>,
  scaleOpts: ScaleMonsterOptions
): Promise<ScaleMonsterResult> {
  // Always map from the theme's canonical main CR so rank overrides and scaling anchor properly
  const yamlWithoutCrOverride = { ...yaml };
  delete yamlWithoutCrOverride._cr;
  const mapped = mapMonster(yamlWithoutCrOverride);
  const targetCrStr = scaleOpts.cr !== undefined ? String(scaleOpts.cr) : undefined;
  const allFeatures = await resolveAllScalableFeatures(ctx, filePath, yamlWithoutCrOverride, targetCrStr);
  const spellCircles = vaultSpellCircles(ctx);
  const maxAuthoredCr = scaleOpts.maxAuthoredCr ?? maxAuthoredCrOfMonster(mapped);
  const targetCrNum = targetCrStr !== undefined ? parseCrNumeric(targetCrStr) : null;
  const rankInfo =
    targetCrNum !== null && mapped.ranks?.length ? resolveRankOverridesForCr(mapped.ranks, targetCrNum) : {};

  return scaleMonsterStatblock(
    {
      name: mapped.name || filePath.split("/").pop()?.replace(/\.md$/, "") || "Monster",
      type: mapped.type,
      cr: mapped.mainCr ?? mapped.cr ?? "0",
      role: mapped.role,
      subrole: mapped.subrole,
      habitat: mapped.habitat,
      treasure: mapped.treasure,
      category: mapped.category,
      source: mapped.source,
      image: mapped.image,
      stats: mapped.stats,
      abilities: mapped.abilities,
      unknownAbilities: mapped.unknownAbilities,
      features: allFeatures,
      body: mapped.text,
    },
    {
      ...scaleOpts,
      maxAuthoredCr,
      rankOverrides: scaleOpts.rankOverrides ?? rankInfo.overrides,
      rankCrs: scaleOpts.rankCrs ?? authoredRankCrsOf(mapped.ranks, parseCrNumeric(mapped.mainCr ?? mapped.cr)),
      spellCircles,
    }
  );
}

export const simScale: SimHandler = async (ctx: Ctx, options: SimOptions) => {
  const baseRef = options.args[0];
  const state = readMonsterNote(ctx, baseRef);
  if (state.kind === "unresolvable") throw new UsageError(`No monster note "${baseRef}" (${state.why}).`);
  if (state.kind === "non-monster") throw new UsageError(`"${baseRef}" has no rpg stat.monster block.`);

  const { data: rawData, rest } = readStatblock(ctx, state.file.path, baseRef);
  const targetSpec = parseCrOrSteps(options.cr!);

  const askedRoleRaw = options.roles[0];
  const askedSub = parseSubrole(askedRoleRaw);
  const askedRole = askedSub ? roleOfSubrole(askedSub) : parseRole(askedRoleRaw);

  const yamlForScale: Record<string, unknown> = {
    ...rawData,
    ...(options.type ? { type: options.type } : {}),
    ...(options.habitat ? { habitat: options.habitat } : {}),
    ...(askedRole ? { role: askedRole } : {}),
    ...(askedSub ? { subrole: askedSub } : {}),
  };

  const result = await scaleNoteInVault(ctx, state.file.path, yamlForScale, {
    ...targetSpec,
    ...(options.name ? { name: options.name } : {}),
  });

  const statblockYaml = `${stringifyYaml(result.data, { lineWidth: 0 }).trimEnd()}${rest ? `\n${rest}` : ""}`;
  const system = state.file.path.split("/")[0];
  const outName = options.name?.trim();
  const outPath = outName ? homebrewPath(system, outName) : undefined;

  let written = false;
  const notes = [...result.changes.notes];
  if (options.write && outName && outPath) {
    if (readNote(ctx.root, outPath) !== null) {
      throw new UsageError(`"${outPath}" already exists: choose another --name.`);
    }
    const baseName = String(rawData.name ?? state.file.basename);
    const noteText = homebrewNoteText({
      name: outName,
      basePath: state.file.path,
      baseName,
      templates: [`Scaled CR ${result.changes.fromCr} -> ${result.changes.toCr}`],
      data: result.data,
      rest,
    });
    writeNote(ctx.root, outPath, noteText);
    written = true;
    notes.push(`Written as a draft to ${outPath}; \`rpg sim run\` and \`rpg statblock balance\` see it at once.`);
  } else {
    notes.push(
      `Dry run: pass \`--name "<New Name>" --write\` to save as a homebrew note, or run \`rpg sim run --monster "${state.file.basename} at CR ${result.changes.toCr}"\` to simulate on the fly.`
    );
  }

  if (options.brief) {
    return {
      doc: {
        base: noteRef(ctx, state.file.path),
        ...(outPath ? { note: outPath, written } : {}),
        changes: { ...result.changes, notes },
        balance: {
          status: result.after.status,
          cr: result.after.cr,
          archetype: result.after.archetype?.id ?? "standard",
          hp: { value: result.after.stats.hp.value, expected: result.after.stats.hp.expected },
          ac: result.after.stats.ac.value,
          dpr3Round: result.after.offense.dpr3Round,
        },
        statblock: statblockYaml,
      },
    };
  }

  return {
    doc: {
      base: noteRef(ctx, state.file.path),
      ...(outPath ? { note: outPath } : {}),
      written,
      changes: { ...result.changes, notes },
      before: {
        status: result.before.status,
        cr: result.before.cr,
        archetype: result.before.archetype,
        ac: result.before.stats.ac.value,
        hp: result.before.stats.hp.value,
        dpr3Round: result.before.offense.dpr3Round,
      },
      after: {
        status: result.after.status,
        cr: result.after.cr,
        archetype: result.after.archetype,
        ac: result.after.stats.ac.value,
        hp: result.after.stats.hp,
        attackBonus: result.after.stats.attackBonus,
        saveDc: result.after.stats.saveDc,
        dpr3Round: result.after.offense.dpr3Round,
        flags: result.after.flags,
      },
      statblock: statblockYaml,
    },
  };
};
