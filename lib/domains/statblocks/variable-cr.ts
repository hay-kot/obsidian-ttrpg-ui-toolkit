/**
 * Variable-CR and multi-theme `rpg stat.monster` domain helpers.
 *
 * Supports:
 * 1. **Named CR Ranks (`ranks:`)**: Merges multiple statblocks representing the same
 *    creature/archetype across CR tiers (`Mage Apprentice` CR 1, `Mage` CR 6, `Archmage` CR 12;
 *    `Wyrmling` / `Young` / `Adult` / `Ancient` Dragons) into one block with a canonical Main CR.
 * 2. **Multi-Theme Progression (`themes:` + `shared_features:`)**: Stores thematic lineages
 *    (`Arcane`, `Frost`, `Pyromancer`) on one record with isolated per-theme lore (`lore:` / `text:`),
 *    while letting secondary themes inherit low/high CR scaffolding from the default progression.
 * 3. **Call-Site & Alias Resolution**: Resolves `@[[Frost Mage ᴷ]].stat()`, `@[[Mage]].stat(cr=1)`,
 *    `[F:Bandit Captain [[Bandit]]@cr=2]`, and `--monster "Archmage"` to `{ theme, cr }`.
 *
 * Pure: no Obsidian dependency and no I/O.
 */

import { classifyMonsterSource, TOV_CR_TABLE } from "../encounter-sim/monster-balance";
import type { ScaleRankOverrides } from "../encounter-sim/monster-scale";
import { crStep } from "../encounter-sim/monster-role";
import type { AbilityKey } from "../encounter-sim/types";
import { isFeatureActiveAtCr, normalizeFeatureEntry, parseCrNumeric } from "./monster-fields";
import {
  isStatFeatureRef,
  isUnknownScore,
  type AbilityScores,
  type StatFeatureEntry,
  type StatMonsterCrRange,
  type StatMonsterData,
  type StatMonsterRank,
  type StatMonsterTheme,
} from "./types";

const STAT_KEYS = [
  "ac",
  "hp",
  "speed",
  "pas_perception",
  "pas_stealth",
  "vulnerable",
  "resistant",
  "immune",
  "senses",
  "languages",
] as const;

const ABILITY_KEYS: readonly AbilityKey[] = ["str", "dex", "con", "int", "wis", "cha"];

function stringifyScalar(value: unknown): string {
  if (value == null) return "";
  if (typeof value === "string") return value.trim();
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  if (Array.isArray(value)) {
    if (value.length === 1 && Array.isArray(value[0]) && value[0].length === 1 && typeof value[0][0] === "string") {
      return `[[${value[0][0]}]]`;
    }
    return value.map(stringifyScalar).filter(Boolean).join(", ");
  }
  return String(value);
}

function isBlank(s: string): boolean {
  const t = s.trim();
  return t === "" || t === "__" || t === "_";
}

