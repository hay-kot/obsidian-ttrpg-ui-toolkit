/**
 * The companion sheet (`rpg stat.companion`): a bonded companion from
 * Stibbles' Codex of Companions (or an adopted creature) that tracks its
 * Companion Bond profile, lifecycle stage (Egg / Taming / Bonded), Personality,
 * Handler link, Bond Strength (1–20), upkeep pips (Play 0/3 & Weekly Grooming),
 * Bonus Hit Dice, Bond Boons, and Ability Training drills over time.
 */

import * as React from "react";
import {
  ABILITY_KEYS,
  adjustCompanionFeatureText,
  adoptedCompanionPath,
  ANCIENT_ELEMENTS,
  BOND_BOON_MILESTONES,
  BOND_BOONS,
  boonQualifies,
  buildAdoptedCompanionNote,
  CLEVER_SKILLS,
  COMPANION_PERSONALITIES,
  DURABILITY_DAMAGE_TYPES,
  eggSpecForType,
  evaluateCompanion,
  formatBoonSelection,
  needsGrooming,
  parseBoonSelection,
  parseRarityDc,
  parseTamingInfo,
  rollEggDays,
  trainingDrillRule,
  type AbilityKey,
  type CleverSkill,
  type CompanionBlock,
  type CompanionStage,
  type CompanionUpkeep,
  type EggProgress,
  type TamingProgress,
  type TrainingDrillsMap,
} from "../domains/statblocks/companion";
import { resolveStatFeatures } from "../domains/statblocks/resolve-features";
import type { AbilityScores, ResolvedStatFeature } from "../domains/statblocks/types";
import {
  activePath,
  characterNumbers,
  charactersOf,
  createNote,
  loadCompanionBase,
  openNote,
  saveCompanionFenceState,
  systemRootOf,
  type CharacterEntry,
} from "../services/creature-notes";
import { InlineWikilinks } from "./statblock-shared";
import { StatblockMonster } from "./statblock-monster";

export interface StatblockCompanionProps {
  block: CompanionBlock;
  sourcePath?: string;
}

const PHYSICAL_KEYS: AbilityKey[] = ["str", "dex", "con"];
const MENTAL_KEYS: AbilityKey[] = ["int", "wis", "cha"];

function linkPathOf(rawLink: string | undefined, characters: CharacterEntry[]): string {
  if (!rawLink) return "";
  const clean = rawLink
    .replace(/^\[\[|\]\]$/g, "")
    .split("|")[0]
    .trim();
  if (!clean) return "";
  const exact = characters.find(
    (c) =>
      c.path === clean ||
      c.path === `${clean}.md` ||
      c.name.toLowerCase() === clean.split("/").pop()?.replace(/\.md$/, "").toLowerCase()
  );
  return exact?.path ?? "";
}

