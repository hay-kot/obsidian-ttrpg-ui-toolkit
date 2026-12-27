import * as React from "react";
import { tovCrRow } from "../domains/encounter-sim/monster-balance";
import { SUBROLE_MEANING } from "../domains/encounter-sim/monster-role";
import { scaleMonsterStatblock, type ScalableFeature } from "../domains/encounter-sim/monster-scale";
import { statblockBalance } from "../domains/encounter-sim/statblock-balance";
import { statblockRole } from "../domains/encounter-sim/statblock-role";
import { isFeatureActiveAtCr, parseCrNumeric } from "../domains/statblocks/monster-fields";
import { resolveContextualMonsterVariant } from "../domains/statblocks/monster-link-intent";
import { resolveStatFeatures } from "../domains/statblocks/resolve-features";
import {
  isStatFeatureRef,
  type AbilityScores,
  type ResolvedStatFeature,
  type StatFeatureEntry,
  type StatMonsterCrRange,
  type StatMonsterRank,
  type StatMonsterTheme,
} from "../domains/statblocks/types";
import {
  authoredRankCrsOf,
  canStepMonsterCr,
  crossSourceGlyph,
  hasFluidProgression,
  maxAuthoredCrOfMonster,
  resolveDisplayedImage,
  resolveRankOverridesForCr,
  stepMonsterCr,
} from "../domains/statblocks/variable-cr";
import { settingsStore } from "../services/settings-store";
import { Markdown } from "./markdown";
import {
  AbilitiesTable,
  FeatureSections,
  groupFeatures,
  HabitatTreasureLine,
  InlineWikilinks,
  renderStatEntries,
  type StatMarks,
} from "./statblock-shared";

export interface StatblockMonsterProps {
  name: string;
  /** Full type line, e.g. `Large [[Beast]]` (wikilinks render inline). */
  type: string;
  /** Challenge-rating display value (e.g. `1`). */
  cr?: string;
  /** Canonical main CR of the active theme before any CR override. */
  mainCr?: string;
  /** Habitat line — shown (with treasure) below the card when ungrouped. */
  habitat?: string;
  /** Treasure line — shown (with habitat) below the card when ungrouped. */
  treasure?: string;
  /** Markdown image ref (`![[creature.webp|384]]`). */
  image?: string;
  /** When set (a `stat.category` link), habitat/treasure come from the category
   *  and are not rendered on the monster card. */
  category?: string;
  stats: Record<string, string>;
  abilities: AbilityScores;
  /** Scores not known (written as "—"): shown as "—". */
  unknownAbilities?: Array<keyof AbilityScores>;
  features: ResolvedStatFeature[];
  /** Full ungated feature list (retaining `min_cr` / `max_cr` entries for interactive CR stepping). */
  allFeatures?: StatFeatureEntry[];
  /** Named CR ranks when multiple statblocks are merged across CRs. */
  ranks?: StatMonsterRank[];
  /** Optional CR stepper bounds (`min` / `max`). */
  crRange?: StatMonsterCrRange;
  /** Multi-theme variants declared via `themes:`. */
  themes?: StatMonsterTheme[];
  /** Initial active theme key when `themes` is present. */
  activeTheme?: string;
  body?: string;
  hideTitle?: boolean;
  sourcePath?: string;
  /** Monster Vault role as written (`role:`); without it the card shows a guess, marked as one. */
  role?: string;
  /** Its subrole as written (`subrole:`). */
  subrole?: string;
  /** ToV balance status/metrics (`balance:` in YAML), or computed live from resolved features. */
  balance?: unknown;
  /** Note `source:` frontmatter, when present. */
  source?: string;
  /** Host note `source:` before rank/theme overrides. */
  hostSource?: string;
  /** Values to mark as changed, with what they were (a template sheet's Try on). */
  marks?: StatMarks;
  /** No role chip (a summon, whose role its caller decides). */
  hideRole?: boolean;
  /** A kind shown in the title bar ("Summon", "Companion"). */
  kind?: string;
  /** Optional header status readout shown in place of CR (e.g. "Bond 8"). */
  badge?: string;
  /** Controls shown under the type line (a summon's circle, form, summoner). */
  controls?: React.ReactNode;
}

const STAT_LABELS: Record<string, string> = {
  ac: "Armor Class",
  hp: "Hit Points",
  speed: "Speed",
  initiative: "Initiative",
  saves: "Saves",
  skills: "Skills",
  immune: "Immune",
  pas_perception: "Perception",
  pas_stealth: "Stealth",
  vulnerable: "Vulnerable",
  resistant: "Resistant",
  senses: "Senses",
  languages: "Languages",
};

const PAIRED_STATS = new Set(["pas_perception", "pas_stealth"]);

