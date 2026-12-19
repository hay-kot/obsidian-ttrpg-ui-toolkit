/**
 * CR + Subtype / Niche Archetype Action Roleplay Baseline & Pacing Guidance.
 *
 * Translates Tales of the Valiant CR 0–30 statistics, Monster Vault roles/subroles,
 * and the 8 empirical Niche Archetypes into concrete turn-by-turn GM roleplay
 * guidance and simulator pacing budgets:
 *
 * 1. Computes the statblock's CR-faithful 3-round baseline window (`floorDpr`,
 *    `targetDpr`, `ceilingDpr`, `singleRoundCap`), accounting for defensive CR
 *    asymmetry (`glass-caster` / `mobile-skirmisher` vs `stacked-defender`) and
 *    role/subrole support/control shares (`command-summoner`, `controller`).
 * 2. Evaluates every action, Multiattack branch, `Spellcasting` replacement
 *    combo, individual spell (`blast`, `control`, `support`, `defense`, `utility`,
 *    `save-or-die`), bonus action, and legendary point allocation.
 * 3. Filters out actions that surpass the baseline (marking them `paced` with
 *    target/frequency caps or `flagged` when they exceed the CR budget or spell
 *    circle cap); when *every* viable combat action surpasses the baseline
 *    (`impossibleToStayUnderBaseline`), picks the lowest-overshoot option and
 *    flags the offending action(s) as a cause for statblock/encounter adjustment.
 * 4. From the non-surpassing combat options (excluding non-combat utility spells),
 *    constructs a 3-round roleplay rotation (`Round 1 -> Round 2 -> Round 3`)
 *    plus legendary point guidance that brings the statblock cleanly onto its
 *    CR + subtype baseline.
 *
 * Pure: no Obsidian and no I/O.
 */

import { splitAttackBodies, useLimitOf } from "./monster-actions";
import {
  crRowAtStep,
  evaluateMonsterBalance,
  extractClauseDamage,
  tovCrRow,
  type BalanceInput,
  type MonsterBalance,
  type NicheArchetype,
} from "./monster-balance";
import { crStep, SUBROLE_MEANING, type MonsterRole, type Subrole } from "./monster-role";
import { maxSpellCircleForCr } from "./monster-scale";
import { averageOf } from "./rng";
import type { ActorBaseline, ModelledAction } from "./types";

export type SpellTacticalRole = "blast" | "control" | "support" | "defense" | "utility" | "save-or-die";

export type ActionPacingStatus = "within-baseline" | "paced" | "surpasses-baseline" | "non-combat";

export type GuidanceStatus = "on-baseline" | "paced-to-baseline" | "impossible-over" | "below-baseline" | "non-cr";

/** Optional spell metadata resolved from a vault spell note (`cli/` or sheet loader). */
export interface SpellGuidanceMeta {
  name: string;
  circle: number;
  /** Single-target / base average damage when a target fails its save or is hit. */
  singleDamage?: number;
  isArea?: boolean;
  smallArea?: boolean;
  halfOnSave?: boolean;
  healAvg?: number;
  inflictsCondition?: string;
  hardLock?: boolean;
  isBuff?: boolean;
  buffTarget?: "allies" | "enemies" | "self";
  concentration?: boolean;
  castingTime?: string;
  summary?: string;
}

export interface EvaluatedActionOption {
  name: string;
  category: "multiattack" | "attack" | "special" | "spell-combo" | "spell" | "bonus" | "legendary";
  status: ActionPacingStatus;
  frequency: string;
  /** Raw HP damage dealt on the turn at standard ToV target assumptions. */
  rawDpr: number;
  /** Effective CR-budget contribution (raw damage + tactical control/support/defense credit). */
  effectiveDpr: number;
  /** Single-target expected damage for AoEs (used to compute max targets that fit baseline). */
  perTargetDpr?: number;
  /** Maximum targets an AoE should catch to stay within the statblock's baseline budget. */
  maxBaselineTargets?: number;
  spellRole?: SpellTacticalRole;
  spellCircle?: number;
  guidance: string;
}

export interface FlaggedBaselineAction {
  name: string;
  cause:
    | "impossible-floor"
    | "over-baseline-routine"
    | "over-baseline-burst"
    | "over-circle-spell"
    | "save-or-die"
    | "multiattack-spell-spike"
    | "unpaced-legendary";
  dpr: number;
  baselineCeiling: number;
  reason: string;
  adjustment: string;
}

export interface SpellcastingGuidance {
  dc: number | null;
  maxAllowedCircle: number;
  replacesMultiattackSwing: boolean;
  preCombatSetup: string[];
  combatRotationSpells: Array<{
    name: string;
    frequency: string;
    circle: number;
    role: SpellTacticalRole;
    rawDpr: number;
    effectiveDpr: number;
    maxTargets?: number;
    status: ActionPacingStatus;
    note: string;
  }>;
  nonCombatSpells: string[];
  guardrails: string[];
}

export interface LegendaryGuidance {
  pointsPerRound: number;
  unpacedMaxDpr: number;
  recommendedDpr: number;
  plan: string;
}

export interface StatblockActionGuidance {
  status: GuidanceStatus;
  impossibleToStayUnderBaseline: boolean;
  belowBaseline: boolean;
  baseline: {
    cr: string;
    role: MonsterRole;
    subrole: Subrole;
    subroleMeaning: string;
    archetype: NicheArchetype;
    archetypeLabel: string;
    tableDprRange: [number, number];
    floorDpr: number;
    targetDpr: number;
    ceilingDpr: number;
    singleRoundCap: number;
  };
  rotation: {
    rounds: [string, string, string];
    rawDpr3Round: number;
    effectiveDpr3Round: number;
    unpacedDpr3Round: number;
    summaryLine: string;
  };
  options: EvaluatedActionOption[];
  flaggedActions: FlaggedBaselineAction[];
  spellcasting?: SpellcastingGuidance;
  legendary?: LegendaryGuidance;
  /** Simulator runtime budget derived from this guidance. */
  actorBaseline?: ActorBaseline;
}

export interface ActionGuidanceInput extends BalanceInput {
  /** Pre-computed MonsterBalance when the caller already ran `evaluateMonsterBalance`. */
  balance?: MonsterBalance;
  /** Resolved vault spell metadata keyed by lowercased spell name (optional). */
  resolvedSpells?: ReadonlyMap<string, SpellGuidanceMeta> | Record<string, SpellGuidanceMeta>;
}

interface BuiltinSpellSpec {
  circle: number;
  role: SpellTacticalRole;
  singleDmg?: number;
  area?: "small" | "large";
  half?: boolean;
  preCombat?: boolean;
  hardLock?: boolean;
  multiLock?: boolean;
  note?: string;
}