function cleanCrString(raw: unknown): string | undefined {
  const s = stringifyScalar(raw);
  if (isBlank(s)) return undefined;
  const cleaned = s.replace(/^#?\s*cr[\s-]*/i, "").trim();
  return cleaned || undefined;
}

export function normalizeLookupToken(raw: string): string {
  return raw
    .replace(/^\[\[|\]\]$/g, "")
    .split("|")[0]
    .split("/")
    .pop()!
    .replace(/\.md$/i, "")
    .replace(/[ᴷᴰº]/g, "")
    .replace(/,\s*(?:a|an|the)\s*$/i, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

/**
 * Derives a concise pill label (`"Apprentice"`, `"Adult"`, `"Crime Lord"`) from a rank's full
 * creature name (`"Mage Apprentice"`, `"Adult Red Dragon"`, `"Bandit Crime Lord"`) and base name.
 */
export function shortRankLabel(rankName: string, baseName: string): string {
  const cleanRank = rankName.replace(/[ᴷᴰº]/g, "").trim();
  const cleanBase = baseName
    .replace(/[ᴷᴰº]/g, "")
    .replace(/,\s*(?:a|an|the)\s*$/i, "")
    .trim();
  if (!cleanRank) return "Rank";
  if (!cleanBase || cleanRank.toLowerCase() === cleanBase.toLowerCase()) return cleanRank;

  const escapedBase = cleanBase.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const stripped = cleanRank
    .replace(new RegExp(`^${escapedBase}[,\\s-]+`, "i"), "")
    .replace(new RegExp(`[,\\s-]+${escapedBase}$`, "i"), "")
    .trim();
  return stripped || cleanRank;
}

function parsePartialAbilities(raw: unknown): Partial<AbilityScores> | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const obj = raw as Record<string, unknown>;
  const out: Partial<AbilityScores> = {};
  let any = false;
  for (const k of ABILITY_KEYS) {
    const v = obj[`${k}_mod`] ?? obj[k];
    if (typeof v === "number" && Number.isFinite(v)) {
      out[k] = v;
      any = true;
    } else if (typeof v === "string") {
      const n = parseInt(v, 10);
      if (Number.isFinite(n)) {
        out[k] = n;
        any = true;
      }
    }
  }
  return any ? out : undefined;
}

const CLEARABLE_STAT_KEYS = new Set<string>(["vulnerable", "resistant", "immune"]);

function parseStatsMap(raw: unknown, allowClear = false): Record<string, string> | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const obj = raw as Record<string, unknown>;
  const out: Record<string, string> = {};
  let any = false;
  for (const k of STAT_KEYS) {
    if (!(k in obj)) continue;
    const s = stringifyScalar(obj[k]);
    if (!isBlank(s)) {
      out[k] = s;
      any = true;
    } else if (allowClear && CLEARABLE_STAT_KEYS.has(k)) {
      out[k] = "";
      any = true;
    }
  }
  return any ? out : undefined;
}

export function parseCrRange(raw: unknown): StatMonsterCrRange | undefined {
  if (raw == null || raw === false) return undefined;
  if (raw === true) return {};
  if (typeof raw === "string") {
    const m = raw.trim().match(/^(\d+(?:\/\d+)?)\s*[-–..]+\s*(\d+(?:\/\d+)?)$/);
    if (m) return { min: m[1], max: m[2] };
    return undefined;
  }
  if (typeof raw === "object" && !Array.isArray(raw)) {
    const obj = raw as Record<string, unknown>;
    const min = cleanCrString(obj.min);
    const max = cleanCrString(obj.max);
    return min || max ? { ...(min ? { min } : {}), ...(max ? { max } : {}) } : {};
  }
  return undefined;
}

export function parseMonsterRanks(raw: unknown, baseName: string): StatMonsterRank[] {
  if (!raw || typeof raw !== "object") return [];
  const entries: Array<[string, unknown]> = Array.isArray(raw)
    ? raw
        .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === "object"))
        .map((item) => [String(item.cr ?? ""), item])
    : Object.entries(raw as Record<string, unknown>);

  const out: StatMonsterRank[] = [];
  for (const [rawKey, rawVal] of entries) {
    const cr = cleanCrString(rawKey);
    const crNum = parseCrNumeric(cr);
    if (!cr || crNum === null) continue;

    if (typeof rawVal === "string") {
      const name = rawVal.trim() || baseName;
      out.push({
        cr,
        crNum,
        name,
        label: shortRankLabel(name, baseName),
      });
      continue;
    }

    if (rawVal && typeof rawVal === "object" && !Array.isArray(rawVal)) {
      const obj = rawVal as Record<string, unknown>;
      const name = stringifyScalar(obj.name) || undefined;
      const explicitLabel = stringifyScalar(obj.label || obj.title);
      const label = explicitLabel || (name ? shortRankLabel(name, baseName) : `CR ${cr}`);
      const type = stringifyScalar(obj.type) || undefined;
      const role = stringifyScalar(obj.role) || undefined;
      const subrole = stringifyScalar(obj.subrole) || undefined;
      const image = stringifyScalar(obj.image) || undefined;
      const source = stringifyScalar(obj.source) || undefined;
      const habitat = stringifyScalar(obj.habitat) || undefined;
      const treasure = stringifyScalar(obj.treasure) || undefined;
      const loreRaw =
        typeof obj.lore === "string" ? obj.lore.trim() : typeof obj.text === "string" ? obj.text.trim() : "";
      const stats = parseStatsMap(obj.stats ?? obj, true);
      const abilities = parsePartialAbilities(obj.abilities);

      out.push({
        cr,
        crNum,
        label,
        ...(name ? { name } : {}),
        ...(type ? { type } : {}),
        ...(role ? { role } : {}),
        ...(subrole ? { subrole } : {}),
        ...(image ? { image } : {}),
        ...(source ? { source } : {}),
        ...(habitat ? { habitat } : {}),
        ...(treasure ? { treasure } : {}),
        ...(stats ? { stats } : {}),
        ...(abilities ? { abilities } : {}),
        ...(loreRaw ? { lore: loreRaw } : {}),
      });
    }
  }

  out.sort((a, b) => a.crNum - b.crNum);
  return out;
}

function featureIdentityKey(entry: StatFeatureEntry): string {
  if (isStatFeatureRef(entry)) {
    const block = entry.ref.split("#").pop() ?? entry.ref;
    return block
      .replace(/^[^:]+:\s*/, "")
      .replace(/^\[\[|\]\]$/g, "")
      .trim()
      .toLowerCase();
  }
  return (entry.name ?? entry.text.slice(0, 24))
    .replace(/^[^:]+:\s*/, "")
    .trim()
    .toLowerCase();
}

/**
 * Completes a secondary theme's feature progression using `shared_features` (and default-theme
 * features marked `shared: true`). To keep the secondary theme 100% faithful at its own Main CR,
 * inherited features apply only when they gate into lower CRs (`max_cr < themeMainCr`), higher CRs
 * (`min_cr > themeMainCr`), or explicitly set `inherit_at_main: true` — and never collide with a
 * feature name the theme already defines.
 */
