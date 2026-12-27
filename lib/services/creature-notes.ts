/**
 * Creature notes for the template and summon sheets: the bestiary of a system
 * (to try a template on), one creature's `stat.monster` block with its features
 * resolved, saving a homebrew draft, and a character's numbers (to fill a
 * summon). Reads the vault through the running Obsidian app.
 */

import { stringifyYaml, parseYaml, TFile, type App } from "obsidian";
import {
  evaluateCompanion,
  parseCompanionBlock,
  type AbilityKey,
  type CompanionBlock,
  type CompanionStage,
  type CompanionUpkeep,
  type EggProgress,
  type TamingProgress,
  type TrainingDrillsMap,
} from "lib/domains/statblocks/companion";
import { mapMonster } from "lib/domains/statblocks/monster-fields";
import { parseMonsterTemplate } from "lib/domains/statblocks/monster-template";
import { resolveStatFeatures } from "lib/domains/statblocks/resolve-features";
import { parseTemplateBlock, templateBlockOf, type TemplateBlock } from "lib/domains/statblocks/template-block";
import type { ResolvedStatFeature } from "lib/domains/statblocks/types";
import { SystemRegistry } from "lib/systems/registry";
import { splitFenceBody } from "lib/utils/fence-split";
import { buildEntityContext, entityTypeOf } from "./entity-context";
import { EntityResolver } from "./entity-resolver";

const appOf = (): App | undefined => (globalThis as unknown as { app?: App }).app;
const isVaultFile = (f: unknown): f is TFile =>
  Boolean(f && typeof (f as TFile).path === "string" && !(f as { children?: unknown }).children);

/** The system folder a note sits in ("tales-of-the-valiant/…" → "tales-of-the-valiant"). */
export function systemRootOf(path: string): string {
  return path.split("/")[0] ?? "";
}

export interface CreatureEntry {
  path: string;
  name: string;
}

/**
 * The system's lineages for NPCs: the lineage notes that hold an NPC block (a `stat.template`
 * of kind lineage), and the humanoids' notes in `bestiary/templates/lineages/`, by name.
 */