/** Built-in reference catalog for common ToV & 5e monster spells when vault notes aren't pre-loaded. */
const BUILTIN_SPELLS: Record<string, BuiltinSpellSpec> = {
  // Cantrips
  "acid splash": { circle: 0, role: "blast", singleDmg: 7, area: "small" },
  "chill touch": { circle: 0, role: "blast", singleDmg: 9 },
  "dancing lights": { circle: 0, role: "utility" },
  druidcraft: { circle: 0, role: "utility" },
  "eldritch blast": { circle: 0, role: "blast", singleDmg: 11 },
  "fire bolt": { circle: 0, role: "blast", singleDmg: 11 },
  guidance: { circle: 0, role: "utility" },
  light: { circle: 0, role: "utility" },
  lux: { circle: 0, role: "utility" },
  "mage hand": { circle: 0, role: "utility" },
  mending: { circle: 0, role: "utility" },
  message: { circle: 0, role: "utility" },
  "minor illusion": { circle: 0, role: "utility" },
  "poison spray": { circle: 0, role: "blast", singleDmg: 13 },
  prestidigitation: { circle: 0, role: "utility" },
  "produce flame": { circle: 0, role: "blast", singleDmg: 9 },
  "ray of frost": { circle: 0, role: "blast", singleDmg: 9 },
  resistance: { circle: 0, role: "support" },
  "sacred flame": { circle: 0, role: "blast", singleDmg: 9 },
  "shocking grasp": { circle: 0, role: "blast", singleDmg: 9 },
  "spare the dying": { circle: 0, role: "support" },
  thaumaturgy: { circle: 0, role: "utility" },
  "vicious mockery": { circle: 0, role: "control", singleDmg: 5 },

  // 1st-circle
  alarm: { circle: 1, role: "utility" },
  bane: { circle: 1, role: "control", note: "-1d4 to enemy attacks & saves" },
  bless: { circle: 1, role: "support", note: "+1d4 to 3 allies' attacks & saves" },
  "burning hands": { circle: 1, role: "blast", singleDmg: 10.5, area: "small", half: true },
  charm: { circle: 1, role: "control" },
  "charm person": { circle: 1, role: "control" },
  command: { circle: 1, role: "control", note: "denies 1 target's action" },
  "comprehend languages": { circle: 1, role: "utility" },
  "cure wounds": { circle: 1, role: "support", note: "restores ally HP" },
  "detect evil and good": { circle: 1, role: "utility" },
  "detect magic": { circle: 1, role: "utility" },
  "detect poison and disease": { circle: 1, role: "utility" },
  "disguise self": { circle: 1, role: "utility" },
  entangle: { circle: 1, role: "control", note: "restrains foes in 20-ft square" },
  "expeditious retreat": { circle: 1, role: "defense" },
  "faerie fire": { circle: 1, role: "control", note: "grants advantage against foes in 20-ft cube" },
  "false life": { circle: 1, role: "defense", preCombat: true },
  "feather fall": { circle: 1, role: "defense" },
  "fog cloud": { circle: 1, role: "control", note: "heavily obscures 20-ft sphere" },
  grease: { circle: 1, role: "control" },
  "guiding bolt": { circle: 1, role: "blast", singleDmg: 14, note: "grants next attack advantage" },
  "healing word": { circle: 1, role: "support", note: "bonus-action heal" },
  "hellish rebuke": { circle: 1, role: "defense" },
  heroism: { circle: 1, role: "support" },
  "hideous laughter": { circle: 1, role: "control", hardLock: true },
  identify: { circle: 1, role: "utility" },
  "inflict wounds": { circle: 1, role: "blast", singleDmg: 16.5 },
  jump: { circle: 1, role: "defense" },
  longstrider: { circle: 1, role: "defense", preCombat: true },
  "mage armor": { circle: 1, role: "defense", preCombat: true, note: "pre-combat AC ward (13 + DEX)" },
  "magic missile": { circle: 1, role: "blast", singleDmg: 10.5 },
  "protection from evil and good": { circle: 1, role: "support" },
  sanctuary: { circle: 1, role: "defense", note: "wards target against direct attacks" },
  shield: { circle: 1, role: "defense", note: "reaction +5 AC" },
  "shield of faith": { circle: 1, role: "support", note: "bonus-action +2 AC ward" },
  "silent image": { circle: 1, role: "utility" },
  sleep: { circle: 1, role: "control", hardLock: true },
  "speak with animals": { circle: 1, role: "utility" },
  "tasha's hideous laughter": { circle: 1, role: "control", hardLock: true },
  thunderwave: { circle: 1, role: "blast", singleDmg: 9, area: "small", half: true, note: "pushes 10 ft." },

  // 2nd-circle
  aid: { circle: 2, role: "support", preCombat: true },
  "alter self": { circle: 2, role: "utility" },
  "arcane lock": { circle: 2, role: "utility" },
  augury: { circle: 2, role: "utility" },
  barkskin: { circle: 2, role: "defense", preCombat: true, note: "pre-combat AC floor (16)" },
  "blindness/deafness": { circle: 2, role: "control" },
  "blindness deafness": { circle: 2, role: "control" },
  blur: { circle: 2, role: "defense", note: "imposes disadvantage on attacks against caster" },
  "calm emotions": { circle: 2, role: "utility" },
  darkness: { circle: 2, role: "control", note: "15-ft sphere heavy obscurement" },
  darkvision: { circle: 2, role: "utility" },
  "detect thoughts": { circle: 2, role: "utility" },
  "enhance ability": { circle: 2, role: "utility" },
  "enlarge/reduce": { circle: 2, role: "support" },
  "find traps": { circle: 2, role: "utility" },
  "flame blade": { circle: 2, role: "blast", singleDmg: 10.5 },
  "flaming sphere": { circle: 2, role: "blast", singleDmg: 7, area: "small", half: true },
  "gentle repose": { circle: 2, role: "utility" },
  "gust of wind": { circle: 2, role: "control" },
  "heat metal": { circle: 2, role: "blast", singleDmg: 9, note: "disadvantage if holding/wearing metal" },
  hold: { circle: 2, role: "control", hardLock: true, note: "paralyzes 1 target (WIS save)" },
  "hold person": { circle: 2, role: "control", hardLock: true, note: "paralyzes 1 humanoid (WIS save)" },
  invisibility: { circle: 2, role: "defense", note: "reposition or ambush setup" },
  knock: { circle: 2, role: "utility" },
  "lesser restoration": { circle: 2, role: "utility", note: "situational condition cleanse" },
  levitate: { circle: 2, role: "control" },
  locate: { circle: 2, role: "utility" },
  "locate object": { circle: 2, role: "utility" },
  "mirror image": { circle: 2, role: "defense", note: "non-concentration duplicate ward" },
  "misty step": { circle: 2, role: "defense", note: "bonus-action 30-ft teleport" },
  moonbeam: { circle: 2, role: "blast", singleDmg: 11, area: "small", half: true },
  "pass without trace": { circle: 2, role: "utility" },
  "prayer of healing": { circle: 2, role: "utility" },
  "ray of enfeeblement": { circle: 2, role: "control", note: "halves STR weapon damage" },
  restoration: { circle: 2, role: "utility", note: "situational condition cleanse" },
  "scorching ray": { circle: 2, role: "blast", singleDmg: 21 },
  "see invisibility": { circle: 2, role: "utility" },
  shatter: { circle: 2, role: "blast", singleDmg: 13.5, area: "small", half: true },
  silence: { circle: 2, role: "control", note: "shuts down verbal casting in 20-ft sphere" },
  "spider climb": { circle: 2, role: "defense" },
  "spike growth": {
    circle: 2,
    role: "control",
    singleDmg: 10,
    area: "large",
    note: "20-ft difficult terrain + movement damage",
  },
  "spiritual weapon": { circle: 2, role: "support", singleDmg: 7.5 },
  suggestion: { circle: 2, role: "control", hardLock: true },
  web: { circle: 2, role: "control", note: "20-ft cube difficult terrain + restrain" },
  "zone of truth": { circle: 2, role: "utility" },

  // 3rd-circle
  "animate dead": { circle: 3, role: "utility" },
  "beacon of hope": { circle: 3, role: "support" },
  "bestow curse": { circle: 3, role: "control" },
  blink: { circle: 3, role: "defense" },
  "call lightning": { circle: 3, role: "blast", singleDmg: 16.5, area: "small", half: true },
  clairvoyance: { circle: 3, role: "utility" },
  counterspell: { circle: 3, role: "defense", note: "reaction spell interrupt" },
  "create food and water": { circle: 3, role: "utility" },
  daylight: { circle: 3, role: "utility" },
  "dispel magic": { circle: 3, role: "utility", note: "situational buff/hazard removal" },
  fear: { circle: 3, role: "control", note: "30-ft cone frightened + drop/flee" },
  fireball: { circle: 3, role: "blast", singleDmg: 28, area: "large", half: true },
  fly: { circle: 3, role: "defense", note: "60-ft flying speed" },
  "gaseous form": { circle: 3, role: "defense" },
  "glyph of warding": { circle: 3, role: "utility" },
  haste: { circle: 3, role: "support", note: "+2 AC, 2x speed, extra weapon attack" },
  "hypnotic pattern": { circle: 3, role: "control", hardLock: true, multiLock: true, note: "30-ft cube incapacitate" },
  "lightning bolt": { circle: 3, role: "blast", singleDmg: 28, area: "small", half: true },
  "magic circle": { circle: 3, role: "utility" },
  "major image": { circle: 3, role: "utility" },
  "mass healing word": { circle: 3, role: "support", note: "bonus-action party heal" },
  "meld into stone": { circle: 3, role: "utility" },
  nondetection: { circle: 3, role: "utility" },
  "plant growth": { circle: 3, role: "control" },
  "protection from energy": { circle: 3, role: "defense" },
  "remove curse": { circle: 3, role: "utility" },
  revivify: { circle: 3, role: "support" },
  sending: { circle: 3, role: "utility" },
  "sleet storm": { circle: 3, role: "control", note: "40-ft cylinder heavy obscurement + prone" },
  slow: { circle: 3, role: "control", note: "up to 6 foes: -2 AC, 1 attack, no reactions" },
  "speak with dead": { circle: 3, role: "utility" },
  "speak with plants": { circle: 3, role: "utility" },
  "spirit guardians": { circle: 3, role: "blast", singleDmg: 13.5, area: "large", half: true },
  "stinking cloud": { circle: 3, role: "control", hardLock: true },
  tongues: { circle: 3, role: "utility" },
  "vampiric touch": { circle: 3, role: "blast", singleDmg: 10.5, note: "heals half damage dealt" },
  "water breathing": { circle: 3, role: "utility" },
  "water walk": { circle: 3, role: "utility" },

  // 4th-circle
  "arcane eye": { circle: 4, role: "utility" },
  banishment: { circle: 4, role: "control", hardLock: true, note: "incapacitates & removes 1 target (CHA save)" },
  "black tentacles": { circle: 4, role: "control", singleDmg: 10.5, area: "large" },
  blight: { circle: 4, role: "blast", singleDmg: 36, half: true },
  compulsion: { circle: 4, role: "control" },
  confusion: { circle: 4, role: "control", hardLock: true, multiLock: true },
  "control water": { circle: 4, role: "utility" },
  "death ward": { circle: 4, role: "support", preCombat: true },
  "dimension door": { circle: 4, role: "defense", note: "500-ft tactical reposition/escape" },
  divination: { circle: 4, role: "utility" },
  dominate: { circle: 4, role: "control", hardLock: true },
  "dominate beast": { circle: 4, role: "control", hardLock: true },
  "elemental shield": { circle: 4, role: "defense" },
  "evard's black tentacles": { circle: 4, role: "control", singleDmg: 10.5, area: "large" },
  "fire shield": { circle: 4, role: "defense", preCombat: true },
  "freedom of movement": { circle: 4, role: "defense", preCombat: true },
  "greater invisibility": { circle: 4, role: "defense", note: "unseen attacker advantage & disadvantage to be hit" },
  "hallucinatory terrain": { circle: 4, role: "utility" },
  "ice storm": { circle: 4, role: "blast", singleDmg: 23, area: "large", half: true },
  "locate creature": { circle: 4, role: "utility" },
  "phantasmal killer": { circle: 4, role: "blast", singleDmg: 22, half: true },
  polymorph: { circle: 4, role: "control", hardLock: true },
  "resilient sphere": { circle: 4, role: "control", hardLock: true },
  "stone shape": { circle: 4, role: "utility" },
  stoneskin: { circle: 4, role: "defense", preCombat: true },
  "wall of fire": { circle: 4, role: "blast", singleDmg: 22.5, area: "large", half: true },

  // 5th-circle
  cloudkill: { circle: 5, role: "blast", singleDmg: 22.5, area: "large", half: true },
  commune: { circle: 5, role: "utility" },
  "commune with nature": { circle: 5, role: "utility" },
  "cone of cold": { circle: 5, role: "blast", singleDmg: 36, area: "large", half: true },
  "conjure elemental": { circle: 5, role: "support" },
  "contact other plane": { circle: 5, role: "utility" },
  contagion: { circle: 5, role: "control", hardLock: true },
  creation: { circle: 5, role: "utility" },
  "destructive wave": {
    circle: 5,
    role: "blast",
    singleDmg: 35,
    area: "large",
    half: true,
    note: "30-ft aura + prone",
  },
  "dispel evil and good": { circle: 5, role: "control" },
  "dominate person": { circle: 5, role: "control", hardLock: true },
  dream: { circle: 5, role: "utility" },
  "flame strike": { circle: 5, role: "blast", singleDmg: 28, area: "large", half: true },
  geas: { circle: 5, role: "utility" },
  "greater hold": { circle: 5, role: "control", hardLock: true, note: "paralyzes creature (WIS save)" },
  "greater restoration": { circle: 5, role: "utility" },
  "hold monster": { circle: 5, role: "control", hardLock: true },
  "insect plague": { circle: 5, role: "blast", singleDmg: 22, area: "large", half: true },
  "legend lore": { circle: 5, role: "utility" },
  "mass cure wounds": { circle: 5, role: "support", note: "heals up to 6 allies" },
  mislead: { circle: 5, role: "defense" },
  "modify memory": { circle: 5, role: "utility" },
  passwall: { circle: 5, role: "utility" },
  "planar binding": { circle: 5, role: "utility" },
  "raise dead": { circle: 5, role: "utility" },
  scrying: { circle: 5, role: "utility" },
  seeming: { circle: 5, role: "utility" },
  telekinesis: { circle: 5, role: "control" },
  "teleportation circle": { circle: 5, role: "utility" },
  "tree stride": { circle: 5, role: "defense" },
  "wall of force": { circle: 5, role: "control", note: "impenetrable barrier splits battlefield" },
  "wall of stone": { circle: 5, role: "control" },

  // 6th-circle
  "blade barrier": { circle: 6, role: "blast", singleDmg: 33, area: "large", half: true },
  "chain lightning": { circle: 6, role: "blast", singleDmg: 45, area: "large", half: true },
  "circle of death": { circle: 6, role: "blast", singleDmg: 28, area: "large", half: true },
  "create undead": { circle: 6, role: "utility" },
  disintegrate: {
    circle: 6,
    role: "save-or-die",
    singleDmg: 75,
    half: false,
    note: "75 force (0 on save), dusts at 0 HP",
  },
  eyebite: { circle: 6, role: "control", hardLock: true },
  "flesh to stone": { circle: 6, role: "control", hardLock: true },
  "globe of invulnerability": { circle: 6, role: "defense", note: "blocks spells <= 5th circle" },
  harm: { circle: 6, role: "blast", singleDmg: 49, half: true },
  heal: { circle: 6, role: "support", note: "restores 70 HP" },
  "heroes' feast": { circle: 6, role: "utility" },
  "mass suggestion": { circle: 6, role: "control", hardLock: true, multiLock: true },
  "move earth": { circle: 6, role: "utility" },
  "otto's irresistible dance": { circle: 6, role: "control", hardLock: true },
  "programmed illusion": { circle: 6, role: "utility" },
  sunbeam: { circle: 6, role: "blast", singleDmg: 27, area: "small", half: true },
  "transport via plants": { circle: 6, role: "utility" },
  "true seeing": { circle: 6, role: "utility" },
  "wall of ice": { circle: 6, role: "blast", singleDmg: 35, area: "large", half: true },
  "wall of thorns": { circle: 6, role: "blast", singleDmg: 24.5, area: "large", half: true },
  "word of recall": { circle: 6, role: "defense" },

  // 7th-circle
  "conjure celestial": { circle: 7, role: "support" },
  "delayed blast fireball": { circle: 7, role: "blast", singleDmg: 42, area: "large", half: true },
  "divine word": { circle: 7, role: "save-or-die", note: "HP-threshold blind/stun/instant death" },
  etherealness: { circle: 7, role: "defense" },
  "finger of death": { circle: 7, role: "blast", singleDmg: 61.5, half: true },
  "fire storm": { circle: 7, role: "blast", singleDmg: 38.5, area: "large", half: true },
  forcecage: { circle: 7, role: "save-or-die", hardLock: true, note: "no-save cage traps non-teleporters" },
  "mirage arcane": { circle: 7, role: "utility" },
  "plane shift": { circle: 7, role: "save-or-die", hardLock: true, note: "banishes target or self-escapes" },
  "prismatic spray": { circle: 7, role: "blast", singleDmg: 35, area: "large", half: true },
  project_image: { circle: 7, role: "utility" },
  regenerate: { circle: 7, role: "support" },
  resurrection: { circle: 7, role: "utility" },
  "reverse gravity": { circle: 7, role: "control", area: "large" },
  symbol: { circle: 7, role: "utility" },
  teleport: { circle: 7, role: "defense", note: "escape / retreat" },

  // 8th-circle
  "antimagic field": { circle: 8, role: "control" },
  "antipathy/sympathy": { circle: 8, role: "utility" },
  clone: { circle: 8, role: "utility" },
  "control weather": { circle: 8, role: "utility" },
  "dominate monster": { circle: 8, role: "control", hardLock: true },
  earthquake: { circle: 8, role: "control", area: "large" },
  feeblemind: { circle: 8, role: "save-or-die", singleDmg: 46, hardLock: true, note: "shatters INT/CHA & casting" },
  "greater dominate": { circle: 8, role: "control", hardLock: true },
  "holy aura": { circle: 8, role: "support" },
  "incendiary cloud": { circle: 8, role: "blast", singleDmg: 45, area: "large", half: true },
  maze: { circle: 8, role: "save-or-die", hardLock: true, note: "no-save banishment (DC 20 INT check)" },
  "mind blank": { circle: 8, role: "defense", preCombat: true },
  "power word petrify": { circle: 8, role: "save-or-die", hardLock: true },
  "power word stun": { circle: 8, role: "save-or-die", hardLock: true, note: "no-save stun if <= 150 HP" },
  sunburst: { circle: 8, role: "blast", singleDmg: 42, area: "large", half: true },

  // 9th-circle
  "astral projection": { circle: 9, role: "utility" },
  foresight: { circle: 9, role: "defense", preCombat: true },
  gate: { circle: 9, role: "utility" },
  imprisonment: { circle: 9, role: "save-or-die", hardLock: true },
  "meteor swarm": {
    circle: 9,
    role: "save-or-die",
    singleDmg: 140,
    area: "large",
    half: true,
    note: "40d6 massive AoE",
  },
  "power word heal": { circle: 9, role: "support" },
  "power word kill": { circle: 9, role: "save-or-die", singleDmg: 100, note: "no-save instant death if <= 100 HP" },
  "prismatic wall": { circle: 9, role: "control" },
  "psychic scream": { circle: 9, role: "save-or-die", singleDmg: 49, area: "large", half: true, hardLock: true },
  shapechange: { circle: 9, role: "defense" },
  "time stop": { circle: 9, role: "defense", note: "1d4+1 setup turns" },
  "true polymorph": { circle: 9, role: "save-or-die", hardLock: true },
  "true resurrection": { circle: 9, role: "utility" },
  weird: { circle: 9, role: "save-or-die", singleDmg: 35, area: "large", half: true, hardLock: true },
  wish: { circle: 9, role: "save-or-die" },
};