export function mergeThemeProgressionFeatures(
  themeFeatures: StatFeatureEntry[],
  scaffoldingFeatures: StatFeatureEntry[],
  themeMainCrNum: number | null
): StatFeatureEntry[] {
  if (scaffoldingFeatures.length === 0) return themeFeatures;
  const ownKeys = new Set(themeFeatures.map(featureIdentityKey));
  const inherited: StatFeatureEntry[] = [];

  for (const sc of scaffoldingFeatures) {
    const key = featureIdentityKey(sc);
    if (ownKeys.has(key)) continue;
    const rawObj = sc as unknown as Record<string, unknown>;
    const inheritAtMain = rawObj.inherit_at_main === true;
    const minCr = sc.min_cr !== undefined ? parseCrNumeric(sc.min_cr) : null;
    const maxCr = sc.max_cr !== undefined ? parseCrNumeric(sc.max_cr) : null;

    if (themeMainCrNum === null || inheritAtMain) {
      inherited.push(sc);
      continue;
    }
    const isLowerCompletion = maxCr !== null && maxCr < themeMainCrNum - 1e-6;
    const isUpperCompletion = minCr !== null && minCr > themeMainCrNum + 1e-6;
    if (isLowerCompletion || isUpperCompletion) {
      inherited.push(sc);
    }
  }

  return [...inherited, ...themeFeatures];
}

/**
 * Synthesizes rank milestones for a secondary theme (e.g. `Frost Mage` at CR 7) from the
 * default theme's outer ranks (`Apprentice` at CR 1, `Archmage` at CR 12) when the secondary
 * theme omits its own `ranks:`.
 */
export function deriveInheritedRanks(
  themeName: string,
  themeCr: string | undefined,
  defaultRanks: StatMonsterRank[],
  defaultBaseName: string
): StatMonsterRank[] {
  const mainCrNum = parseCrNumeric(themeCr);
  if (!themeCr || mainCrNum === null || defaultRanks.length <= 1) return [];

  const cleanTheme = themeName.replace(/[ᴷᴰº]/g, "").trim();
  const cleanBase = defaultBaseName.replace(/[ᴷᴰº]/g, "").trim();
  const prefix =
    cleanBase && cleanTheme.toLowerCase().endsWith(cleanBase.toLowerCase())
      ? cleanTheme.slice(0, cleanTheme.length - cleanBase.length).trim()
      : cleanTheme;

  const derived: StatMonsterRank[] = [
    {
      cr: themeCr,
      crNum: mainCrNum,
      label: shortRankLabel(cleanTheme, cleanBase),
      name: themeName.trim(),
    },
  ];

  for (const r of defaultRanks) {
    // Keep at least 2 CR steps between inherited outer milestones and the theme's own main CR
    if (Math.abs(crStep(r.crNum) - crStep(mainCrNum)) < 2) continue;
    const rankSuffix = shortRankLabel(r.name ?? r.label, cleanBase);
    const derivedName =
      prefix && !rankSuffix.toLowerCase().includes(prefix.toLowerCase())
        ? `${prefix} ${
            cleanBase && !rankSuffix.toLowerCase().includes(cleanBase.toLowerCase()) && rankSuffix === "Apprentice"
              ? `${cleanBase} ${rankSuffix}`
              : rankSuffix
          }`.replace(/\s+/g, " ")
        : (r.name ?? `${cleanTheme} (${r.label})`);

    derived.push({
      cr: r.cr,
      crNum: r.crNum,
      label: rankSuffix,
      name: derivedName,
      ...(r.role && r.crNum > mainCrNum ? { role: r.role } : {}),
      ...(r.subrole && r.crNum > mainCrNum ? { subrole: r.subrole } : {}),
    });
  }

  derived.sort((a, b) => a.crNum - b.crNum);
  return derived.length > 1 ? derived : [];
}

function normalizeAbilitiesFull(raw: unknown): {
  abilities: AbilityScores;
  unknownAbilities?: Array<keyof AbilityScores>;
} {
  const src = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const abilities: AbilityScores = { str: 0, dex: 0, con: 0, int: 0, wis: 0, cha: 0 };
  const unknown: Array<keyof AbilityScores> = [];
  for (const k of ABILITY_KEYS) {
    const v = src[`${k}_mod`] ?? src[k];
    if (isUnknownScore(v)) {
      unknown.push(k);
    } else if (typeof v === "number" && Number.isFinite(v)) {
      abilities[k] = v;
    } else if (typeof v === "string") {
      const n = parseInt(v, 10);
      if (Number.isFinite(n)) abilities[k] = n;
    }
  }
  return { abilities, ...(unknown.length ? { unknownAbilities: unknown } : {}) };
}

function normalizeAllFeatures(raw: unknown): StatFeatureEntry[] {
  if (!Array.isArray(raw)) return [];
  const out: StatFeatureEntry[] = [];
  for (const item of raw) {
    const norm = normalizeFeatureEntry(item);
    if (norm) out.push(norm);
  }
  return out;
}

/**
 * Parses `themes:` on a `rpg stat.monster` YAML mapping into a normalized theme array
 * (Theme 0 = the top-level default theme; subsequent themes inherit progression scaffolding
 * while keeping isolated lore).
 */