export async function lineagesOf(fromPath: string): Promise<CreatureEntry[]> {
  const app = appOf();
  if (!app) return [];
  const root = systemRootOf(fromPath);
  const own = `${root}/worldbuilding/traits/lineages/`;
  const humanoids = `${root}/worldbuilding/bestiary/templates/lineages/`;
  const out: CreatureEntry[] = [];
  for (const f of app.vault.getMarkdownFiles()) {
    if (f.path.startsWith(humanoids)) out.push({ path: f.path, name: f.basename });
    else if (f.path.startsWith(own) && /```+\s*rpg\s+stat\.template\b/.test(await app.vault.cachedRead(f)))
      out.push({
        path: f.path,
        name: f.basename.replace(/\s*\((.+?) Variant\)$/, "").replace(/^.+ Lineage Variant,\s*/, ""),
      });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

/** The system's bestiary notes (and frontmatter aliases on multi-rank/theme notes), template notes left out, by name. */
export function bestiaryOf(fromPath: string): CreatureEntry[] {
  const app = appOf();
  if (!app) return [];
  const prefix = `${systemRootOf(fromPath)}/worldbuilding/bestiary/`;
  const out: CreatureEntry[] = [];
  const seen = new Set<string>();
  const stripGlyph = (s: string) => s.replace(/\s*[ºᴷᴰᴴ]$/u, "").trim();

  for (const f of app.vault.getMarkdownFiles()) {
    if (!f.path.startsWith(prefix) || f.path.startsWith(`${prefix}templates/`)) continue;
    out.push({ path: f.path, name: f.basename });
    seen.add(f.basename.toLowerCase());
    seen.add(stripGlyph(f.basename).toLowerCase());

    const cache =
      app.metadataCache.getFileCache?.(f) ??
      (
        app.metadataCache as unknown as { getCache?: (p: string) => { frontmatter?: Record<string, unknown> } }
      ).getCache?.(f.path);
    const rawAliases = cache?.frontmatter?.aliases ?? cache?.frontmatter?.alias;
    const aliases = Array.isArray(rawAliases)
      ? rawAliases.filter((a): a is string => typeof a === "string" && a.trim().length > 0)
      : typeof rawAliases === "string" && rawAliases.trim()
        ? [rawAliases.trim()]
        : [];
    // Prefer glyph-free alias labels when both `"Frost Mage ᴷ"` and `"Frost Mage"` are listed.
    const sortedAliases = [...aliases].sort(
      (a, b) => Number(/[ºᴷᴰᴴ]$/u.test(a.trim())) - Number(/[ºᴷᴰᴴ]$/u.test(b.trim()))
    );
    for (const rawAlias of sortedAliases) {
      const alias = rawAlias.trim();
      const cleanKey = stripGlyph(alias).toLowerCase();
      if (!cleanKey || seen.has(cleanKey) || seen.has(alias.toLowerCase())) continue;
      seen.add(cleanKey);
      seen.add(alias.toLowerCase());
      out.push({ path: `${f.path}#alias=${encodeURIComponent(alias)}`, name: alias });
    }
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

export interface LoadedCreature {
  path: string;
  name: string;
  /** The block's YAML data. */
  data: Record<string, unknown>;
  /** Prose after the block's `---`. */
  rest?: string;
  features: ResolvedStatFeature[];
}

const STAT_FENCE = /^(`{3,})\s*rpg\s+stat\.monster\b[^\n]*\n([\s\S]*?)\n\1\s*$/m;

function materializeSingleVariantYaml(
  rawData: Record<string, unknown>,
  mapped: ReturnType<typeof mapMonster>
): Record<string, unknown> {
  const hasVariants = Boolean(
    (rawData.ranks && typeof rawData.ranks === "object") || (rawData.themes && typeof rawData.themes === "object")
  );
  if (!hasVariants) return rawData;
  const cleanFeatures = mapped.features.map((f) => {
    const copy: Record<string, unknown> = { ...(f as unknown as Record<string, unknown>) };
    delete copy.min_cr;
    delete copy.max_cr;
    delete copy.shared;
    return copy;
  });
  const out: Record<string, unknown> = { ...rawData };
  delete out.ranks;
  delete out.themes;
  delete out.shared_features;
  delete out.theme_label;
  delete out.default_theme;
  delete out.cr_range;
  delete out.fluid_cr;
  delete out.lore;
  out.name = mapped.name;
  out.type = mapped.type;
  if (mapped.cr) out.cr = mapped.cr;
  if (mapped.role) out.role = mapped.role;
  else delete out.role;
  if (mapped.subrole) out.subrole = mapped.subrole;
  else delete out.subrole;
  if (mapped.habitat) out.habitat = mapped.habitat;
  else delete out.habitat;
  if (mapped.treasure) out.treasure = mapped.treasure;
  else delete out.treasure;
  if (mapped.category) out.category = mapped.category;
  else delete out.category;
  if (mapped.image) out.image = mapped.image;
  else delete out.image;
  if (mapped.source) out.source = mapped.source;
  out.stats = { ...mapped.stats };
  out.abilities = { ...mapped.abilities };
  out.features = cleanFeatures;
  return out;
}

/** A note's `stat.monster` block, its features resolved; null when it has none. */
export async function loadCreature(specPath: string): Promise<LoadedCreature | null> {
  const app = appOf();
  const hashIdx = specPath.indexOf("#alias=");
  const path = hashIdx >= 0 ? specPath.slice(0, hashIdx) : specPath;
  const aliasHint = hashIdx >= 0 ? decodeURIComponent(specPath.slice(hashIdx + "#alias=".length)) : undefined;
  const file = app?.vault.getAbstractFileByPath(path);
  if (!app || !isVaultFile(file)) return null;
  const text = await app.vault.cachedRead(file);
  const m = text.match(STAT_FENCE);
  if (!m) return null;
  const { yaml, text: rest } = splitFenceBody(m[2]);
  const rawData = (parseYaml(yaml) ?? {}) as Record<string, unknown>;
  const mapped = mapMonster({
    ...rawData,
    ...(aliasHint ? { _targetHint: aliasHint } : {}),
  });
  const data = materializeSingleVariantYaml(rawData, mapped);
  const name = mapped.name || file.basename;
  const features = await resolveStatFeatures(mapped.features, path, {
    name: name.toLowerCase(),
    type: mapped.type,
    cr: mapped.cr,
    abilities: mapped.abilities,
    stats: mapped.stats,
  });
  const effectiveRest = mapped.text ?? rest;
  return { path, name, data, ...(effectiveRest ? { rest: `---\n${effectiveRest}` } : {}), features };
}

/** Writes a new note; refuses one that exists. Returns its path. */
export async function createNote(path: string, text: string): Promise<string> {
  const app = appOf();
  if (!app) throw new Error("Obsidian is not ready.");
  if (app.vault.getAbstractFileByPath(path)) throw new Error(`${path} exists: choose another name.`);
  const folder = path.split("/").slice(0, -1).join("/");
  if (folder && !app.vault.getAbstractFileByPath(folder)) await app.vault.createFolder(folder);
  await app.vault.create(path, text);
  return path;
}

/** Opens a note in a new tab. */
export function openNote(path: string): void {
  const app = appOf();
  void app?.workspace.openLinkText(path, "", true);
}

export interface CharacterEntry {
  path: string;
  name: string;
}

let resolverState: { app: App; inst: EntityResolver } | undefined;

/** The characters of a system (notes with a `character.sheet` or `character.header` block), by name. */
export async function charactersOf(fromPath: string): Promise<CharacterEntry[]> {
  const app = appOf();
  if (!app) return [];
  const root = `${systemRootOf(fromPath)}/`;
  const out: CharacterEntry[] = [];
  for (const f of app.vault.getMarkdownFiles()) {
    if (!f.path.startsWith(root) || !/\/characters\//.test(f.path)) continue;
    const text = await app.vault.cachedRead(f);
    if (/```+\s*rpg\s+character\.(?:sheet|header)\b/.test(text)) out.push({ path: f.path, name: f.basename });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

const ABILITIES = ["STR", "DEX", "CON", "INT", "WIS", "CHA"];

/**
 * A character's numbers, for a summon's formulas: `level`, `pb`, `level_<class>`
 * (`level_ranger`), `mod_<ability>` (`mod_wis`). Empty when it cannot be read.
 */
export async function characterNumbers(path: string): Promise<Record<string, number>> {
  const app = appOf();
  if (!app) return {};
  try {
    if (resolverState?.app !== app) resolverState = { app, inst: new EntityResolver(app) };
    const entity = await resolverState.inst.resolveEntity({ file: path });
    const system = SystemRegistry.getInstance().getSystemForFile(path);
    const type = entityTypeOf(system, entity.codeBlocks);
    if (!type) return {};
    const ctx = buildEntityContext(system, type, entity.codeBlocks, entity.frontmatter as Record<string, unknown>);
    const ex = ctx.expressions as Record<string, ((...a: unknown[]) => unknown) | undefined>;
    const out: Record<string, number> = {};
    const level = Number(ex.CharacterLevel?.());
    if (Number.isFinite(level)) out.level = level;
    const pb = Number(ex.ProficiencyBonus?.());
    if (Number.isFinite(pb)) out.pb = pb;
    for (const a of ABILITIES) {
      const v = Number(ex.Modifier?.(a));
      if (Number.isFinite(v)) out[`mod_${a.toLowerCase()}`] = v;
    }
    // Class levels from the sheet: `classes: - name: [[…/Ranger]] level: 3`.
    const sheet = [ctx.blocks.header, ctx.blocks.sheet].find(
      (b) => b && Array.isArray((b as { classes?: unknown }).classes)
    ) as { classes?: Array<{ name?: unknown; level?: unknown }> } | undefined;
    for (const c of sheet?.classes ?? []) {
      const raw = Array.isArray(c.name) ? String((c.name as unknown[]).flat(2)[0] ?? "") : String(c.name ?? "");
      const cls = raw
        .replace(/^\[\[|\]\]$/g, "")
        .split("/")
        .pop()
        ?.split("|")[0]
        .trim()
        .toLowerCase()
        .replace(/[^a-z]+/g, "_");
      const lv = Number(c.level);
      if (cls && Number.isFinite(lv)) out[`level_${cls}`] = lv;
    }
    // Companion talents from resolved Traits or raw character.features choices
    const traitsObj = (ex.Traits?.() ?? {}) as Record<string, unknown>;
    const compTalentList = Array.isArray(traitsObj["Companion Talents"])
      ? (traitsObj["Companion Talents"] as unknown[]).map((x) => String(x).toLowerCase())
      : [];
    const featRaw = (entity.codeBlocks.get("character.features")?.[0] ?? "").toLowerCase();
    const hasTalent = (needle: string) => compTalentList.some((t) => t.includes(needle)) || featRaw.includes(needle);
    if (hasTalent("lord of the herd")) out.has_lord_of_the_herd = 1;
    if (hasTalent("master trainer")) out.has_master_trainer = 1;
    if (hasTalent("greater magical bond")) out.has_greater_magical_bond = 1;
    if (hasTalent("magical bond")) out.has_magical_bond = 1;

    // Count bonded companions in <system>/adventuring/companions/ matching this handler
    const charName = path.split("/").pop()?.replace(/\.md$/, "").trim().toLowerCase() ?? "";
    const compPrefix = `${systemRootOf(path)}/adventuring/companions/`;
    let bondedCount = 0;
    for (const f of app.vault.getMarkdownFiles()) {
      if (!f.path.startsWith(compPrefix)) continue;
      const cText = await app.vault.cachedRead(f);
      const m = cText.match(COMPANION_FENCE);
      if (!m) continue;
      const cData = (parseYaml(splitFenceBody(m[2]).yaml) ?? {}) as Record<string, unknown>;
      const rawHandler = Array.isArray(cData.handler)
        ? String((cData.handler as unknown[]).flat(2)[0] ?? "")
        : String(cData.handler ?? "");
      const hClean = rawHandler
        .replace(/^\[\[|\]\]$/g, "")
        .split("|")[0]
        .split("/")
        .pop()
        ?.replace(/\.md$/, "")
        .trim()
        .toLowerCase();
      if (hClean && hClean === charName) bondedCount++;
    }
    if (bondedCount > 0) out.bonded_companions = bondedCount;
    return out;
  } catch {
    return {};
  }
}

export interface BondedCompanionEntry {
  path: string;
  name: string;
  species: string;
  type: string;
  bond: number;
  ac: string;
  hp: string;
  personality?: string;
}

/** All adopted companions in `<system>/adventuring/companions/` bonded to the character at `characterPath`. */
export async function companionsOfCharacter(characterPath: string): Promise<BondedCompanionEntry[]> {
  const app = appOf();
  if (!app || !characterPath) return [];
  const charName = characterPath.split("/").pop()?.replace(/\.md$/, "").trim().toLowerCase() ?? "";
  if (!charName) return [];
  const nums = await characterNumbers(characterPath);
  const compPrefix = `${systemRootOf(characterPath)}/adventuring/companions/`;
  const out: BondedCompanionEntry[] = [];
  for (const f of app.vault.getMarkdownFiles()) {
    if (!f.path.startsWith(compPrefix)) continue;
    const text = await app.vault.cachedRead(f);
    const m = text.match(COMPANION_FENCE);
    if (!m) continue;
    try {
      const raw = (parseYaml(splitFenceBody(m[2]).yaml) ?? {}) as Record<string, unknown>;
      let block = parseCompanionBlock(raw);
      const hClean = (block.handler ?? "")
        .replace(/^\[\[|\]\]$/g, "")
        .split("|")[0]
        .split("/")
        .pop()
        ?.replace(/\.md$/, "")
        .trim()
        .toLowerCase();
      if (hClean !== charName) continue;
      let species = block.name || f.basename;
      if (block.base) {
        const baseRes = await loadCompanionBase(block.base, f.path);
        if (baseRes) {
          species = baseRes.block.name || species;
          block = {
            ...baseRes.block,
            ...block,
            companion: {
              ...baseRes.block.companion,
              ...Object.fromEntries(Object.entries(block.companion).filter(([, v]) => v !== undefined)),
              suggestedPersonalities: block.companion.suggestedPersonalities.length
                ? block.companion.suggestedPersonalities
                : baseRes.block.companion.suggestedPersonalities,
              startingBond: block.companion.rarity
                ? block.companion.startingBond
                : baseRes.block.companion.startingBond,
            },
            stats: Object.keys(block.stats).length ? { ...baseRes.block.stats, ...block.stats } : baseRes.block.stats,
            scores: Object.keys(block.stats).length ? block.scores : baseRes.block.scores,
            abilities: Object.keys(block.stats).length ? block.abilities : baseRes.block.abilities,
          };
        }
      }
      const ev = evaluateCompanion(block, {
        handlerLevel: nums.level,
        handlerPb: nums.pb,
        companionCount: nums.bonded_companions || 1,
        lordOfTheHerd: Boolean(nums.has_lord_of_the_herd) || block.lordOfTheHerd,
        masterTrainer: Boolean(nums.has_master_trainer) || block.masterTrainer,
        magicalBond: Boolean(nums.has_magical_bond) || block.magicalBond,
      });
      out.push({
        path: f.path,
        name: block.name || f.basename,
        species,
        type: ev.type,
        bond: ev.bond,
        ac: ev.stats.ac,
        hp: ev.stats.hp,
        ...(ev.personality ? { personality: ev.personality.name } : {}),
      });
    } catch {
      /* ignore malformed companion file */
    }
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

const TEMPLATE_FENCE = /^(`{3,})\s*rpg\s+stat\.template\b[^\n]*\n([\s\S]*?)\n\1\s*$/m;

/** A template note's block: the `stat.template` it holds, or the one its prose makes. */
export async function loadTemplateBlock(link: string, sourcePath: string): Promise<TemplateBlock | null> {
  const app = appOf();
  if (!app) return null;
  const target = link.replace(/^\[\[|\]\]$/g, "").split("|")[0];
  const file = app.metadataCache.getFirstLinkpathDest(target, sourcePath);
  if (!isVaultFile(file)) return null;
  const text = await app.vault.cachedRead(file);
  const m = text.match(TEMPLATE_FENCE);
  if (m) return parseTemplateBlock((parseYaml(m[2]) ?? {}) as Record<string, unknown>);
  const featureNote = `${systemRootOf(file.path)}/worldbuilding/traits/features/Monster Template Traits`;
  return templateBlockOf(parseMonsterTemplate(file.basename, text), featureNote);
}

const COMPANION_FENCE = /^(`{3,})\s*rpg\s+stat\.companion\b[^\n]*\n([\s\S]*?)\n\1\s*$/m;

/** Load a base species note (`stat.companion` or `stat.monster`) referenced by an adopted companion's `base:`. */
export async function loadCompanionBase(
  link: string,
  sourcePath: string
): Promise<{ block: CompanionBlock; path: string } | null> {
  const app = appOf();
  if (!app) return null;
  const target = link
    .replace(/^\[\[|\]\]$/g, "")
    .split("|")[0]
    .trim();
  const file =
    app.metadataCache.getFirstLinkpathDest(target, sourcePath) ??
    (app.vault.getAbstractFileByPath(target.endsWith(".md") ? target : `${target}.md`) as TFile | null);
  if (!isVaultFile(file)) return null;
  const text = await app.vault.cachedRead(file);
  const compMatch = text.match(COMPANION_FENCE);
  if (compMatch) {
    const { yaml, text: rest } = splitFenceBody(compMatch[2]);
    const raw = (parseYaml(yaml) ?? {}) as Record<string, unknown>;
    if (rest && !raw.lore && !raw.text) raw.text = rest;
    return { block: parseCompanionBlock(raw), path: file.path };
  }
  const monMatch = text.match(STAT_FENCE);
  if (monMatch) {
    const { yaml, text: rest } = splitFenceBody(monMatch[2]);
    const raw = (parseYaml(yaml) ?? {}) as Record<string, unknown>;
    const mapped = mapMonster(raw);
    return {
      block: parseCompanionBlock({
        name: mapped.name || file.basename,
        image: mapped.image,
        type: mapped.type,
        habitat: mapped.habitat,
        stats: mapped.stats,
        abilities: mapped.abilities,
        features: mapped.features,
        text: mapped.text ?? rest,
      }),
      path: file.path,
    };
  }
  return null;
}

/** Persist progression state edits back to an adopted companion's `rpg stat.companion` fence. */
export async function saveCompanionFenceState(
  path: string,
  patch: {
    variantKey?: string;
    stage?: CompanionStage;
    egg?: EggProgress;
    tamingProgress?: TamingProgress;
    upkeep?: CompanionUpkeep;
    trainingDrills?: TrainingDrillsMap;
    handler?: string;
    personality?: string;
    cleverSkill?: string;
    bond?: number;
    familiar?: boolean;
    companionCount?: number;
    lordOfTheHerd?: boolean;
    masterTrainer?: boolean;
    magicalBond?: boolean;
    boons?: string[];
    training?: Record<AbilityKey, number>;
  }
): Promise<boolean> {
  const app = appOf();
  const file = app?.vault.getAbstractFileByPath(path);
  if (!app || !isVaultFile(file)) return false;
  await app.vault.process(file, (content) => {
    const m = content.match(COMPANION_FENCE);
    if (!m) return content;
    const fenceTicks = m[1];
    const { yaml, text: rest } = splitFenceBody(m[2]);
    const data = ((parseYaml(yaml) as Record<string, unknown> | null) ?? {}) as Record<string, unknown>;
    if (patch.variantKey) data.default_variant = patch.variantKey;
    else delete data.default_variant;
    if (patch.stage && patch.stage !== "bonded") data.stage = patch.stage;
    else delete data.stage;
    if (patch.stage === "egg" && patch.egg) {
      data.egg = { days: patch.egg.days, target_days: patch.egg.targetDays };
    } else if (patch.stage && patch.stage !== "egg") {
      delete data.egg;
    }
    if (patch.stage === "taming" && patch.tamingProgress) {
      data.taming_progress = {
        successes: patch.tamingProgress.successes,
        failures: patch.tamingProgress.failures,
      };
    } else if (patch.stage && patch.stage !== "taming") {
      delete data.taming_progress;
    }
    if (patch.upkeep && (patch.upkeep.playRests > 0 || patch.upkeep.groomed)) {
      data.upkeep = {
        ...(patch.upkeep.playRests > 0 ? { play_rests: patch.upkeep.playRests } : {}),
        ...(patch.upkeep.groomed ? { groomed: true } : {}),
      };
    } else if (patch.upkeep) {
      delete data.upkeep;
    }
    if (patch.trainingDrills) {
      const cleanDrills: Record<string, { progress: number; setbacks?: number }> = {};
      for (const k of ["str", "dex", "con", "int", "wis", "cha"] as const) {
        const d = patch.trainingDrills[k];
        if (d && (d.progress > 0 || d.setbacks > 0)) {
          cleanDrills[k] = { progress: d.progress, ...(d.setbacks > 0 ? { setbacks: d.setbacks } : {}) };
        }
      }
      if (Object.keys(cleanDrills).length > 0) data.training_drills = cleanDrills;
      else delete data.training_drills;
    }
    if (patch.handler) data.handler = patch.handler;
    else delete data.handler;
    if (patch.personality) data.personality = patch.personality;
    else delete data.personality;
    if (patch.personality?.toLowerCase() === "clever" && patch.cleverSkill) data.clever_skill = patch.cleverSkill;
    else delete data.clever_skill;
    if (patch.bond !== undefined) data.bond = patch.bond;
    if (patch.companionCount && patch.companionCount > 1) data.companion_count = patch.companionCount;
    else delete data.companion_count;
    if (patch.lordOfTheHerd) data.lord_of_the_herd = true;
    else delete data.lord_of_the_herd;
    if (patch.masterTrainer) data.master_trainer = true;
    else delete data.master_trainer;
    if (patch.magicalBond) data.magical_bond = true;
    else delete data.magical_bond;
    if (patch.familiar !== undefined) {
      const comp =
        data.companion && typeof data.companion === "object" && !Array.isArray(data.companion)
          ? { ...(data.companion as Record<string, unknown>) }
          : {};
      if (patch.familiar) comp.familiar = true;
      else delete comp.familiar;
      if (Object.keys(comp).length > 0) data.companion = comp;
      else delete data.companion;
    }
    const cleanBoons = (patch.boons ?? []).filter(Boolean);
    if (cleanBoons.length > 0) data.boons = cleanBoons;
    else delete data.boons;
    const cleanTraining: Record<string, number> = {};
    for (const k of ["str", "dex", "con", "int", "wis", "cha"] as const) {
      const v = patch.training?.[k] ?? 0;
      if (v > 0) cleanTraining[k] = v;
    }
    if (Object.keys(cleanTraining).length > 0) data.training = cleanTraining;
    else delete data.training;

    const newYaml = stringifyYaml(data).trimEnd();
    const newBody = rest ? `${newYaml}\n---\n${rest}` : newYaml;
    return content.replace(COMPANION_FENCE, `${fenceTicks}rpg stat.companion\n${newBody}\n${fenceTicks}`);
  });
  return true;
}

/** The active note, when it is one of these. */
export function activePath(): string | undefined {
  return appOf()?.workspace.getActiveFile()?.path;
}