const WORD_NUMBERS: Record<string, number> = {
  a: 1,
  an: 1,
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
};

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

function plain(text: string): string {
  return text
    .replace(/!\[\[[^\]]*\]\]/g, " ")
    .replace(/\[\[(?:[^\]|]*\|)?([^\]]*)\]\]/g, "$1")
    .replace(/[*_]+/g, "")
    .replace(/−/g, "-")
    .replace(/\s+/g, " ")
    .trim();
}

function normalizeSpellKey(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[\u2019']/g, "'")
    .replace(/[ᴷᴰº]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function stemAttack(name: string): string {
  return name
    .replace(/\s*\([^)]*\)\s*$/g, "")
    .trim()
    .toLowerCase()
    .replace(/ves$/, "f")
    .replace(/es$/, "e")
    .replace(/s$/, "");
}

function getResolvedSpell(map: ActionGuidanceInput["resolvedSpells"], name: string): SpellGuidanceMeta | undefined {
  if (!map) return undefined;
  const key = normalizeSpellKey(name);
  if (map instanceof Map) return map.get(key) ?? map.get(name.toLowerCase().trim());
  return (
    (map as Record<string, SpellGuidanceMeta>)[key] ??
    (map as Record<string, SpellGuidanceMeta>)[name.toLowerCase().trim()]
  );
}

interface ParsedSpellEntry {
  rawName: string;
  cleanName: string;
  qualifier?: string;
  frequency: string;
  perDay?: number;
}

/** Parses monster Spellcasting prose while preserving parenthetical qualifiers such as `(6th-circle version)` or `(self only)`. */
function parseSpellcastingEntries(text: string): { dc: number | null; entries: ParsedSpellEntry[] } | null {
  const cleaned = text.replace(/!\[\[[^\]]*\]\]/g, " ");
  const dcMatch = cleaned.match(/spell save DC\s*(\d+)/i);
  const dc = dcMatch ? parseInt(dcMatch[1], 10) : null;
  const entries: ParsedSpellEntry[] = [];

  for (const m of cleaned.matchAll(/(At will|(\d+)\s*\/\s*day(?: each)?)\s*:\s*([^\n]+)/gi)) {
    const perDay = m[2] ? parseInt(m[2], 10) : undefined;
    const frequency = perDay ? `${perDay}/day` : "at-will";
    const line = m[3]
      .replace(/\[\[([^\]|]*)(?:\|([^\]]*))?\]\]/g, (_all, target: string, shown?: string) => shown ?? target)
      .replace(/[*_]/g, "");
    // Split on commas outside parentheses
    const tokens: string[] = [];
    let depth = 0;
    let start = 0;
    for (let i = 0; i < line.length; i++) {
      if (line[i] === "(") depth++;
      else if (line[i] === ")" && depth > 0) depth--;
      else if (line[i] === "," && depth === 0) {
        tokens.push(line.slice(start, i));
        start = i + 1;
      }
    }
    tokens.push(line.slice(start));

    for (const raw of tokens) {
      const trimmed = raw.trim();
      if (!trimmed) continue;
      const qualMatch = trimmed.match(/^(.+?)\s*\(([^)]+)\)\s*$/);
      const cleanName = (qualMatch ? qualMatch[1] : trimmed).trim();
      const qualifier = qualMatch ? qualMatch[2].trim() : undefined;
      if (cleanName) {
        entries.push({ rawName: trimmed, cleanName, qualifier, frequency, perDay });
      }
    }
  }

  return entries.length > 0 ? { dc, entries } : null;
}