export function parseMonsterThemes(self: Record<string, unknown>): StatMonsterTheme[] | undefined {
  if (!self.themes || typeof self.themes !== "object" || Array.isArray(self.themes)) {
    return undefined;
  }
  const themeEntries = Object.entries(self.themes as Record<string, unknown>).filter(([, v]) =>
    Boolean(v && typeof v === "object" && !Array.isArray(v))
  );
  if (themeEntries.length === 0) return undefined;

  const baseName = typeof self.name === "string" && self.name.trim() ? self.name.trim() : "Monster";
  const defaultKey = stringifyScalar(self.theme_label || self.default_theme) || baseName;
  const baseType = stringifyScalar(self.type);
  const baseCr = cleanCrString(self.cr);
  const baseRole = stringifyScalar(self.role) || undefined;
  const baseSubrole = stringifyScalar(self.subrole) || undefined;
  const baseHabitat = stringifyScalar(self.habitat) || undefined;
  const baseTreasure = stringifyScalar(self.treasure) || undefined;
  const baseCategory = stringifyScalar(self.category) || stringifyScalar(self.group) || undefined;
  const baseSource = stringifyScalar(self.source) || undefined;
  const baseImage = typeof self.image === "string" && self.image.trim() ? self.image.trim() : undefined;
  const baseText =
    typeof self.lore === "string" && self.lore.trim()
      ? self.lore.trim()
      : typeof self.text === "string" && self.text.trim()
        ? self.text.trim()
        : undefined;
  const baseCrRange = parseCrRange(self.cr_range ?? self.fluid_cr);

  const baseStats = parseStatsMap(self.stats ?? self) ?? {};
  const { abilities: baseAbilities, unknownAbilities: baseUnknown } = normalizeAbilitiesFull(self.abilities ?? self);
  const explicitShared = normalizeAllFeatures(self.shared_features);
  const ownBaseFeatures = normalizeAllFeatures(self.features);
  const defaultAllFeatures = [...explicitShared, ...ownBaseFeatures];
  const baseCrNum = parseCrNumeric(baseCr);
  const defaultActiveFeatures = defaultAllFeatures.filter((f) => isFeatureActiveAtCr(f, baseCrNum));
  const defaultRanks = parseMonsterRanks(self.ranks, baseName);

  const scaffoldingPool = [
    ...explicitShared,
    ...ownBaseFeatures.filter((f) => (f as unknown as Record<string, unknown>).shared === true),
  ];

  const themes: StatMonsterTheme[] = [
    {
      key: defaultKey,
      name: baseName,
      type: baseType,
      ...(baseCr ? { cr: baseCr } : {}),
      ...(baseRole ? { role: baseRole } : {}),
      ...(baseSubrole ? { subrole: baseSubrole } : {}),
      ...(baseHabitat ? { habitat: baseHabitat } : {}),
      ...(baseTreasure ? { treasure: baseTreasure } : {}),
      ...(baseCategory ? { category: baseCategory } : {}),
      ...(baseSource ? { source: baseSource } : {}),
      ...(self.balance !== undefined ? { balance: self.balance } : {}),
      ...(baseImage ? { image: baseImage } : {}),
      stats: baseStats,
      abilities: baseAbilities,
      ...(baseUnknown ? { unknownAbilities: baseUnknown } : {}),
      features: defaultActiveFeatures,
      allFeatures: defaultAllFeatures,
      ...(defaultRanks.length ? { ranks: defaultRanks } : {}),
      ...(baseCrRange ? { crRange: baseCrRange } : {}),
      ...(baseText ? { text: baseText } : {}),
    },
  ];

  for (const [rawKey, rawVal] of themeEntries) {
    const obj = rawVal as Record<string, unknown>;
    const key = rawKey.trim();
    const tName = stringifyScalar(obj.name) || `${key} ${baseName}`;
    const tType = stringifyScalar(obj.type) || baseType;
    const tCr = cleanCrString(obj.cr) ?? baseCr;
    const tCrNum = parseCrNumeric(tCr);
    const tRole = stringifyScalar(obj.role) || baseRole;
    const tSubrole = stringifyScalar(obj.subrole) || baseSubrole;
    const tHabitat = "habitat" in obj ? stringifyScalar(obj.habitat) || undefined : baseHabitat;
    const tTreasure = "treasure" in obj ? stringifyScalar(obj.treasure) || undefined : baseTreasure;
    const tCategory =
      "category" in obj || "group" in obj
        ? stringifyScalar(obj.category) || stringifyScalar(obj.group) || undefined
        : baseCategory;
    const tSource = stringifyScalar(obj.source) || baseSource;
    const tImage = typeof obj.image === "string" && obj.image.trim() ? obj.image.trim() : undefined;
    // Lore is strictly isolated per theme (only inherits if `inherit_lore: true`)
    const tText =
      typeof obj.lore === "string" && obj.lore.trim()
        ? obj.lore.trim()
        : typeof obj.text === "string" && obj.text.trim()
          ? obj.text.trim()
          : obj.inherit_lore === true
            ? baseText
            : undefined;

    const rawThemeStats = parseStatsMap(obj.stats ?? obj) ?? {};
    const tStats: Record<string, string> = {
      ...(baseStats.speed ? { speed: baseStats.speed } : {}),
      ...(baseStats.languages ? { languages: baseStats.languages } : {}),
      ...rawThemeStats,
    };
    const { abilities: tAbilities, unknownAbilities: tUnknown } =
      obj.abilities && typeof obj.abilities === "object"
        ? normalizeAbilitiesFull(obj.abilities)
        : { abilities: { ...baseAbilities }, unknownAbilities: baseUnknown };

    const tOwnFeatures = normalizeAllFeatures(obj.features);
    const inheritFeatures = obj.inherit_features !== false;
    const tAllFeatures = inheritFeatures
      ? mergeThemeProgressionFeatures(tOwnFeatures, scaffoldingPool, tCrNum)
      : tOwnFeatures;
    const tActiveFeatures = tAllFeatures.filter((f) => isFeatureActiveAtCr(f, tCrNum));

    const explicitRanks = parseMonsterRanks(obj.ranks, tName);
    const tRanks =
      explicitRanks.length > 0
        ? explicitRanks
        : obj.inherit_ranks !== false
          ? deriveInheritedRanks(tName, tCr, defaultRanks, baseName)
          : [];
    const tCrRange = parseCrRange(obj.cr_range ?? obj.fluid_cr) ?? baseCrRange;

    themes.push({
      key,
      name: tName,
      type: tType,
      ...(tCr ? { cr: tCr } : {}),
      ...(tRole ? { role: tRole } : {}),
      ...(tSubrole ? { subrole: tSubrole } : {}),
      ...(tHabitat ? { habitat: tHabitat } : {}),
      ...(tTreasure ? { treasure: tTreasure } : {}),
      ...(tCategory ? { category: tCategory } : {}),
      ...(tSource ? { source: tSource } : {}),
      ...(obj.balance !== undefined ? { balance: obj.balance } : {}),
      ...(tImage ? { image: tImage } : {}),
      stats: tStats,
      abilities: tAbilities,
      ...(tUnknown ? { unknownAbilities: tUnknown } : {}),
      features: tActiveFeatures,
      allFeatures: tAllFeatures,
      ...(tRanks.length ? { ranks: tRanks } : {}),
      ...(tCrRange ? { crRange: tCrRange } : {}),
      ...(tText ? { text: tText } : {}),
    });
  }

  return themes;
}