export function StatblockCompanion({ block, sourcePath = "" }: StatblockCompanionProps) {
  const [baseLoaded, setBaseLoaded] = React.useState<{ block: CompanionBlock; path: string } | null>(null);

  React.useEffect(() => {
    let cancelled = false;
    if (!block.base) {
      setBaseLoaded(null);
      return;
    }
    void loadCompanionBase(block.base, sourcePath).then((res) => {
      if (!cancelled) setBaseLoaded(res);
    });
    return () => {
      cancelled = true;
    };
  }, [block.base, sourcePath]);

  const effectiveBlock: CompanionBlock = React.useMemo(() => {
    if (!baseLoaded) return block;
    const base = baseLoaded.block;
    return {
      ...base,
      name: block.name || base.name,
      image: block.image ?? base.image,
      type: block.type || base.type,
      habitat: block.habitat ?? base.habitat,
      source: block.source ?? base.source,
      base: block.base,
      adopted: block.adopted ?? true,
      handler: block.handler ?? base.handler,
      companion: {
        ...base.companion,
        ...Object.fromEntries(Object.entries(block.companion).filter(([, v]) => v !== undefined)),
        suggestedPersonalities: block.companion.suggestedPersonalities.length
          ? block.companion.suggestedPersonalities
          : base.companion.suggestedPersonalities,
        startingBond: block.companion.rarity ? block.companion.startingBond : base.companion.startingBond,
      },
      stage: block.stage ?? base.stage,
      upkeep: block.upkeep.playRests || block.upkeep.groomed ? block.upkeep : base.upkeep,
      tamingProgress: block.tamingProgress ?? base.tamingProgress,
      egg: block.egg ?? base.egg,
      trainingDrills: Object.keys(block.trainingDrills).length ? block.trainingDrills : base.trainingDrills,
      personality: block.personality ?? base.personality,
      cleverSkill: block.cleverSkill ?? base.cleverSkill,
      bond: block.bond ?? base.bond,
      companionCount: block.companionCount ?? base.companionCount,
      lordOfTheHerd: block.lordOfTheHerd ?? base.lordOfTheHerd,
      masterTrainer: block.masterTrainer ?? base.masterTrainer,
      magicalBond: block.magicalBond ?? base.magicalBond,
      boons: block.boons.length ? block.boons : base.boons,
      training: ABILITY_KEYS.some((k) => block.training[k] > 0) ? block.training : base.training,
      hitDice: block.hitDice ?? base.hitDice,
      stats: Object.keys(block.stats).length ? { ...base.stats, ...block.stats } : base.stats,
      scores: Object.keys(block.stats).length ? block.scores : base.scores,
      abilities: Object.keys(block.stats).length ? block.abilities : base.abilities,
      features: block.features.length ? block.features : base.features,
      variants: block.variants ?? base.variants,
      activeVariant: block.activeVariant ?? base.activeVariant,
      text: block.text ?? base.text,
    };
  }, [block, baseLoaded]);

  const featureResolvePath = baseLoaded?.path ?? sourcePath;
  const isAdoptedNote = Boolean(effectiveBlock.adopted || /\/adventuring\/companions\//.test(sourcePath));

  const [characters, setCharacters] = React.useState<CharacterEntry[]>([]);
  const [handlerPath, setHandlerPath] = React.useState<string>("");
  const [handlerNums, setHandlerNums] = React.useState<Record<string, number>>({});

  const [variantKey, setVariantKey] = React.useState<string | undefined>(
    effectiveBlock.activeVariant ?? effectiveBlock.variants?.[0]?.key
  );
  const [stage, setStage] = React.useState<CompanionStage>(effectiveBlock.stage ?? "bonded");
  const defaultEggDays = eggSpecForType(effectiveBlock.type).defaultDays;
  const [eggState, setEggState] = React.useState<EggProgress>(
    effectiveBlock.egg ?? { days: 0, targetDays: defaultEggDays }
  );
  const [tamingState, setTamingState] = React.useState<TamingProgress>(
    effectiveBlock.tamingProgress ?? { successes: 0, failures: 0 }
  );
  const [upkeep, setUpkeep] = React.useState<CompanionUpkeep>({ ...effectiveBlock.upkeep });
  const [drills, setDrills] = React.useState<TrainingDrillsMap>({ ...effectiveBlock.trainingDrills });

  const [personality, setPersonality] = React.useState<string>(effectiveBlock.personality ?? "");
  const [cleverSkill, setCleverSkill] = React.useState<CleverSkill>(effectiveBlock.cleverSkill ?? "Perception");
  const [bondOverride, setBondOverride] = React.useState<number | undefined>(effectiveBlock.bond);
  const [familiar, setFamiliar] = React.useState<boolean>(Boolean(effectiveBlock.companion.familiar));
  const [companionCountManual, setCompanionCountManual] = React.useState<number | undefined>(
    effectiveBlock.companionCount
  );
  const [lordOfTheHerdManual, setLordOfTheHerdManual] = React.useState<boolean | undefined>(
    effectiveBlock.lordOfTheHerd
  );
  const [masterTrainerManual, setMasterTrainerManual] = React.useState<boolean | undefined>(
    effectiveBlock.masterTrainer
  );
  const [magicalBondManual, setMagicalBondManual] = React.useState<boolean | undefined>(effectiveBlock.magicalBond);
  const [boons, setBoons] = React.useState<string[]>(effectiveBlock.boons);
  const [training, setTraining] = React.useState<AbilityScores>({ ...effectiveBlock.training });

  const [drawerOpen, setDrawerOpen] = React.useState<boolean>(false);
  const [adoptOpen, setAdoptOpen] = React.useState<boolean>(false);
  const [adoptStage, setAdoptStage] = React.useState<CompanionStage>("bonded");
  const [petName, setPetName] = React.useState<string>(effectiveBlock.name);
  const [adoptedSavedPath, setAdoptedSavedPath] = React.useState<string | null>(null);
  const [adoptError, setAdoptError] = React.useState<string | null>(null);
  const [saveStatus, setSaveStatus] = React.useState<"idle" | "saved">("idle");

  // Active talent / count flags (auto-detected from handler PC sheet unless manually overridden)
  const lordOfTheHerd = lordOfTheHerdManual ?? Boolean(handlerNums.has_lord_of_the_herd);
  const masterTrainer = masterTrainerManual ?? Boolean(handlerNums.has_master_trainer);
  const magicalBond = magicalBondManual ?? Boolean(handlerNums.has_magical_bond);
  const companionCount = companionCountManual ?? (handlerNums.bonded_companions || 1);

  React.useEffect(() => {
    setVariantKey(effectiveBlock.activeVariant ?? effectiveBlock.variants?.[0]?.key);
  }, [effectiveBlock.activeVariant, effectiveBlock.variants]);

  React.useEffect(() => {
    if (!adoptOpen) setPetName(effectiveBlock.name);
  }, [effectiveBlock.name, adoptOpen]);

  React.useEffect(() => {
    let cancelled = false;
    void charactersOf(sourcePath).then((list) => {
      if (cancelled) return;
      setCharacters(list);
      const fromYaml = linkPathOf(effectiveBlock.handler, list);
      if (fromYaml) {
        setHandlerPath(fromYaml);
      } else {
        const here = activePath();
        if (here && list.some((c) => c.path === here)) setHandlerPath(here);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [sourcePath, effectiveBlock.handler]);

  React.useEffect(() => {
    let cancelled = false;
    if (!handlerPath) {
      setHandlerNums({});
      return;
    }
    void characterNumbers(handlerPath).then((nums) => {
      if (!cancelled) setHandlerNums(nums);
    });
    return () => {
      cancelled = true;
    };
  }, [handlerPath]);

  const evaluated = React.useMemo(
    () =>
      evaluateCompanion(effectiveBlock, {
        variantKey,
        stage,
        egg: eggState,
        tamingProgress: tamingState,
        personality,
        cleverSkill,
        bond: bondOverride,
        boons,
        training,
        familiar,
        handlerLevel: handlerNums.level,
        handlerPb: handlerNums.pb,
        companionCount,
        lordOfTheHerd,
        masterTrainer,
        magicalBond,
      }),
    [
      effectiveBlock,
      variantKey,
      stage,
      eggState,
      tamingState,
      personality,
      cleverSkill,
      bondOverride,
      boons,
      training,
      familiar,
      handlerNums,
      companionCount,
      lordOfTheHerd,
      masterTrainer,
      magicalBond,
    ]
  );

  const activeRawFeatures = React.useMemo(() => {
    if (stage === "egg") return [];
    const v = effectiveBlock.variants?.find((x) => x.key === variantKey);
    return v?.features ?? effectiveBlock.features;
  }, [effectiveBlock, variantKey, stage]);

  const [resolvedSpeciesFeatures, setResolvedSpeciesFeatures] = React.useState<ResolvedStatFeature[]>([]);
  React.useEffect(() => {
    if (!activeRawFeatures.length) {
      setResolvedSpeciesFeatures([]);
      return;
    }
    let cancelled = false;
    void resolveStatFeatures(activeRawFeatures, featureResolvePath, {
      name: evaluated.name.toLowerCase(),
      type: evaluated.type,
      abilities: evaluated.abilities,
      stats: evaluated.stats,
    }).then((res) => {
      if (!cancelled) setResolvedSpeciesFeatures(res);
    });
    return () => {
      cancelled = true;
    };
  }, [activeRawFeatures, featureResolvePath, evaluated.name, evaluated.type]);

  const combinedFeatures = React.useMemo(() => {
    if (stage === "egg") return evaluated.addedFeatures;
    const adjusted = resolvedSpeciesFeatures.map((f) =>
      adjustCompanionFeatureText(f, evaluated.baseAbilities, evaluated)
    );
    return stage === "taming" ? adjusted : [...adjusted, ...evaluated.addedFeatures];
  }, [resolvedSpeciesFeatures, evaluated, stage]);

  const persistIfAdopted = (
    nextPatch?: Partial<{
      variantKey?: string;
      stage?: CompanionStage;
      egg?: EggProgress;
      tamingProgress?: TamingProgress;
      upkeep?: CompanionUpkeep;
      trainingDrills?: TrainingDrillsMap;
      handlerPath?: string;
      personality?: string;
      cleverSkill?: CleverSkill;
      bond?: number;
      familiar?: boolean;
      companionCount?: number;
      lordOfTheHerd?: boolean;
      masterTrainer?: boolean;
      magicalBond?: boolean;
      boons?: string[];
      training?: AbilityScores;
    }>
  ) => {
    if (!isAdoptedNote || !sourcePath) return;
    const hPath = nextPatch?.handlerPath !== undefined ? nextPatch.handlerPath : handlerPath;
    const hEntry = characters.find((c) => c.path === hPath);
    const handlerLink = hEntry ? `[[${hEntry.name}]]` : effectiveBlock.handler;
    void saveCompanionFenceState(sourcePath, {
      variantKey: nextPatch?.variantKey !== undefined ? nextPatch.variantKey : variantKey,
      stage: nextPatch?.stage !== undefined ? nextPatch.stage : stage,
      egg: nextPatch?.egg !== undefined ? nextPatch.egg : eggState,
      tamingProgress: nextPatch?.tamingProgress !== undefined ? nextPatch.tamingProgress : tamingState,
      upkeep: nextPatch?.upkeep !== undefined ? nextPatch.upkeep : upkeep,
      trainingDrills: nextPatch?.trainingDrills !== undefined ? nextPatch.trainingDrills : drills,
      handler: hPath ? handlerLink : undefined,
      personality: nextPatch?.personality !== undefined ? nextPatch.personality : personality,
      cleverSkill: nextPatch?.cleverSkill !== undefined ? nextPatch.cleverSkill : cleverSkill,
      bond: nextPatch?.bond !== undefined ? nextPatch.bond : evaluated.bond,
      familiar: nextPatch?.familiar !== undefined ? nextPatch.familiar : familiar,
      companionCount: nextPatch?.companionCount !== undefined ? nextPatch.companionCount : companionCountManual,
      lordOfTheHerd: nextPatch?.lordOfTheHerd !== undefined ? nextPatch.lordOfTheHerd : lordOfTheHerdManual,
      masterTrainer: nextPatch?.masterTrainer !== undefined ? nextPatch.masterTrainer : masterTrainerManual,
      magicalBond: nextPatch?.magicalBond !== undefined ? nextPatch.magicalBond : magicalBondManual,
      boons: nextPatch?.boons !== undefined ? nextPatch.boons : boons,
      training: nextPatch?.training !== undefined ? nextPatch.training : training,
    }).then((ok) => {
      if (ok) setSaveStatus("saved");
    });
  };

  const handleSelectPersonality = (next: string) => {
    setPersonality(next);
    persistIfAdopted({ personality: next });
  };

  const handleRollPersonality = (pool: "suggested" | "common" | "evil") => {
    if (pool === "suggested" && evaluated.profile.suggestedPersonalities.length > 0) {
      const list = evaluated.profile.suggestedPersonalities;
      const pick = list[Math.floor(Math.random() * list.length)];
      handleSelectPersonality(pick);
      return;
    }
    const candidates = COMPANION_PERSONALITIES.filter((p) => p.category === (pool === "evil" ? "evil" : "common"));
    const pick = candidates[Math.floor(Math.random() * candidates.length)];
    if (pick) handleSelectPersonality(pick.name);
  };

  const handleStepBond = (delta: number) => {
    const next = Math.min(evaluated.maxBond, Math.max(evaluated.minBond, evaluated.bond + delta));
    setBondOverride(next);
    persistIfAdopted({ bond: next });
  };

  const handleClickPlayPip = () => {
    if (upkeep.playRests >= 2) {
      const nextUpkeep = { ...upkeep, playRests: 0 };
      const nextBond = Math.min(evaluated.maxBond, evaluated.bond + 1);
      setUpkeep(nextUpkeep);
      setBondOverride(nextBond);
      persistIfAdopted({ upkeep: nextUpkeep, bond: nextBond });
    } else {
      const nextUpkeep = { ...upkeep, playRests: upkeep.playRests + 1 };
      setUpkeep(nextUpkeep);
      persistIfAdopted({ upkeep: nextUpkeep });
    }
  };

  const totalTrainingPoints = ABILITY_KEYS.reduce((sum, k) => sum + (training[k] ?? 0), 0);
  const maxTotalTraining = masterTrainer ? 14 : 10;
  const perAbilityPbCap = handlerNums.pb && handlerNums.pb > 0 ? handlerNums.pb : 6;
  const handlerIntMod = handlerNums.mod_int ?? 0;

  const activePhysicalDrill = PHYSICAL_KEYS.find(
    (k) => (drills[k]?.progress ?? 0) > 0 || (drills[k]?.setbacks ?? 0) > 0
  );
  const activeMentalDrill = MENTAL_KEYS.find((k) => (drills[k]?.progress ?? 0) > 0 || (drills[k]?.setbacks ?? 0) > 0);

  const handleStepTraining = (key: AbilityKey, delta: number) => {
    const cur = training[key] ?? 0;
    const nextVal = cur + delta;
    if (nextVal < 0) return;
    if (delta > 0) {
      if (totalTrainingPoints >= maxTotalTraining) return;
      if (nextVal > perAbilityPbCap) return;
      if (evaluated.scores[key] >= 22) return;
    }
    const nextTraining = { ...training, [key]: nextVal };
    setTraining(nextTraining);
    persistIfAdopted({ training: nextTraining });
  };

  const handleAdvanceDrill = (key: AbilityKey, kind: "progress" | "setback" | "reset") => {
    const rule = trainingDrillRule(key, evaluated.scores, evaluated.abilities, handlerIntMod);
    const cur = drills[key] ?? { progress: 0, setbacks: 0 };
    if (kind === "reset") {
      const nextDrills = { ...drills };
      delete nextDrills[key];
      setDrills(nextDrills);
      persistIfAdopted({ trainingDrills: nextDrills });
      return;
    }
    if (kind === "setback") {
      const nextDrills = { ...drills, [key]: { ...cur, setbacks: cur.setbacks + 1 } };
      setDrills(nextDrills);
      persistIfAdopted({ trainingDrills: nextDrills });
      return;
    }
    // Progress +1: if reaching target, promote score +1 and clear drill!
    const nextProg = cur.progress + 1;
    if (nextProg >= rule.target) {
      const curPts = training[key] ?? 0;
      const canTrain = totalTrainingPoints < maxTotalTraining && curPts < perAbilityPbCap && evaluated.scores[key] < 22;
      const nextDrills = { ...drills };
      delete nextDrills[key];
      setDrills(nextDrills);
      if (canTrain) {
        const nextTraining = { ...training, [key]: curPts + 1 };
        setTraining(nextTraining);
        persistIfAdopted({ training: nextTraining, trainingDrills: nextDrills });
      } else {
        persistIfAdopted({ trainingDrills: nextDrills });
      }
    } else {
      const nextDrills = { ...drills, [key]: { ...cur, progress: nextProg } };
      setDrills(nextDrills);
      persistIfAdopted({ trainingDrills: nextDrills });
    }
  };

  const handleSetBoonSlot = (slotIdx: number, boonName: string, choice?: string) => {
    const next = [...boons];
    while (next.length <= slotIdx) next.push("");
    if (!boonName) {
      next[slotIdx] = "";
    } else {
      const def = BOND_BOONS.find((b) => b.name === boonName);
      const defaultChoice =
        choice ?? (def?.choiceKind === "element" ? "fire" : def?.choiceKind === "damage" ? "bludgeoning" : undefined);
      next[slotIdx] = formatBoonSelection(boonName, defaultChoice);
    }
    setBoons(next);
    persistIfAdopted({ boons: next });
  };

  const handleAdopt = async () => {
    if (!petName.trim()) return;
    try {
      const sysRoot = systemRootOf(sourcePath) || "tales-of-the-valiant";
      const outPath = adoptedCompanionPath(sysRoot, petName);
      const baseStem =
        effectiveBlock.base ??
        `[[${(baseLoaded?.path ?? sourcePath).split("/").pop()?.replace(/\.md$/, "") ?? effectiveBlock.name}]]`;
      const hEntry = characters.find((c) => c.path === handlerPath);
      const specEgg = eggSpecForType(evaluated.type);
      const text = buildAdoptedCompanionNote({
        petName: petName.trim(),
        speciesName: evaluated.name,
        baseLink: baseStem,
        variantKey: effectiveBlock.variants?.length ? variantKey : undefined,
        stage: adoptStage,
        egg: adoptStage === "egg" ? { days: 0, targetDays: rollEggDays(specEgg) } : undefined,
        tamingProgress: adoptStage === "taming" ? { successes: 0, failures: 0 } : undefined,
        handler: hEntry ? `[[${hEntry.name}]]` : undefined,
        personality: personality || undefined,
        cleverSkill,
        bond: evaluated.bond,
        familiar: familiar || undefined,
        boons,
        training,
        source: effectiveBlock.source,
      });
      const created = await createNote(outPath, text);
      setAdoptedSavedPath(created);
      setAdoptError(null);
    } catch (e) {
      setAdoptError(e instanceof Error ? e.message : String(e));
    }
  };

  const baseSpeciesType = effectiveBlock.variants?.find((v) => v.key === variantKey)?.type || effectiveBlock.type;
  const rarityDc = parseRarityDc(evaluated.profile.rarity);
  const tamingInfo = parseTamingInfo(evaluated.profile.taming);
  const suggestedSet = new Set(evaluated.profile.suggestedPersonalities.map((s) => s.toLowerCase()));
  const commonPersonalities = COMPANION_PERSONALITIES.filter((p) => p.category === "common");
  const evilPersonalities = COMPANION_PERSONALITIES.filter((p) => p.category === "evil");
  const qualifyingBoons = BOND_BOONS.filter((b) => boonQualifies(b, baseSpeciesType, evaluated.scores));
  const showGrooming = needsGrooming(baseSpeciesType);
  const eggSpec = eggSpecForType(baseSpeciesType);

  const controls = (
    <div className="rpg-companion-controls">
      {effectiveBlock.variants && effectiveBlock.variants.length > 1 ? (
        <div className="rpg-sheet-bar" role="group" aria-label="Companion variant">
          <span className="rpg-sheet-seg">
            {effectiveBlock.variants.map((v) => (
              <button
                key={v.key}
                type="button"
                aria-pressed={v.key === variantKey}
                onClick={() => {
                  setVariantKey(v.key);
                  persistIfAdopted({ variantKey: v.key });
                }}
              >
                {v.label ?? v.key}
              </button>
            ))}
          </span>
        </div>
      ) : null}

      {/* Companion Bond Profile Strip */}
      <div className="rpg-companion-profile" aria-label="Companion bond profile">
        <div className="rpg-companion-profile__row">
          {evaluated.profile.rarity ? (
            <span>
              <strong>Rarity:</strong> {evaluated.profile.rarity}
              {rarityDc ? <span className="rpg-sheet-note"> (DC {rarityDc})</span> : null}
            </span>
          ) : null}
          {evaluated.profile.taming ? (
            <span>
              <strong>Taming:</strong> {tamingInfo ? tamingInfo.tier : evaluated.profile.taming}
              {tamingInfo ? (
                <span className="rpg-sheet-note">
                  {" "}
                  (DC {tamingInfo.dc} × {tamingInfo.successes}
                  {tamingInfo.note ? `, ${tamingInfo.note}` : ""})
                </span>
              ) : null}
            </span>
          ) : null}
          <span>
            <strong>Starting Bond:</strong> {evaluated.profile.startingBond}
          </span>
        </div>
        {evaluated.profile.environment || evaluated.profile.diet ? (
          <div className="rpg-companion-profile__row">
            {evaluated.profile.environment ? (
              <span>
                <strong>Environment:</strong> <InlineWikilinks text={evaluated.profile.environment} />
              </span>
            ) : null}
            {evaluated.profile.diet ? (
              <span>
                <strong>Diet:</strong> {evaluated.profile.diet}
              </span>
            ) : null}
          </div>
        ) : null}
        {evaluated.profile.suggestedPersonalities.length > 0 ? (
          <div className="rpg-companion-profile__row rpg-companion-profile__suggested">
            <strong>Suggested Personalities:</strong>
            {evaluated.profile.suggestedPersonalities.map((sp) => {
              const isSelected = personality.trim().toLowerCase() === sp.toLowerCase();
              return (
                <button
                  key={sp}
                  type="button"
                  className={`rpg-companion-chip${isSelected ? " is-active" : ""}`}
                  aria-pressed={isSelected}
                  onClick={() => handleSelectPersonality(isSelected ? "" : sp)}
                  title="Click to preview or set this personality"
                >
                  {sp}
                </button>
              );
            })}
          </div>
        ) : null}
      </div>

      {/* Stage-specific Egg Incubation or Taming Bar when pre-bond */}
      {stage === "egg" ? (
        <div className="rpg-sheet-bar rpg-companion-bar" role="group" aria-label="Egg incubation">
          <strong>Egg Incubation ({eggSpec.formula} d):</strong>
          <span className="rpg-sheet-seg rpg-companion-stepper">
            <button
              type="button"
              disabled={eggState.days <= 0}
              onClick={() => {
                const next = { ...eggState, days: Math.max(0, eggState.days - 1) };
                setEggState(next);
                persistIfAdopted({ egg: next });
              }}
            >
              −
            </button>
            <span className="rpg-companion-stepper__val">
              {eggState.days} / {eggState.targetDays} d
            </span>
            <button
              type="button"
              onClick={() => {
                const next = { ...eggState, days: eggState.days + 1 };
                setEggState(next);
                persistIfAdopted({ egg: next });
              }}
              title="Record +1 warm (1h+) & moist (8h+) incubation day"
            >
              +1 Day
            </button>
          </span>
          <button
            type="button"
            className="rpg-companion-mini-btn"
            onClick={() => {
              const next = { ...eggState, targetDays: rollEggDays(eggSpec) };
              setEggState(next);
              persistIfAdopted({ egg: next });
            }}
            title={`Roll ${eggSpec.formula} incubation days`}
          >
            Roll period
          </button>
          {eggState.days >= eggState.targetDays ? (
            <button
              type="button"
              className="mod-cta"
              onClick={() => {
                setStage("bonded");
                persistIfAdopted({ stage: "bonded" });
              }}
            >
              Hatch!
            </button>
          ) : (
            <button
              type="button"
              className="rpg-companion-mini-btn"
              onClick={() => {
                setStage("bonded");
                persistIfAdopted({ stage: "bonded" });
              }}
            >
              Skip to Bonded
            </button>
          )}
        </div>
      ) : stage === "taming" ? (
        <div className="rpg-sheet-bar rpg-companion-bar" role="group" aria-label="Taming progress">
          <strong>Taming (DC {tamingInfo?.dc ?? 12} Animal Handling, 1 hr/day):</strong>
          <span className="rpg-sheet-seg rpg-companion-stepper">
            <button
              type="button"
              disabled={tamingState.successes <= 0}
              onClick={() => {
                const next = { ...tamingState, successes: Math.max(0, tamingState.successes - 1) };
                setTamingState(next);
                persistIfAdopted({ tamingProgress: next });
              }}
            >
              −
            </button>
            <span className="rpg-companion-stepper__val">
              {tamingState.successes}/{tamingInfo?.successes ?? 3} ✓
            </span>
            <button
              type="button"
              onClick={() => {
                const next = { ...tamingState, successes: tamingState.successes + 1 };
                setTamingState(next);
                persistIfAdopted({ tamingProgress: next });
              }}
            >
              +✓
            </button>
          </span>
          <span className="rpg-sheet-seg rpg-companion-stepper">
            <button
              type="button"
              disabled={tamingState.failures <= 0}
              onClick={() => {
                const next = { ...tamingState, failures: Math.max(0, tamingState.failures - 1) };
                setTamingState(next);
                persistIfAdopted({ tamingProgress: next });
              }}
            >
              −
            </button>
            <span className="rpg-companion-stepper__val">{tamingState.failures}/3 ✗</span>
            <button
              type="button"
              disabled={tamingState.failures >= 3}
              onClick={() => {
                const next = { ...tamingState, failures: Math.min(3, tamingState.failures + 1) };
                setTamingState(next);
                persistIfAdopted({ tamingProgress: next });
              }}
            >
              +✗
            </button>
          </span>
          {tamingState.failures >= 3 ? (
            <span className="rpg-sheet-error">Refuses bond (3 failures)</span>
          ) : tamingState.successes >= (tamingInfo?.successes ?? 3) ? (
            <button
              type="button"
              className="mod-cta"
              onClick={() => {
                setStage("bonded");
                persistIfAdopted({ stage: "bonded" });
              }}
            >
              Complete Bond!
            </button>
          ) : (
            <button
              type="button"
              className="rpg-companion-mini-btn"
              onClick={() => {
                setStage("bonded");
                persistIfAdopted({ stage: "bonded" });
              }}
            >
              Skip to Bonded
            </button>
          )}
        </div>
      ) : null}

      {/* Primary Progression Bar: Handler, Personality, Bond Strength, Upkeep Pips, Customize & Adopt */}
      <div className="rpg-sheet-bar rpg-companion-bar" role="group" aria-label="Companion progression">
        {characters.length > 0 ? (
          <label className="rpg-sheet-check">
            <span>With</span>
            <select
              className="dropdown"
              value={handlerPath}
              onChange={(e) => {
                setHandlerPath(e.target.value);
                persistIfAdopted({ handlerPath: e.target.value });
              }}
            >
              <option value="">—</option>
              {characters.map((c) => (
                <option key={c.path} value={c.path}>
                  {c.name}
                </option>
              ))}
            </select>
          </label>
        ) : null}

        <label className="rpg-sheet-check">
          <span>Personality</span>
          <select
            className="dropdown"
            value={evaluated.personality?.name ?? ""}
            onChange={(e) => handleSelectPersonality(e.target.value)}
          >
            <option value="">— None —</option>
            {evaluated.profile.suggestedPersonalities.length > 0 ? (
              <optgroup label="Suggested">
                {evaluated.profile.suggestedPersonalities.map((sp) => (
                  <option key={`sug-${sp}`} value={sp}>
                    ★ {sp}
                  </option>
                ))}
              </optgroup>
            ) : null}
            <optgroup label="Common (d20)">
              {commonPersonalities.map((p) => (
                <option key={p.name} value={p.name}>
                  {p.roll}. {p.name}
                  {suggestedSet.has(p.name.toLowerCase()) ? " ★" : ""}
                </option>
              ))}
            </optgroup>
            <optgroup label="Unruly & Evil (d6)">
              {evilPersonalities.map((p) => (
                <option key={p.name} value={p.name}>
                  {p.roll}. {p.name}
                  {suggestedSet.has(p.name.toLowerCase()) ? " ★" : ""}
                </option>
              ))}
            </optgroup>
          </select>
        </label>

        <button
          type="button"
          className="rpg-companion-mini-btn"
          title="Roll random d20 Common personality (Shift-click for d6 Evil)"
          onClick={(e) => handleRollPersonality(e.shiftKey ? "evil" : "common")}
        >
          Roll
        </button>

        {evaluated.personality?.choosesCleverSkill ? (
          <label className="rpg-sheet-check">
            <span>+1 Skill</span>
            <select
              className="dropdown"
              value={cleverSkill}
              onChange={(e) => {
                const next = e.target.value as CleverSkill;
                setCleverSkill(next);
                persistIfAdopted({ cleverSkill: next });
              }}
            >
              {CLEVER_SKILLS.map((sk) => (
                <option key={sk} value={sk}>
                  {sk}
                </option>
              ))}
            </select>
          </label>
        ) : null}

        {stage === "bonded" ? (
          <span className="rpg-sheet-check" role="group" aria-label="Bond Strength">
            <span>Bond</span>
            <span className="rpg-sheet-seg rpg-companion-stepper">
              <button
                type="button"
                disabled={evaluated.bond <= evaluated.minBond}
                onClick={() => handleStepBond(-1)}
                aria-label="Decrease Bond Strength"
              >
                −
              </button>
              <span
                className="rpg-companion-stepper__val"
                title={`Bond Strength ${evaluated.bond} (max ${evaluated.maxBond}; requires character level ${evaluated.requiredHandlerLevel}+)`}
              >
                {evaluated.bond}
              </span>
              <button
                type="button"
                disabled={evaluated.bond >= evaluated.maxBond}
                onClick={() => handleStepBond(1)}
                aria-label="Increase Bond Strength"
              >
                +
              </button>
            </span>
            <button
              type="button"
              className="rpg-companion-pips"
              onClick={handleClickPlayPip}
              title={`Short-rest play: ${upkeep.playRests}/3 toward +1 Bond Strength (click after playing on a short rest)`}
            >
              <span>Play</span>
              {[0, 1, 2].map((i) => (
                <span key={i} className={`rpg-companion-pip${i < upkeep.playRests ? " is-filled" : ""}`} />
              ))}
            </button>
            {showGrooming ? (
              <label
                className="rpg-sheet-check"
                title="Weekly grooming (1 hr, 1 gp supplies): +1 Bond once/week; neglecting for a week loses −1 Bond"
              >
                <input
                  type="checkbox"
                  checked={upkeep.groomed}
                  onChange={(e) => {
                    const nextUpkeep = { ...upkeep, groomed: e.target.checked };
                    setUpkeep(nextUpkeep);
                    persistIfAdopted({ upkeep: nextUpkeep });
                  }}
                />
                <span>Groomed</span>
              </label>
            ) : null}
            {evaluated.bonusHitDice > 0 ? (
              <span
                className="rpg-companion-pill"
                title="Bonus Hit Dice from Bond Strength milestones (11, 12, 14, 17, 20)"
              >
                +{evaluated.bonusHitDice} HD
              </span>
            ) : null}
            {evaluated.boonSlots > 0 ? (
              <span className="rpg-companion-pill" title="Unlocked Bond Boon slots (12, 15, 19)">
                {evaluated.activeBoons.length}/{evaluated.boonSlots} Boon{evaluated.boonSlots > 1 ? "s" : ""}
              </span>
            ) : null}
          </span>
        ) : null}

        <button
          type="button"
          className={`rpg-companion-mini-btn${drawerOpen ? " is-active" : ""}`}
          aria-expanded={drawerOpen}
          onClick={() => setDrawerOpen((v) => !v)}
        >
          Train &amp; Boons{totalTrainingPoints > 0 ? ` (+${totalTrainingPoints})` : ""}
        </button>

        {!isAdoptedNote ? (
          <button
            type="button"
            className={`rpg-companion-mini-btn${adoptOpen ? " is-active" : ""}`}
            aria-expanded={adoptOpen}
            onClick={() => setAdoptOpen((v) => !v)}
          >
            Adopt
          </button>
        ) : saveStatus === "saved" ? (
          <span className="rpg-sheet-fit">Saved</span>
        ) : null}
      </div>

      {/* Expandable Training & Bond Boons Drawer */}
      {drawerOpen ? (
        <div className="rpg-companion-drawer" role="region" aria-label="Ability training and Bond Boons">
          <div className="rpg-companion-drawer__section">
            <div className="rpg-companion-drawer__head">
              <strong>Ability Training &amp; Active Drills</strong>
              <span className="rpg-sheet-note">
                {totalTrainingPoints}/{maxTotalTraining} pts · max +{perAbilityPbCap}/stat (PB), score cap 22 · 1
                physical + 1 mental drill at once
              </span>
            </div>
            <div className="rpg-companion-training-grid">
              {ABILITY_KEYS.map((k) => {
                const pts = training[k] ?? 0;
                const curScore = evaluated.scores[k];
                const canAdd = totalTrainingPoints < maxTotalTraining && pts < perAbilityPbCap && curScore < 22;
                const rule = trainingDrillRule(k, evaluated.scores, evaluated.abilities, handlerIntMod);
                const drill = drills[k];
                const groupActive = rule.group === "physical" ? activePhysicalDrill : activeMentalDrill;
                const otherActiveInGroup: AbilityKey | undefined =
                  groupActive && groupActive !== k ? groupActive : undefined;
                return (
                  <div key={k} className="rpg-companion-train-card">
                    <div className="rpg-companion-train-cell">
                      <span className="rpg-companion-train-cell__label">
                        {k.toUpperCase()} <span className="rpg-sheet-note">({curScore})</span>
                      </span>
                      <span className="rpg-sheet-seg rpg-companion-stepper">
                        <button
                          type="button"
                          disabled={pts <= 0}
                          onClick={() => handleStepTraining(k, -1)}
                          aria-label={`Decrease ${k.toUpperCase()} training`}
                        >
                          −
                        </button>
                        <span className="rpg-companion-stepper__val">{pts > 0 ? `+${pts}` : "0"}</span>
                        <button
                          type="button"
                          disabled={!canAdd}
                          onClick={() => handleStepTraining(k, 1)}
                          aria-label={`Increase ${k.toUpperCase()} training`}
                        >
                          +
                        </button>
                      </span>
                    </div>
                    <div className="rpg-companion-drill-row" title={rule.checkLabel}>
                      <span className="rpg-sheet-note">
                        {drill
                          ? `${drill.progress}/${rule.target} ${rule.unit === "weeks" ? "wk" : "✓"}`
                          : `0/${rule.target} ${rule.unit === "weeks" ? "wk" : "✓"}`}
                        {rule.setbackLimit && drill?.setbacks ? ` · ${drill.setbacks}/${rule.setbackLimit} ✗` : ""}
                      </span>
                      <span className="rpg-companion-drill-btns">
                        <button
                          type="button"
                          className="rpg-companion-mini-btn"
                          disabled={!canAdd || Boolean(otherActiveInGroup)}
                          title={
                            otherActiveInGroup
                              ? `Finish or reset ${otherActiveInGroup.toUpperCase()} first (max 1 ${rule.group} drill at once)`
                              : `${rule.checkLabel}${masterTrainer ? " (Advantage from Master Trainer!)" : ""}`
                          }
                          onClick={() => handleAdvanceDrill(k, "progress")}
                        >
                          +{rule.unit === "weeks" ? "1w" : "✓"}
                        </button>
                        {rule.setbackLimit ? (
                          <button
                            type="button"
                            className="rpg-companion-mini-btn"
                            disabled={!canAdd || Boolean(otherActiveInGroup)}
                            title={rule.setbackEffect}
                            onClick={() => handleAdvanceDrill(k, "setback")}
                          >
                            +✗
                          </button>
                        ) : null}
                        {drill ? (
                          <button
                            type="button"
                            className="rpg-companion-mini-btn"
                            title="Clear drill progress"
                            onClick={() => handleAdvanceDrill(k, "reset")}
                          >
                            ↺
                          </button>
                        ) : null}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="rpg-companion-drawer__section">
            <div className="rpg-companion-drawer__head">
              <strong>Bond Boons</strong>
              <span className="rpg-sheet-note">
                {evaluated.boonSlots === 0
                  ? "Unlocks at Bond Strength 12, 15, and 19"
                  : `${evaluated.boonSlots} unlocked (milestones 12, 15, 19)`}
              </span>
            </div>
            {evaluated.boonSlots > 0 ? (
              <div className="rpg-companion-boons-list">
                {BOND_BOON_MILESTONES.slice(0, evaluated.boonSlots).map((milestone, idx) => {
                  const rawSel = boons[idx] ?? "";
                  const parsed = parseBoonSelection(rawSel);
                  const chosenBoon = parsed.def;
                  return (
                    <div key={milestone} className="rpg-companion-boon-row">
                      <span className="rpg-sheet-note">Bond {milestone}:</span>
                      <select
                        className="dropdown"
                        value={chosenBoon?.name ?? ""}
                        onChange={(e) => handleSetBoonSlot(idx, e.target.value)}
                      >
                        <option value="">— Choose a Bond Boon —</option>
                        {qualifyingBoons.map((b) => (
                          <option key={b.name} value={b.name}>
                            {b.name}
                            {b.prereqType
                              ? ` (${b.prereqType})`
                              : b.prereqAbility
                                ? ` (${b.prereqAbility.ability.toUpperCase()} ${b.prereqAbility.minScore}+)`
                                : ""}
                          </option>
                        ))}
                      </select>
                      {chosenBoon?.choiceKind === "element" ? (
                        <select
                          className="dropdown"
                          value={parsed.choice ?? "fire"}
                          onChange={(e) => handleSetBoonSlot(idx, chosenBoon.name, e.target.value)}
                        >
                          {ANCIENT_ELEMENTS.map((el) => (
                            <option key={el} value={el}>
                              {el}
                            </option>
                          ))}
                        </select>
                      ) : chosenBoon?.choiceKind === "damage" ? (
                        <select
                          className="dropdown"
                          value={parsed.choice ?? "bludgeoning"}
                          onChange={(e) => handleSetBoonSlot(idx, chosenBoon.name, e.target.value)}
                        >
                          {DURABILITY_DAMAGE_TYPES.map((dt) => (
                            <option key={dt} value={dt}>
                              {dt}
                            </option>
                          ))}
                        </select>
                      ) : null}
                    </div>
                  );
                })}
              </div>
            ) : null}
          </div>

          <div className="rpg-companion-drawer__opts">
            <label className="rpg-sheet-check">
              <span>Stage</span>
              <select
                className="dropdown"
                value={stage}
                onChange={(e) => {
                  const next = e.target.value as CompanionStage;
                  setStage(next);
                  persistIfAdopted({ stage: next });
                }}
              >
                <option value="bonded">Bonded</option>
                <option value="taming">Taming</option>
                <option value="egg">Egg</option>
              </select>
            </label>
            <label className="rpg-sheet-check" title="Find Familiar / Magical Bond companion: Bond Strength floor is 8">
              <input
                type="checkbox"
                checked={familiar}
                onChange={(e) => {
                  setFamiliar(e.target.checked);
                  persistIfAdopted({ familiar: e.target.checked });
                }}
              />
              Familiar (Bond ≥ 8)
            </label>
            <label
              className="rpg-sheet-check"
              title="Multiple bonded companions cap maximum Bond Strength (1→20, 2→15, 3→12)"
            >
              <span>Active pets</span>
              <select
                className="dropdown"
                value={companionCount}
                onChange={(e) => {
                  const n = Number(e.target.value);
                  setCompanionCountManual(n);
                  persistIfAdopted({ companionCount: n });
                }}
              >
                <option value={1}>1 (max 20)</option>
                <option value={2}>2 (max 15)</option>
                <option value={3}>3 (max {lordOfTheHerd ? 14 : 12})</option>
                {lordOfTheHerd ? <option value={4}>4 (max 14)</option> : null}
              </select>
            </label>
            <label className="rpg-sheet-check" title="Lord of the Herd talent: up to 4 companions, max Bond 14 at 3–4">
              <input
                type="checkbox"
                checked={lordOfTheHerd}
                onChange={(e) => {
                  setLordOfTheHerdManual(e.target.checked);
                  persistIfAdopted({ lordOfTheHerd: e.target.checked });
                }}
              />
              Lord of the Herd
            </label>
            <label className="rpg-sheet-check" title="Master Trainer talent: raises total training cap from 10 to 14">
              <input
                type="checkbox"
                checked={masterTrainer}
                onChange={(e) => {
                  setMasterTrainerManual(e.target.checked);
                  persistIfAdopted({ masterTrainer: e.target.checked });
                }}
              />
              Master Trainer
            </label>
            <label className="rpg-sheet-check" title="Magical Bond talent: familiar gains +handler level maximum HP">
              <input
                type="checkbox"
                checked={magicalBond}
                onChange={(e) => {
                  setMagicalBondManual(e.target.checked);
                  persistIfAdopted({ magicalBond: e.target.checked });
                }}
              />
              Magical Bond
            </label>
          </div>
        </div>
      ) : null}

      {/* Adopt Companion Bar (creates persistent pet sheet in adventuring/companions/) */}
      {!isAdoptedNote && adoptOpen ? (
        <div className="rpg-sheet-bar" role="group" aria-label="Adopt companion">
          <label className="rpg-sheet-pick">
            <span>Pet name</span>
            <input
              type="text"
              value={petName}
              placeholder={evaluated.name}
              onChange={(e) => setPetName(e.target.value)}
            />
          </label>
          <label className="rpg-sheet-check">
            <span>As</span>
            <select
              className="dropdown"
              value={adoptStage}
              onChange={(e) => setAdoptStage(e.target.value as CompanionStage)}
            >
              <option value="bonded">Bonded Pet</option>
              <option value="taming">Wild Prospect (Taming)</option>
              <option value="egg">Unhatched Egg</option>
            </select>
          </label>
          <button type="button" className="mod-cta" onClick={() => void handleAdopt()} disabled={!petName.trim()}>
            Adopt companion
          </button>
          {adoptedSavedPath ? (
            <a className="rpg-sheet-saved" onClick={() => openNote(adoptedSavedPath)}>
              Adopted: {adoptedSavedPath.split("/").pop()?.replace(/\.md$/, "")}
            </a>
          ) : null}
          {adoptError ? <span className="rpg-sheet-error">{adoptError}</span> : null}
        </div>
      ) : null}
    </div>
  );

  const displayName =
    stage === "egg"
      ? isAdoptedNote && effectiveBlock.name
        ? `${effectiveBlock.name} (Egg)`
        : evaluated.name
      : isAdoptedNote && effectiveBlock.name && effectiveBlock.name !== baseLoaded?.block.name
        ? effectiveBlock.name
        : evaluated.name;
  const displayType =
    stage === "egg"
      ? evaluated.type
      : isAdoptedNote && baseLoaded && effectiveBlock.name !== baseLoaded.block.name
        ? `${evaluated.type} (${baseLoaded.block.name})`
        : evaluated.type;

  return (
    <div className="rpg-statblock-companion">
      <StatblockMonster
        name={displayName}
        type={displayType}
        image={evaluated.image}
        habitat={evaluated.habitat}
        kind="Companion"
        badge={evaluated.headerBadge}
        controls={controls}
        stats={evaluated.stats}
        abilities={evaluated.abilities}
        features={combinedFeatures}
        body={evaluated.lore}
        sourcePath={featureResolvePath}
        source={effectiveBlock.source}
        marks={evaluated.changedKeys.length ? { changed: evaluated.changedKeys, was: evaluated.was } : undefined}
        hideRole
      />
    </div>
  );
}

export default StatblockCompanion;
