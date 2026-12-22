/**
 * Bestiary notes, read into the combatants the simulator fights: a note's
 * `rpg stat.monster` fence gives AC, HP, abilities, CR, speed, type and habitat;
 * its feature refs are resolved to prose and classified into the actions the
 * engine can model, each with a fidelity record that says what was left out.
 */

import { parse as parseYaml } from "yaml";
import { defencesOf, noDefences } from "lib/domains/encounter-sim/defences";
import {
  evaluateActionGuidance,
  type SpellGuidanceMeta,
  type StatblockActionGuidance,
} from "lib/domains/encounter-sim/action-guidance";
import { averageOf } from "lib/domains/encounter-sim/rng";
import {
  classifyMonsterFeature,
  bindMultiattack,
  parseLairActions,
  splitAttackBodies,
  type MonsterSpellcasting,
  type ParsedCharge,
  type ParsedReaction,
} from "lib/domains/encounter-sim/monster-actions";
import {
  reactionOfSpell,
  resolveSpellOption,
  type SpellNumbers,
  type SpellOptionInput,
} from "lib/domains/encounter-sim/spell-actions";
import { applyTemplateBlock, pbOfCr } from "lib/domains/statblocks/template-block";
import {
  ABILITY_KEYS,
  isDamaging,
  type AbilityKey,
  type AbilityStat,
  type BonusMove,
  type CombatActor,
  type FidelityRecord,
  type ModelledAction,
  type Charge,
  type Reaction,
  type SkipReason,
  type WeaponAttackAction,
} from "lib/domains/encounter-sim/types";
import { parseRole, parseSubrole, type MonsterRole, type Subrole } from "lib/domains/encounter-sim/monster-role";
import { mapCategory, mapMonster, parseCrNumeric } from "lib/domains/statblocks/monster-fields";
import { resolveStatFeatures } from "lib/domains/statblocks/resolve-features";
import { isStatFeatureRef, type ResolvedStatFeature, type StatMonsterData } from "lib/domains/statblocks/types";
import { matchMonsterCallOverride, monsterVariantsOfYaml } from "lib/domains/statblocks/variable-cr";
import type { Ctx } from "../app";
import { fencesOf } from "../fences";
import { bestiaryNoteNamed } from "./aliases";
import { readSpell } from "./party";
import type { TFile } from "../obsidian-node";

/** Where the bestiary lives in the vault. */
export const BESTIARY_PREFIX = "tales-of-the-valiant/worldbuilding/bestiary/";

export type MonsterNoteState =
  | { kind: "non-monster" }
  | { kind: "unresolvable"; why: string }
  | { kind: "monster"; data: StatMonsterData; file: TFile; yaml: Record<string, unknown> };

export interface LoadedMonster {
  /** The note's vault path (also the owner of its fidelity records). */
  note: string;
  name: string;
  actor: CombatActor;
  /** The CR as written, e.g. "1/2". */
  cr: string;
  speed: number;
  /** Habitat link names, e.g. ["Forest", "Hills"]. */
  habitat: string[];
  /** The type line as plain text, e.g. "Medium Humanoid" (links reduced to their text). */
  monsterType: string;
  fidelity: FidelityRecord[];
  /** The features resolved to prose (for the role guess). */
  features: Array<{ name: string; type?: string; text: string }>;
  /** The speed line as written ("30 ft., fly 60 ft."). */
  speedText: string;
  /** The role written in the statblock (`role:`), when it has one. */
  role?: MonsterRole;
  /** The subrole written in the statblock (`subrole:`), when it has one. */
  subrole?: Subrole;
  /** The template note applied to it ("Mage with Void-Blessed"), when one was. */
  template?: string;
  /** CR + role/subrole/archetype baseline action & spellcasting guidance. */
  guidance?: StatblockActionGuidance;
  /** Resolved vault spell metadata keyed by normalized spell name, when the monster has Spellcasting. */
  resolvedSpells?: ReadonlyMap<string, SpellGuidanceMeta>;
}

/** Every markdown note under the bestiary, in the vault's order. */
export function bestiaryPaths(ctx: Ctx): string[] {
  return ctx.vault
    .getMarkdownFiles()
    .map((f) => f.path)
    .filter((p) => p.startsWith(BESTIARY_PREFIX));
}

/** The fence body's YAML, without any prose after a `---` line. */
function yamlOf(body: string): string {
  const lines = body.split("\n");
  const sep = lines.findIndex((l) => l.trim() === "---");
  return sep >= 0 ? lines.slice(0, sep).join("\n") : body;
}

function leadingInt(text: string | undefined): number | null {
  const m = text?.match(/^\s*(\d+)/);
  return m ? parseInt(m[1], 10) : null;
}