/**
 * Highest CR explicitly authored on a monster (across its main CR, its `ranks:`, and any
 * `min_cr` / `max_cr` gates on `allFeatures`). Scaling above this CR uses stats-only upscaling.
 */
export function maxAuthoredCrOfMonster(input: {
  cr?: string;
  mainCr?: string;
  ranks?: StatMonsterRank[];
  allFeatures?: StatFeatureEntry[];
  features?: StatFeatureEntry[];
}): number {
  let maxCr = parseCrNumeric(input.mainCr ?? input.cr) ?? 0;
  for (const r of input.ranks ?? []) {
    if (r.crNum > maxCr) maxCr = r.crNum;
  }
  for (const f of input.allFeatures ?? input.features ?? []) {
    const lo = f.min_cr !== undefined ? parseCrNumeric(f.min_cr) : null;
    const hi = f.max_cr !== undefined ? parseCrNumeric(f.max_cr) : null;
    if (lo !== null && lo > maxCr) maxCr = lo;
    if (hi !== null && hi > maxCr) maxCr = hi;
  }
  return maxCr;
}

/**
 * Returns CRs of explicitly authored ranks (those carrying pinned `stats`/`abilities` or matching
 * `mainCrNum`), excluding synthesized `deriveInheritedRanks` milestones.
 */
export function authoredRankCrsOf(ranks: StatMonsterRank[] | undefined, mainCrNum: number | null): number[] {
  if (!ranks || ranks.length === 0) return mainCrNum !== null ? [mainCrNum] : [];
  const out: number[] = [];
  for (const r of ranks) {
    const isMain = mainCrNum !== null && Math.abs(r.crNum - mainCrNum) < 1e-6;
    if (isMain || r.stats !== undefined || r.abilities !== undefined) {
      out.push(r.crNum);
    }
  }
  return out;
}

/** True when a statblock declares merged ranks, multiple themes, `cr_range`, or CR-gated features. */
export function hasFluidProgression(data: {
  themes?: StatMonsterTheme[];
  ranks?: StatMonsterRank[];
  crRange?: StatMonsterCrRange;
  allFeatures?: StatFeatureEntry[];
  features?: StatFeatureEntry[];
}): boolean {
  if ((data.themes?.length ?? 0) > 1) return true;
  if ((data.ranks?.length ?? 0) > 1) return true;
  if (data.crRange !== undefined) return true;
  const list = data.allFeatures ?? data.features ?? [];
  return list.some((f) => f.min_cr !== undefined || f.max_cr !== undefined);
}

/**
 * Resolves rank metadata & stat overrides for `targetCrNum`.
 * - Exact rank match: applies full pinned `stats`, `abilities`, `name`, `type`, `role`, `lore`.
 * - Between / above / below ranks: inherits progressive non-HP chassis traits (`type`, `speed`,
 *   `senses`, `languages`, `role`, `subrole`, `resistant`, `immune`) from the highest rank `<= targetCrNum`
 *   (or lowest rank when scaling below the first rank) without pinning `hp` or `ac` numbers.
 */