/** Evaluates a single monster spell's role, circle, raw damage, per-target damage, and tactical CR-equivalent value. */
function evaluateMonsterSpell(
  entry: ParsedSpellEntry,
  dprMid: number,
  ceilingDpr: number,
  singleRoundCap: number,
  maxAllowedCircle: number,
  unarmoredLowAc: boolean,
  resolved?: SpellGuidanceMeta,
  modelled?: ModelledAction
): {
  name: string;
  frequency: string;
  circle: number;
  role: SpellTacticalRole;
  rawDpr: number;
  effectiveDpr: number;
  perTargetDpr?: number;
  maxTargets?: number;
  preCombat: boolean;
  nonActionCast: boolean;
  overCircle: boolean;
  multiLock: boolean;
  status: ActionPacingStatus;
  note: string;
} {
  const key = normalizeSpellKey(entry.cleanName);
  const builtin = BUILTIN_SPELLS[key];

  // Check explicit circle override in qualifier ("6th-circle version", "5th level")
  const qualCircleMatch = entry.qualifier?.match(/\b([1-9])(?:st|nd|rd|th)[- ](?:circle|level)\b/i);
  const explicitCircle = qualCircleMatch ? parseInt(qualCircleMatch[1], 10) : undefined;
  const circle =
    explicitCircle ?? resolved?.circle ?? builtin?.circle ?? (entry.perDay ? Math.min(maxAllowedCircle, 3) : 0);

  const selfOnly = entry.qualifier ? /\bself only\b/i.test(entry.qualifier) : false;
  const upcastMultiLock =
    explicitCircle !== undefined &&
    (key === "hold" ||
      key === "hold person" ||
      key === "greater hold" ||
      key === "hold monster" ||
      key === "banishment") &&
    explicitCircle >= (builtin?.circle ?? 2) + 1;

  // Determine single-target damage & area profile from modelled action, resolved spell, or builtin
  let singleDmg = 0;
  let isArea = false;
  let smallArea = false;
  let halfOnSave = false;

  if (modelled && (modelled.kind === "save" || modelled.kind === "spell-attack" || modelled.kind === "weapon")) {
    singleDmg = averageOf(modelled.damage.expr);
    if (modelled.kind === "save") {
      isArea = modelled.area;
      smallArea = modelled.area && (modelled.targets ?? 3) <= 2;
      halfOnSave = modelled.onSuccess === "half";
    }
  } else if (resolved?.singleDamage !== undefined && resolved.singleDamage > 0) {
    singleDmg = resolved.singleDamage;
    isArea = !!resolved.isArea;
    smallArea = !!resolved.smallArea;
    halfOnSave = !!resolved.halfOnSave;
  } else if (builtin?.singleDmg !== undefined) {
    singleDmg = builtin.singleDmg;
    isArea = builtin.area !== undefined;
    smallArea = builtin.area === "small";
    halfOnSave = !!builtin.half;
  }

  // Classify tactical role
  let role: SpellTacticalRole = builtin?.role ?? "utility";
  if (!builtin && resolved) {
    if (singleDmg > 0) role = "blast";
    else if (resolved.healAvg && resolved.healAvg > 0) role = "support";
    else if (resolved.inflictsCondition) role = "control";
    else if (resolved.isBuff) {
      role = resolved.buffTarget === "self" ? "defense" : resolved.buffTarget === "enemies" ? "control" : "support";
    } else {
      const sum = (resolved.summary ?? "").toLowerCase();
      if (/\b(?:teleport|invisible|armor|ac|fly|flying|ward|resistance|shield)\b/.test(sum)) role = "defense";
      else if (/\b(?:ally|allies|friendly|regain|heal|summon|conjure)\b/.test(sum)) role = "support";
      else if (/\b(?:save|restrain|paralyz|stun|frighten|blind|charm|prone|difficult terrain|wall)\b/.test(sum)) {
        role = "control";
      } else {
        role = "utility";
      }
    }
  } else if (!builtin && modelled) {
    if (modelled.kind === "heal") role = "support";
    else if (modelled.kind === "buff") {
      role = modelled.on === "self" ? "defense" : modelled.on === "enemies" ? "control" : "support";
    } else if (singleDmg > 0) role = "blast";
    else if ("inflicts" in modelled && modelled.inflicts) role = "control";
  }
  if (selfOnly && role === "support") role = "defense";

  const preCombat = Boolean(builtin?.preCombat && (unarmoredLowAc || key !== "mage armor"));
  const castTimeStr = `${resolved?.castingTime ?? ""} ${builtin?.note ?? ""}`.toLowerCase();
  const nonActionCast =
    /\breaction\b/.test(castTimeStr) ||
    /\bbonus[- ]action\b/.test(castTimeStr) ||
    key === "shield" ||
    key === "counterspell" ||
    key === "hellish rebuke" ||
    key === "feather fall" ||
    key === "misty step" ||
    key === "healing word" ||
    key === "mass healing word" ||
    key === "shield of faith" ||
    key === "spiritual weapon" ||
    key === "expeditious retreat";
  const multiLock = Boolean(builtin?.multiLock || upcastMultiLock);
  // Official ToV allows +1 circle on a 1/day signature blast (e.g. Mage CR 6 Cone of Cold C5);
  // +2 circles above cap, or +1 circle on multi-target hard lockdown, is an over-circle outlier.
  const overCircle =
    role !== "utility" &&
    (circle >= maxAllowedCircle + 2 || (circle >= maxAllowedCircle + 1 && (multiLock || role === "save-or-die")));

  // Compute expected per-target damage (fail + save average) and ToV baseline target total
  const perTargetExpected =
    singleDmg > 0 ? (isArea ? round1(singleDmg * (halfOnSave ? 0.75 : 0.65)) : round1(singleDmg)) : 0;
  const baselineAreaMult = isArea ? (smallArea ? (halfOnSave ? 1.5 : 1.3) : halfOnSave ? 2.0 : 1.6) : 1.0;
  const rawDpr = round1(singleDmg * baselineAreaMult);

  let maxTargets: number | undefined;
  if (isArea && perTargetExpected > 0) {
    const capBudget = rawDpr > ceilingDpr ? Math.max(ceilingDpr + 2, perTargetExpected) : singleRoundCap + 0.5;
    maxTargets = Math.max(1, Math.floor(capBudget / perTargetExpected));
  }

  // Tactical CR-equivalent valuation for non-damage / hybrid spells
  const circleRatio =
    maxAllowedCircle > 0 ? Math.min(1.25, Math.max(0.45, (circle + 1) / (maxAllowedCircle + 1))) : 0.75;
  let effectiveDpr = rawDpr;
  if (role === "utility") {
    effectiveDpr = 0;
  } else if (role === "save-or-die") {
    effectiveDpr = Math.max(rawDpr, round1(Math.max(singleDmg, dprMid * 1.65)));
  } else if (role === "control") {
    const lockWeight = multiLock ? 1.35 : builtin?.hardLock || resolved?.hardLock ? 0.95 : 0.82;
    const controlCredit = round1(dprMid * lockWeight * Math.max(0.75, circleRatio));
    effectiveDpr = rawDpr > 0 ? round1(rawDpr + controlCredit * 0.45) : controlCredit;
  } else if (role === "support") {
    const healCredit = resolved?.healAvg ? round1(Math.min(dprMid * 1.05, resolved.healAvg * 0.9)) : 0;
    effectiveDpr = Math.max(healCredit, round1(dprMid * 0.85 * Math.max(0.75, circleRatio)));
  } else if (role === "defense") {
    effectiveDpr = preCombat ? round1(dprMid * 0.5) : round1(dprMid * 0.7);
  }

  let status: ActionPacingStatus = "within-baseline";
  const notes: string[] = [];
  if (builtin?.note) notes.push(builtin.note);

  if (role === "utility") {
    status = "non-combat";
    if (!notes.length) notes.push("narrative / exploration utility — skip in combat action rotation");
  } else if (role === "save-or-die" || overCircle) {
    status = "surpasses-baseline";
    if (overCircle) {
      notes.push(`circle ${circle} exceeds CR spell cap (${maxAllowedCircle})`);
    }
  } else if (rawDpr > singleRoundCap) {
    if (isArea && maxTargets !== undefined && maxTargets >= 1 && perTargetExpected * maxTargets <= singleRoundCap) {
      status = "paced";
      notes.push(
        `aim at <=${maxTargets} target${maxTargets === 1 ? "" : "s"} (~${round1(perTargetExpected * maxTargets)} dmg) and pace with lower-DPR turns`
      );
    } else {
      status = "surpasses-baseline";
      notes.push(`${rawDpr} expected dmg exceeds single-round cap (${round1(singleRoundCap)})`);
    }
  } else if (rawDpr > ceilingDpr || effectiveDpr > ceilingDpr) {
    status = "paced";
    if (isArea && maxTargets !== undefined) {
      notes.push(
        `cast standalone on <=${maxTargets} target${maxTargets === 1 ? "" : "s"} (~${round1(perTargetExpected * maxTargets)} dmg), then step down next round`
      );
    } else {
      notes.push(`burst above ${ceilingDpr}/round ceiling — use once and follow with standard/setup turns`);
    }
  } else if (preCombat) {
    notes.push("cast before combat if anticipating trouble");
  }

  const displayName = entry.qualifier ? `${entry.cleanName} (${entry.qualifier})` : entry.cleanName;

  return {
    name: displayName,
    frequency: entry.frequency,
    circle,
    role,
    rawDpr,
    effectiveDpr,
    ...(perTargetExpected > 0 && isArea ? { perTargetDpr: perTargetExpected } : {}),
    ...(maxTargets !== undefined ? { maxTargets } : {}),
    preCombat,
    nonActionCast,
    overCircle,
    multiLock,
    status,
    note: notes.join("; ") || `${role} spell`,
  };
}

interface MultiattackOption {
  label: string;
  count: number;
  rawDpr: number;
  effectiveDpr: number;
  isLimited: boolean;
  replacesWithSpell: boolean;
  minSwingDmg: number;
}