function findFile(ctx: Ctx, ref: string): TFile | null {
  try {
    const file = ctx.note(ref);
    // A bare name ("Zombie") may find a template note first: a creature of the bestiary of that name wins.
    if (!ref.includes("/") && file.path.startsWith(`${BESTIARY_PREFIX}templates/`)) {
      const named = bestiaryNoteNamed(ctx, ref);
      if (named && named !== file.path) return ctx.note(named);
    }
    return file;
  } catch {
    // A spoken name or an alias: "Goblin" for `Goblin, A`, "warden robot" for `Robot Warden`.
    const named = bestiaryNoteNamed(ctx, ref);
    if (!named) return null;
    try {
      return ctx.note(named);
    } catch {
      return null;
    }
  }
}

/** Classifies a note without throwing: a monster, a note with no monster fence, or one the sim cannot read. */
export function readMonsterNote(ctx: Ctx, path: string): MonsterNoteState {
  const file = findFile(ctx, path);
  if (!file) return { kind: "unresolvable", why: `no note "${path}"` };
  let text: string;
  try {
    text = ctx.vault.readSync(file);
  } catch (e) {
    return { kind: "unresolvable", why: `cannot read "${file.path}": ${(e as Error).message}` };
  }
  const fences = fencesOf(text, "stat.monster");
  if (fences.length === 0) {
    // "Goblin" may find the lineage note first: a name, not a path, is also looked up in the bestiary.
    const named = !path.includes("/") ? bestiaryNoteNamed(ctx, path) : undefined;
    if (named && named !== file.path) return readMonsterNote(ctx, named);
    return { kind: "non-monster" };
  }
  let yaml: unknown;
  try {
    yaml = parseYaml(yamlOf(fences[0]));
  } catch (e) {
    return { kind: "unresolvable", why: `the stat.monster fence is not valid YAML: ${(e as Error).message}` };
  }
  if (!yaml || typeof yaml !== "object" || Array.isArray(yaml)) {
    return { kind: "unresolvable", why: "the stat.monster fence is not a mapping" };
  }
  const raw = yaml as Record<string, unknown>;
  const data = mapMonster(raw);
  const missing: string[] = [];
  if (leadingInt(data.stats.ac) === null) missing.push("ac");
  if (leadingInt(data.stats.hp) === null) missing.push("hp");
  if (!data.cr) missing.push("cr");
  if (missing.length) return { kind: "unresolvable", why: `the stat.monster fence lacks ${missing.join(", ")}` };
  return { kind: "monster", data, file, yaml: raw };
}

/**
 * Enumerates all distinct authored variants (themes × explicit ranks) of a monster note so
 * bestiary sweeps (`suggest`, `roles`, `build`) see every merged creature at its own CR and theme.
 */
export function bestiaryVariantSpecs(
  state: Extract<MonsterNoteState, { kind: "monster" }>,
  ctx?: Ctx
): Array<{ spec: string; data: StatMonsterData; isDefaultMain: boolean }> {
  const variants = monsterVariantsOfYaml(state.yaml, state.file.basename);
  if (variants.length <= 1 && (!variants[0] || variants[0].isDefaultMain)) {
    return [{ spec: state.file.path, data: state.data, isDefaultMain: true }];
  }
  const defaultMainName = (state.data.name || state.file.basename).trim().toLowerCase();
  return variants.map((v) => {
    if (v.isDefaultMain) {
      return { spec: state.file.path, data: state.data, isDefaultMain: true };
    }
    const data = mapMonster({
      ...state.yaml,
      ...(v.theme ? { _theme: v.theme } : {}),
      _cr: v.cr,
    });
    if (
      ctx &&
      v.name.trim().toLowerCase() !== defaultMainName &&
      (ctx.vault.resolveLink(v.name)?.path === state.file.path || bestiaryNoteNamed(ctx, v.name) === state.file.path)
    ) {
      return { spec: v.name, data, isDefaultMain: false };
    }
    const themeMainCr = v.theme
      ? state.data.themes?.find((t) => t.key === v.theme)?.cr
      : (state.data.mainCr ?? state.data.cr);
    const modParts: string[] = [];
    if (v.theme) modParts.push(`theme=${v.theme}`);
    if (v.cr !== themeMainCr) modParts.push(`cr=${v.cr}`);
    const spec = modParts.length > 0 ? `${state.file.path}@${modParts.join(",")}` : state.file.path;
    return { spec, data, isDefaultMain: false };
  });
}

/** A CR as a number: "1/2" is 0.5. */
export function crNumber(cr: string): number {
  const frac = cr.match(/^\s*(\d+)\s*\/\s*(\d+)\s*$/);
  if (frac) return parseInt(frac[2], 10) === 0 ? 0 : parseInt(frac[1], 10) / parseInt(frac[2], 10);
  const n = parseFloat(cr);
  return Number.isFinite(n) ? n : 0;
}