export function resolveRankOverridesForCr(
  ranks: StatMonsterRank[] | undefined,
  targetCrNum: number
): {
  exactRank?: StatMonsterRank;
  nearestRank?: StatMonsterRank;
  overrides?: ScaleRankOverrides;
  lore?: string;
} {
  if (!ranks || ranks.length === 0) return {};

  const exact = ranks.find((r) => Math.abs(r.crNum - targetCrNum) < 1e-6);
  if (exact) {
    return {
      exactRank: exact,
      nearestRank: exact,
      lore: exact.lore,
      overrides: {
        ...(exact.name ? { name: exact.name } : {}),
        ...(exact.type ? { type: exact.type } : {}),
        ...(exact.role ? { role: exact.role } : {}),
        ...(exact.subrole ? { subrole: exact.subrole } : {}),
        ...(exact.image ? { image: exact.image } : {}),
        ...(exact.source ? { source: exact.source } : {}),
        ...(exact.habitat ? { habitat: exact.habitat } : {}),
        ...(exact.treasure ? { treasure: exact.treasure } : {}),
        ...(exact.stats ? { stats: { ...exact.stats } } : {}),
        ...(exact.abilities ? { abilities: { ...exact.abilities } } : {}),
      },
    };
  }

  // Highest rank at or below targetCrNum, else lowest rank
  let bracket = ranks[0];
  for (const r of ranks) {
    if (r.crNum <= targetCrNum + 1e-6) bracket = r;
  }

  const progressiveStats: Record<string, string> = {};
  if (bracket.stats) {
    for (const k of ["speed", "senses", "languages", "resistant", "immune", "vulnerable"] as const) {
      if (bracket.stats[k]) progressiveStats[k] = bracket.stats[k];
    }
  }

  return {
    nearestRank: bracket,
    lore: bracket.lore,
    overrides: {
      ...(bracket.name ? { name: bracket.name } : {}),
      ...(bracket.type ? { type: bracket.type } : {}),
      ...(bracket.role ? { role: bracket.role } : {}),
      ...(bracket.subrole ? { subrole: bracket.subrole } : {}),
      ...(bracket.image ? { image: bracket.image } : {}),
      ...(bracket.source ? { source: bracket.source } : {}),
      ...(bracket.habitat ? { habitat: bracket.habitat } : {}),
      ...(bracket.treasure ? { treasure: bracket.treasure } : {}),
      ...(Object.keys(progressiveStats).length ? { stats: progressiveStats } : {}),
    },
  };
}

/**
 * Steps `currentCr` by `delta` (`-1` or `+1`) along `TOV_CR_TABLE`, respecting optional `crRange`.
 */
export function stepMonsterCr(currentCr: string | undefined, delta: number, crRange?: StatMonsterCrRange): string {
  const curNum = parseCrNumeric(currentCr) ?? 0;
  const minNum = crRange?.min !== undefined ? (parseCrNumeric(crRange.min) ?? 0) : 0;
  const maxNum = crRange?.max !== undefined ? (parseCrNumeric(crRange.max) ?? 30) : 30;
  const minIdx = crStep(minNum);
  const maxIdx = crStep(maxNum);
  const curIdx = crStep(curNum);
  const nextIdx = Math.max(minIdx, Math.min(maxIdx, curIdx + Math.trunc(delta)));
  return TOV_CR_TABLE[nextIdx]?.crText ?? String(currentCr ?? "0");
}

export function canStepMonsterCr(currentCr: string | undefined, delta: number, crRange?: StatMonsterCrRange): boolean {
  const curNum = parseCrNumeric(currentCr) ?? 0;
  const nextCr = stepMonsterCr(currentCr, delta, crRange);
  const nextNum = parseCrNumeric(nextCr) ?? 0;
  return Math.abs(nextNum - curNum) > 1e-6;
}

/**
 * Matches call-site hints (`@[[Frost Mage ᴷ]].stat()`, `@[[Mage]].stat(Frost, cr=3)`,
 * `@[[Mage]].stat(Apprentice)`, `[F:Bandit Captain [[Bandit]]@cr=2]`) against a monster's
 * themes and ranks, returning `{ theme, cr }` overrides when matched.
 */
