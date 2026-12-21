import { scaleMonsterStatblock, type ScalableFeature } from "../encounter-sim/monster-scale";
import { mapMonster, parseCrNumeric } from "./monster-fields";
import { resolveStatFeatures } from "./resolve-features";
import type { AbilityScores, ResolvedStatFeature, StatMonsterData } from "./types";
import { authoredRankCrsOf, maxAuthoredCrOfMonster, resolveRankOverridesForCr } from "./variable-cr";

export interface ResolveMonsterCallOptions {
  targetHint?: string;
  args?: unknown[];
  params?: Record<string, unknown>;
  theme?: string;
  cr?: string;
  spellCircles?: ReadonlyMap<string, number> | Record<string, number>;
}

export interface ResolvedMonsterCallResult {
  data: StatMonsterData;
  features: ResolvedStatFeature[];
  isScaled: boolean;
}

/**
 * Resolves a `rpg stat.monster` YAML mapping for a specific call-site, alias, theme, or target CR:
 * 1. Selects the active theme and target CR via `mapMonster` + `matchMonsterCallOverride`.
 * 2. Resolves `@[[Trait]]` refs and `{{ }}` expressions at both main CR and target CR.
 * 3. Runs `scaleMonsterStatblock` (`upscaleMode: "stats-only"`) whenever `cr` differs from `mainCr`.
 */
