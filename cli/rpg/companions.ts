/**
 * Loads `rpg stat.companion` notes (both species statblocks and adopted individual
 * companions under `<system>/adventuring/companions/`) for the CLI: merges `base:`
 * species notes, pulls handler character numbers, evaluates Bond Strength /
 * Personality / Boons / Training / Egg & Taming stages, and resolves `@[[…]]`
 * feature refs with adjusted attack & damage numbers.
 */

import { parse as parseYaml } from "yaml";
import {
  ABILITY_KEYS,
  adjustCompanionFeatureText,
  evaluateCompanion,
  parseCompanionBlock,
  type CompanionBlock,
  type EvaluatedCompanion,
} from "lib/domains/statblocks/companion";
import { resolveStatFeatures } from "lib/domains/statblocks/resolve-features";
import { characterNumbers, loadCompanionBase, systemRootOf } from "lib/services/creature-notes";
import { splitFenceBody } from "lib/utils/fence-split";
import type { Ctx } from "./app";

const COMPANION_FENCE = /^(`{3,})\s*rpg\s+stat\.companion\b[^\n]*\n([\s\S]*?)\n\1\s*$/m;

export interface LoadedCompanion {
  note: string;
  name: string;
  species: string;
  block: CompanionBlock;
  evaluated: EvaluatedCompanion;
  features: Array<{ name: string; type?: string; text: string }>;
}

function resolveHandlerPath(ctx: Ctx, rawLink: string | undefined, fromPath: string): string | undefined {
  if (!rawLink) return undefined;
  const clean = rawLink
    .replace(/^\[\[|\]\]$/g, "")
    .split("|")[0]
    .trim();
  if (!clean) return undefined;
  const f =
    ctx.vault.resolveLink(clean, fromPath) ?? ctx.vault.getFileByPath(clean) ?? ctx.vault.getFileByPath(`${clean}.md`);
  return f?.path;
}

export async function loadCompanion(ctx: Ctx, refOrPath: string): Promise<LoadedCompanion | null> {
  const file = ctx.note(refOrPath);
  const content = ctx.vault.readSync(file);
  const m = content.match(COMPANION_FENCE);
  if (!m) return null;
  const { yaml, text: rest } = splitFenceBody(m[2]);
  let raw: Record<string, unknown> = {};
  try {
    raw = (parseYaml(yaml) ?? {}) as Record<string, unknown>;
  } catch {
    return null;
  }
  if (rest && !raw.lore && !raw.text) raw.text = rest;

  const parsed = parseCompanionBlock(raw);
  let effective: CompanionBlock = parsed;
  let species = parsed.name || file.basename;
  let featureResolvePath = file.path;

  if (parsed.base) {
    const baseRes = await loadCompanionBase(parsed.base, file.path);
    if (baseRes) {
      const base = baseRes.block;
      species = base.name || species;
      featureResolvePath = baseRes.path;
      effective = {
        ...base,
        name: parsed.name || base.name,
        image: parsed.image ?? base.image,
        type: parsed.type || base.type,
        habitat: parsed.habitat ?? base.habitat,
        source: parsed.source ?? base.source,
        base: parsed.base,
        adopted: parsed.adopted ?? true,
        handler: parsed.handler ?? base.handler,
        companion: {
          ...base.companion,
          ...Object.fromEntries(Object.entries(parsed.companion).filter(([, v]) => v !== undefined)),
          suggestedPersonalities: parsed.companion.suggestedPersonalities.length
            ? parsed.companion.suggestedPersonalities
            : base.companion.suggestedPersonalities,
          startingBond: parsed.companion.rarity ? parsed.companion.startingBond : base.companion.startingBond,
        },
        stage: parsed.stage ?? base.stage,
        upkeep: parsed.upkeep.playRests || parsed.upkeep.groomed ? parsed.upkeep : base.upkeep,
        tamingProgress: parsed.tamingProgress ?? base.tamingProgress,
        egg: parsed.egg ?? base.egg,
        trainingDrills: Object.keys(parsed.trainingDrills).length ? parsed.trainingDrills : base.trainingDrills,
        personality: parsed.personality ?? base.personality,
        cleverSkill: parsed.cleverSkill ?? base.cleverSkill,
        bond: parsed.bond ?? base.bond,
        companionCount: parsed.companionCount ?? base.companionCount,
        lordOfTheHerd: parsed.lordOfTheHerd ?? base.lordOfTheHerd,
        masterTrainer: parsed.masterTrainer ?? base.masterTrainer,
        magicalBond: parsed.magicalBond ?? base.magicalBond,
        boons: parsed.boons.length ? parsed.boons : base.boons,
        training: ABILITY_KEYS.some((k) => parsed.training[k] > 0) ? parsed.training : base.training,
        hitDice: parsed.hitDice ?? base.hitDice,
        stats: Object.keys(parsed.stats).length ? { ...base.stats, ...parsed.stats } : base.stats,
        scores: Object.keys(parsed.stats).length ? parsed.scores : base.scores,
        abilities: Object.keys(parsed.stats).length ? parsed.abilities : base.abilities,
        features: parsed.features.length ? parsed.features : base.features,
        variants: parsed.variants ?? base.variants,
        activeVariant: parsed.activeVariant ?? base.activeVariant,
        text: parsed.text ?? base.text,
      };
    }
  }

  const handlerPath = resolveHandlerPath(ctx, effective.handler, file.path);
  const handlerNums = handlerPath ? await characterNumbers(handlerPath) : {};

  const evaluated = evaluateCompanion(effective, {
    handlerLevel: handlerNums.level,
    handlerPb: handlerNums.pb,
    companionCount: effective.companionCount ?? (handlerNums.bonded_companions || 1),
    lordOfTheHerd: effective.lordOfTheHerd ?? Boolean(handlerNums.has_lord_of_the_herd),
    masterTrainer: effective.masterTrainer ?? Boolean(handlerNums.has_master_trainer),
    magicalBond: effective.magicalBond ?? Boolean(handlerNums.has_magical_bond),
  });

  const variant = effective.variants?.find((v) => v.key === effective.activeVariant) ?? effective.variants?.[0];
  const rawFeatures = evaluated.stage === "egg" ? [] : (variant?.features ?? effective.features);
  const resolvedRaw = await resolveStatFeatures(rawFeatures, featureResolvePath, {
    name: evaluated.name.toLowerCase(),
    stats: evaluated.stats,
    abilities: evaluated.abilities,
  });

  const features: LoadedCompanion["features"] = [
    ...resolvedRaw
      .map((f) => adjustCompanionFeatureText(f, evaluated.baseAbilities, evaluated))
      .filter((f) => f.name || f.text)
      .map((f) => ({
        name: f.name ?? "Trait",
        ...(f.type ? { type: f.type } : {}),
        text: f.text,
      })),
    ...evaluated.addedFeatures
      .filter((f) => f.name || f.text)
      .map((f) => ({
        name: f.name ?? "Bond Trait",
        ...(f.type ? { type: f.type } : {}),
        text: f.text,
      })),
  ];

  const isAdopted = Boolean(effective.adopted || /\/adventuring\/companions\//.test(file.path));
  const displayName =
    evaluated.stage === "egg"
      ? isAdopted && effective.name
        ? `${effective.name} (Egg)`
        : evaluated.name
      : isAdopted && effective.name
        ? effective.name
        : evaluated.name;

  return {
    note: file.path,
    name: displayName,
    species,
    block: effective,
    evaluated,
    features,
  };
}

/** Load every adopted companion under `<system>/adventuring/companions/` whose `handler:` points to `characterPath`. */
export async function companionsForCharacter(ctx: Ctx, characterPath: string): Promise<LoadedCompanion[]> {
  const prefix = `${systemRootOf(characterPath)}/adventuring/companions/`;
  const out: LoadedCompanion[] = [];
  for (const f of ctx.vault.getMarkdownFiles()) {
    if (!f.path.startsWith(prefix)) continue;
    const content = ctx.vault.readSync(f);
    if (!COMPANION_FENCE.test(content)) continue;
    const loaded = await loadCompanion(ctx, f.path);
    if (!loaded) continue;
    const resolvedHandler = resolveHandlerPath(ctx, loaded.block.handler, f.path);
    if (resolvedHandler === characterPath) {
      out.push(loaded);
    }
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}