export function matchMonsterCallOverride(
  data: Pick<StatMonsterData, "name" | "cr" | "themes" | "ranks">,
  options: {
    targetHint?: string;
    args?: unknown[];
    params?: Record<string, unknown>;
  }
): { theme?: string; cr?: string } {
  const themes: Array<{ key?: string; name: string; cr?: string; ranks?: StatMonsterRank[] }> =
    data.themes && data.themes.length > 0
      ? data.themes.map((t) => ({ key: t.key, name: t.name, cr: t.cr, ranks: t.ranks }))
      : [{ name: data.name, cr: data.cr, ranks: data.ranks }];

  let chosenTheme: string | undefined;
  let chosenCr: string | undefined;

  if (options.params) {
    if (options.params.theme != null) {
      const want = normalizeLookupToken(String(options.params.theme));
      const found = themes.find(
        (t) => normalizeLookupToken(t.key ?? "") === want || normalizeLookupToken(t.name) === want
      );
      if (found?.key) chosenTheme = found.key;
    }
    if (options.params.cr != null) {
      const c = cleanCrString(options.params.cr);
      if (c && parseCrNumeric(c) !== null) chosenCr = c;
    }
  }

  const tryToken = (rawToken: string, isPositionalArg: boolean) => {
    const clean = normalizeLookupToken(rawToken);
    if (!clean || clean === "desc-before" || clean === "desc-after" || clean === "no-lore") return;

    // `cr=3` or `theme=Frost` written inside positional args
    const kv = rawToken.trim().match(/^(cr|theme)\s*=\s*(.+)$/i);
    if (kv) {
      if (kv[1].toLowerCase() === "cr") {
        const c = cleanCrString(kv[2]);
        if (c && parseCrNumeric(c) !== null) chosenCr = c;
      } else {
        const w = normalizeLookupToken(kv[2]);
        const found = themes.find((t) => normalizeLookupToken(t.key ?? "") === w || normalizeLookupToken(t.name) === w);
        if (found?.key) chosenTheme = found.key;
      }
      return;
    }

    if (isPositionalArg) {
      const asCr = cleanCrString(rawToken);
      if (asCr && parseCrNumeric(asCr) !== null) {
        chosenCr ??= asCr;
        return;
      }
    }

    // 1. Exact theme key or theme main creature name
    const exactTheme = themes.find(
      (t) => normalizeLookupToken(t.key ?? "") === clean || normalizeLookupToken(t.name) === clean
    );
    if (exactTheme) {
      if (exactTheme.key && chosenTheme === undefined) chosenTheme = exactTheme.key;
      return;
    }

    // 2. Exact rank name or rank label (within chosenTheme first, then across all themes)
    const searchPool = chosenTheme ? themes.filter((t) => t.key === chosenTheme) : themes;
    for (const t of searchPool) {
      for (const r of t.ranks ?? []) {
        const rName = r.name ? normalizeLookupToken(r.name) : "";
        const rLabel = normalizeLookupToken(r.label);
        if (clean === rName || (isPositionalArg && clean === rLabel)) {
          if (t.key && chosenTheme === undefined) chosenTheme = t.key;
          chosenCr ??= r.cr;
          return;
        }
      }
    }
  };

  for (const arg of options.args ?? []) {
    if (arg != null) tryToken(String(arg), true);
  }
  if (options.targetHint) {
    tryToken(options.targetHint, false);
  }

  return {
    ...(chosenTheme ? { theme: chosenTheme } : {}),
    ...(chosenCr ? { cr: chosenCr } : {}),
  };
}

export interface InlineMonsterModifierParse {
  /** Text with trailing `@cr=...` / `@theme=...` stripped. */
  cleanText: string;
  /** Extracted wikilink target (`"Bandit"`, `"Frost Mage ᴷ"`), if a `[[...]]` link was present. */
  linkTarget?: string;
  /** Extracted wikilink display alias (`"Bandit Captain"` in `[[Bandit|Bandit Captain]]`), if present. */
  linkAlias?: string;
  /** Explicit `cr` from `@cr=2` or `@2`. */
  cr?: string;
  /** Explicit `theme` from `@theme=Frost`. */
  theme?: string;
}

/**
 * Extracts `@cr=...` and `@theme=...` modifiers from foe tags (`[F:[[Bandit|Bandit Captain]]@cr=2]`),
 * link strings (`Bandit@cr=2`), or CLI `--monster` specs (`"Mage@theme=Frost,cr=3"`).
 */