function syncEntryToScalable(entry: StatFeatureEntry): ScalableFeature {
  if (isStatFeatureRef(entry)) {
    const blockName =
      entry.ref
        .split("#")
        .pop()
        ?.replace(/^\[\[|\]\]$/g, "")
        .trim() || entry.ref;
    return {
      name: blockName,
      text: "",
      ...(entry.min_cr !== undefined ? { min_cr: entry.min_cr } : {}),
      ...(entry.max_cr !== undefined ? { max_cr: entry.max_cr } : {}),
    };
  }
  return {
    name: entry.name,
    type: entry.type,
    text: entry.text,
    ...(entry.min_cr !== undefined ? { min_cr: entry.min_cr } : {}),
    ...(entry.max_cr !== undefined ? { max_cr: entry.max_cr } : {}),
    ...(entry.source ? { source: entry.source } : {}),
  };
}

export function StatblockMonster({
  name,
  type,
  cr,
  mainCr,
  habitat,
  treasure,
  image,
  category,
  stats,
  abilities,
  unknownAbilities,
  features,
  allFeatures,
  ranks,
  crRange,
  themes,
  activeTheme,
  body,
  hideTitle,
  sourcePath,
  role,
  subrole,
  balance,
  source,
  hostSource,
  marks,
  kind,
  badge,
  controls,
  hideRole,
}: StatblockMonsterProps) {
  const articleRef = React.useRef<HTMLElement | null>(null);
  const initialThemeKey = activeTheme ?? themes?.[0]?.key;
  const [selectedThemeKey, setSelectedThemeKey] = React.useState<string | undefined>(initialThemeKey);
  const [selectedCr, setSelectedCr] = React.useState<string | undefined>(cr);

  React.useEffect(() => {
    setSelectedThemeKey(activeTheme ?? themes?.[0]?.key);
  }, [activeTheme, themes]);

  React.useEffect(() => {
    setSelectedCr(cr);
  }, [cr]);

  React.useEffect(() => {
    const hasVariants = (ranks && ranks.length > 1) || (themes && themes.length > 1);
    if (!hasVariants) return;
    // Skip when a call-site explicitly overrode theme or CR already.
    const alreadyOverridden =
      Boolean(activeTheme && themes?.[0]?.key && activeTheme !== themes[0].key) ||
      Boolean(mainCr && cr && cr !== mainCr);
    if (alreadyOverridden) return;

    const contextual = resolveContextualMonsterVariant(articleRef.current, {
      sourcePath,
      baseName: name,
      mainCr: mainCr ?? cr,
      ranks,
      themes,
    });
    if (!contextual) return;
    if (contextual.themeKey) setSelectedThemeKey(contextual.themeKey);
    if (contextual.cr) setSelectedCr(contextual.cr);
  }, [activeTheme, cr, mainCr, name, ranks, sourcePath, themes]);

  const currentTheme = React.useMemo(
    () => (themes && themes.length > 0 ? (themes.find((t) => t.key === selectedThemeKey) ?? themes[0]) : undefined),
    [themes, selectedThemeKey]
  );

  const themeMainCr = currentTheme ? currentTheme.cr : (mainCr ?? cr);
  const effectiveCr = selectedCr ?? themeMainCr;
  const effectiveCrNum = parseCrNumeric(effectiveCr);
  const themeMainCrNum = parseCrNumeric(themeMainCr);
  const activeRanks = currentTheme ? currentTheme.ranks : ranks;
  const activeCrRange = currentTheme ? currentTheme.crRange : crRange;
  const rawFeaturePool: StatFeatureEntry[] = React.useMemo(
    () => (currentTheme ? currentTheme.allFeatures : (allFeatures ?? features)),
    [currentTheme, allFeatures, features]
  );

  const isSameInitialTheme = !currentTheme || currentTheme.key === initialThemeKey;
  const isAtMainCr =
    effectiveCrNum === null || themeMainCrNum === null || Math.abs(effectiveCrNum - themeMainCrNum) < 1e-6;
  const isScaledAwayFromMain = !isAtMainCr;
  const canAdjustCr = !hideRole && !kind && themeMainCrNum !== null;

  // Async feature resolution when switching theme/CR on notes that use `@[[Trait]]` refs or `{{ }}` formulas
  const needsPoolResolution = React.useMemo(() => {
    if (isSameInitialTheme && isAtMainCr && effectiveCr === cr) return false;
    return rawFeaturePool.some(
      (f) => isStatFeatureRef(f) || f.text.includes("{{") || (Boolean(f.name) && String(f.name).includes("{{"))
    );
  }, [isSameInitialTheme, isAtMainCr, effectiveCr, cr, rawFeaturePool]);

  const [asyncPoolState, setAsyncPoolState] = React.useState<{
    key: string;
    items: ScalableFeature[];
  } | null>(null);

  const poolStateKey = `${currentTheme?.key ?? "_"}@${effectiveCr ?? ""}`;

  React.useEffect(() => {
    if (!needsPoolResolution) return;
    let cancelled = false;
    const baseName = (currentTheme ? currentTheme.name : name).toLowerCase();
    const baseType = currentTheme ? currentTheme.type : type;
    const baseAbilities = currentTheme ? currentTheme.abilities : abilities;
    const baseStats = currentTheme ? currentTheme.stats : stats;

    const baseSelfProps: Record<string, unknown> = {
      name: baseName,
      type: baseType,
      cr: themeMainCr,
      abilities: baseAbilities,
      stats: baseStats,
      _keepGated: true,
    };

    const resolveMain = resolveStatFeatures(rawFeaturePool, sourcePath ?? "", baseSelfProps);
    const targetRankOv =
      effectiveCrNum !== null ? resolveRankOverridesForCr(activeRanks, effectiveCrNum).overrides : undefined;
    const resolveTarget =
      effectiveCr && effectiveCr !== themeMainCr
        ? resolveStatFeatures(rawFeaturePool, sourcePath ?? "", {
            ...baseSelfProps,
            name: (targetRankOv?.name ?? (currentTheme ? currentTheme.name : name)).toLowerCase(),
            type: targetRankOv?.type ?? baseType,
            cr: effectiveCr,
            abilities: { ...baseAbilities, ...(targetRankOv?.abilities ?? {}) },
            stats: { ...baseStats, ...(targetRankOv?.stats ?? {}) },
          })
        : Promise.resolve(null);

    void Promise.all([resolveMain, resolveTarget]).then(([atMain, atTarget]) => {
      if (cancelled) return;
      const merged: ScalableFeature[] = atMain.map((m, idx) => {
        const t = atTarget?.[idx];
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
      setAsyncPoolState({ key: poolStateKey, items: merged });
    });

    return () => {
      cancelled = true;
    };
  }, [
    needsPoolResolution,
    poolStateKey,
    currentTheme,
    name,
    type,
    themeMainCr,
    effectiveCr,
    effectiveCrNum,
    activeRanks,
    abilities,
    stats,
    rawFeaturePool,
    sourcePath,
  ]);

  const resolvedView = React.useMemo(() => {
    // Fast path: initial render at canonical main CR of initial theme
    if (isSameInitialTheme && isAtMainCr && effectiveCr === cr) {
      return {
        name,
        type,
        cr: effectiveCr,
        role,
        subrole,
        habitat,
        treasure,
        category,
        source,
        balance,
        image: resolveDisplayedImage(image),
        stats,
        abilities,
        unknownAbilities,
        features,
        body,
        scaleResult: null,
        maxAuthoredNum: maxAuthoredCrOfMonster({ cr: themeMainCr, ranks: activeRanks, allFeatures: rawFeaturePool }),
      };
    }

    const chassisName = currentTheme ? currentTheme.name : name;
    const chassisType = currentTheme ? currentTheme.type : type;
    const chassisRole = currentTheme ? currentTheme.role : role;
    const chassisSubrole = currentTheme ? currentTheme.subrole : subrole;
    const chassisHabitat = currentTheme ? currentTheme.habitat : habitat;
    const chassisTreasure = currentTheme ? currentTheme.treasure : treasure;
    const chassisCategory = currentTheme ? currentTheme.category : category;
    const chassisSource = currentTheme ? currentTheme.source : source;
    const chassisBalance = currentTheme ? currentTheme.balance : balance;
    const chassisImage = currentTheme ? currentTheme.image : image;
    const chassisStats = currentTheme ? currentTheme.stats : stats;
    const chassisAbilities = currentTheme ? currentTheme.abilities : abilities;
    const chassisUnknown = currentTheme ? currentTheme.unknownAbilities : unknownAbilities;
    // Theme 0 falls back to `body` if lore was passed as fence trailing text; secondary themes stay strictly isolated
    const chassisBody = currentTheme
      ? (currentTheme.text ?? (currentTheme.key === themes?.[0]?.key ? body : undefined))
      : body;

    const pool: ScalableFeature[] =
      asyncPoolState?.key === poolStateKey
        ? asyncPoolState.items
        : isSameInitialTheme && (!allFeatures || allFeatures.length === features.length)
          ? features.map((f) => syncEntryToScalable(f))
          : rawFeaturePool.map((f) => syncEntryToScalable(f));

    const maxAuthoredNum = maxAuthoredCrOfMonster({
      cr: themeMainCr,
      ranks: activeRanks,
      allFeatures: rawFeaturePool,
    });
    const rankInfo = effectiveCrNum !== null ? resolveRankOverridesForCr(activeRanks, effectiveCrNum) : {};

    if (!effectiveCr || effectiveCrNum === null || themeMainCrNum === null) {
      const activeFeats: ResolvedStatFeature[] = pool
        .filter((f) => isFeatureActiveAtCr(f, effectiveCrNum))
        .map((f) => ({ name: f.name, type: f.type, text: f.text }));
      return {
        name: rankInfo.overrides?.name ?? chassisName,
        type: rankInfo.overrides?.type ?? chassisType,
        cr: effectiveCr,
        role: rankInfo.overrides?.role ?? chassisRole,
        subrole: rankInfo.overrides?.subrole ?? chassisSubrole,
        habitat: rankInfo.overrides?.habitat ?? chassisHabitat,
        treasure: rankInfo.overrides?.treasure ?? chassisTreasure,
        category: chassisCategory,
        source: rankInfo.overrides?.source ?? chassisSource,
        balance: chassisBalance,
        image: resolveDisplayedImage(rankInfo.overrides?.image ?? chassisImage),
        stats: { ...chassisStats, ...(rankInfo.overrides?.stats ?? {}) },
        abilities: chassisAbilities,
        unknownAbilities: chassisUnknown,
        features: activeFeats,
        body: rankInfo.lore ?? chassisBody,
        scaleResult: null,
        maxAuthoredNum,
      };
    }

    const scaled = scaleMonsterStatblock(
      {
        name: chassisName,
        type: chassisType,
        cr: themeMainCr!,
        role: chassisRole,
        subrole: chassisSubrole,
        habitat: chassisHabitat,
        treasure: chassisTreasure,
        category: chassisCategory,
        source: chassisSource,
        image: chassisImage,
        stats: chassisStats,
        abilities: chassisAbilities,
        unknownAbilities: chassisUnknown,
        features: pool,
      },
      {
        cr: effectiveCr,
        upscaleMode: "stats-only",
        maxAuthoredCr: maxAuthoredNum,
        rankOverrides: rankInfo.overrides,
        rankCrs: authoredRankCrsOf(activeRanks, themeMainCrNum),
      }
    );

    const outAbilitiesRaw = scaled.data.abilities as Record<keyof AbilityScores, number | string>;
    const outAbilities: AbilityScores = {
      str: typeof outAbilitiesRaw.str === "number" ? outAbilitiesRaw.str : 0,
      dex: typeof outAbilitiesRaw.dex === "number" ? outAbilitiesRaw.dex : 0,
      con: typeof outAbilitiesRaw.con === "number" ? outAbilitiesRaw.con : 0,
      int: typeof outAbilitiesRaw.int === "number" ? outAbilitiesRaw.int : 0,
      wis: typeof outAbilitiesRaw.wis === "number" ? outAbilitiesRaw.wis : 0,
      cha: typeof outAbilitiesRaw.cha === "number" ? outAbilitiesRaw.cha : 0,
    };

    return {
      name: String(scaled.data.name ?? chassisName),
      type: String(scaled.data.type ?? chassisType),
      cr: String(scaled.data.cr ?? effectiveCr),
      role: rankInfo.overrides?.role ?? chassisRole,
      subrole: rankInfo.overrides?.subrole ?? chassisSubrole,
      habitat: (scaled.data.habitat as string | undefined) ?? chassisHabitat,
      treasure: (scaled.data.treasure as string | undefined) ?? chassisTreasure,
      category: chassisCategory,
      source: rankInfo.overrides?.source ?? chassisSource,
      balance: isAtMainCr ? chassisBalance : undefined,
      image: resolveDisplayedImage((scaled.data.image as string | undefined) ?? chassisImage),
      stats: scaled.data.stats as Record<string, string>,
      abilities: outAbilities,
      unknownAbilities: chassisUnknown,
      features: scaled.features.map((f) => ({ name: f.name, type: f.type, text: f.text })),
      body: rankInfo.lore ?? chassisBody,
      scaleResult: isAtMainCr ? null : scaled,
      maxAuthoredNum,
    };
  }, [
    isSameInitialTheme,
    isAtMainCr,
    effectiveCr,
    effectiveCrNum,
    themeMainCr,
    themeMainCrNum,
    cr,
    name,
    type,
    role,
    subrole,
    habitat,
    treasure,
    category,
    source,
    balance,
    image,
    stats,
    abilities,
    unknownAbilities,
    features,
    allFeatures,
    body,
    currentTheme,
    themes,
    activeRanks,
    rawFeaturePool,
    asyncPoolState,
    poolStateKey,
  ]);

  const handleSelectTheme = React.useCallback(
    (nextKey: string) => {
      if (!themes) return;
      const nextTheme = themes.find((t) => t.key === nextKey);
      if (!nextTheme) return;
      const prevMainCr = currentTheme?.cr ?? mainCr ?? cr;
      const wasOnPrevMain =
        !selectedCr ||
        !prevMainCr ||
        Math.abs((parseCrNumeric(selectedCr) ?? -1) - (parseCrNumeric(prevMainCr) ?? -2)) < 1e-6;
      setSelectedThemeKey(nextKey);
      if (wasOnPrevMain && nextTheme.cr) {
        setSelectedCr(nextTheme.cr);
      } else if (selectedCr) {
        // Clamp to nextTheme.crRange if present
        setSelectedCr(stepMonsterCr(selectedCr, 0, nextTheme.crRange));
      }
    },
    [themes, currentTheme, mainCr, cr, selectedCr]
  );

  const { traits, sections } = React.useMemo(() => groupFeatures(resolvedView.features), [resolvedView.features]);
  // A guess needs the features: until they are resolved only a written role shows.
  const settings = settingsStore.getSettings();
  const guesses = settings?.statblockRoleGuesses ?? "sure";
  const balanceMode = settings?.statblockBalance ?? "all";
  const shown = React.useMemo(() => {
    const found =
      !hideRole && (resolvedView.role || resolvedView.features.length > 0)
        ? statblockRole({
            name: resolvedView.name,
            type: resolvedView.type,
            cr: resolvedView.cr,
            stats: resolvedView.stats,
            features: resolvedView.features,
            role: resolvedView.role,
            subrole: resolvedView.subrole,
          })
        : undefined;
    // A guess shows as the settings say: every one, the fairly sure ones, or none.
    if (!found || found.written) return found;
    if (guesses === "none" || (guesses === "sure" && found.confidence === "low")) return undefined;
    return found;
  }, [
    resolvedView.name,
    resolvedView.type,
    resolvedView.cr,
    resolvedView.stats,
    resolvedView.features,
    resolvedView.role,
    resolvedView.subrole,
    guesses,
    hideRole,
  ]);
  const balanceInfo = React.useMemo(() => {
    if (!resolvedView.cr || hideRole || balanceMode === "none") return undefined;
    const found = statblockBalance({
      name: resolvedView.name,
      type: resolvedView.type,
      cr: resolvedView.cr,
      role: shown?.role ?? resolvedView.role,
      subrole: shown?.subrole ?? resolvedView.subrole,
      source: resolvedView.source,
      stats: resolvedView.stats,
      abilities: resolvedView.abilities,
      features: resolvedView.features,
      balance: resolvedView.balance,
    });
    if (!found) return undefined;
    if (balanceMode === "written") return found.written ? found : undefined;
    if (balanceMode === "flagged") {
      return found.written || (found.status !== "balanced" && found.status !== "reviewed") ? found : undefined;
    }
    return found;
  }, [
    resolvedView.name,
    resolvedView.type,
    resolvedView.cr,
    shown,
    resolvedView.role,
    resolvedView.subrole,
    resolvedView.source,
    resolvedView.stats,
    resolvedView.abilities,
    resolvedView.features,
    resolvedView.balance,
    balanceMode,
    hideRole,
  ]);
  const [explained, setExplained] = React.useState(false);
  const [balanceOpen, setBalanceOpen] = React.useState(false);
  // A long name: the role chip leaves the title bar for the type line, so the name keeps the bar.
  const [roleBelow, setRoleBelow] = React.useState(false);
  const headerRef = React.useRef<HTMLElement>(null);
  const probeRef = React.useRef<HTMLSpanElement>(null);
  const crRef = React.useRef<HTMLElement | null>(null);
  const chipWidth = React.useRef(0);
  const noteId = React.useId();
  const balanceNoteId = React.useId();
  const roleLabel = shown ? shown.role[0].toUpperCase() + shown.role.slice(1) : "";
  const subroleLabel = shown ? shown.subrole.replace(/-/g, " ") : "";
  // Shown on a tap (a phone has no hover): what the role means and, for a guess, how to settle it.
  const roleNote = shown
    ? `${roleLabel}, ${subroleLabel}: ${SUBROLE_MEANING[shown.subrole]}.` +
      (shown.written
        ? ""
        : ` Guessed from the statblock (${shown.confidence} confidence), not written in it: settle it with rpg statblock roles --set "${resolvedView.name}=${shown.role}/${shown.subrole}".`)
    : "";
  const balanceFlagged = Boolean(balanceInfo && balanceInfo.status !== "balanced" && balanceInfo.status !== "reviewed");
  const balanceTitle = balanceInfo
    ? [balanceInfo.metricsLine, balanceInfo.traitsLine, balanceInfo.detailLine].filter(Boolean).join(" — ")
    : canAdjustCr
      ? "Inspect balance or adjust Challenge Rating"
      : "";

  const isFluidCard = React.useMemo(
    () =>
      !hideRole &&
      !kind &&
      hasFluidProgression({
        themes,
        ranks: activeRanks,
        crRange: activeCrRange,
        allFeatures: rawFeaturePool,
      }),
    [hideRole, kind, themes, activeRanks, activeCrRange, rawFeaturePool]
  );
  const showProgressionStrip = isFluidCard || (canAdjustCr && isScaledAwayFromMain);
  const canStepDown = canAdjustCr && canStepMonsterCr(resolvedView.cr, -1, activeCrRange);
  const canStepUp = canAdjustCr && canStepMonsterCr(resolvedView.cr, 1, activeCrRange);
  const isStatsOnlyUpscale =
    canAdjustCr && effectiveCrNum !== null && effectiveCrNum > resolvedView.maxAuthoredNum + 1e-6;
  const maxAuthoredCrText = tovCrRow(resolvedView.maxAuthoredNum).crText;

  const isOnNamedRankPill = Boolean(
    activeRanks &&
      activeRanks.length > 1 &&
      effectiveCrNum !== null &&
      activeRanks.some((r) => Math.abs(r.crNum - effectiveCrNum) < 1e-6)
  );

  const renderCrStepper = (inDrawer = false) => {
    const showReadout = inDrawer || !isOnNamedRankPill;
    return (
      <div className={`rpg-statblock-stepper-wrap${inDrawer ? " is-compact" : ""}`}>
        <div className="rpg-sheet-seg rpg-statblock-stepper" role="group" aria-label="Adjust Challenge Rating">
          <button
            type="button"
            className="rpg-statblock-step-btn"
            aria-label="Decrease CR"
            title="Step Challenge Rating down"
            disabled={!canStepDown}
            onClick={() => setSelectedCr(stepMonsterCr(resolvedView.cr, -1, activeCrRange))}
          >
            −
          </button>
          {showReadout ? (
            <span className={`rpg-statblock-stepper-val${isScaledAwayFromMain ? " is-scaled" : ""}`} aria-live="polite">
              CR {resolvedView.cr}
            </span>
          ) : null}
          <button
            type="button"
            className="rpg-statblock-step-btn"
            aria-label="Increase CR"
            title="Step Challenge Rating up"
            disabled={!canStepUp}
            onClick={() => setSelectedCr(stepMonsterCr(resolvedView.cr, 1, activeCrRange))}
          >
            +
          </button>
        </div>
        {isScaledAwayFromMain && themeMainCr && (inDrawer || !isOnNamedRankPill) ? (
          <button
            type="button"
            className="rpg-statblock-cr-reset"
            title={`Reset to canonical CR ${themeMainCr}`}
            onClick={() => setSelectedCr(themeMainCr)}
          >
            ↺ CR {themeMainCr}
          </button>
        ) : null}
      </div>
    );
  };

  const scaleSummaryText = React.useMemo(() => {
    const sr = resolvedView.scaleResult;
    if (!sr) return "";
    const parts: string[] = [`Scaled from CR ${sr.changes.fromCr} → CR ${sr.changes.toCr}`];
    if (sr.changes.addedFeatures.length > 0) parts.push(`Unlocked: ${sr.changes.addedFeatures.join(", ")}`);
    if (sr.changes.shedFeatures.length > 0) parts.push(`Shed: ${sr.changes.shedFeatures.join(", ")}`);
    if (sr.changes.shedSpells.length > 0) parts.push(`Pruned spells: ${sr.changes.shedSpells.join(", ")}`);
    if (isStatsOnlyUpscale) parts.push(`Stats-only upscale above CR ${maxAuthoredCrText}`);
    return parts.join(" · ");
  }, [resolvedView.scaleResult, isStatsOnlyUpscale, maxAuthoredCrText]);

  const roleChip = shown ? (
    <button
      type="button"
      className={`rpg-statblock-role rpg-statblock-role--${shown.role}${shown.written ? "" : " is-guess"}`}
      aria-expanded={explained}
      aria-controls={noteId}
      title={roleNote}
      onClick={() => setExplained((v) => !v)}
      ref={(el) => {
        if (el && !roleBelow) chipWidth.current = el.offsetWidth;
      }}
    >
      {roleLabel}
      {shown.written ? null : (
        <span aria-hidden="true" className="rpg-statblock-role-q">
          ?
        </span>
      )}
      {shown.written ? null : <span className="rpg-sr-only"> (guessed)</span>}
    </button>
  ) : null;

  React.useLayoutEffect(() => {
    const header = headerRef.current;
    const probe = probeRef.current;
    if (!header || !probe || !shown) return;
    const measure = () => {
      const style = getComputedStyle(header);
      const inner = header.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
      const crW = crRef.current?.offsetWidth ?? 0;
      // Name, gap, chip, gap, CR: the gaps are the header's (12px) and the group's (8px).
      const room = inner - crW - (chipWidth.current ? chipWidth.current + 8 : 0) - 12;
      setRoleBelow(probe.offsetWidth > room);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(header);
    return () => observer.disconnect();
  }, [shown, resolvedView.name, resolvedView.cr]);

  const description = resolvedView.body ? (
    <section className="rpg-statblock-desc">
      <Markdown source={resolvedView.body} sourcePath={sourcePath} />
    </section>
  ) : null;

  // Senses and languages always appear (with __ when empty) and always sit at
  // the end, senses before languages. Building the map explicitly avoids
  // appending a missing `senses` *after* an existing `languages`.
  const displayStats: Record<string, string> = {};
  for (const [k, v] of Object.entries(resolvedView.stats)) {
    if (k === "senses" || k === "languages") continue;
    displayStats[k] = v;
  }
  displayStats.senses = resolvedView.stats.senses ?? "__";
  displayStats.languages = resolvedView.stats.languages ?? "__";

  const baseHostSource = hostSource ?? themes?.[0]?.source ?? source;
  const headerGlyph = (() => {
    const g = crossSourceGlyph(resolvedView.source, baseHostSource);
    return g && !resolvedView.name.trim().endsWith(g) ? g : undefined;
  })();

  const showInteractiveCrBtn = Boolean(resolvedView.cr && balanceMode !== "none" && (balanceInfo || canAdjustCr));

  return (
    <article className="rpg-statblock rpg-statblock-monster" ref={articleRef}>
      {!hideTitle && (
        <header className="rpg-statblock-header" ref={headerRef}>
          <h3>
            {resolvedView.name}
            {headerGlyph ? (
              <span className="rpg-statblock-source-glyph" title={resolvedView.source}>
                {headerGlyph}
              </span>
            ) : null}
            {/* The name on one line, unseen: measured to know whether it fits beside the role and CR. */}
            <span className="rpg-statblock-name-probe" aria-hidden="true" ref={probeRef}>
              {resolvedView.name}
              {headerGlyph ? ` ${headerGlyph}` : ""}
            </span>
          </h3>
          {/* Role and CR stay together; when the name would wrap beside them, the role moves to the type line. */}
          <span className="rpg-statblock-header-meta">
            {kind ? <span className="rpg-statblock-kind">{kind}</span> : null}
            {shown && !roleBelow ? roleChip : null}
            {resolvedView.cr ? (
              showInteractiveCrBtn ? (
                <button
                  type="button"
                  className={`rpg-statblock-cr rpg-statblock-cr-btn${balanceInfo ? ` rpg-statblock-cr--${balanceInfo.status}` : ""}${balanceFlagged ? " is-flagged" : ""}${isScaledAwayFromMain ? " is-scaled" : ""}`}
                  aria-expanded={balanceOpen}
                  aria-controls={balanceNoteId}
                  title={balanceTitle}
                  onClick={() => setBalanceOpen((v) => !v)}
                  ref={(el) => {
                    crRef.current = el;
                  }}
                >
                  CR {resolvedView.cr}
                  {balanceInfo?.badge ? (
                    <span className="rpg-statblock-cr-badge" aria-hidden="true">
                      {balanceInfo.badge}
                    </span>
                  ) : null}
                  {balanceFlagged && balanceInfo ? <span className="rpg-sr-only"> ({balanceInfo.status})</span> : null}
                </button>
              ) : (
                <span
                  className="rpg-statblock-cr"
                  ref={(el) => {
                    crRef.current = el;
                  }}
                >
                  CR {resolvedView.cr}
                </span>
              )
            ) : badge ? (
              <span
                className="rpg-statblock-cr"
                ref={(el) => {
                  crRef.current = el;
                }}
              >
                {badge}
              </span>
            ) : null}
          </span>
        </header>
      )}

      <p className={`rpg-statblock-subtitle${marks?.changed.includes("type") ? " rpg-statblock-changed" : ""}`}>
        <em>
          <InlineWikilinks text={resolvedView.type} />
        </em>
        {shown && roleBelow ? roleChip : null}
        {shown ? (
          <span className={`rpg-statblock-subrole rpg-statblock-subrole--${shown.role}`}>
            <span className="rpg-statblock-subrole-dot" aria-hidden="true">
              {" · "}
            </span>
            {subroleLabel}
          </span>
        ) : null}
      </p>
      {shown && explained ? (
        <p id={noteId} className="rpg-statblock-role-note">
          {roleNote}
        </p>
      ) : null}
      {balanceOpen && (balanceInfo || canAdjustCr) ? (
        <div
          id={balanceNoteId}
          className={`rpg-statblock-balance-note${balanceInfo ? ` rpg-statblock-balance-note--${balanceInfo.status}` : ""}`}
        >
          {canAdjustCr ? (
            <div className="rpg-statblock-drawer-adjust">
              <span className="rpg-statblock-drawer-adjust-label">Challenge Rating</span>
              {renderCrStepper(true)}
            </div>
          ) : null}
          {scaleSummaryText ? <div className="rpg-statblock-balance-scale">{scaleSummaryText}</div> : null}
          {balanceInfo?.metricsLine ? (
            <div className="rpg-statblock-balance-metrics">{balanceInfo.metricsLine}</div>
          ) : null}
          {balanceInfo?.traitsLine ? (
            <div className="rpg-statblock-balance-traits">{balanceInfo.traitsLine}</div>
          ) : null}
          {balanceInfo?.rotationLine ? (
            <div className="rpg-statblock-balance-rotation">{balanceInfo.rotationLine}</div>
          ) : null}
          {balanceInfo?.guardrailLine ? (
            <div className="rpg-statblock-balance-guardrails">{balanceInfo.guardrailLine}</div>
          ) : null}
          {balanceInfo?.flaggedActionsLine ? (
            <div className="rpg-statblock-balance-flagged">{balanceInfo.flaggedActionsLine}</div>
          ) : null}
          {balanceInfo?.detailLine ? (
            <div className="rpg-statblock-balance-detail">
              {balanceInfo.detailLine}
              {balanceFlagged && !balanceInfo.written
                ? ` Settle with rpg statblock balance --set "${resolvedView.name}=reviewed: <note>".`
                : ""}
            </div>
          ) : null}
        </div>
      ) : null}

      {showProgressionStrip ? (
        <div className="rpg-statblock-progression" role="region" aria-label="Monster progression">
          {themes && themes.length > 1 ? (
            <div className="rpg-sheet-seg rpg-statblock-themes" role="group" aria-label="Theme">
              {themes.map((t) => {
                const tGlyph = crossSourceGlyph(t.source, baseHostSource);
                return (
                  <button
                    key={t.key}
                    type="button"
                    aria-pressed={t.key === currentTheme?.key}
                    title={t.source ? `${t.name} — ${t.source.replace(/\*\*/g, "")}` : t.name}
                    onClick={() => handleSelectTheme(t.key)}
                  >
                    {tGlyph ? (
                      <>
                        <span>{t.key}</span>
                        <span className="rpg-statblock-source-glyph" aria-hidden="true">
                          {tGlyph}
                        </span>
                      </>
                    ) : (
                      t.key
                    )}
                  </button>
                );
              })}
            </div>
          ) : null}
          {activeRanks && activeRanks.length > 1 ? (
            <div className="rpg-sheet-seg rpg-statblock-ranks" role="group" aria-label="Rank">
              {activeRanks.map((r) => {
                const isActiveRank = effectiveCrNum !== null && Math.abs(r.crNum - effectiveCrNum) < 1e-6;
                const rGlyph = crossSourceGlyph(r.source, currentTheme?.source ?? baseHostSource);
                const isPureCrLabel = r.label.toLowerCase() === `cr ${r.cr}`.toLowerCase();
                return (
                  <button
                    key={`${r.cr}-${r.label}`}
                    type="button"
                    aria-pressed={isActiveRank}
                    title={
                      r.name
                        ? `${r.name} (CR ${r.cr})${r.source ? ` — ${r.source.replace(/\*\*/g, "")}` : ""}`
                        : `CR ${r.cr}`
                    }
                    onClick={() => setSelectedCr(r.cr)}
                  >
                    {rGlyph ? (
                      <>
                        <span>{r.label}</span>
                        <span className="rpg-statblock-source-glyph" aria-hidden="true">
                          {rGlyph}
                        </span>
                        {isPureCrLabel ? null : <span> · {r.cr}</span>}
                      </>
                    ) : isPureCrLabel ? (
                      r.label
                    ) : (
                      `${r.label} · ${r.cr}`
                    )}
                  </button>
                );
              })}
            </div>
          ) : null}
          {canAdjustCr ? renderCrStepper(false) : null}
          {isStatsOnlyUpscale ? (
            <span
              className="rpg-statblock-scale-tag"
              title={`Above highest authored CR (${maxAuthoredCrText}): stats and damage dice scaled; features, Multiattack swings, and spell list frozen.`}
            >
              Stats scaled (&gt; CR {maxAuthoredCrText})
            </span>
          ) : null}
        </div>
      ) : null}

      {controls}

      <dl className="rpg-statblock-stats">
        {renderStatEntries(Object.entries(displayStats), STAT_LABELS, PAIRED_STATS, sourcePath, marks)}
      </dl>

      <AbilitiesTable abilities={resolvedView.abilities} unknown={resolvedView.unknownAbilities} marks={marks} />

      <FeatureSections traits={traits} sections={sections} sourcePath={sourcePath} />

      {description}

      {resolvedView.image ? (
        <figure className="rpg-statblock-figure">
          <Markdown source={resolvedView.image} sourcePath={sourcePath} />
        </figure>
      ) : null}

      {/* Habitat / treasure footer — only when the monster has no category
          (a categorized monster inherits these from its `stat.category`). */}
      {resolvedView.category ? null : (
        <HabitatTreasureLine habitat={resolvedView.habitat} treasure={resolvedView.treasure} />
      )}
    </article>
  );
}

export default StatblockMonster;