/** Extracts distinct Multiattack execution options (weapon mixes, Recharge branches, and Spellcasting replacements). */
function extractMultiattackOptions(
  multiName: string,
  multiText: string,
  weaponDamages: Map<string, number>,
  allActionDamages: Map<string, number>,
  limitedActions: ReadonlySet<string>
): { options: MultiattackOption[]; canReplaceWithSpell: boolean } {
  const flat = plain(multiText);
  const canReplaceWithSpell = /\breplace\b[^.]*\bspellcasting\b/i.test(flat);
  const options: MultiattackOption[] = [];

  const findAtk = (raw: string): { name: string; dmg: number } | undefined => {
    const want = stemAttack(raw);
    if (!want) return undefined;
    for (const [k, v] of weaponDamages) {
      if (stemAttack(k) === want || k.toLowerCase().includes(want) || want.includes(stemAttack(k))) {
        return { name: k, dmg: v };
      }
    }
    for (const [k, v] of allActionDamages) {
      if (stemAttack(k) === want) return { name: k, dmg: v };
    }
    return undefined;
  };
  const isLimited = (raw: string): boolean => {
    const want = stemAttack(raw);
    for (const lim of limitedActions) {
      if (stemAttack(lim) === want) return true;
    }
    return false;
  };

  const makesClause = flat.match(/\b(?:can\s+)?makes?\s+([^.]+)/i)?.[1];
  if (!makesClause) return { options, canReplaceWithSpell };

  // Handle "makes N attacks, using A or B in any combination"
  const usingCombo = makesClause.match(
    /^(one|two|three|four|five|six|seven|eight|\d+)\s+(?:melee\s+|ranged\s+)?attacks?,?\s+using\s+(.+?)(?:\s+in\s+any\s+combination)?$/i
  );
  if (usingCombo) {
    const n = WORD_NUMBERS[usingCombo[1].toLowerCase()] ?? parseInt(usingCombo[1], 10);
    const choices = usingCombo[2]
      .split(/\s*,\s*(?:(?:or|and)\s+)?|\s+(?:or|and)\s+/i)
      .map((c) => findAtk(c.trim()))
      .filter((x): x is { name: string; dmg: number } => !!x);
    const seenDmg = new Set<number>();
    for (const ch of choices.sort((a, b) => b.dmg - a.dmg)) {
      const total = round1(n * ch.dmg);
      if (seenDmg.has(total)) continue;
      seenDmg.add(total);
      options.push({
        label: `${multiName} (${n}x ${ch.name})`,
        count: n,
        rawDpr: total,
        effectiveDpr: total,
        isLimited: false,
        replacesWithSpell: false,
        minSwingDmg: ch.dmg,
      });
    }
    return { options, canReplaceWithSpell };
  }

  const normalized = makesClause
    .replace(/^any\s+combination\s+of\s+/i, "")
    .replace(
      /\b(one|two|three|four|five|six|seven|eight|\d+)\s+([A-Za-z\u2019' -]+?)\s+or\s+(?=(?:one|two|three|four|five|six|seven|eight|\d+)\s+[A-Za-z\u2019' -]+?\s+attacks?\b)/gi,
      "$1 $2 attacks or "
    );
  const branches = normalized.split(
    /,?\s+or\s+(?:(?:(?:it|they|he|she|the [\w\u2019' -]+?|[A-Z][\w\u2019'-]*)\s+)?(?:can\s+)?(?:makes?|uses?)\s+|(?=(?:one|two|three|four|five|six|seven|eight|\d+)\s+[A-Za-z\u2019' -]+?\s+attacks?\b))/i
  );

  for (const rawBranch of branches) {
    const branch = rawBranch.replace(
      /\b(one|two|three|four|five|six|\d+)\s+([A-Za-z\u2019' -]+?)\s+and\s+(?=(?:one|two|three|four|five|six|\d+)\s+[A-Za-z\u2019' -]+?\s+attacks?\b)/gi,
      "$1 $2 attack and "
    );
    const clauses = [
      ...branch.matchAll(/\b(one|two|three|four|five|six|seven|eight|\d+)\s+([A-Za-z\u2019' -]+?)\s+attacks?\b/gi),
    ];
    if (clauses.length === 0) continue;

    // When a single clause offers "two Mace or Divine Bolt attacks", emit each pure choice so lower-DPR bolt options remain visible!
    if (clauses.length === 1) {
      const n = WORD_NUMBERS[clauses[0][1].toLowerCase()] ?? parseInt(clauses[0][1], 10);
      const rawNames = clauses[0][2].trim();
      const subAnd = rawNames.match(
        /^([A-Za-z\u2019' -]+?)\s+and\s+(one|two|three|four|five|six|\d+)\s+([A-Za-z\u2019' -]+)$/i
      );
      if (!subAnd && /\bor\b/i.test(rawNames)) {
        const alts = rawNames
          .split(/\s*,\s*(?:or\s+)?|\s+or\s+/i)
          .map((c) => findAtk(c.trim()))
          .filter((x): x is { name: string; dmg: number } => !!x);
        const seen = new Set<string>();
        for (const alt of alts) {
          if (seen.has(alt.name)) continue;
          seen.add(alt.name);
          const total = round1(n * alt.dmg);
          options.push({
            label: `${multiName} (${n}x ${alt.name})`,
            count: n,
            rawDpr: total,
            effectiveDpr: total,
            isLimited: false,
            replacesWithSpell: false,
            minSwingDmg: alt.dmg,
          });
        }
        continue;
      }
    }

    let bCount = 0;
    let bDmg = 0;
    let bMin = Infinity;
    let bLim = false;
    const partsLabel: string[] = [];

    for (const m of clauses) {
      const n = WORD_NUMBERS[m[1].toLowerCase()] ?? parseInt(m[1], 10);
      const rawNames = m[2].trim();
      const sub = rawNames.match(
        /^([A-Za-z\u2019' -]+?)\s+and\s+(one|two|three|four|five|six|\d+)\s+([A-Za-z\u2019' -]+)$/i
      );
      if (sub) {
        const n2 = WORD_NUMBERS[sub[2].toLowerCase()] ?? parseInt(sub[2], 10);
        const a1 = findAtk(sub[1]);
        const a2 = findAtk(sub[3]);
        if (a1) {
          bCount += n;
          bDmg += n * a1.dmg;
          bMin = Math.min(bMin, a1.dmg);
          partsLabel.push(`${n}x ${a1.name}`);
        }
        if (a2) {
          bCount += n2;
          bDmg += n2 * a2.dmg;
          bMin = Math.min(bMin, a2.dmg);
          partsLabel.push(`${n2}x ${a2.name}`);
        }
      } else {
        const alts = rawNames
          .split(/\s*,\s*(?:or\s+)?|\s+or\s+/i)
          .map((c) => findAtk(c.trim()))
          .filter((x): x is { name: string; dmg: number } => !!x)
          .sort((a, b) => b.dmg - a.dmg);
        const pick = alts[0];
        if (pick) {
          bCount += n;
          bDmg += n * pick.dmg;
          bMin = Math.min(bMin, pick.dmg);
          partsLabel.push(`${n}x ${pick.name}`);
        }
      }
    }

    // Check bundled action in this branch ("and use Fire Breath, if available")
    for (const [actName, actDmg] of allActionDamages) {
      if (weaponDamages.has(actName) || actDmg <= 0) continue;
      const escaped = actName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      if (
        new RegExp(`\\band\\s+(?:(?:it|they|he|she)\\s+)?(?:can\\s+)?uses?\\s+(?:its\\s+)?${escaped}\\b`, "i").test(
          branch
        )
      ) {
        bDmg += actDmg;
        partsLabel.push(actName);
        if (isLimited(actName) || /\bif available\b/i.test(branch)) bLim = true;
      }
    }

    if (bCount > 0 && bDmg > 0) {
      options.push({
        label: `${multiName} (${partsLabel.join(" + ")})`,
        count: bCount,
        rawDpr: round1(bDmg),
        effectiveDpr: round1(bDmg),
        isLimited: bLim,
        replacesWithSpell: false,
        minSwingDmg: Number.isFinite(bMin) ? bMin : round1(bDmg / bCount),
      });
    }
  }

  return { options, canReplaceWithSpell };
}

/**
 * Computes the complete CR + Subtype / Niche Archetype Action Roleplay Guidance
 * and simulator baseline pacing profile for a monster statblock.
 */
export function evaluateActionGuidance(input: ActionGuidanceInput): StatblockActionGuidance {
  const balance = input.balance ?? evaluateMonsterBalance(input);
  const crNum = balance.cr.numeric;
  const archetype = balance.archetype ?? {
    id: "standard" as NicheArchetype,
    label: `Standard (${balance.role.role}/${balance.role.subrole})`,
    dprFloor: 0.72,
    hpFloor: 0.78,
    hpCeiling: 1.35,
    dprCeiling: 1.85,
  };

  if (crNum === null) {
    return {
      status: "non-cr",
      impossibleToStayUnderBaseline: false,
      belowBaseline: false,
      baseline: {
        cr: balance.cr.printed,
        role: balance.role.role,
        subrole: balance.role.subrole,
        subroleMeaning: SUBROLE_MEANING[balance.role.subrole],
        archetype: archetype.id,
        archetypeLabel: archetype.label,
        tableDprRange: [0, 0],
        floorDpr: 0,
        targetDpr: 0,
        ceilingDpr: 0,
        singleRoundCap: 0,
      },
      rotation: {
        rounds: ["Formula-scaled summon", "Follow summoner commands", "Follow summoner commands"],
        rawDpr3Round: balance.offense.dpr3Round,
        effectiveDpr3Round: balance.offense.dpr3Round,
        unpacedDpr3Round: balance.offense.dpr3Round,
        summaryLine: "Formula-scaled creature (CR —): scales dynamically with spell circle or summoner PB.",
      },
      options: [],
      flaggedActions: [],
    };
  }

  const row = tovCrRow(crNum);
  const dprMid = (row.dprMin + row.dprMax) / 2;
  const printedStep = crStep(crNum);
  const defCrNum =
    balance.cr.defensive === "1/8"
      ? 0.125
      : balance.cr.defensive === "1/4"
        ? 0.25
        : balance.cr.defensive === "1/2"
          ? 0.5
          : parseFloat(balance.cr.defensive) || 0;
  const defStep = crStep(defCrNum);
  const defDelta = defStep - printedStep;

  // 1. Compute CR + Subtype Baseline Band
  const floorDpr = round1(Math.min(row.dprMin, Math.max(0, dprMid * archetype.dprFloor)));
  const glassOffsetAllowed =
    defDelta < 0 &&
    (archetype.id === "glass-caster" ||
      archetype.id === "mobile-skirmisher" ||
      balance.role.subrole === "artillery" ||
      balance.role.subrole === "ambusher");
  const capRow = glassOffsetAllowed ? crRowAtStep(printedStep + 1) : row;
  const nextRow = crRowAtStep(crStep(capRow.cr) + 1);
  const ceilingDpr =
    crNum < 1 ? round1(capRow.dprMax + 1.5) : round1(Math.max(capRow.dprMax, (capRow.dprMax + nextRow.dprMin) / 2));
  const burstMultiplier =
    archetype.id === "glass-caster" || balance.role.subrole === "artillery" || balance.role.subrole === "solo"
      ? 1.5
      : 1.38;
  const singleRoundCap = round1(Math.max(ceilingDpr * burstMultiplier, ceilingDpr + 5));
  const targetDpr = glassOffsetAllowed ? round1((dprMid + capRow.dprMax) / 2) : round1(dprMid);

  // 2. Expand & inspect features
  const expandedFeatures: Array<{ name: string; type?: string; text: string }> = [];
  for (const raw of input.features) {
    const parts = splitAttackBodies(raw.name, raw.text);
    if (parts) expandedFeatures.push(...parts);
    else expandedFeatures.push(raw);
  }

  const hasEnlargeBonus = expandedFeatures.some(
    (f) => (f.type ?? "").trim().toLowerCase() === "bonus" && /^enlarge\b/i.test(f.name.trim())
  );

  const weaponDamages = new Map<string, number>();
  const rangedWeaponNames = new Set<string>();
  const allActionDamages = new Map<string, number>();
  const limitedActionNames = new Set<string>();
  const options: EvaluatedActionOption[] = [];
  const flaggedActions: FlaggedBaselineAction[] = [];

  // Map modelled actions by lowercase name for quick spell/action matching
  const modelledByName = new Map<string, ModelledAction>();
  for (const ma of input.modelledActions ?? []) {
    modelledByName.set(normalizeSpellKey(ma.name), ma);
  }

  // First pass: collect single attacks, special actions, and Spellcasting blocks
  let spellcastingParsed: { featureName: string; dc: number | null; entries: ParsedSpellEntry[] } | null = null;
  const multiFeatures: Array<{ name: string; text: string }> = [];
  const legendaryRaw: Array<{ name: string; cost: number; text: string; dmg: number; tactical: boolean }> = [];

  for (const f of expandedFeatures) {
    const ftype = (f.type ?? "trait").trim().toLowerCase();
    const fname = f.name.trim();
    const cleanName = fname.replace(/\s*\([^)]*\)\s*$/, "").trim();
    const flat = plain(f.text);

    if (ftype === "legendary") {
      const cost = parseInt(fname.match(/\(Costs (\d+) Actions?\)/i)?.[1] ?? "1", 10);
      const d = extractClauseDamage(flat);
      if (d === 0) {
        const ref = flat.match(/\bmakes (?:an?|one|a single) (.+?) attack\b/i)?.[1];
        if (ref) {
          // Resolved in second pass once weaponDamages is complete
          legendaryRaw.push({ name: fname, cost, text: flat, dmg: -1, tactical: false });
          continue;
        }
      }
      legendaryRaw.push({
        name: fname,
        cost,
        text: flat,
        dmg: d,
        tactical: d === 0,
      });
      continue;
    }

    if (ftype !== "action") continue;

    if (
      /^(?:[\w\u2019' -]+:\s*)?(?:innate\s+)?spellcasting(?:\s*\([^)]*\))?$/i.test(fname) ||
      /\bcasts? one of the following spells\b/i.test(flat)
    ) {
      const parsed = parseSpellcastingEntries(f.text);
      if (parsed) {
        spellcastingParsed = { featureName: cleanName, dc: parsed.dc, entries: parsed.entries };
      }
      continue;
    }

    if (/^(?:[\w\u2019' -]+:\s*)?mul(?:ti|it)attack(?:\s*\([^)]*\))?$/i.test(fname)) {
      multiFeatures.push({ name: cleanName, text: f.text });
      continue;
    }

    if (/\bcombine their actions\b/i.test(flat)) continue;

    const lim = useLimitOf(fname, flat);
    const freq = lim?.recharge
      ? `Recharge ${lim.recharge === 6 ? "6" : `${lim.recharge}–6`}`
      : lim?.perDay
        ? `${lim.perDay}/day`
        : "at-will";
    const isLimited = !!lim;
    const isAtk = /[+-]\d+(?:\s+(?:to\s+)?hit\b|\s*,\s*(?:reach|range)\b)/i.test(flat);
    let rawDmg = extractClauseDamage(flat, { enlarged: hasEnlargeBonus });
    let perTarget: number | undefined;
    let maxTargets: number | undefined;

    if (!isAtk && rawDmg > 0 && /\bDC\s*\d+/i.test(flat)) {
      const isArea =
        /\b(?:each|all|every) creatures?\b|\b\d+-foot[- ](?:cone|line|cube|sphere|radius|emanation|cylinder|square)/i.test(
          flat
        );
      if (isArea) {
        const small = /\bwithin (?:5|10) (?:feet|ft\.?)|(?:10|15)-foot[- ]cone|(?:15|20|30)-foot[- ]line/i.test(flat);
        const half = /\bhalf (?:as much|the) damage\b/i.test(flat);
        perTarget = round1(rawDmg * (half ? 0.75 : 0.65));
        rawDmg = round1(rawDmg * (1 + (half ? 0.5 * (small ? 1 : 2) : 0)));
        maxTargets = Math.max(1, Math.floor((singleRoundCap + 0.5) / Math.max(1, perTarget)));
      }
    }

    if (isAtk && rawDmg > 0) {
      weaponDamages.set(cleanName, rawDmg);
      if (/ranged\s+(?:weapon|spell)\s+attack/i.test(flat) && !/melee\s+or\s+ranged/i.test(flat)) {
        rangedWeaponNames.add(cleanName);
      }
    }
    if (rawDmg > 0) {
      allActionDamages.set(cleanName, rawDmg);
      if (isLimited) limitedActionNames.add(cleanName);
    }

    // Non-damaging control/support action (e.g. Frightful Presence, Charm, Leadership, Makeshift Ally, Reconstitute)
    let effDmg = rawDmg;
    let roleNote = "";
    if (rawDmg === 0) {
      if (
        /\b(?:charmed|frightened|paralyzed|stunned|incapacitated|restrained|blinded|prone)\b/i.test(flat) &&
        /\bDC\s*\d+/i.test(flat)
      ) {
        effDmg = round1(dprMid * 0.85);
        roleNote = "control / condition action";
      } else if (
        /\b(?:friendly|allies|ally|creates? .* construct|summons?|regains? .* (?:HP|hit points))\b/i.test(flat)
      ) {
        effDmg = round1(dprMid * 0.8);
        roleNote = "support / heal / summon action";
      } else if (/\b(?:invisible|invisibility|teleport|change shape|disengage)\b/i.test(flat)) {
        effDmg = round1(dprMid * 0.6);
        roleNote = "defensive / mobility setup";
      } else {
        continue;
      }
    }

    let status: ActionPacingStatus = "within-baseline";
    let guidance = roleNote || (isLimited ? `${freq} burst (${rawDmg} dmg)` : `repeatable attack (${rawDmg} dmg)`);
    if (rawDmg > singleRoundCap) {
      if (perTarget && maxTargets && perTarget * maxTargets <= singleRoundCap) {
        status = "paced";
        guidance = `aim at <=${maxTargets} target${maxTargets === 1 ? "" : "s"} (~${round1(perTarget * maxTargets)} dmg) and step down next round`;
      } else {
        status = "surpasses-baseline";
        guidance = `exceeds CR ${row.crText} single-round cap (${singleRoundCap}); hold back or downscale`;
      }
    } else if (rawDmg > ceilingDpr) {
      if (isLimited) {
        status = "paced";
        guidance = `use once (${rawDmg} dmg), then pair with <=${round1(Math.max(0, (3 * ceilingDpr - rawDmg) / 2))}/round turns`;
      } else {
        status = "surpasses-baseline";
        guidance = `repeatable ${rawDmg} dmg exceeds CR ${row.crText} ceiling (${ceilingDpr})`;
      }
    }

    options.push({
      name: cleanName,
      category: isAtk ? "attack" : "special",
      status,
      frequency: freq,
      rawDpr: round1(rawDmg),
      effectiveDpr: round1(effDmg),
      ...(perTarget ? { perTargetDpr: perTarget } : {}),
      ...(maxTargets ? { maxBaselineTargets: maxTargets } : {}),
      guidance,
    });
  }

  // Resolve deferred weapon references in legendary actions
  for (const lr of legendaryRaw) {
    if (lr.dmg < 0) {
      let bestRefDmg = 0;
      const ref = lr.text.match(/\bmakes (?:an?|one|a single) (.+?) attack\b/i)?.[1] ?? "";
      for (const alt of ref.split(/\s+or\s+/i)) {
        const want = stemAttack(alt);
        if (!want) continue;
        for (const [k, v] of weaponDamages) {
          if (stemAttack(k) === want || k.toLowerCase().includes(want)) bestRefDmg = Math.max(bestRefDmg, v);
        }
      }
      lr.dmg = bestRefDmg;
      lr.tactical = bestRefDmg === 0;
    }
  }

  // 3. Evaluate Multiattack options
  let canReplaceSwingWithSpell = false;
  let primaryMultiOption: MultiattackOption | undefined;
  for (const mf of multiFeatures) {
    const res = extractMultiattackOptions(mf.name, mf.text, weaponDamages, allActionDamages, limitedActionNames);
    if (res.canReplaceWithSpell) canReplaceSwingWithSpell = true;
    for (const mo of res.options) {
      if (!mo.isLimited && (!primaryMultiOption || mo.rawDpr > primaryMultiOption.rawDpr)) {
        primaryMultiOption = mo;
      }
      let status: ActionPacingStatus = "within-baseline";
      let guidance = `standard ${mo.count}-attack routine (${mo.rawDpr} dmg)`;
      if (mo.rawDpr > singleRoundCap) {
        status = "surpasses-baseline";
        guidance = `${mo.rawDpr} dmg exceeds CR ${row.crText} cap (${singleRoundCap})`;
      } else if (mo.rawDpr > ceilingDpr) {
        status = mo.isLimited ? "paced" : "paced";
        guidance = mo.isLimited
          ? `burst combo (${mo.rawDpr} dmg) — use once only if later rounds step down below ${round1((3 * ceilingDpr - mo.rawDpr) / 2)} dmg`
          : `${mo.rawDpr} dmg/round exceeds CR ${row.crText} ceiling (${ceilingDpr}) if used all 3 rounds — alternate with a single attack or spell`;
      }
      options.unshift({
        name: mo.label,
        category: "multiattack",
        status,
        frequency: mo.isLimited ? "when available" : "at-will",
        rawDpr: mo.rawDpr,
        effectiveDpr: mo.effectiveDpr,
        guidance,
      });
    }
  }

  // 4. Evaluate Spellcasting & Multiattack+Spellcasting interactions
  let spellcastingGuidance: SpellcastingGuidance | undefined;
  if (spellcastingParsed) {
    const maxCircle = maxSpellCircleForCr(crNum);
    const unarmoredLowAc =
      balance.stats.ac.delta <= -2 && !/\barmor\b/i.test((input.stats.ac ?? "").replace(/mage armor/i, ""));
    const preCombatSetup: string[] = [];
    const combatSpells: SpellcastingGuidance["combatRotationSpells"] = [];
    const nonCombatSpells: string[] = [];
    const guardrails: string[] = [];

    for (const entry of spellcastingParsed.entries) {
      const resolved = getResolvedSpell(input.resolvedSpells, entry.cleanName);
      const modelled = modelledByName.get(normalizeSpellKey(entry.cleanName));
      const ev = evaluateMonsterSpell(
        entry,
        dprMid,
        ceilingDpr,
        singleRoundCap,
        maxCircle,
        unarmoredLowAc,
        resolved,
        modelled
      );

      if (ev.preCombat) {
        preCombatSetup.push(`${ev.name} (${ev.note})`);
        continue;
      }
      if (ev.role === "utility") {
        nonCombatSpells.push(ev.name);
        continue;
      }

      combatSpells.push({
        name: ev.name,
        frequency: ev.frequency,
        circle: ev.circle,
        role: ev.role,
        rawDpr: ev.rawDpr,
        effectiveDpr: ev.effectiveDpr,
        ...(ev.maxTargets !== undefined ? { maxTargets: ev.maxTargets } : {}),
        status: ev.status,
        note: ev.note,
      });

      if (!ev.nonActionCast) {
        options.push({
          name: `Spell: ${ev.name}`,
          category: "spell",
          status: ev.status,
          frequency: ev.frequency,
          rawDpr: ev.rawDpr,
          effectiveDpr: ev.effectiveDpr,
          ...(ev.perTargetDpr !== undefined ? { perTargetDpr: ev.perTargetDpr } : {}),
          ...(ev.maxTargets !== undefined ? { maxBaselineTargets: ev.maxTargets } : {}),
          spellRole: ev.role,
          spellCircle: ev.circle,
          guidance: ev.note,
        });
      }

      if (ev.status === "surpasses-baseline") {
        const cause: FlaggedBaselineAction["cause"] =
          ev.role === "save-or-die" ? "save-or-die" : ev.overCircle ? "over-circle-spell" : "over-baseline-burst";
        flaggedActions.push({
          name: `Spell: ${ev.name}`,
          cause,
          dpr: Math.max(ev.rawDpr, ev.effectiveDpr),
          baselineCeiling: ceilingDpr,
          reason:
            cause === "save-or-die"
              ? `${ev.name} (circle ${ev.circle}) can bypass CR ${row.crText} HP/save curves (${ev.note}).`
              : cause === "over-circle-spell"
                ? `${ev.name} (circle ${ev.circle}) exceeds the GMG CR ${row.crText} spell ceiling (circle ${maxCircle}).`
                : `${ev.name} deals ~${ev.rawDpr} dmg, exceeding CR ${row.crText} single-round cap (${singleRoundCap}).`,
          adjustment:
            cause === "over-circle-spell"
              ? `Cast at <=circle ${maxCircle} (single-target base version) or replace spell on the statblock.`
              : cause === "save-or-die"
                ? "Hold back unless telegraphed for a Deadly climax, or swap for an on-circle control/blast spell."
                : "Restrict target count or replace with a lower-circle blast.",
        });
      }
    }

    // Handle "can replace one attack with a use of Spellcasting"
    if (canReplaceSwingWithSpell && primaryMultiOption && primaryMultiOption.count >= 2) {
      const reducedSwings = primaryMultiOption.count - 1;
      const reducedRaw = round1(Math.max(0, primaryMultiOption.rawDpr - primaryMultiOption.minSwingDmg));
      const actionSpellOptions = options.filter((o) => o.category === "spell");
      const tacticalSpellOpt =
        actionSpellOptions.find(
          (s) => (s.spellRole === "control" || s.spellRole === "support") && s.status !== "surpasses-baseline"
        ) ?? actionSpellOptions.find((s) => s.spellRole === "defense" && s.status !== "surpasses-baseline");
      const blastSpell = combatSpells
        .filter((s) => s.role === "blast" && s.rawDpr > 0)
        .sort((a, b) => b.rawDpr - a.rawDpr)[0];

      if (tacticalSpellOpt) {
        const tSpellName = tacticalSpellOpt.name.replace(/^Spell:\s*/i, "");
        const comboEff = round1(Math.min(ceilingDpr, reducedRaw + tacticalSpellOpt.effectiveDpr * 0.45));
        options.unshift({
          name: `Multiattack (${reducedSwings}x attack + ${tSpellName})`,
          category: "spell-combo",
          status: reducedRaw <= ceilingDpr ? "within-baseline" : "paced",
          frequency: tacticalSpellOpt.frequency,
          rawDpr: reducedRaw,
          effectiveDpr: Math.max(reducedRaw, comboEff),
          guidance: `replaces 1 swing with ${tacticalSpellOpt.spellRole} spell (${reducedRaw} raw dmg + ${tSpellName}) — stays on CR ${row.crText} baseline`,
        });
        guardrails.push(
          `Use Multiattack's Spellcasting replacement for control/defense/buff spells (${tSpellName}) alongside ${reducedSwings} attack${reducedSwings === 1 ? "" : "s"} (${reducedRaw} dmg).`
        );
      }

      if (blastSpell && reducedRaw + blastSpell.rawDpr > ceilingDpr * 1.15) {
        const spike = round1(reducedRaw + blastSpell.rawDpr);
        guardrails.push(
          `Do NOT replace 1 Multiattack swing with ${blastSpell.name} (${reducedRaw} + ${blastSpell.rawDpr} = ${spike} dmg > ${ceilingDpr} ceiling); cast AoE blasts standalone.`
        );
        flaggedActions.push({
          name: `Multiattack + ${blastSpell.name}`,
          cause: "multiattack-spell-spike",
          dpr: spike,
          baselineCeiling: ceilingDpr,
          reason: `Combining ${reducedSwings} attack${reducedSwings === 1 ? "" : "s"} (${reducedRaw}) with ${blastSpell.name} (${blastSpell.rawDpr}) spikes to ${spike} DPR vs CR ${row.crText} ceiling (${ceilingDpr}).`,
          adjustment: `Cast ${blastSpell.name} as a standalone action (on <=${blastSpell.maxTargets ?? 2} targets), reserving Multiattack spell-replacement for non-blast spells.`,
        });
      }
    }

    if (nonCombatSpells.length > 0) {
      guardrails.push(
        `Skip non-combat utility spells (${nonCombatSpells.slice(0, 5).join(", ")}) during combat turns.`
      );
    }

    spellcastingGuidance = {
      dc: spellcastingParsed.dc ?? balance.stats.saveDc.value,
      maxAllowedCircle: maxCircle,
      replacesMultiattackSwing: canReplaceSwingWithSpell,
      preCombatSetup,
      combatRotationSpells: combatSpells,
      nonCombatSpells,
      guardrails,
    };
  }

  // 5. Evaluate Legendary Action Pacing (`3 points/round`)
  const legPoints = input.legendaryPoints ?? 3;
  let legendaryGuidance: LegendaryGuidance | undefined;
  let recommendedLegendaryDpr = 0;
  if (legendaryRaw.length > 0 || balance.offense.legendaryDpr > 0) {
    const unpacedLegDpr = balance.offense.legendaryDpr;
    const damagingLeg = legendaryRaw.filter((l) => l.dmg > 0).sort((a, b) => a.dmg / a.cost - b.dmg / b.cost);
    const tacticalLeg = legendaryRaw.filter((l) => l.tactical);

    // Reference main-turn DPR (best within-baseline repeatable option, else lowest combat attack)
    const repeatableMain = options
      .filter((o) => o.frequency === "at-will" && o.status !== "non-combat" && o.rawDpr > 0)
      .sort((a, b) => Math.abs(a.rawDpr - targetDpr * 0.7) - Math.abs(b.rawDpr - targetDpr * 0.7))[0];
    const baseMainDpr = repeatableMain?.rawDpr ?? 0;
    const legRoom = Math.max(0, ceilingDpr - baseMainDpr - balance.offense.bonusDpr - balance.offense.onHitDpr);

    if (unpacedLegDpr > legRoom + 2 && damagingLeg.length > 0) {
      const unit = damagingLeg[0];
      const maxUses = Math.max(0, Math.min(Math.floor(legPoints / unit.cost), Math.floor((legRoom + 2) / unit.dmg)));
      recommendedLegendaryDpr = round1(maxUses * unit.dmg);
      const tacticalNames = tacticalLeg.map((t) => t.name.replace(/\s*\([^)]*\)\s*$/, "")).slice(0, 2);
      const spendRest = tacticalNames.length
        ? `spend remaining points on ${tacticalNames.join(" / ")}`
        : "hold remaining legendary points for positioning";
      legendaryGuidance = {
        pointsPerRound: legPoints,
        unpacedMaxDpr: unpacedLegDpr,
        recommendedDpr: recommendedLegendaryDpr,
        plan:
          maxUses === 0
            ? `Cap damaging legendary actions at 0/round (${baseMainDpr} turn DPR already fills CR ${row.crText} ceiling ${ceilingDpr}); ${spendRest}.`
            : `Use ${unit.name.replace(/\s*\([^)]*\)\s*$/, "")} at most ${maxUses}x/round (+${recommendedLegendaryDpr} DPR) and ${spendRest}.`,
      };
      if (unpacedLegDpr + baseMainDpr > ceilingDpr * 1.25) {
        flaggedActions.push({
          name: `Legendary: ${unit.name} x${Math.floor(legPoints / unit.cost)}`,
          cause: "unpaced-legendary",
          dpr: round1(baseMainDpr + unpacedLegDpr),
          baselineCeiling: ceilingDpr,
          reason: `Spending all ${legPoints} legendary points on ${unit.name} adds +${unpacedLegDpr} DPR (${round1(baseMainDpr + unpacedLegDpr)} total vs CR ${row.crText} ceiling ${ceilingDpr}).`,
          adjustment: legendaryGuidance.plan,
        });
      }
    } else {
      recommendedLegendaryDpr = unpacedLegDpr;
      legendaryGuidance = {
        pointsPerRound: legPoints,
        unpacedMaxDpr: unpacedLegDpr,
        recommendedDpr: recommendedLegendaryDpr,
        plan: `Spend up to ${legPoints} legendary points/round freely (+${recommendedLegendaryDpr} DPR stays within CR ${row.crText} baseline).`,
      };
    }
  }

  // 6. Two-Step 3-Round Rotation Selection:
  //    Step A: Pick actions that WON'T surpass `ceilingDpr` (unless impossible -> flag lowest-overshoot action!).
  //    Step B: Among safe/paced combat actions, build `[Round 1, Round 2, Round 3]` closest to `targetDpr`.
  const passiveExtra = round1(balance.offense.bonusDpr + balance.offense.onHitDpr + recommendedLegendaryDpr);
  const combatOptions = options.filter((o) => o.status !== "non-combat" && (o.rawDpr > 0 || o.effectiveDpr > 0));
  const repeatableCombat = combatOptions.filter((o) => o.frequency === "at-will");
  const damagingOptions = combatOptions.filter((o) => o.rawDpr > 0);

  if (combatOptions.length === 0) {
    return {
      status: crNum === 0 ? "on-baseline" : "below-baseline",
      impossibleToStayUnderBaseline: false,
      belowBaseline: crNum > 0,
      baseline: {
        cr: row.crText,
        role: balance.role.role,
        subrole: balance.role.subrole,
        subroleMeaning: SUBROLE_MEANING[balance.role.subrole],
        archetype: archetype.id,
        archetypeLabel: archetype.label,
        tableDprRange: [row.dprMin, row.dprMax],
        floorDpr,
        targetDpr,
        ceilingDpr,
        singleRoundCap,
      },
      rotation: {
        rounds: ["Dodge / Flee / Help", "Dodge / Flee / Help", "Dodge / Flee / Help"],
        rawDpr3Round: 0,
        effectiveDpr3Round: 0,
        unpacedDpr3Round: balance.offense.dpr3Round,
        summaryLine:
          crNum === 0 ? "Harmless CR 0 creature (non-combatant)." : `No combat actions resolved for CR ${row.crText}.`,
      },
      options,
      flaggedActions,
      ...(spellcastingGuidance ? { spellcasting: spellcastingGuidance } : {}),
      ...(legendaryGuidance ? { legendary: legendaryGuidance } : {}),
    };
  }

  // Check if EVERY viable damaging combat turn exceeds `ceilingDpr` even over 3 rounds
  const minDamagingTurn =
    damagingOptions.length > 0
      ? damagingOptions.reduce((best, cur) => (cur.rawDpr < best.rawDpr ? cur : best), damagingOptions[0])
      : combatOptions[0];

  const minPossible3Round = round1(
    repeatableCombat.length > 0
      ? Math.min(...repeatableCombat.map((o) => o.rawDpr + passiveExtra))
      : minDamagingTurn.rawDpr + passiveExtra
  );

  // Can a 1/day or 2/day non-damaging control/support action bring a high repeatable attack down into ceiling?
  const nonDamagingTactical = combatOptions.filter(
    (o) => o.rawDpr === 0 && o.effectiveDpr > 0 && o.status !== "surpasses-baseline"
  );
  const minWithOneSupportRound =
    nonDamagingTactical.length > 0 && damagingOptions.length > 0
      ? round1((0 + 2 * minDamagingTurn.rawDpr) / 3 + passiveExtra)
      : minPossible3Round;

  const impossibleToStayUnderBaseline = crNum > 0 && Math.min(minPossible3Round, minWithOneSupportRound) > ceilingDpr;

  if (impossibleToStayUnderBaseline) {
    const culprit = repeatableCombat.sort((a, b) => a.rawDpr - b.rawDpr)[0] ?? minDamagingTurn;
    const lowestDpr = round1(culprit.rawDpr + passiveExtra);
    flaggedActions.unshift({
      name: culprit.name,
      cause: "impossible-floor",
      dpr: lowestDpr,
      baselineCeiling: ceilingDpr,
      reason: `Every combat action on ${input.name} exceeds CR ${row.crText} ${balance.role.role}/${balance.role.subrole} ceiling (${ceilingDpr} DPR); lowest option ${culprit.name} still deals ${lowestDpr} DPR.`,
      adjustment: `Scale ${input.name} or tune ${culprit.name} dice down to ${row.dprMin}–${row.dprMax} DPR, or budget as Effective CR ${balance.cr.effective}.`,
    });

    const rLabel = `${culprit.name} (${culprit.rawDpr} dmg)`;
    return {
      status: "impossible-over",
      impossibleToStayUnderBaseline: true,
      belowBaseline: false,
      baseline: {
        cr: row.crText,
        role: balance.role.role,
        subrole: balance.role.subrole,
        subroleMeaning: SUBROLE_MEANING[balance.role.subrole],
        archetype: archetype.id,
        archetypeLabel: archetype.label,
        tableDprRange: [row.dprMin, row.dprMax],
        floorDpr,
        targetDpr,
        ceilingDpr,
        singleRoundCap,
      },
      rotation: {
        rounds: [rLabel, rLabel, rLabel],
        rawDpr3Round: lowestDpr,
        effectiveDpr3Round: lowestDpr,
        unpacedDpr3Round: balance.offense.dpr3Round,
        summaryLine: `Flagged: minimum combat routine (${culprit.name}, ${lowestDpr} DPR) exceeds CR ${row.crText} baseline (${row.dprMin}–${ceilingDpr}) — adjust statblock or budget as CR ${balance.cr.effective}.`,
      },
      options,
      flaggedActions,
      ...(spellcastingGuidance ? { spellcasting: spellcastingGuidance } : {}),
      ...(legendaryGuidance ? { legendary: legendaryGuidance } : {}),
      actorBaseline: {
        floorDpr,
        targetDpr,
        ceilingDpr,
        singleRoundCap,
        role: balance.role.role,
        ...(legendaryGuidance ? { legendaryDprCap: legendaryGuidance.recommendedDpr } : {}),
      },
    };
  }

  // Flag standalone repeatable routines that exceed ceiling when a safer combat alternative exists
  for (const opt of repeatableCombat) {
    if (opt.rawDpr + passiveExtra > ceilingDpr && opt.category === "multiattack") {
      const hasLower = repeatableCombat.some((o) => o !== opt && o.rawDpr > 0 && o.rawDpr + passiveExtra <= ceilingDpr);
      if (hasLower && opt.rawDpr + passiveExtra > ceilingDpr * 1.25) {
        flaggedActions.push({
          name: opt.name,
          cause: "over-baseline-routine",
          dpr: round1(opt.rawDpr + passiveExtra),
          baselineCeiling: ceilingDpr,
          reason: `${opt.name} deals ${round1(opt.rawDpr + passiveExtra)} DPR every round vs CR ${row.crText} ceiling (${ceilingDpr}).`,
          adjustment: `Pace ${opt.name} to <=1–2 rounds or use single attacks to keep 3-round DPR <= ${ceilingDpr} (or tune Multiattack swings).`,
        });
      }
    }
  }

  // Step B: Search 3-round candidate sequences `(R1, R2, R3)` from non-flagged options that stay `<= ceilingDpr`
  const eligible = combatOptions.filter((o) => o.status !== "surpasses-baseline");
  const pool = eligible.length > 0 ? eligible : [minDamagingTurn];

  // For paced AoE spells/specials whose un-capped rawDpr > ceilingDpr, compute their target-capped rawDpr
  const realizedRaw = (o: EvaluatedActionOption): number => {
    if (o.perTargetDpr && o.maxBaselineTargets) {
      const safeTargets = Math.max(
        1,
        Math.min(o.maxBaselineTargets, Math.floor((singleRoundCap + 0.5) / o.perTargetDpr))
      );
      return round1(Math.min(o.rawDpr, o.perTargetDpr * safeTargets));
    }
    return o.rawDpr;
  };
  const realizedEff = (o: EvaluatedActionOption): number => {
    const r = realizedRaw(o);
    return o.rawDpr > 0 && r < o.rawDpr ? r : o.effectiveDpr;
  };
  const roundLabel = (o: EvaluatedActionOption): string => {
    const r = realizedRaw(o);
    if (o.perTargetDpr && r < o.rawDpr) {
      const nT = Math.max(1, Math.round(r / o.perTargetDpr));
      return `${o.name} (aim <=${nT} target${nT === 1 ? "" : "s"}, ~${r} dmg)`;
    }
    if (o.rawDpr === 0) return `${o.name} (${o.spellRole ?? "tactical"})`;
    return `${o.name} (${r} dmg)`;
  };

  const canUseTimes = (o: EvaluatedActionOption, uses: number): boolean => {
    if (o.frequency === "at-will") return true;
    if (o.frequency.startsWith("Recharge") || o.frequency === "when available") return uses <= 1;
    const perDay = parseInt(o.frequency, 10);
    if (Number.isFinite(perDay)) return uses <= perDay;
    return uses <= 1;
  };

  const rolePrefersTacticalOpener = balance.role.role === "controller" || balance.role.role === "leader";
  const r1Candidates = pool.slice(0, 12);
  const sustainCandidates = pool
    .filter((o) => o.frequency === "at-will" || o.frequency === "3/day" || o.frequency === "2/day")
    .slice(0, 8);
  if (sustainCandidates.length === 0) sustainCandidates.push(...pool.slice(0, 4));

  let bestTuple: [EvaluatedActionOption, EvaluatedActionOption, EvaluatedActionOption] | undefined;
  let bestScore = Infinity;
  let bestRaw3 = 0;
  let bestEff3 = 0;

  for (const r1 of r1Candidates) {
    for (const r2 of sustainCandidates) {
      for (const r3 of sustainCandidates) {
        // Respect use limits across 3 rounds
        const counts = new Map<EvaluatedActionOption, number>();
        counts.set(r1, (counts.get(r1) ?? 0) + 1);
        counts.set(r2, (counts.get(r2) ?? 0) + 1);
        counts.set(r3, (counts.get(r3) ?? 0) + 1);
        let valid = true;
        for (const [opt, n] of counts) {
          if (!canUseTimes(opt, n)) {
            valid = false;
            break;
          }
        }
        if (!valid) continue;

        // Do not spend all 3 rounds on 0-damage actions when damaging combat actions exist
        const rawSum = realizedRaw(r1) + realizedRaw(r2) + realizedRaw(r3);
        if (rawSum === 0 && damagingOptions.length > 0) continue;
        // Avoid >1 pure 0-damage round when repeatable attacks exist (keep fight moving!)
        const zeroDmgRounds = [r1, r2, r3].filter((x) => realizedRaw(x) === 0).length;
        if (zeroDmgRounds >= 2 && repeatableCombat.some((x) => x.rawDpr > 0)) continue;

        const raw3 = round1(rawSum / 3 + passiveExtra);
        const eff3 = round1((realizedEff(r1) + realizedEff(r2) + realizedEff(r3)) / 3 + passiveExtra);

        // Hard filter: do not surpass ceilingDpr!
        if (raw3 > ceilingDpr + 0.05) continue;

        // Distance from targetDpr (using effectiveDpr for controllers/leaders, rawDpr for strikers/soldiers)
        const primaryMetric = rolePrefersTacticalOpener ? eff3 : raw3;
        let score = Math.abs(primaryMetric - targetDpr);

        // Secondary preference: keep raw3 >= floorDpr when possible
        if (raw3 < floorDpr) score += (floorDpr - raw3) * 1.5;

        // Roleplay bonus: controllers & leaders love opening Round 1 with control/support/spell-combo!
        if (
          rolePrefersTacticalOpener &&
          (r1.category === "spell-combo" || r1.spellRole === "control" || r1.spellRole === "support" || r1.rawDpr === 0)
        ) {
          score -= 3.2;
        }
        // Glass casters & strikers like a paced R1 signature or spell-combo when it fits ceiling
        if (
          !rolePrefersTacticalOpener &&
          (r1.category === "spell-combo" || r1.spellRole === "blast" || r1.frequency !== "at-will")
        ) {
          score -= 1.8;
        }
        // Artillery prefers dedicated ranged attacks (e.g. Arcane Bolt / Longbow) over melee backup weapons (Dagger)
        if (balance.role.subrole === "artillery") {
          for (const step of [r1, r2, r3]) {
            for (const rName of rangedWeaponNames) {
              if (step.name.includes(rName)) score -= 0.8;
            }
          }
        }

        if (score < bestScore) {
          bestScore = score;
          bestTuple = [r1, r2, r3];
          bestRaw3 = raw3;
          bestEff3 = eff3;
        }
      }
    }
  }

  if (!bestTuple) {
    const fallback = repeatableCombat.sort((a, b) => a.rawDpr - b.rawDpr)[0] ?? pool[0];
    bestTuple = [fallback, fallback, fallback];
    bestRaw3 = round1(realizedRaw(fallback) + passiveExtra);
    bestEff3 = round1(realizedEff(fallback) + passiveExtra);
  }

  const belowBaseline = crNum >= 0.5 && bestEff3 < floorDpr && bestRaw3 < floorDpr;
  const wasPacedDown = balance.offense.dpr3Round > ceilingDpr && bestRaw3 <= ceilingDpr;
  const status: GuidanceStatus = belowBaseline
    ? "below-baseline"
    : wasPacedDown || flaggedActions.length > 0
      ? "paced-to-baseline"
      : "on-baseline";

  const rounds: [string, string, string] = [
    roundLabel(bestTuple[0]),
    roundLabel(bestTuple[1]),
    roundLabel(bestTuple[2]),
  ];

  const compactRotation =
    rounds[0] === rounds[1] && rounds[1] === rounds[2]
      ? `R1–R3: ${rounds[0]}`
      : rounds[1] === rounds[2]
        ? `R1: ${rounds[0]} -> R2–R3: ${rounds[1]}`
        : `R1: ${rounds[0]} -> R2: ${rounds[1]} -> R3: ${rounds[2]}`;

  const summaryLine = belowBaseline
    ? `Below CR ${row.crText} baseline (${bestRaw3} DPR vs ${floorDpr}–${ceilingDpr}): ${compactRotation}.`
    : wasPacedDown
      ? `Paced from ${balance.offense.dpr3Round} -> ${bestRaw3} DPR to fit CR ${row.crText} (${row.dprMin}–${ceilingDpr}): ${compactRotation}.`
      : `Fits CR ${row.crText} ${balance.role.role}/${balance.role.subrole} baseline (${bestRaw3} DPR${bestEff3 > bestRaw3 ? `, ~${bestEff3} eff` : ""} in ${floorDpr}–${ceilingDpr}): ${compactRotation}.`;

  const flaggedNames = options
    .filter((o) => o.status === "surpasses-baseline")
    .map((o) => normalizeSpellKey(o.name.replace(/^Spell:\s*/i, "")));

  return {
    status,
    impossibleToStayUnderBaseline: false,
    belowBaseline,
    baseline: {
      cr: row.crText,
      role: balance.role.role,
      subrole: balance.role.subrole,
      subroleMeaning: SUBROLE_MEANING[balance.role.subrole],
      archetype: archetype.id,
      archetypeLabel: archetype.label,
      tableDprRange: [row.dprMin, row.dprMax],
      floorDpr,
      targetDpr,
      ceilingDpr,
      singleRoundCap,
    },
    rotation: {
      rounds,
      rawDpr3Round: bestRaw3,
      effectiveDpr3Round: bestEff3,
      unpacedDpr3Round: balance.offense.dpr3Round,
      summaryLine,
    },
    options,
    flaggedActions,
    ...(spellcastingGuidance ? { spellcasting: spellcastingGuidance } : {}),
    ...(legendaryGuidance ? { legendary: legendaryGuidance } : {}),
    actorBaseline: {
      floorDpr,
      targetDpr,
      ceilingDpr,
      singleRoundCap,
      role: balance.role.role,
      ...(legendaryGuidance ? { legendaryDprCap: legendaryGuidance.recommendedDpr } : {}),
      ...(flaggedNames.length > 0 ? { flaggedActions: flaggedNames } : {}),
    },
  };
}