export async function resolveMonsterAtCall(
  rawYaml: Record<string, unknown>,
  sourcePath: string,
  options: ResolveMonsterCallOptions = {}
): Promise<ResolvedMonsterCallResult> {
  const mapped = mapMonster({
    ...rawYaml,
    ...(options.targetHint !== undefined ? { _targetHint: options.targetHint } : {}),
    ...(options.args !== undefined ? { _callArgs: options.args } : {}),
    ...(options.params !== undefined ? { _callParams: options.params } : {}),
    ...(options.theme !== undefined ? { _theme: options.theme } : {}),
    ...(options.cr !== undefined ? { _cr: options.cr } : {}),
  });

  const activeThemeObj =
    mapped.themes && mapped.activeTheme ? mapped.themes.find((t) => t.key === mapped.activeTheme) : undefined;
  const mainCr = mapped.mainCr ?? mapped.cr;
  const effectiveCr = mapped.cr;
  const mainCrNum = parseCrNumeric(mainCr);
  const effectiveCrNum = parseCrNumeric(effectiveCr);

  const chassisName = activeThemeObj ? activeThemeObj.name : String(rawYaml.name ?? mapped.name);
  const chassisType = activeThemeObj ? activeThemeObj.type : mapped.type;
  const chassisStats = activeThemeObj ? activeThemeObj.stats : mapped.stats;
  const chassisAbilities = activeThemeObj ? activeThemeObj.abilities : mapped.abilities;
  const allEntries = mapped.allFeatures ?? mapped.features;

  const isSameCr = mainCrNum === null || effectiveCrNum === null || Math.abs(effectiveCrNum - mainCrNum) < 1e-6;

  if (isSameCr) {
    const resolved = await resolveStatFeatures(mapped.features, sourcePath, {
      name: mapped.name.toLowerCase(),
      type: mapped.type,
      cr: effectiveCr,
      abilities: mapped.abilities,
      stats: mapped.stats,
    });
    return {
      data: mapped,
      features: resolved,
      isScaled: false,
    };
  }

  // Resolve full feature pool at mainCr and effectiveCr so dynamic `{{ }}` / `auto: "cr"` traits update too
  const rankInfo = resolveRankOverridesForCr(mapped.ranks, effectiveCrNum!);
  const baseProps: Record<string, unknown> = {
    name: chassisName.toLowerCase(),
    type: chassisType,
    cr: mainCr,
    abilities: chassisAbilities,
    stats: chassisStats,
    _keepGated: true,
  };
  const targetProps: Record<string, unknown> = {
    ...baseProps,
    name: (rankInfo.overrides?.name ?? chassisName).toLowerCase(),
    type: rankInfo.overrides?.type ?? chassisType,
    cr: effectiveCr,
    abilities: { ...chassisAbilities, ...(rankInfo.overrides?.abilities ?? {}) },
    stats: { ...chassisStats, ...(rankInfo.overrides?.stats ?? {}) },
  };
  const [atMain, atTarget] = await Promise.all([
    resolveStatFeatures(allEntries, sourcePath, baseProps),
    resolveStatFeatures(allEntries, sourcePath, targetProps),
  ]);

  const scalablePool: ScalableFeature[] = atMain.map((m, idx) => {
    const t = atTarget[idx];
    const dynamicChanged = Boolean(t && t.text !== m.text);
    return {
      name: (dynamicChanged ? t?.name : m.name) ?? m.name,
      type: m.type,
      text: dynamicChanged ? (t?.text ?? m.text) : m.text,
      ...(m.min_cr !== undefined ? { min_cr: m.min_cr } : {}),
      ...(m.max_cr !== undefined ? { max_cr: m.max_cr } : {}),
      ...(dynamicChanged && effectiveCr ? { authored_cr: effectiveCr } : {}),
      ...(m.source ? { source: m.source } : {}),
    };
  });

  const maxAuthoredNum = maxAuthoredCrOfMonster({
    cr: mainCr,
    ranks: mapped.ranks,
    allFeatures: allEntries,
  });

  const scaled = scaleMonsterStatblock(
    {
      name: chassisName,
      type: chassisType,
      cr: mainCr!,
      role: activeThemeObj?.role ?? (typeof rawYaml.role === "string" ? rawYaml.role : mapped.role),
      subrole: activeThemeObj?.subrole ?? (typeof rawYaml.subrole === "string" ? rawYaml.subrole : mapped.subrole),
      habitat: activeThemeObj?.habitat ?? mapped.habitat,
      treasure: activeThemeObj?.treasure ?? mapped.treasure,
      category: mapped.category,
      source: activeThemeObj?.source ?? mapped.source,
      image: activeThemeObj?.image ?? mapped.image,
      stats: chassisStats,
      abilities: chassisAbilities,
      unknownAbilities: mapped.unknownAbilities,
      features: scalablePool,
    },
    {
      cr: effectiveCr!,
      upscaleMode: "stats-only",
      maxAuthoredCr: maxAuthoredNum,
      rankOverrides: rankInfo.overrides,
      rankCrs: authoredRankCrsOf(mapped.ranks, mainCrNum),
      spellCircles: options.spellCircles,
    }
  );

  const outAbil = scaled.data.abilities as Record<keyof AbilityScores, number | string>;
  const scaledAbilities: AbilityScores = {
    str: typeof outAbil.str === "number" ? outAbil.str : 0,
    dex: typeof outAbil.dex === "number" ? outAbil.dex : 0,
    con: typeof outAbil.con === "number" ? outAbil.con : 0,
    int: typeof outAbil.int === "number" ? outAbil.int : 0,
    wis: typeof outAbil.wis === "number" ? outAbil.wis : 0,
    cha: typeof outAbil.cha === "number" ? outAbil.cha : 0,
  };
  const scaledFeatures: ResolvedStatFeature[] = scaled.features.map((f) => ({
    name: f.name,
    ...(f.type ? { type: f.type } : {}),
    text: f.text,
  }));

  return {
    data: {
      ...mapped,
      name: String(scaled.data.name ?? mapped.name),
      type: String(scaled.data.type ?? mapped.type),
      cr: String(scaled.data.cr ?? effectiveCr),
      role: (scaled.data.role as string | undefined) ?? mapped.role,
      subrole: (scaled.data.subrole as string | undefined) ?? mapped.subrole,
      stats: scaled.data.stats as Record<string, string>,
      abilities: scaledAbilities,
      text: rankInfo.lore ?? mapped.text,
    },
    features: scaledFeatures,
    isScaled: true,
  };
}