export function parseInlineMonsterModifiers(raw: string): InlineMonsterModifierParse {
  let cr: string | undefined;
  let theme: string | undefined;

  const modRe = /@((?:(?:cr|theme)\s*=\s*[^,\s|\]]+\s*,?\s*)+)/gi;
  const cleanText = raw
    .replace(modRe, (_, group: string) => {
      for (const part of group.split(",")) {
        const kv = part.trim().match(/^(cr|theme)\s*=\s*(.+)$/i);
        if (!kv) continue;
        if (kv[1].toLowerCase() === "cr") {
          const c = cleanCrString(kv[2]);
          if (c && parseCrNumeric(c) !== null) cr = c;
        } else {
          const t = kv[2].trim();
          if (t) theme = t;
        }
      }
      return "";
    })
    .trim();

  const wiki = cleanText.match(/\[\[([^\]|#]+)(?:#[^\]|]*)?(?:\|([^\]]+))?\]\]/);
  const linkTarget = wiki?.[1]?.trim();
  const linkAlias = wiki?.[2]?.trim();

  return {
    cleanText,
    ...(linkTarget ? { linkTarget } : {}),
    ...(linkAlias ? { linkAlias } : {}),
    ...(cr ? { cr } : {}),
    ...(theme ? { theme } : {}),
  };
}

export interface MonsterNoteVariantDescriptor {
  /** Distinct display/spoken name (`"Mage Apprentice"`, `"Frost Mage"`, `"Archmage"`). */
  name: string;
  /** Theme key if from `themes:` (omitted for single-theme notes or default theme). */
  theme?: string;
  /** Canonical CR string for this variant (`"1"`, `"6"`, `"7"`, `"12"`). */
  cr: string;
  /** True for the default theme at its main CR. */
  isDefaultMain: boolean;
}

/**
 * Returns a provenance badge glyph (`ᴰ`, `ᴷ`, `º`, `ᴴ`) when a rank or theme's `source:`
 * differs from the host note's `source:`. Returns `undefined` when inherited or identical.
 */
export function crossSourceGlyph(variantSource?: string, hostSource?: string): string | undefined {
  const vs = variantSource?.trim();
  if (!vs) return undefined;
  const hs = hostSource?.trim();
  if (hs && vs === hs) return undefined;
  const kind = classifyMonsterSource(vs);
  if (kind === "wotc-2024" || kind === "wotc-5e") return "ᴰ";
  if (kind === "kobold-5e") return "ᴷ";
  if (kind === "third-party-5e") return "º";
  if (kind === "homebrew") return "ᴴ";
  // Official ToV expansion merged into another official ToV book (e.g. Margreve into Monster Vault)
  if (/Kobold Press/i.test(vs) && hs && vs !== hs) return "ᴷ";
  return undefined;
}

/** Normalizes an image reference, preserving `"none"` so a rank can clear its theme's portrait. */
export function resolveDisplayedImage(rawImage?: string): string | undefined {
  if (!rawImage) return undefined;
  const t = rawImage.trim();
  if (!t || /^none$/i.test(t)) return undefined;
  return t;
}

/**
 * Decides whether a folder rule-call (`@[[bestiary/]]...`) expands consolidated `stat.monster`
 * ranks & themes into virtual per-variant entries (`B-compact-stat-expand-alpha`):
 * - `.collapse()` always keeps 1 entry per `.md` file.
 * - `.expand()` always expands ranks & themes (even on `.stat()`).
 * - By default, `.stat()`, `.bare()`, and tab-groups keep 1 compact interactive card per file,
 *   while `.h1()..h6()`, `.row()`, and text views expand variants alphabetically.
 */
export function shouldExpandFolderMonsterVariants(
  terminalFn: string,
  chainFns: readonly string[],
  viewWrapper?: string
): boolean {
  if (chainFns.includes("collapse")) return false;
  if (chainFns.includes("expand")) return true;
  if (terminalFn === "stat" || terminalFn === "bare" || viewWrapper === "tab-group") return false;
  return true;
}

/** Injects `_theme` and `_cr` keys into the first `rpg stat.monster` fence of a markdown snippet. */
export function injectMonsterFenceCallOverrides(
  markdown: string,
  overrides: { theme?: string; cr?: string; stripOuterProse?: boolean }
): string {
  const { theme, cr, stripOuterProse } = overrides;
  if (!theme && !cr) return markdown;
  const re = /^(`{3,}\s*rpg\s+stat\.monster\b[^\n]*\n)([\s\S]*?)(\n`{3,}\s*$)/m;
  const match = re.exec(markdown);
  if (!match) return markdown;
  const injectedLines: string[] = [];
  if (theme) injectedLines.push(`_theme: "${theme.replace(/"/g, '\\"')}"`);
  if (cr) injectedLines.push(`_cr: "${cr.replace(/"/g, '\\"')}"`);
  const replacedFence = `${match[1]}${injectedLines.join("\n")}\n${match[2]}${match[3]}`;
  if (stripOuterProse) return replacedFence;
  return markdown.slice(0, match.index) + replacedFence + markdown.slice(match.index + match[0].length);
}

/**
 * Enumerates all named variants (themes × explicit ranks) declared on a `stat.monster` YAML
 * mapping so `rpg sim` (`aliases`, `suggest`, `build`, `loadMonster`) indexes every merged
 * creature at its right CR and theme.
 */
export function monsterVariantsOfYaml(
  rawYaml: Record<string, unknown>,
  fallbackName: string
): MonsterNoteVariantDescriptor[] {
  const baseName = typeof rawYaml.name === "string" && rawYaml.name.trim() ? rawYaml.name.trim() : fallbackName;
  const themes = parseMonsterThemes(rawYaml);
  const out: MonsterNoteVariantDescriptor[] = [];
  const seen = new Set<string>();

  const push = (desc: MonsterNoteVariantDescriptor) => {
    const key = `${desc.theme ?? ""}@${desc.cr}::${desc.name.toLowerCase()}`;
    if (seen.has(key)) return;
    seen.add(key);
    out.push(desc);
  };

  if (themes && themes.length > 0) {
    themes.forEach((t, idx) => {
      const isDefaultTheme = idx === 0;
      const explicitThemeRanks =
        idx === 0
          ? (t.ranks ?? [])
          : parseMonsterRanks(
              ((rawYaml.themes as Record<string, unknown> | undefined)?.[t.key] as Record<string, unknown> | undefined)
                ?.ranks,
              t.name
            );

      if (explicitThemeRanks.length > 0) {
        for (const r of explicitThemeRanks) {
          push({
            name: r.name ?? `${t.name} (${r.label})`,
            ...(isDefaultTheme ? {} : { theme: t.key }),
            cr: r.cr,
            isDefaultMain: isDefaultTheme && r.cr === t.cr,
          });
        }
      } else if (t.cr) {
        push({
          name: t.name,
          ...(isDefaultTheme ? {} : { theme: t.key }),
          cr: t.cr,
          isDefaultMain: isDefaultTheme,
        });
      }
    });
    return out;
  }

  const mainCr = cleanCrString(rawYaml.cr);
  const ranks = parseMonsterRanks(rawYaml.ranks, baseName);
  if (ranks.length > 0) {
    for (const r of ranks) {
      push({
        name: r.name ?? `${baseName} (${r.label})`,
        cr: r.cr,
        isDefaultMain: r.cr === mainCr,
      });
    }
    if (mainCr && !ranks.some((r) => r.cr === mainCr)) {
      push({ name: baseName, cr: mainCr, isDefaultMain: true });
    }
    return out;
  }

  if (mainCr) {
    push({ name: baseName, cr: mainCr, isDefaultMain: true });
  }
  return out;
}