/** `[[Forest]], [[Hills|the hills]]` -> ["Forest", "Hills"]. */
export function linkNames(text: string | undefined): string[] {
  if (!text) return [];
  return [...text.matchAll(/\[\[([^\]|#]+)(?:#[^\]|]*)?(?:\|[^\]]*)?\]\]/g)].map((m) => m[1].trim());
}

/** A type line with `[[Beast]]` / `[[Beast|beasts]]` reduced to the link text. */
export function plainType(type: string): string {
  return type
    .replace(/\[\[([^\]|]*)(?:\|([^\]]*))?\]\]/g, (_, target: string, label?: string) => label ?? target)
    .trim();
}

/** The habitat line a monster inherits from its `stat.category` note when it writes none. */
export function categoryHabitat(ctx: Ctx, category: string | undefined, from: string): string | undefined {
  const target = linkNames(category)[0];
  if (!target) return undefined;
  const file = ctx.vault.resolveLink(target, from);
  if (!file) return undefined;
  const body = fencesOf(ctx.vault.readSync(file), "stat.category")[0];
  if (body === undefined) return undefined;
  try {
    const yaml = parseYaml(yamlOf(body));
    return yaml && typeof yaml === "object" ? mapCategory(yaml as Record<string, unknown>).habitat : undefined;
  } catch {
    return undefined;
  }
}

function abilitiesOf(data: StatMonsterData): Record<AbilityKey, AbilityStat> {
  const out = {} as Record<AbilityKey, AbilityStat>;
  for (const key of ABILITY_KEYS) {
    const modifier = data.abilities[key] ?? 0;
    out[key] = { modifier, saveModifier: modifier };
  }
  return out;
}

interface Classified {
  name: string;
  action?: ModelledAction;
  multiattack?: ReturnType<typeof classifyMonsterFeature>["multiattack"];
  legendary?: ReturnType<typeof classifyMonsterFeature>["legendary"];
  reaction?: ReturnType<typeof classifyMonsterFeature>["reaction"];
  legendaryResistance?: number;
  bonus?: ModelledAction;
  bonusMoves?: BonusMove[];
  otherReaction?: ParsedReaction;
  charge?: ParsedCharge;
  magicResistance?: boolean;
  skip?: SkipReason;
}

function actionsAndFidelity(
  features: ResolvedStatFeature[],
  refs: string[],
  owner: string
): {
  actions: ModelledAction[];
  fidelity: FidelityRecord[];
  legendary: Array<{ action: ModelledAction; cost: number }>;
  reaction?: CombatActor["reaction"];
  legendaryResistance?: number;
  bonusActions: ModelledAction[];
  bonusMoves: BonusMove[];
  reactions: Reaction[];
  charges: Charge[];
  magicResistance: boolean;
} {
  // Pass 1: classify every feature; the attacks are collected by name for the Multiattack. A body with
  // several definitions of its own (a warlord's "Stalwart" is Multiattack + two attacks) is split first.
  const classified: Classified[] = features.flatMap((f, i) => {
    const name = f.name?.trim() || refs[i];
    const type = f.type?.trim().toLowerCase();
    const parts =
      type === "action" || type === "trait"
        ? (splitAttackBodies(name, f.text) ?? [{ name, type: f.type, text: f.text }])
        : [{ name, type: f.type, text: f.text }];
    return parts.map((p) => ({
      name: p.name,
      ...classifyMonsterFeature({ name: p.name, type: p.type, text: p.text }),
    }));
  });
  const attacks = new Map<string, WeaponAttackAction>();
  for (const c of classified) {
    if (c.action?.kind === "weapon" && !attacks.has(c.action.name)) attacks.set(c.action.name, c.action);
  }

  // Pass 2: bind each Multiattack to those attacks, and keep it all in feature-ref order.
  const actions: ModelledAction[] = [];
  const fidelity: FidelityRecord[] = [];
  const legendary: Array<{ action: ModelledAction; cost: number }> = [];
  const attackNamed = (ref: string) => {
    const want = ref.toLowerCase();
    return [...attacks.values()].find(
      (a) =>
        a.name
          .replace(/\s*\(.*\)\s*$/, "")
          .trim()
          .toLowerCase() === want
    );
  };
  let reaction: CombatActor["reaction"];
  let legendaryResistance: number | undefined;
  const bonusActions: ModelledAction[] = [];
  const bonusMoves: BonusMove[] = [];
  const reactions: Reaction[] = [];
  const charges: Charge[] = [];
  let magicResistance = false;
  /** Its best weapon attack: the one a counterattack makes when its words name none of them. */
  const bestAttack = () => {
    let best: WeaponAttackAction | undefined;
    for (const a of attacks.values()) if (!best || averageOf(a.damage.expr) > averageOf(best.damage.expr)) best = a;
    return best;
  };
  for (const c of classified) {
    if (c.magicResistance) {
      magicResistance = true;
      fidelity.push({ name: c.name, owner, status: "modelled" });
      continue;
    }
    // A charge (a Pounce): played when its attack is one of the monster's, its bonus attack too if it names one.
    if (c.charge) {
      const { bonusRef, ...charge } = c.charge;
      const bonus = bonusRef ? attackNamed(bonusRef) : undefined;
      if (attackNamed(charge.attack)) {
        charges.push(bonus ? { ...charge, bonus } : charge);
        fidelity.push({ name: c.name, owner, status: "modelled" });
      } else fidelity.push({ name: c.name, owner, status: "skipped", reason: "unsupported-feature" });
      continue;
    }
    // A reaction besides an AC one: a counterattack bound to its own attack, damage back, and the like.
    if (c.otherReaction) {
      const { attackRef, ...reaction } = c.otherReaction;
      const attack =
        reaction.kind === "counter" ? ((attackRef ? attackNamed(attackRef) : undefined) ?? bestAttack()) : undefined;
      if (reaction.kind !== "counter" || attack) {
        reactions.push(attack ? { ...reaction, attack } : reaction);
        fidelity.push({ name: c.name, owner, status: "modelled" });
      } else fidelity.push({ name: c.name, owner, status: "skipped", reason: "unsupported-feature" });
      continue;
    }
    // A bonus action: the moves it gives (Nimble Escape), or an attack or save of its own.
    if (c.bonusMoves) {
      for (const m of c.bonusMoves) if (!bonusMoves.includes(m)) bonusMoves.push(m);
      fidelity.push({ name: c.name, owner, status: "modelled" });
      continue;
    }
    if (c.bonus) {
      bonusActions.push(c.bonus);
      fidelity.push({ name: c.name, owner, status: "modelled" });
      continue;
    }
    if (c.reaction && !reaction) {
      reaction = { name: c.name, ac: c.reaction.ac, untilTurn: c.reaction.untilTurn, circle: 0 };
      fidelity.push({ name: c.name, owner, status: "modelled" });
      continue;
    }
    if (c.legendaryResistance) {
      legendaryResistance = c.legendaryResistance;
      fidelity.push({ name: c.name, owner, status: "modelled" });
      continue;
    }
    if (c.legendary) {
      const use = c.legendary.action ?? (c.legendary.attackRef ? attackNamed(c.legendary.attackRef) : undefined);
      if (use) {
        legendary.push({ action: { ...use, name: c.name } as ModelledAction, cost: c.legendary.cost });
        fidelity.push({ name: c.name, owner, status: "modelled" });
      } else fidelity.push({ name: c.name, owner, status: "skipped", reason: "unsupported-feature" });
      continue;
    }
    let action = c.action;
    let skip = c.skip;
    if (c.multiattack) {
      const bound = bindMultiattack(c.multiattack, attacks, c.name);
      if ("skip" in bound) skip = bound.skip;
      else action = bound;
    }
    if (action) {
      actions.push(action);
      fidelity.push({ name: c.name, owner, status: "modelled" });
    } else {
      fidelity.push({ name: c.name, owner, status: "skipped", reason: skip ?? "unsupported-feature" });
    }
  }
  if (!actions.some(isDamaging)) {
    fidelity.push({ name: owner, owner, status: "skipped", reason: "no-damaging-action" });
  }
  return {
    actions,
    fidelity,
    legendary,
    reaction,
    legendaryResistance,
    bonusActions,
    bonusMoves,
    reactions,
    charges,
    magicResistance,
  };
}

/** "30 ft., fly 60 ft. (hover)": the walking and flying speeds, in feet. */
export function speedsOf(text: string): { walk: number; fly?: number } {
  const walk = parseInt(text.match(/^\s*(\d+)/)?.[1] ?? "30", 10);
  const fly = text.match(/\bfly(?:ing)? (\d+)/i)?.[1];
  return { walk, ...(fly ? { fly: parseInt(fly, 10) } : {}) };
}

/** The lair actions of a monster's category note (`category: "[[Red Dragons]]"`), or none. */
function lairOf(ctx: Ctx, category: unknown): ModelledAction[] {
  const name = linkNames(typeof category === "string" ? category : undefined)[0];
  if (!name) return [];
  const file = ctx.vault.resolveLink(name);
  if (!file) return [];
  return parseLairActions(ctx.vault.readSync(file));
}

/** Legendary actions a round: the usual three. */
const LEGENDARY_POINTS = 3;

const SPELLS_FOLDER = `${BESTIARY_PREFIX.split("/")[0]}/worldbuilding/spells/`;

const spellIndexes = new WeakMap<Ctx, Map<string, string>>();
const spellKey = (name: string) =>
  name
    .toLowerCase()
    .replace(/[\u2019']/g, "'")
    .replace(/\s*[ᴷᴰº]+$/g, "")
    .trim();

const SPELL_ALIASES: Record<string, string> = {
  light: "lux",
  "hold person": "hold",
  "hold monster": "greater hold",
  "charm person": "charm",
  "lesser restoration": "restoration",
  "locate creature": "locate",
  "locate object": "locate",
  "dominate person": "dominate",
  "dominate monster": "greater dominate",
  "tasha's hideous laughter": "hideous laughter",
  "otiluke's resilient sphere": "resilient sphere",
  "evard's black tentacles": "black tentacles",
  "blindness/deafness": "blindness deafness",
  "antipathy/sympathy": "antipathy sympathy",
};

/** The spell note of a name as a monster's list writes it ("hold person" is `Hold`, "light" is `Lux`), or undefined. */
function spellNoteNamed(ctx: Ctx, name: string): string | undefined {
  let index = spellIndexes.get(ctx);
  if (!index) {
    index = new Map();
    for (const f of ctx.vault.getMarkdownFiles()) {
      if (f.path.startsWith(SPELLS_FOLDER) && !index.has(spellKey(f.basename))) index.set(spellKey(f.basename), f.path);
    }
    spellIndexes.set(ctx, index);
  }
  const k = spellKey(name);
  return index.get(k) ?? (SPELL_ALIASES[k] ? index.get(SPELL_ALIASES[k]) : undefined);
}

/**
 * A monster's spells as actions: each list's spells read from their notes (the `roll:` or the prose) with the
 * numbers that give its stated DC (casting modifier = DC - 8 - PB of its CR), at will or a number of times a
 * day (as `limit.perDay`, the engine's), cast at circle 0 since a monster has no slots.
 */
function monsterSpells(
  ctx: Ctx,
  casting: MonsterSpellcasting,
  abilities: CombatActor["abilities"],
  cr: number,
  owner: string
): {
  actions: ModelledAction[];
  fidelity: FidelityRecord[];
  reaction?: CombatActor["reaction"];
  resolvedSpells: Map<string, SpellGuidanceMeta>;
} {
  const pb = pbOfCr(cr);
  const castingModifier =
    casting.dc !== undefined ? casting.dc - 8 - pb : casting.ability ? abilities[casting.ability].modifier : 0;
  const numbers: SpellNumbers = { proficiencyBonus: pb, castingModifier, characterLevel: Math.max(1, Math.round(cr)) };
  const actions: ModelledAction[] = [];
  const fidelity: FidelityRecord[] = [];
  const resolvedSpells = new Map<string, SpellGuidanceMeta>();
  let reaction: CombatActor["reaction"];
  for (const list of casting.lists) {
    for (const spell of list.spells) {
      const note = spellNoteNamed(ctx, spell);
      if (!note) {
        fidelity.push({ name: spell, owner, status: "skipped", reason: "monster-spellcasting" });
        continue;
      }
      let input: SpellOptionInput;
      try {
        input = readSpell(ctx, note, 0, owner, "Spellcasting");
      } catch {
        fidelity.push({ name: spell, owner, status: "skipped", reason: "monster-spellcasting" });
        continue;
      }
      const meta: SpellGuidanceMeta = {
        name: input.name,
        circle: input.circle ?? 0,
        ...(input.summary ? { summary: input.summary } : input.text ? { summary: input.text.slice(0, 240) } : {}),
        ...(input.casting ? { castingTime: input.casting } : {}),
        ...(input.duration && /concentration/i.test(input.duration) ? { concentration: true } : {}),
      };
      const asReaction = reactionOfSpell(input);
      if (asReaction) {
        meta.isBuff = true;
        meta.buffTarget = "self";
        resolvedSpells.set(spellKey(spell), meta);
        resolvedSpells.set(spellKey(input.name), meta);
        reaction ??= { ...asReaction, circle: 0 };
        fidelity.push({ name: input.name, owner, status: "modelled" });
        continue;
      }
      const result = resolveSpellOption(input, numbers, owner);
      fidelity.push(result.fidelity);
      if (result.action) {
        if (result.action.kind === "save") {
          meta.singleDamage = averageOf(result.action.damage.expr);
          meta.isArea = result.action.area;
          meta.smallArea = result.action.area && (result.action.targets ?? 3) <= 2;
          meta.halfOnSave = result.action.onSuccess === "half";
          if (result.action.inflicts) {
            meta.inflictsCondition = result.action.inflicts.condition;
            meta.hardLock = ["stunned", "paralyzed", "incapacitated"].includes(result.action.inflicts.condition);
          }
        } else if (result.action.kind === "spell-attack" || result.action.kind === "weapon") {
          meta.singleDamage = averageOf(result.action.damage.expr);
          if (result.action.inflicts) meta.inflictsCondition = result.action.inflicts.condition;
        } else if (result.action.kind === "heal") {
          meta.healAvg = averageOf(result.action.expr);
        } else if (result.action.kind === "buff") {
          meta.isBuff = true;
          meta.buffTarget = result.action.on;
        }
      }
      resolvedSpells.set(spellKey(spell), meta);
      resolvedSpells.set(spellKey(input.name), meta);
      if (!result.action) continue;
      const action = { ...result.action, circle: 0 } as ModelledAction;
      if (list.perDay !== undefined && (action.kind === "save" || action.kind === "weapon" || action.kind === "heal")) {
        actions.push({ ...action, limit: { perDay: list.perDay } });
      } else if (list.perDay !== undefined && action.kind === "spell-attack") {
        // A limited spell attack is played as a weapon swing with the same numbers and a daily limit.
        actions.push({
          kind: "weapon",
          name: action.name,
          hitBonus: action.hitBonus,
          damage: action.damage,
          limit: { perDay: list.perDay },
          ...(action.inflicts ? { inflicts: action.inflicts } : {}),
        });
      } else actions.push(action);
    }
  }
  return { actions, fidelity, ...(reaction ? { reaction } : {}), resolvedSpells };
}

/** A bestiary note as a combatant. Throws naming the note (or the note and feature ref) it cannot load. */
/** "Mage with Void-Blessed" / "Owlbear at CR 6" / "Mage@theme=Frost,cr=3": optional template, theme, and CR override. */
function splitTemplateAndCr(ref: string): { note: string; template?: string; crSpec?: string; themeSpec?: string } {
  let rest = ref.trim();
  let crSpec: string | undefined;
  let themeSpec: string | undefined;
  let template: string | undefined;

  const extractMods = (s: string): string => {
    const atMods = s.match(/^(.+?)\s*@((?:(?:cr|theme)=[^,\s]+,?)+)$/i);
    if (atMods) {
      for (const part of atMods[2].split(",")) {
        const kv = part.trim().match(/^(cr|theme)=(.+)$/i);
        if (!kv) continue;
        if (kv[1].toLowerCase() === "cr") crSpec = kv[2].trim();
        else themeSpec = kv[2].trim();
      }
      return atMods[1].trim();
    }
    const atWords = s.match(/^(.+?)\s+at\s+CR\s+([+-]?\d+(?:\/\d+)?)$/i);
    if (atWords) {
      crSpec = atWords[2].trim();
      return atWords[1].trim();
    }
    return s;
  };

  rest = extractMods(rest);
  const m = rest.match(/^(.+?)\s+with\s+(?:the\s+)?(.+?)(?:\s+template)?$/i);
  if (m) {
    template = m[2].trim();
    rest = extractMods(m[1].trim());
  }
  return {
    note: rest,
    ...(template ? { template } : {}),
    ...(crSpec ? { crSpec } : {}),
    ...(themeSpec ? { themeSpec } : {}),
  };
}

/** A creature and a template as the one reference the simulator loads: "Mage with Void-Blessed". */
export function withTemplate(note: string, template: string | undefined): string {
  return template ? `${note} with ${template}` : note;
}

export async function loadMonster(ctx: Ctx, ref: string): Promise<LoadedMonster> {
  const { note: baseRef, template, crSpec: explicitCrSpec, themeSpec } = splitTemplateAndCr(ref);
  const file = findFile(ctx, baseRef);
  if (!file) throw new Error(`No monster note "${baseRef}"`);
  // A name ("Goblin") reads through readMonsterNote, which looks past a note of the same name that is no monster.
  const state = readMonsterNote(ctx, baseRef.includes("/") ? file.path : baseRef);
  if (state.kind === "non-monster") throw new Error(`"${baseRef}" is not a monster note (no stat.monster block)`);
  if (state.kind === "unresolvable") throw new Error(`"${baseRef}" cannot be read as a monster: ${state.why}`);

  // Resolve merged theme/rank alias hints ("Frost Mage", "Bandit Captain", "Archmage")
  const aliasHint = !baseRef.includes("/") ? baseRef : undefined;
  const matched = matchMonsterCallOverride(state.data, {
    targetHint: aliasHint,
    params: {
      ...(themeSpec ? { theme: themeSpec } : {}),
    },
  });
  const defaultThemeKey = state.data.themes?.[0]?.key;
  const effectiveTheme = matched.theme && matched.theme !== defaultThemeKey ? matched.theme : undefined;
  let workingYaml: Record<string, unknown> = effectiveTheme ? { ...state.yaml, _theme: effectiveTheme } : state.yaml;

  const themeMapped = mapMonster(workingYaml);
  const themeMainCr = themeMapped.mainCr ?? themeMapped.cr;
  const effectiveCrSpec = explicitCrSpec ?? matched.cr;
  const isNamedRankMatch =
    explicitCrSpec !== undefined && !/^[+-]\d+$/.test(explicitCrSpec)
      ? Boolean(themeMapped.ranks?.some((r) => Math.abs(r.crNum - (parseCrNumeric(explicitCrSpec) ?? -999)) < 1e-6))
      : Boolean(matched.cr);

  let scaledTag: string | undefined;
  let variantKeySuffix: string | undefined;
  if (
    effectiveCrSpec !== undefined &&
    (/^[+-]\d+$/.test(effectiveCrSpec) ||
      Math.abs((parseCrNumeric(effectiveCrSpec) ?? -1) - (parseCrNumeric(themeMainCr) ?? -2)) > 1e-6)
  ) {
    const { parseCrOrSteps, scaleNoteInVault } = await import("./scale");
    const scaled = await scaleNoteInVault(ctx, state.file.path, workingYaml, {
      ...parseCrOrSteps(effectiveCrSpec),
      upscaleMode: "stats-only",
    });
    workingYaml = scaled.data;
    if (isNamedRankMatch) {
      const parts = [effectiveTheme ? `theme=${effectiveTheme}` : "", `cr=${scaled.changes.toCr}`].filter(Boolean);
      variantKeySuffix = `@${parts.join(",")}`;
    } else {
      scaledTag = `CR ${scaled.changes.toCr}`;
    }
  } else if (effectiveTheme) {
    variantKeySuffix = `@theme=${effectiveTheme}`;
  }

  if (!template) {
    const loaded = await monsterOf(ctx, state.file, workingYaml);
    if (!scaledTag && !variantKeySuffix) return loaded;
    const defaultMainName = (state.data.name || state.file.basename).trim().toLowerCase();
    const canUseVariantAlias =
      !scaledTag &&
      loaded.name.trim().toLowerCase() !== defaultMainName &&
      (ctx.vault.resolveLink(loaded.name)?.path === state.file.path ||
        bestiaryNoteNamed(ctx, loaded.name) === state.file.path);
    const key = scaledTag
      ? `${state.file.path}${effectiveTheme ? `@theme=${effectiveTheme}` : ""} at ${scaledTag}`
      : canUseVariantAlias
        ? loaded.name
        : `${state.file.path}${variantKeySuffix}`;
    const displayName = scaledTag ? `${loaded.name} (${scaledTag})` : loaded.name;
    return {
      ...loaded,
      note: key,
      name: displayName,
      actor: { ...loaded.actor, key, name: displayName },
      fidelity: loaded.fidelity.map((f) => ({ ...f, owner: key })),
    };
  }

  // A template: the base creature's features worked into it, as `rpg sim homebrew --template` does.
  // Loaded when asked for: templates.ts reads this module's constants as it loads.
  const { templateNamed, TEMPLATES_FOLDER } = await import("./templates");
  const t = templateNamed(ctx, template);
  if (!t) throw new Error(`No template "${template}" in ${TEMPLATES_FOLDER} (\`rpg statblock templates\` lists them)`);
  const base = await monsterOf(ctx, state.file, workingYaml);
  const applied = applyTemplateBlock({ ...workingYaml }, t.block, {
    baseName: base.name,
    baseFeatures: base.features,
    cr: crNumber(base.cr),
  });
  const monster = await monsterOf(ctx, state.file, applied.data, { templated: true });
  const keyBase = scaledTag
    ? `${state.file.path}${effectiveTheme ? `@theme=${effectiveTheme}` : ""} at ${scaledTag}`
    : `${state.file.path}${variantKeySuffix ?? ""}`;
  const key = withTemplate(keyBase, t.name);
  const suffix = scaledTag ? `${scaledTag}, ${t.name}` : t.name;
  return {
    ...monster,
    note: key,
    name: `${base.name} (${suffix})`,
    actor: { ...monster.actor, key, name: `${base.name} (${suffix})` },
    fidelity: monster.fidelity.map((f) => ({ ...f, owner: key })),
    template: t.name,
  };
}

/** The simulator's creature from a statblock's YAML (a note's own, or one a template changed). */
async function monsterOf(
  ctx: Ctx,
  file: TFile,
  yaml: Record<string, unknown>,
  options: { templated?: boolean } = {}
): Promise<LoadedMonster> {
  const data = mapMonster(yaml);
  const labels = data.features.map((f) => (isStatFeatureRef(f) ? f.ref : (f.name ?? "")));
  // resolveStatFeatures reads the global `app`, which the last boot() set: point it at this vault.
  (globalThis as Record<string, unknown>).app = ctx.app;
  const resolved = await resolveStatFeatures(data.features, file.path, {
    ...yaml,
    name: (data.name || file.basename).toLowerCase(),
    type: data.type,
    cr: data.cr,
    abilities: data.abilities,
    stats: data.stats,
  });
  if (resolved.length !== labels.length) {
    throw new Error(`Monster "${file.path}": its feature refs could not be resolved (no app to resolve them with)`);
  }
  // A template's feature the vault's features note lacks is left out (and reported), not a broken creature.
  const missing: string[] = [];
  const missingIdx = new Set<number>();
  resolved.forEach((feature, i) => {
    const input = data.features[i];
    if (isStatFeatureRef(input) && !feature.text.trim() && !feature.type) {
      if (options.templated && /Monster Template Traits/.test(input.ref)) {
        missing.push(input.ref);
        missingIdx.add(i);
      } else
        throw new Error(`Monster "${file.path}": feature ref "${input.ref}" did not resolve (note or block not found)`);
    }
  });
  if (missingIdx.size) {
    for (let i = resolved.length - 1; i >= 0; i--) {
      if (missingIdx.has(i)) {
        resolved.splice(i, 1);
        labels.splice(i, 1);
      }
    }
  }

  const {
    actions,
    fidelity,
    legendary,
    reaction,
    legendaryResistance,
    bonusActions,
    bonusMoves,
    reactions,
    charges,
    magicResistance,
  } = actionsAndFidelity(resolved, labels, file.path);
  for (const ref of missing) {
    fidelity.push({
      name: ref.split("#").pop() ?? ref,
      owner: file.path,
      status: "skipped",
      reason: "unsupported-feature",
    });
  }
  let spellReaction: CombatActor["reaction"];
  const resolvedSpells = new Map<string, SpellGuidanceMeta>();
  // Spellcasting: each spell of its lists read from the vault's spell notes, at its uses a day.
  const crNum = crNumber(data.cr ?? "0");
  for (const f of resolved) {
    const spellcasting = classifyMonsterFeature({
      name: f.name?.trim() ?? "",
      type: f.type,
      text: f.text,
    }).spellcasting;
    if (!spellcasting) continue;
    const cast = monsterSpells(ctx, spellcasting, abilitiesOf(data), crNum, file.path);
    actions.push(...cast.actions);
    for (const [k, v] of cast.resolvedSpells) resolvedSpells.set(k, v);
    spellReaction ??= cast.reaction;
    // The Spellcasting feature's own skip is replaced by a record per spell.
    const at = fidelity.findIndex((r) => r.reason === "monster-spellcasting");
    if (at >= 0) fidelity.splice(at, 1);
    fidelity.push(...cast.fidelity);
    const none = fidelity.findIndex((r) => r.reason === "no-damaging-action");
    if (none >= 0 && actions.some(isDamaging)) fidelity.splice(none, 1);
  }
  const abilities = abilitiesOf(data);
  const cr = data.cr ?? "0";
  const name = data.name || file.basename;
  const actor: CombatActor = {
    key: file.path,
    name,
    side: "monsters",
    level: 0,
    proficiencyBonus: 2,
    armorClass: leadingInt(data.stats.ac) ?? 10,
    maxHp: leadingInt(data.stats.hp) ?? 1,
    initiativeModifier: abilities.dex.modifier,
    abilities,
    slots: [],
    actions,
  };
  // Resistances and the like: the lines' types and conditions, and the text of the traits they name.
  const stats = data.stats as Record<string, unknown>;
  const defences = defencesOf(
    { resistant: stats.resistant, immune: stats.immune, vulnerable: stats.vulnerable },
    (trait) => resolved.find((f) => f.name?.trim().toLowerCase() === trait.trim().toLowerCase())?.text
  );
  if (!noDefences(defences)) actor.defences = defences;
  // Legendary actions: 3 points a round, the usual number (the notes do not write another).
  if (legendary.length) actor.legendary = { points: LEGENDARY_POINTS, actions: legendary };
  if (reaction ?? spellReaction) actor.reaction = reaction ?? spellReaction;
  if (legendaryResistance) actor.legendaryResistance = legendaryResistance;
  // Where it moves and how it hides: its speeds, Flyby, its passive Stealth and Perception.
  const speeds = speedsOf(String(data.stats.speed ?? ""));
  actor.speed = speeds.walk;
  if (speeds.fly) actor.fly = speeds.fly;
  if (resolved.some((f) => /^fly-?by$/i.test(f.name?.trim() ?? ""))) actor.flyby = true;
  if (bonusActions.length) actor.bonusActions = bonusActions;
  if (bonusMoves.length) actor.bonusMoves = bonusMoves;
  if (reactions.length) actor.reactions = reactions;
  if (charges.length) actor.charges = charges;
  if (magicResistance) actor.magicResistance = true;
  const passive = (key: string) => {
    const n = parseInt(String((data.stats as Record<string, unknown>)[key] ?? ""), 10);
    return Number.isFinite(n) ? n : undefined;
  };
  const stealth = passive("pas_stealth");
  if (stealth !== undefined) actor.stealth = stealth - 10;
  const perception = passive("pas_perception");
  if (perception !== undefined) actor.passivePerception = perception;
  // Its lair's actions, from its category note's "Lair Actions" (used when the fight is in its lair): a
  // legendary creature's only, as a wyrmling of the family keeps no lair.
  const lair = legendary.length ? lairOf(ctx, data.category) : [];
  if (lair.length) {
    actor.lair = lair;
    for (const a of lair) fidelity.push({ name: `Lair: ${a.name}`, owner: file.path, status: "modelled" });
  }
  const plainFeatures = resolved.map((f, i) => ({ name: f.name?.trim() || labels[i], type: f.type, text: f.text }));
  const monsterType = plainType(data.type);
  const parsedRole = parseRole(yaml.role);
  const parsedSubrole = parseSubrole(yaml.subrole);
  const guidance = evaluateActionGuidance({
    name,
    type: monsterType,
    cr,
    role: parsedRole,
    subrole: parsedSubrole,
    stats: data.stats,
    abilities: data.abilities,
    features: plainFeatures,
    modelledActions: actions,
    legendaryActions: actor.legendary?.actions,
    legendaryPoints: actor.legendary?.points,
    resolvedSpells: resolvedSpells.size > 0 ? resolvedSpells : undefined,
  });
  if (guidance.actorBaseline) actor.baseline = guidance.actorBaseline;

  return {
    note: file.path,
    name,
    actor,
    cr,
    speed: leadingInt(data.stats.speed) ?? 0,
    habitat: linkNames(data.habitat ?? categoryHabitat(ctx, data.category, file.path)),
    monsterType,
    fidelity,
    features: plainFeatures,
    speedText: data.stats.speed ?? "",
    ...(parsedRole ? { role: parsedRole } : {}),
    ...(parsedSubrole ? { subrole: parsedSubrole } : {}),
    guidance,
    ...(resolvedSpells.size > 0 ? { resolvedSpells } : {}),
  };
}
