/**
 * Monster statblock balancing and niche analysis for Tales of the Valiant.
 *
 * Implements the mathematical framework from the Game Master's Guide Chapter 8
 * ("Homebrewer's Toolbox: Creating a Stat Block" & "Modifying a Stat Block"),
 * the Monster Vault ("Monster Roles and Tactics"), and the ToV Conversion Guide:
 *
 * - Exact CR 0–30 benchmark ranges (PB, AC, HP, Attack Bonus, 3-round DPR, Save DC);
 * - ToV 3-round Average Damage Per Round (Round 1 limited peak + Rounds 2–3 sustained,
 *   bonus actions, legendary actions, on-hit retaliation, AoE target counts,
 *   condition/lockdown multipliers, and Blood Frenzy / Pack Tactics advantage);
 * - ToV Hit Points Adjustment percentages (AC offset, speed < 30 ft., vulnerabilities,
 *   damage & condition resistances/immunities, Magic Resistance, Legendary Resistance,
 *   Undead Fortitude, regeneration, bonus/attack healing, summoning, Flyby, Evasion,
 *   Parry/Uncanny Dodge, free turn-denying lockdown, Damage Transfer, Limited Magic Immunity);
 * - Subcategory (role/subrole) tolerances calibrated against official ToV monsters;
 * - ToV conversion checks (Creature Type Resilience traits, action-only Spellcasting vs
 *   legacy 5e slotted/innate spellcasting, Change Shape bonus action, Swarm rules,
 *   truncated/corrupted statblocks);
 * - Cohort comparison against official ToV peers and bestiary niche/redundancy detection.
 *
 * Pure: no Obsidian and no I/O.
 */

import { defencesOf } from "./defences";
import { splitAttackBodies } from "./monster-actions";
import {
  bestSubrole,
  crStep,
  guessRole,
  parseRole,
  parseSubrole,
  roleOfSubrole,
  type MonsterRole,
  type MonsterTag,
  type Subrole,
} from "./monster-role";
import { averageOf, isRollable } from "./rng";
import type { AbilityKey, ModelledAction } from "./types";

export interface TovCrRow {
  cr: number;
  crText: string;
  pb: number;
  acMin: number;
  acMax: number;
  hp: number;
  atkMin: number;
  atkMax: number;
  dprMin: number;
  dprMax: number;
  dcMin: number;
  dcMax: number;
  proficiencyMin: number;
  proficiencyMax: number;
}

/**
 * The official "Creature Statistics by Challenge Rating" table from
 * Tales of the Valiant Game Master's Guide (Chapter 8: Homebrewer's Toolbox).
 */
export const TOV_CR_TABLE: readonly TovCrRow[] = [
  {
    cr: 0,
    crText: "0",
    pb: 2,
    acMin: 8,
    acMax: 11,
    hp: 8,
    atkMin: 2,
    atkMax: 3,
    dprMin: 0,
    dprMax: 2,
    dcMin: 8,
    dcMax: 11,
    proficiencyMin: 0,
    proficiencyMax: 1,
  },
  {
    cr: 0.125,
    crText: "1/8",
    pb: 2,
    acMin: 9,
    acMax: 11,
    hp: 10,
    atkMin: 3,
    atkMax: 4,
    dprMin: 2,
    dprMax: 4,
    dcMin: 9,
    dcMax: 11,
    proficiencyMin: 0,
    proficiencyMax: 1,
  },
  {
    cr: 0.25,
    crText: "1/4",
    pb: 2,
    acMin: 10,
    acMax: 12,
    hp: 15,
    atkMin: 3,
    atkMax: 4,
    dprMin: 5,
    dprMax: 7,
    dcMin: 10,
    dcMax: 12,
    proficiencyMin: 0,
    proficiencyMax: 1,
  },
  {
    cr: 0.5,
    crText: "1/2",
    pb: 2,
    acMin: 11,
    acMax: 13,
    hp: 25,
    atkMin: 3,
    atkMax: 4,
    dprMin: 8,
    dprMax: 10,
    dcMin: 11,
    dcMax: 13,
    proficiencyMin: 0,
    proficiencyMax: 1,
  },
  {
    cr: 1,
    crText: "1",
    pb: 2,
    acMin: 13,
    acMax: 15,
    hp: 40,
    atkMin: 4,
    atkMax: 5,
    dprMin: 11,
    dprMax: 18,
    dcMin: 13,
    dcMax: 15,
    proficiencyMin: 0,
    proficiencyMax: 1,
  },
  {
    cr: 2,
    crText: "2",
    pb: 2,
    acMin: 13,
    acMax: 15,
    hp: 60,
    atkMin: 4,
    atkMax: 5,
    dprMin: 19,
    dprMax: 25,
    dcMin: 13,
    dcMax: 15,
    proficiencyMin: 0,
    proficiencyMax: 1,
  },
  {
    cr: 3,
    crText: "3",
    pb: 2,
    acMin: 13,
    acMax: 15,
    hp: 80,
    atkMin: 4,
    atkMax: 5,
    dprMin: 26,
    dprMax: 31,
    dcMin: 13,
    dcMax: 15,
    proficiencyMin: 0,
    proficiencyMax: 1,
  },
  {
    cr: 4,
    crText: "4",
    pb: 2,
    acMin: 13,
    acMax: 15,
    hp: 100,
    atkMin: 4,
    atkMax: 5,
    dprMin: 32,
    dprMax: 37,
    dcMin: 13,
    dcMax: 15,
    proficiencyMin: 0,
    proficiencyMax: 1,
  },
  {
    cr: 5,
    crText: "5",
    pb: 3,
    acMin: 14,
    acMax: 16,
    hp: 120,
    atkMin: 6,
    atkMax: 8,
    dprMin: 38,
    dprMax: 43,
    dcMin: 14,
    dcMax: 16,
    proficiencyMin: 1,
    proficiencyMax: 6,
  },
  {
    cr: 6,
    crText: "6",
    pb: 3,
    acMin: 14,
    acMax: 16,
    hp: 140,
    atkMin: 6,
    atkMax: 8,
    dprMin: 44,
    dprMax: 49,
    dcMin: 14,
    dcMax: 16,
    proficiencyMin: 1,
    proficiencyMax: 6,
  },
  {
    cr: 7,
    crText: "7",
    pb: 3,
    acMin: 14,
    acMax: 16,
    hp: 160,
    atkMin: 6,
    atkMax: 8,
    dprMin: 50,
    dprMax: 55,
    dcMin: 14,
    dcMax: 16,
    proficiencyMin: 1,
    proficiencyMax: 6,
  },
  {
    cr: 8,
    crText: "8",
    pb: 3,
    acMin: 14,
    acMax: 16,
    hp: 175,
    atkMin: 6,
    atkMax: 8,
    dprMin: 56,
    dprMax: 61,
    dcMin: 14,
    dcMax: 16,
    proficiencyMin: 1,
    proficiencyMax: 6,
  },
  {
    cr: 9,
    crText: "9",
    pb: 4,
    acMin: 15,
    acMax: 17,
    hp: 195,
    atkMin: 7,
    atkMax: 9,
    dprMin: 62,
    dprMax: 67,
    dcMin: 15,
    dcMax: 17,
    proficiencyMin: 2,
    proficiencyMax: 6,
  },
  {
    cr: 10,
    crText: "10",
    pb: 4,
    acMin: 15,
    acMax: 17,
    hp: 215,
    atkMin: 7,
    atkMax: 9,
    dprMin: 68,
    dprMax: 73,
    dcMin: 15,
    dcMax: 17,
    proficiencyMin: 2,
    proficiencyMax: 6,
  },
  {
    cr: 11,
    crText: "11",
    pb: 4,
    acMin: 15,
    acMax: 17,
    hp: 235,
    atkMin: 7,
    atkMax: 9,
    dprMin: 74,
    dprMax: 79,
    dcMin: 15,
    dcMax: 17,
    proficiencyMin: 2,
    proficiencyMax: 6,
  },
  {
    cr: 12,
    crText: "12",
    pb: 4,
    acMin: 15,
    acMax: 17,
    hp: 250,
    atkMin: 7,
    atkMax: 9,
    dprMin: 80,
    dprMax: 85,
    dcMin: 15,
    dcMax: 17,
    proficiencyMin: 2,
    proficiencyMax: 6,
  },
  {
    cr: 13,
    crText: "13",
    pb: 5,
    acMin: 16,
    acMax: 18,
    hp: 265,
    atkMin: 9,
    atkMax: 11,
    dprMin: 86,
    dprMax: 91,
    dcMin: 16,
    dcMax: 18,
    proficiencyMin: 3,
    proficiencyMax: 6,
  },
  {
    cr: 14,
    crText: "14",
    pb: 5,
    acMin: 16,
    acMax: 18,
    hp: 280,
    atkMin: 9,
    atkMax: 11,
    dprMin: 92,
    dprMax: 97,
    dcMin: 16,
    dcMax: 18,
    proficiencyMin: 3,
    proficiencyMax: 6,
  },
  {
    cr: 15,
    crText: "15",
    pb: 5,
    acMin: 16,
    acMax: 18,
    hp: 300,
    atkMin: 9,
    atkMax: 11,
    dprMin: 98,
    dprMax: 103,
    dcMin: 16,
    dcMax: 18,
    proficiencyMin: 3,
    proficiencyMax: 6,
  },
  {
    cr: 16,
    crText: "16",
    pb: 5,
    acMin: 16,
    acMax: 18,
    hp: 315,
    atkMin: 9,
    atkMax: 11,
    dprMin: 104,
    dprMax: 109,
    dcMin: 16,
    dcMax: 18,
    proficiencyMin: 3,
    proficiencyMax: 6,
  },
  {
    cr: 17,
    crText: "17",
    pb: 6,
    acMin: 17,
    acMax: 20,
    hp: 335,
    atkMin: 10,
    atkMax: 12,
    dprMin: 110,
    dprMax: 115,
    dcMin: 17,
    dcMax: 19,
    proficiencyMin: 4,
    proficiencyMax: 6,
  },
  {
    cr: 18,
    crText: "18",
    pb: 6,
    acMin: 17,
    acMax: 20,
    hp: 350,
    atkMin: 10,
    atkMax: 12,
    dprMin: 116,
    dprMax: 121,
    dcMin: 17,
    dcMax: 19,
    proficiencyMin: 4,
    proficiencyMax: 6,
  },
  {
    cr: 19,
    crText: "19",
    pb: 6,
    acMin: 17,
    acMax: 20,
    hp: 370,
    atkMin: 10,
    atkMax: 12,
    dprMin: 122,
    dprMax: 139,
    dcMin: 17,
    dcMax: 19,
    proficiencyMin: 4,
    proficiencyMax: 6,
  },
  {
    cr: 20,
    crText: "20",
    pb: 6,
    acMin: 17,
    acMax: 20,
    hp: 395,
    atkMin: 10,
    atkMax: 12,
    dprMin: 140,
    dprMax: 157,
    dcMin: 17,
    dcMax: 19,
    proficiencyMin: 4,
    proficiencyMax: 6,
  },
  {
    cr: 21,
    crText: "21",
    pb: 7,
    acMin: 18,
    acMax: 21,
    hp: 425,
    atkMin: 11,
    atkMax: 13,
    dprMin: 158,
    dprMax: 175,
    dcMin: 18,
    dcMax: 21,
    proficiencyMin: 4,
    proficiencyMax: 6,
  },
  {
    cr: 22,
    crText: "22",
    pb: 7,
    acMin: 18,
    acMax: 21,
    hp: 450,
    atkMin: 11,
    atkMax: 13,
    dprMin: 176,
    dprMax: 193,
    dcMin: 18,
    dcMax: 21,
    proficiencyMin: 4,
    proficiencyMax: 6,
  },
  {
    cr: 23,
    crText: "23",
    pb: 7,
    acMin: 18,
    acMax: 21,
    hp: 500,
    atkMin: 11,
    atkMax: 13,
    dprMin: 194,
    dprMax: 211,
    dcMin: 18,
    dcMax: 21,
    proficiencyMin: 4,
    proficiencyMax: 6,
  },
  {
    cr: 24,
    crText: "24",
    pb: 7,
    acMin: 18,
    acMax: 21,
    hp: 550,
    atkMin: 11,
    atkMax: 13,
    dprMin: 212,
    dprMax: 229,
    dcMin: 18,
    dcMax: 21,
    proficiencyMin: 4,
    proficiencyMax: 6,
  },
  {
    cr: 25,
    crText: "25",
    pb: 8,
    acMin: 19,
    acMax: 22,
    hp: 600,
    atkMin: 12,
    atkMax: 14,
    dprMin: 230,
    dprMax: 247,
    dcMin: 21,
    dcMax: 23,
    proficiencyMin: 4,
    proficiencyMax: 6,
  },
  {
    cr: 26,
    crText: "26",
    pb: 8,
    acMin: 19,
    acMax: 22,
    hp: 650,
    atkMin: 12,
    atkMax: 14,
    dprMin: 248,
    dprMax: 265,
    dcMin: 21,
    dcMax: 23,
    proficiencyMin: 4,
    proficiencyMax: 6,
  },
  {
    cr: 27,
    crText: "27",
    pb: 8,
    acMin: 19,
    acMax: 22,
    hp: 700,
    atkMin: 12,
    atkMax: 14,
    dprMin: 266,
    dprMax: 283,
    dcMin: 22,
    dcMax: 24,
    proficiencyMin: 4,
    proficiencyMax: 6,
  },
  {
    cr: 28,
    crText: "28",
    pb: 8,
    acMin: 19,
    acMax: 22,
    hp: 750,
    atkMin: 12,
    atkMax: 14,
    dprMin: 284,
    dprMax: 301,
    dcMin: 22,
    dcMax: 24,
    proficiencyMin: 4,
    proficiencyMax: 6,
  },
  {
    cr: 29,
    crText: "29",
    pb: 9,
    acMin: 20,
    acMax: 23,
    hp: 800,
    atkMin: 14,
    atkMax: 16,
    dprMin: 302,
    dprMax: 319,
    dcMin: 23,
    dcMax: 25,
    proficiencyMin: 4,
    proficiencyMax: 6,
  },
  {
    cr: 30,
    crText: "30",
    pb: 9,
    acMin: 20,
    acMax: 23,
    hp: 850,
    atkMin: 14,
    atkMax: 16,
    dprMin: 320,
    dprMax: 357,
    dcMin: 23,
    dcMax: 26,
    proficiencyMin: 4,
    proficiencyMax: 6,
  },
];

export const BALANCE_STATUSES = [
  "balanced",
  "undertuned",
  "overtuned",
  "needs-conversion",
  "broken",
  "non-cr",
  "reviewed",
] as const;
export type BalanceStatus = (typeof BALANCE_STATUSES)[number];

export type MonsterSourceKind = "official-tov" | "wotc-2024" | "wotc-5e" | "kobold-5e" | "third-party-5e" | "homebrew";

export type NicheArchetype =
  | "standard"
  | "glass-caster"
  | "mobile-skirmisher"
  | "command-summoner"
  | "engulf-ooze"
  | "swarm-troop"
  | "stacked-defender"
  | "utility-companion";

export interface ArchetypeBaseline {
  id: NicheArchetype;
  label: string;
  dprFloor: number;
  hpFloor: number;
  hpCeiling: number;
  dprCeiling: number;
}

export type NicheFlagKind =
  | "duplicate-official"
  | "duplicate-adapted"
  | "duplicate-folder"
  | "scaling-summon"
  | "boss-part"
  | "campaign-npc"
  | "novelty"
  | "crowded-niche";

export interface HpAdjustment {
  pct: number;
  reason: string;
}

export interface BalanceFlag {
  code:
    | "missing-actions"
    | "corrupted-text"
    | "scaling-summon"
    | "undertuned-hp"
    | "overtuned-hp"
    | "undertuned-dpr"
    | "overtuned-dpr"
    | "low-attack-bonus"
    | "high-attack-bonus"
    | "low-save-dc"
    | "high-save-dc"
    | "single-attack"
    | "slotted-spellcasting"
    | "innate-spellcasting"
    | "missing-type-resilience"
    | "odd-swarm-hp";
  severity: "error" | "warn" | "info";
  message: string;
}

export interface MovementMetrics {
  walk: number;
  fly: number;
  hover: boolean;
  swim: number;
  climb: number;
  burrow: number;
  teleport: number;
  traits: string[];
}

export interface OffenseMetrics {
  /** Number of attacks made in a standard Multiattack or single-attack turn. */
  attackCount: number;
  attacksTwiceOrMore: boolean;
  meleeReach: number;
  rangedDistance: number;
  sustainedDpr: number;
  burstDpr: number;
  /** Official ToV 3-round average DPR (including bonus, legendary, on-hit, AoE, conditions, advantage). */
  dpr3Round: number;
  dprRange: [number, number];
  dprRatio: number;
  bonusDpr: number;
  legendaryDpr: number;
  onHitDpr: number;
}

export interface ControlMetrics {
  /** Can inflict turn-denying lockdown (paralyzed, stunned, petrified, unconscious, incapacitated, swallow, banish, enslave). */
  canLock: boolean;
  /** Locks without sacrificing its standard attack routine (on-hit rider, Multiattack rider, bonus, reaction, aura, or legendary). */
  freeLock: boolean;
  hardConditions: string[];
  softConditions: string[];
  forcedMovement: boolean;
  areaControl: boolean;
}

export interface BalanceInput {
  name: string;
  type?: string;
  cr?: string;
  role?: string;
  subrole?: string;
  source?: string;
  stats: Record<string, string>;
  abilities: Record<AbilityKey, number>;
  features: Array<{ name: string; type?: string; text: string }>;
  /** Optional pre-modelled actions (including resolved Spellcasting spells from the vault). */
  modelledActions?: ModelledAction[];
  /** Optional legendary actions resolved by the simulator loader. */
  legendaryActions?: Array<{ action: ModelledAction; cost: number }>;
  legendaryPoints?: number;
}

export interface MonsterBalance {
  status: BalanceStatus;
  sourceKind: MonsterSourceKind;
  cr: {
    printed: string;
    numeric: number | null;
    defensive: string;
    offensive: string;
    effective: string;
    stepDelta: number;
  };
  role: {
    role: MonsterRole;
    subrole: Subrole;
    tags: MonsterTag[];
    written: boolean;
  };
  archetype?: ArchetypeBaseline;
  stats: {
    pb: number;
    ac: { value: number; range: [number, number]; delta: number };
    hp: {
      value: number;
      tableBase: number;
      adjustmentPct: number;
      adjustments: HpAdjustment[];
      expected: number;
      ratio: number;
      rawRatio: number;
    };
    attackBonus: { value: number | null; range: [number, number]; delta: number | null };
    saveDc: { value: number | null; range: [number, number]; delta: number | null };
    perception: number | null;
    stealth: number | null;
  };
  movement: MovementMetrics;
  offense: OffenseMetrics;
  control: ControlMetrics;
  flags: BalanceFlag[];
  /** Short prescription explaining why adaptation is needed, when status !== "balanced". */
  summary: string;
}

export interface CohortComparison {
  cohortScope: "exact-subrole" | "same-role" | "same-cr";
  peerCount: number;
  samplePeers: string[];
  medianHp: number;
  medianEffectiveHpRatio: number;
  medianAc: number;
  medianDpr3Round: number;
  multiattackShare: number;
  lockShare: number;
  hpVsCohortRatio: number;
  dprVsCohortRatio: number;
}

export interface NicheCandidate {
  note: string;
  basename: string;
  name: string;
  folder: string;
  creatureType: string;
  habitat: string[];
  balance: MonsterBalance;
}

export interface NicheFlag {
  kind: NicheFlagKind;
  reason: string;
  peers?: string[];
}

/** Subcategory (role/subrole) balance expectations calibrated against 729 official ToV statblocks. */
export const SUBROLE_TOLERANCES: Record<Subrole, { dprFloor: number; hpFloor: number }> = {
  // Controllers
  disabler: { dprFloor: 0.56, hpFloor: 0.76 },
  zoner: { dprFloor: 0.68, hpFloor: 0.78 },
  hexer: { dprFloor: 0.66, hpFloor: 0.78 },
  mover: { dprFloor: 0.68, hpFloor: 0.78 },
  // Leaders
  commander: { dprFloor: 0.62, hpFloor: 0.78 },
  healer: { dprFloor: 0.48, hpFloor: 0.76 },
  warder: { dprFloor: 0.0, hpFloor: 0.72 },
  summoner: { dprFloor: 0.58, hpFloor: 0.76 },
  // Soldiers
  "rank-and-file": { dprFloor: 0.72, hpFloor: 0.8 },
  guardian: { dprFloor: 0.7, hpFloor: 0.78 },
  brute: { dprFloor: 0.74, hpFloor: 0.8 },
  pinner: { dprFloor: 0.72, hpFloor: 0.8 },
  // Strikers
  bruiser: { dprFloor: 0.78, hpFloor: 0.76 },
  skirmisher: { dprFloor: 0.72, hpFloor: 0.72 },
  ambusher: { dprFloor: 0.75, hpFloor: 0.75 },
  artillery: { dprFloor: 0.78, hpFloor: 0.75 },
  solo: { dprFloor: 0.78, hpFloor: 0.72 },
};

/** Empirical niche-archetype baselines calibrated across 831 CR >= 1/2 Official ToV statblocks. */
export const NICHE_ARCHETYPE_BASELINES: Record<Exclude<NicheArchetype, "standard">, Omit<ArchetypeBaseline, "id">> = {
  "glass-caster": {
    label: "Arcane / Elemental Glass Caster",
    dprFloor: 0.72,
    hpFloor: 0.58,
    hpCeiling: 1.35,
    dprCeiling: 1.95,
  },
  "mobile-skirmisher": {
    label: "Hit-and-Run / Ambush Skirmisher",
    dprFloor: 0.68,
    hpFloor: 0.58,
    hpCeiling: 1.35,
    dprCeiling: 1.85,
  },
  "command-summoner": {
    label: "Tactical Commander / Summoner",
    dprFloor: 0.45,
    hpFloor: 0.72,
    hpCeiling: 1.35,
    dprCeiling: 1.85,
  },
  "engulf-ooze": {
    label: "Engulf / Hazard Ooze",
    dprFloor: 0.55,
    hpFloor: 0.75,
    hpCeiling: 1.4,
    dprCeiling: 1.85,
  },
  "swarm-troop": {
    label: "Swarm / Troop",
    dprFloor: 0.65,
    hpFloor: 0.75,
    hpCeiling: 1.35,
    dprCeiling: 1.85,
  },
  "stacked-defender": {
    label: "Stacked-Defense Guardian / Mythic Boss",
    dprFloor: 0.65,
    hpFloor: 0.72,
    hpCeiling: 1.6,
    dprCeiling: 1.85,
  },
  "utility-companion": {
    label: "Familiar / Mount / Scout Companion",
    dprFloor: 0.55,
    hpFloor: 0.72,
    hpCeiling: 1.35,
    dprCeiling: 1.85,
  },
};

export function resolveArchetypeBaseline(params: {
  cr: number;
  typeLine: string;
  role: MonsterRole;
  subrole: Subrole;
  tags: MonsterTag[];
  rawAdjSum: number;
  acDelta: number;
  hasAllyProtect: boolean;
  dprRatio: number;
  rangedDistance: number;
  movement: MovementMetrics;
  hasSummon: boolean;
  hasAllyCommand: boolean;
  hasEngulfOrCorrode: boolean;
  hasStealthUtility: boolean;
}): ArchetypeBaseline {
  const {
    cr,
    typeLine,
    role,
    subrole,
    tags,
    rawAdjSum,
    acDelta,
    hasAllyProtect,
    dprRatio,
    rangedDistance,
    movement,
    hasSummon,
    hasAllyCommand,
    hasEngulfOrCorrode,
    hasStealthUtility,
  } = params;
  const baseTol = SUBROLE_TOLERANCES[subrole];

  const pickNiche = (id: Exclude<NicheArchetype, "standard">): ArchetypeBaseline => {
    const spec = NICHE_ARCHETYPE_BASELINES[id];
    return {
      id,
      label: spec.label,
      dprFloor: Math.min(baseTol.dprFloor, spec.dprFloor),
      hpFloor: Math.min(baseTol.hpFloor, spec.hpFloor),
      hpCeiling: spec.hpCeiling,
      dprCeiling: Math.max(subrole === "artillery" || subrole === "zoner" ? 2.0 : 1.85, spec.dprCeiling),
    };
  };

  if (tags.includes("swarm") || /\bswarm\b/i.test(typeLine)) return pickNiche("swarm-troop");
  if (
    /\booze\b/i.test(typeLine) &&
    (hasEngulfOrCorrode || movement.traits.includes("amorphous") || movement.walk <= 20)
  ) {
    return pickNiche("engulf-ooze");
  }
  if (rawAdjSum <= -25 || (subrole === "guardian" && acDelta >= 2 && hasAllyProtect)) {
    return pickNiche("stacked-defender");
  }
  if (role === "leader" || hasSummon || hasAllyCommand) return pickNiche("command-summoner");
  if (
    cr <= 2 &&
    (hasStealthUtility ||
      (movement.fly >= 40 && movement.walk >= 40) ||
      (/\b(?:beast|celestial|fey|fiend)\b/i.test(typeLine) && (movement.fly >= 30 || hasStealthUtility)))
  ) {
    return pickNiche("utility-companion");
  }
  if (tags.includes("caster") && (subrole === "artillery" || role === "controller") && dprRatio >= 0.85) {
    return pickNiche("glass-caster");
  }
  if (
    (subrole === "skirmisher" || subrole === "ambusher" || subrole === "artillery") &&
    (movement.traits.includes("disengage") ||
      movement.traits.includes("flyby") ||
      movement.teleport > 0 ||
      movement.walk >= 50 ||
      rangedDistance >= 60) &&
    dprRatio >= 0.68
  ) {
    return pickNiche("mobile-skirmisher");
  }

  return {
    id: "standard",
    label: `Standard (${role}/${subrole})`,
    dprFloor: baseTol.dprFloor,
    hpFloor: baseTol.hpFloor,
    hpCeiling: 1.35,
    dprCeiling: subrole === "artillery" || subrole === "zoner" ? 2.0 : 1.85,
  };
}

const WORD_NUMBERS: Record<string, number> = {
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
};

const HARD_LOCK_CONDITIONS = ["paralyzed", "stunned", "petrified", "unconscious", "incapacitated"] as const;
const SOFT_CONDITIONS = [
  "grappled",
  "restrained",
  "frightened",
  "poisoned",
  "blinded",
  "deafened",
  "prone",
  "slowed",
] as const;

export function tovCrRow(cr: number): TovCrRow {
  let row = TOV_CR_TABLE[0];
  for (const r of TOV_CR_TABLE) {
    if (r.cr <= cr + 1e-9) row = r;
  }
  return row;
}

export function crRowAtStep(step: number): TovCrRow {
  const idx = Math.max(0, Math.min(TOV_CR_TABLE.length - 1, Math.round(step)));
  return TOV_CR_TABLE[idx];
}

export function parseMonsterCr(raw: string | undefined): number | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed || /^(—|–|-|\?|none|varies)$/i.test(trimmed)) return null;
  const frac = /^(\d+)\s*\/\s*(\d+)$/.exec(trimmed);
  if (frac) {
    const den = parseInt(frac[2], 10);
    return den > 0 ? parseInt(frac[1], 10) / den : null;
  }
  const n = parseFloat(trimmed);
  return Number.isFinite(n) ? n : null;
}

export function classifyMonsterSource(source: string | undefined): MonsterSourceKind {
  const s = (source ?? "").trim();
  if (!s) return "homebrew";
  if (/^From \*\*Tales of the Valiant\*\*/i.test(s)) return "official-tov";
  if (/D&D 5e \(2024\)/i.test(s)) return "wotc-2024";
  if (/Wizards of the Coast/i.test(s)) return "wotc-5e";
  if (/Kobold Press/i.test(s)) return "kobold-5e";
  if (/Adapted to \*\*Tales of the Valiant\*\*|D&D 5e/i.test(s)) return "third-party-5e";
  return "homebrew";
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

function leadingInt(text: string | undefined): number | null {
  if (!text) return null;
  const m = /^\s*([+-]?\d+)/.exec(text);
  return m ? parseInt(m[1], 10) : null;
}

function hasScalingFormula(text: string | undefined): boolean {
  if (!text) return false;
  return /\b(?:spell'?s? (?:circle|level)|proficiency bonus|summoner|for each (?:spell )?(?:circle|level)|half the hit point)\b/i.test(
    text
  );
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

const DMG_TYPE_CLAUSE = "(?:[a-z]+(?:(?:,\\s*[a-z]+)*(?:,?\\s+or\\s+[a-z]+(?:\\s+damage)?))?\\s+)?";

/**
 * Extracts single-hit / single-save average damage from a prose clause,
 * adding `plus X damage` riders while ignoring `, or X damage` versatile / swarm-half-HP clauses.
 */
export function extractClauseDamage(rawText: string, options?: { enlarged?: boolean }): number {
  let flat = plain(rawText);
  // If the monster uses an Enlarge bonus action ("6 (1d8 + 2) piercing damage, or 11 (2d8 + 2) piercing damage while enlarged"),
  // promote the enlarged damage roll instead of stripping it.
  if (options?.enlarged) {
    flat = flat.replace(
      new RegExp(
        `\\b\\d+\\s*(?:\\([^)]+\\)\\s+)?${DMG_TYPE_CLAUSE}damage,?\\s+or\\s+(\\d+\\s*(?:\\([^)]+\\)\\s+)?${DMG_TYPE_CLAUSE}damage)\\s+while\\s+enlarged\\b`,
        "gi"
      ),
      "$1"
    );
  }
  // Remove only the inline versatile or half-HP fallback clause (", or 19 (2d12 + 6) ... if the swarm has half of its HP or fewer",
  // ", or 12 (1d8 + 7) ... if wielded with two hands") WITHOUT chopping off subsequent save-rider sentences!
  const primary = flat.replace(
    new RegExp(
      `,?\\s+or\\s+\\d+\\s*(?:\\([^)]+\\)\\s+)?(?:${DMG_TYPE_CLAUSE}damage\\s+)?(?:if|while|when)\\s+[^.;]+`,
      "gi"
    ),
    ""
  );

  const diceRoll = (avgStr: string, exprStr?: string): number => {
    const cleanExpr = exprStr?.replace(/\s+/g, "");
    if (cleanExpr && isRollable(cleanExpr)) return averageOf(cleanExpr);
    const parsed = parseInt(avgStr, 10);
    return Number.isFinite(parsed) ? parsed : 0;
  };

  // First damage occurrence (after "Hit:" when an attack has one)
  const hitIdx = primary.search(/\bHit:\s*/i);
  const scope = hitIdx >= 0 ? primary.slice(hitIdx + 4) : primary;

  const firstDice = scope.match(new RegExp(`\\b(\\d+)\\s*\\(([^)]+)\\)\\s+${DMG_TYPE_CLAUSE}damage\\b`, "i"));
  const firstFlat =
    scope.match(new RegExp(`^\\s*(\\d+)\\s+${DMG_TYPE_CLAUSE}damage\\b`, "i")) ??
    (!firstDice ? scope.match(new RegExp(`\\b(\\d+)\\s+${DMG_TYPE_CLAUSE}damage\\b`, "i")) : null);

  let total = 0;
  let restStart = 0;
  if (firstFlat && (!firstDice || (firstFlat.index ?? 0) < (firstDice.index ?? 9999))) {
    total += parseInt(firstFlat[1], 10);
    restStart = (firstFlat.index ?? 0) + firstFlat[0].length;
  } else if (firstDice) {
    total += diceRoll(firstDice[1], firstDice[2]);
    restStart = (firstDice.index ?? 0) + firstDice[0].length;
  } else {
    return 0;
  }

  // Sum "plus X (YdZ) type damage" or "and X (YdZ) type damage" riders (excluding conditional creature-type riders)
  const rest = scope.slice(restStart);
  const riderRe = new RegExp(
    `\\b(?:plus|and)\\s+(?:(\\d+)\\s*\\(([^)]+)\\)|(\\d+))\\s+${DMG_TYPE_CLAUSE}damage\\b((?:(?!\\bplus\\b)[^.,;])*)`,
    "gi"
  );
  for (const m of rest.matchAll(riderRe)) {
    const trailing = m[4] ?? "";
    if (/\bif (?:the target|it) is (?:a|an)\b/i.test(trailing)) continue;
    if (m[1]) total += diceRoll(m[1], m[2]);
    else if (m[3]) total += parseInt(m[3], 10);
  }
  // Also catch save riders directly on a weapon hit ("and the target must make a DC 13 CON save, taking 27 (6d8) poison damage on a failed save",
  // or "or take an extra 17 (5d6) psychic damage")
  const hitSave = rest.match(
    new RegExp(
      `\\bmust (?:make|succeed on) a DC\\s*\\d+\\s+\\w+\\s+sav(?:e|ing throw)[^.]*?(?:taking|or take(?: an extra)?)\\s+(\\d+)\\s*(?:\\(([^)]+)\\))?\\s+${DMG_TYPE_CLAUSE}damage`,
      "i"
    )
  );
  if (hitSave) {
    const rawSaveDmg = diceRoll(hitSave[1], hitSave[2]);
    const half = /half (?:as much|the) damage/i.test(rest.slice(hitSave.index ?? 0));
    total += half ? rawSaveDmg * 0.75 : rawSaveDmg * 0.5;
  }

  return total;
}

/** Parses movement speeds and special mobility traits from `stats.speed` and resolved features. */
export function extractMovement(speedLine: string | undefined, features: BalanceInput["features"]): MovementMetrics {
  const s = speedLine ?? "";
  const walk = parseInt(s.match(/^\s*(\d+)/)?.[1] ?? "0", 10) || 0;
  const fly = parseInt(s.match(/\bfly(?:ing)?\s+(\d+)/i)?.[1] ?? "0", 10) || 0;
  const hover = /\bhover\b/i.test(s);
  const swim = parseInt(s.match(/\bswim(?:ming)?\s+(\d+)/i)?.[1] ?? "0", 10) || 0;
  const climb = parseInt(s.match(/\bclimb(?:ing)?\s+(\d+)/i)?.[1] ?? "0", 10) || 0;
  const burrow = parseInt(s.match(/\bburrow(?:ing)?\s+(\d+)/i)?.[1] ?? "0", 10) || 0;

  let teleport = 0;
  const traitSet = new Set<string>();
  for (const f of features) {
    const flat = plain(`${f.name}. ${f.text}`);
    if (/^fly-?by$/i.test(f.name.trim()) || /\bdoesn't provoke opportunity attacks when it flies\b/i.test(flat)) {
      traitSet.add("flyby");
    }
    if (
      /\btakes? the (?:Disengage|Dash, Disengage)|without provoking opportunity attacks\b/i.test(flat) &&
      !traitSet.has("flyby")
    ) {
      traitSet.add("disengage");
    }
    if (/\bIncorporeal Movement\b/i.test(f.name)) traitSet.add("incorporeal");
    if (/\bSpider Climb\b/i.test(f.name)) traitSet.add("spider-climb");
    if (/\bAmorphous\b/i.test(f.name)) traitSet.add("amorphous");
    if (/\bEarth Glide\b/i.test(f.name)) traitSet.add("earth-glide");

    const tp = flat.match(/\bteleports?\b[^.]{0,60}?\b(\d+)\s*(?:feet|ft\.?)\b/i);
    if (tp && !/\bteleports? (?:the|a|one) (?:target|creature)\b/i.test(flat)) {
      teleport = Math.max(teleport, parseInt(tp[1], 10));
    }
  }

  return {
    walk,
    fly,
    hover,
    swim,
    climb,
    burrow,
    teleport,
    traits: [...traitSet],
  };
}

/**
 * Evaluates both ToV and legacy 5e Multiattack phrasings to determine total swings per turn
 * and total expected damage when all attacks hit.
 */
function evaluateMultiattack(
  multiText: string,
  weaponDamages: Map<string, number>,
  allActionDamages: Map<string, number>,
  limitedActions: ReadonlySet<string> = new Set()
): { count: number; damage: number; limitedDamage?: number } | null {
  const flat = plain(multiText);
  const findAtk = (name: string): number | undefined => {
    const want = stemAttack(name);
    if (!want) return undefined;
    for (const [k, v] of weaponDamages) {
      if (stemAttack(k) === want || k.toLowerCase().includes(want) || want.includes(stemAttack(k))) return v;
    }
    for (const [k, v] of allActionDamages) {
      if (stemAttack(k) === want) return v;
    }
    return undefined;
  };
  const isActionLimited = (name: string): boolean => {
    const want = stemAttack(name);
    for (const lim of limitedActions) {
      if (stemAttack(lim) === want) return true;
    }
    return false;
  };
  const bestWeapon = weaponDamages.size ? Math.max(...weaponDamages.values()) : 0;

  // 1) Legacy 5e colon form: "makes three attacks: one with its Bite and two with its Claws"
  const colon = flat.match(
    /\bmakes\s+(one|two|three|four|five|six|seven|eight|\d+)\s+(?:melee\s+|ranged\s+)?attacks?\s*:\s*([^.]+)/i
  );
  if (colon) {
    const totalCount = WORD_NUMBERS[colon[1].toLowerCase()] ?? parseInt(colon[1], 10);
    let dmg = 0;
    let counted = 0;
    for (const part of colon[2].matchAll(
      /\b(one|two|three|four|five|six|\d+)\s+with\s+(?:its|their|his|her|a|an)\s+([a-z' -]+?)(?=\s*(?:,|\band\b|\bor\b|$))/gi
    )) {
      const n = WORD_NUMBERS[part[1].toLowerCase()] ?? parseInt(part[1], 10);
      dmg += n * (findAtk(part[2].trim()) ?? bestWeapon);
      counted += n;
    }
    return counted > 0 ? { count: counted, damage: dmg } : { count: totalCount, damage: totalCount * bestWeapon };
  }

  // 2) "makes two attacks with its Lexicon Hammer"
  const withForm = flat.match(
    /\bmakes\s+(one|two|three|four|five|six|\d+)\s+(?:melee\s+|ranged\s+)?attacks?\s+with\s+(?:its|their|his|her|a|an)\s+([^.,;]+)/i
  );
  if (withForm) {
    const n = WORD_NUMBERS[withForm[1].toLowerCase()] ?? parseInt(withForm[1], 10);
    return { count: n, damage: n * (findAtk(withForm[2].trim()) ?? bestWeapon) };
  }

  // 3) Repeated special action: "uses Eye Rays three times"
  const usesTimes = flat.match(/\buses\s+(.+?)\s+(two|three|four|five|six|\d+)\s+times\b/i);
  if (usesTimes) {
    const n = WORD_NUMBERS[usesTimes[2].toLowerCase()] ?? parseInt(usesTimes[2], 10);
    const unit = findAtk(usesTimes[1].trim()) ?? bestWeapon;
    return { count: n, damage: n * unit };
  }

  // Extract ONLY the primary "makes ..." sentence (ignoring subsequent "It can replace...",
  // "If it is latched onto a vehicle, it can instead make...", and "If two attacks hit..." sentences).
  const makesClause = flat.match(/\b(?:can\s+)?makes?\s+([^.]+)/i)?.[1];
  if (makesClause) {
    // 3b) Northlands phrasing: "makes three attacks, using Battleaxe or Longbow in any combination"
    const usingCombo = makesClause.match(
      /^(one|two|three|four|five|six|seven|eight|\d+)\s+(?:melee\s+|ranged\s+)?attacks?,?\s+using\s+(.+?)(?:\s+in\s+any\s+combination)?$/i
    );
    if (usingCombo) {
      const n = WORD_NUMBERS[usingCombo[1].toLowerCase()] ?? parseInt(usingCombo[1], 10);
      const choices = usingCombo[2]
        .split(/\s*,\s*(?:(?:or|and)\s+)?|\s+(?:or|and)\s+/i)
        .map((c) => findAtk(c.trim()) ?? 0);
      const bestChoice = Math.max(0, ...choices) || bestWeapon;
      let dmg = n * bestChoice;
      // Check optional replacement ("can replace one attack with Shield Bash")
      const rep = flat.match(
        /\b(?:can\s+)?replace\s+(one|two|both|its)\s+(?:[A-Za-z\u2019' -]+?\s+)?attacks?\s+with\s+(?:a\s+use\s+of\s+|its\s+|a\s+|an\s+)?([A-Za-z\u2019' -]+?)(?=\s*(?:,|\.|if\b|$))/i
      );
      if (rep && !/spellcasting/i.test(rep[2])) {
        const repK = rep[1].toLowerCase() === "two" || rep[1].toLowerCase() === "both" ? 2 : 1;
        const repDmg = findAtk(rep[2].trim()) ?? 0;
        if (repDmg > 0 && n >= repK) dmg = Math.max(dmg, (n - repK) * bestChoice + repDmg);
      }
      return { count: n, damage: dmg };
    }

    // 4) Standard ToV / 5e named clauses, evaluating mutually exclusive "or" branches separately
    // and picking the highest-damage branch (never summing across "or" or later sentences).
    const normalized = makesClause
      .replace(/^any\s+combination\s+of\s+/i, "")
      .replace(
        /\b(one|two|three|four|five|six|seven|eight|\d+)\s+([A-Za-z\u2019' -]+?)\s+or\s+(?=(?:one|two|three|four|five|six|seven|eight|\d+)\s+[A-Za-z\u2019' -]+?\s+attacks?\b)/gi,
        "$1 $2 attacks or "
      );
    const branches = normalized.split(
      /,?\s+or\s+(?:(?:(?:it|they|he|she|the [\w\u2019' -]+?|[A-Z][\w\u2019'-]*)\s+)?(?:can\s+)?(?:makes?|uses?)\s+|(?=(?:one|two|three|four|five|six|seven|eight|\d+)\s+[A-Za-z\u2019' -]+?\s+attacks?\b))/i
    );

    let bestBranchCount = 0;
    let bestBranchDmg = 0;
    let bestLimitedBranchDmg = 0;
    let minUnitInBest = bestWeapon;

    for (const rawBranch of branches) {
      const branch = rawBranch.replace(
        /\b(one|two|three|four|five|six|\d+)\s+([A-Za-z\u2019' -]+?)\s+and\s+(?=(?:one|two|three|four|five|six|\d+)\s+[A-Za-z\u2019' -]+?\s+attacks?\b)/gi,
        "$1 $2 attack and "
      );
      let bCount = 0;
      let bDmg = 0;
      let bLimitedExtra = 0;
      let bMinUnit = Infinity;

      const usesTwice = branch.match(/^([A-Za-z\u2019' -]+?)\s+twice\b/i);
      if (usesTwice) {
        const u = findAtk(usesTwice[1].trim()) ?? bestWeapon;
        bCount = 2;
        bDmg = 2 * u;
        bMinUnit = u;
      }

      for (const m of branch.matchAll(
        /\b(one|two|three|four|five|six|seven|eight|\d+)\s+([A-Za-z\u2019' -]+?)\s+attacks?\b/gi
      )) {
        const n = WORD_NUMBERS[m[1].toLowerCase()] ?? parseInt(m[1], 10);
        const rawNames = m[2].trim();
        if (/^(melee|ranged|weapon|spell|melee or ranged|melee weapon|ranged weapon)$/i.test(rawNames)) {
          bCount += n;
          bDmg += n * bestWeapon;
          bMinUnit = Math.min(bMinUnit, bestWeapon);
          continue;
        }
        const sub = rawNames.match(
          /^([A-Za-z\u2019' -]+?)\s+and\s+(one|two|three|four|five|six|\d+)\s+([A-Za-z\u2019' -]+)$/i
        );
        if (sub) {
          const n2 = WORD_NUMBERS[sub[2].toLowerCase()] ?? parseInt(sub[2], 10);
          const u1 = findAtk(sub[1]) ?? bestWeapon;
          const u2 = findAtk(sub[3]) ?? bestWeapon;
          bCount += n + n2;
          bDmg += n * u1 + n2 * u2;
          bMinUnit = Math.min(bMinUnit, u1, u2);
        } else {
          const choices = rawNames.split(/\s*,\s*(?:or\s+)?|\s+or\s+/i).map((c) => findAtk(c) ?? 0);
          const bestChoice = Math.max(0, ...choices) || bestWeapon;
          bCount += n;
          bDmg += n * bestChoice;
          bMinUnit = Math.min(bMinUnit, bestChoice);
        }
      }

      // Check if this branch also says "and use(s) <NonWeaponAction>[, if available]" (e.g. Chimera Fire Breath)
      for (const [actName, actDmg] of allActionDamages) {
        if (weaponDamages.has(actName) || actDmg <= 0) continue;
        const escaped = actName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        if (
          new RegExp(`\\band\\s+(?:(?:it|they|he|she)\\s+)?(?:can\\s+)?uses?\\s+(?:its\\s+)?${escaped}\\b`, "i").test(
            branch
          )
        ) {
          if (isActionLimited(actName) || /\bif available\b/i.test(branch)) bLimitedExtra += actDmg;
          else bDmg += actDmg;
        }
      }

      if (bCount > 0) {
        if (bLimitedExtra > 0) {
          bestLimitedBranchDmg = Math.max(bestLimitedBranchDmg, bDmg + bLimitedExtra);
        }
        if (bDmg > bestBranchDmg || bestBranchCount === 0) {
          bestBranchCount = bCount;
          bestBranchDmg = bDmg;
          minUnitInBest = Number.isFinite(bMinUnit) ? bMinUnit : bestWeapon;
        }
      }
    }

    if (bestBranchCount > 0) {
      let dmg = bestBranchDmg;
      let limitedDmg = bestLimitedBranchDmg;
      // Optional replacement sentence ("It can replace one/both X attack(s) with Y")
      const rep = flat.match(
        /\b(?:can\s+)?replace\s+(one|two|both|its)\s+(?:([A-Za-z\u2019' -]+?)\s+)?attacks?\s+with\s+(?:a\s+use\s+of\s+|its\s+|a\s+|an\s+)?([A-Za-z\u2019' -]+?)(?=\s*(?:,|\.|if\b|provided\b|$))/i
      );
      if (rep && !/spellcasting/i.test(rep[3])) {
        const repK = rep[1].toLowerCase() === "two" || rep[1].toLowerCase() === "both" ? 2 : 1;
        const droppedUnit = (rep[2] ? findAtk(rep[2].trim()) : undefined) ?? minUnitInBest;
        const repTarget = rep[3].trim();
        const addedDmg = findAtk(repTarget) ?? 0;
        if (addedDmg > 0 && bestBranchCount >= repK) {
          const replacedTotal = bestBranchDmg - repK * droppedUnit + addedDmg;
          if (isActionLimited(repTarget) || /\bif available\b/i.test(flat.slice(rep.index ?? 0))) {
            limitedDmg = Math.max(limitedDmg, replacedTotal);
          } else {
            dmg = Math.max(dmg, replacedTotal);
          }
        }
      }
      // Bundled non-weapon actions used alongside Multiattack ("uses Lich's Gaze. It then makes...",
      // "makes two Claw attacks and uses Horrifying Visage", "It also uses X"), excluding alternative "or" branches, replacements, conditionals, and saves-against.
      const withoutOrBranches = flat.replace(
        /,?\s+or\s+(?:(?:it|they|he|she|the [\w\u2019' -]+?)\s+)?(?:can\s+)?(?:makes?|uses?)\b[^.]*/gi,
        ""
      );
      for (const [actName, actDmg] of allActionDamages) {
        if (weaponDamages.has(actName) || actDmg <= 0) continue;
        const escaped = actName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        for (const sent of withoutOrBranches.split(/\.\s+/)) {
          if (!new RegExp(`\\b${escaped}\\b`, "i").test(sent)) continue;
          if (!/\b(?:uses?|makes?)\b/i.test(sent)) continue;
          if (/\b(?:replace|in place of|instead of|saves? against)\b/i.test(sent)) continue;
          if (/^(?:if|while|when)\b|\bor\s+(?:it\s+)?uses\b/i.test(sent)) continue;
          if (isActionLimited(actName) || /\bif available\b/i.test(sent)) {
            limitedDmg = Math.max(limitedDmg, dmg + actDmg);
          } else {
            dmg += actDmg;
          }
          break;
        }
      }
      return { count: bestBranchCount, damage: dmg, ...(limitedDmg > dmg ? { limitedDamage: limitedDmg } : {}) };
    }
  }

  // 5) Bare "makes two attacks" / "makes four attacks in any combination"
  const bare = flat.match(
    /\bmakes\s+(one|two|three|four|five|six|seven|eight|\d+)\s+(?:melee\s+|ranged\s+)?attacks?\b/i
  );
  if (bare && bestWeapon > 0) {
    const n = WORD_NUMBERS[bare[1].toLowerCase()] ?? parseInt(bare[1], 10);
    return { count: n, damage: n * bestWeapon };
  }

  return null;
}

/** Estimates spell DPR for legacy 2014 slotted spellcasters ("9th-level spellcaster ... 5th level (1 slot)") when spells aren't resolved. */
const SLOTTED_CIRCLE_AVG_DPR: Record<number, number> = {
  1: 12,
  2: 18,
  3: 36, // e.g. Fireball / Lightning Bolt hitting ~1.5x targets
  4: 33,
  5: 48, // e.g. Cone of Cold
  6: 62,
  7: 76,
  8: 90,
  9: 120,
};

function estimateSlottedSpellcaster(
  text: string
): { highestCircle: number; burstDpr: number; sustainedDpr: number } | null {
  const flat = plain(text);
  let highest = 0;
  for (const m of flat.matchAll(/\b([1-9])(?:st|nd|rd|th)\s+(?:level|circle)\s*\(\d+\s+slots?\)/gi)) {
    highest = Math.max(highest, parseInt(m[1], 10));
  }
  if (highest === 0) return null;
  const burstDpr = SLOTTED_CIRCLE_AVG_DPR[highest] ?? 20;
  const second = Math.max(1, highest - 1);
  const sustainedDpr = SLOTTED_CIRCLE_AVG_DPR[second] ?? 12;
  return { highestCircle: highest, burstDpr, sustainedDpr };
}

/** Checks ToV Creature Type Features from Homebrewer's Toolbox. */
function checkMissingTypeResilience(
  typeLine: string,
  stats: Record<string, string>,
  features: BalanceInput["features"],
  hp: number
): { missingResilience?: string; oddSwarmHp?: boolean } {
  const t = plain(typeLine);
  const blob = plain(
    [
      stats.immune ?? "",
      stats.resistant ?? "",
      stats.vulnerable ?? "",
      ...features.map((f) => `${f.name} ${f.text}`),
    ].join(" ")
  );

  const isSwarm = /\bswarm\b/i.test(t);
  const oddSwarmHp = isSwarm && hp > 0 && hp % 2 !== 0;

  if (
    isSwarm &&
    !/\bswarm resilience\b/i.test(blob) &&
    !(/\bbludgeoning\b/i.test(blob) && /\bslashing\b/i.test(blob))
  ) {
    return { missingResilience: "Swarm Resilience (BPS resistance & swarm condition immunities)", oddSwarmHp };
  }
  if (
    /\baberration\b/i.test(t) &&
    !/\baberrant resilience\b/i.test(blob) &&
    !(/\bcharmed\b/i.test(blob) && /\bfrightened\b/i.test(blob) && /\bparalyzed\b/i.test(blob))
  ) {
    return { missingResilience: "Aberrant Resilience", oddSwarmHp };
  }
  if (
    /\bconstruct\b/i.test(t) &&
    !/\b(?:construct|golem) resilience\b/i.test(blob) &&
    !(/\bpoison\b/i.test(blob) && /\bpsychic\b/i.test(blob))
  ) {
    return {
      missingResilience: "Construct Resilience (poison & psychic immunity + Construct condition immunities)",
      oddSwarmHp,
    };
  }
  if (/\bfey\b/i.test(t) && !/\bfey (?:resilience|ancestry)\b/i.test(blob) && !/\bcharmed\b/i.test(blob)) {
    return { missingResilience: "Fey Resilience", oddSwarmHp };
  }
  if (
    /\bgiant\b/i.test(t) &&
    !/\bgiant attributes\b/i.test(blob) &&
    !(/\bstunned\b/i.test(blob) && /\bprone\b/i.test(blob))
  ) {
    return { missingResilience: "Giant Attributes (resistant to stunned, vulnerable to prone)", oddSwarmHp };
  }
  if (/\bmonstrosity\b/i.test(t) && !/\bmonstrosity resilience\b/i.test(blob) && !/\bfrightened\b/i.test(blob)) {
    return { missingResilience: "Monstrosity Resilience", oddSwarmHp };
  }
  if (
    /\booze\b/i.test(t) &&
    !/\booze resilience\b/i.test(blob) &&
    !(/\bblinded\b/i.test(blob) && /\bdeafened\b/i.test(blob))
  ) {
    return { missingResilience: "Ooze Resilience", oddSwarmHp };
  }
  if (
    /\bplant\b/i.test(t) &&
    !/\bplant resilience\b/i.test(blob) &&
    !(/\bparalyzed\b/i.test(blob) && /\bpetrified\b/i.test(blob))
  ) {
    return { missingResilience: "Plant Resilience", oddSwarmHp };
  }
  if (/\bundead\b/i.test(t) && !/\b(?:undead|vampiric) resilience\b/i.test(blob) && !/\bpoison\b/i.test(blob)) {
    return { missingResilience: "Undead Resilience", oddSwarmHp };
  }
  return { oddSwarmHp };
}

function defensiveCrOf(normalizedHp: number): TovCrRow {
  let best = TOV_CR_TABLE[0];
  let bestDist = Math.abs(normalizedHp - best.hp);
  for (const r of TOV_CR_TABLE) {
    const d = Math.abs(normalizedHp - r.hp);
    if (d <= bestDist) {
      best = r;
      bestDist = d;
    }
  }
  return best;
}

function offensiveCrOf(dpr: number, attackBonus: number | null, saveDc: number | null): TovCrRow {
  let baseStep = 0;
  let bestDist = Infinity;
  TOV_CR_TABLE.forEach((r, idx) => {
    const mid = (r.dprMin + r.dprMax) / 2;
    const d = Math.abs(dpr - mid);
    if (d <= bestDist) {
      bestDist = d;
      baseStep = idx;
    }
  });
  const baseRow = TOV_CR_TABLE[baseStep];
  // Adjust by ±1 step per 2 points of attack bonus or save DC above/below the base DPR row's range
  let accOffset = 0;
  if (attackBonus !== null) {
    if (attackBonus < baseRow.atkMin) accOffset = Math.trunc((attackBonus - baseRow.atkMin) / 2);
    else if (attackBonus > baseRow.atkMax) accOffset = Math.trunc((attackBonus - baseRow.atkMax) / 2);
  } else if (saveDc !== null) {
    if (saveDc < baseRow.dcMin) accOffset = Math.trunc((saveDc - baseRow.dcMin) / 2);
    else if (saveDc > baseRow.dcMax) accOffset = Math.trunc((saveDc - baseRow.dcMax) / 2);
  }
  return crRowAtStep(baseStep + accOffset);
}

/**
 * Computes the complete ToV balance profile, metrics, effective CR, and conversion flags for a monster statblock.
 */
export function evaluateMonsterBalance(input: BalanceInput): MonsterBalance {
  const sourceKind = classifyMonsterSource(input.source);
  const crNum = parseMonsterCr(input.cr);
  const scalingSummon = crNum === null && (hasScalingFormula(input.stats.ac) || hasScalingFormula(input.stats.hp));

  const effectiveCrNum = crNum ?? 0;
  const row = tovCrRow(effectiveCrNum);
  const dprMid = (row.dprMin + row.dprMax) / 2;

  const ac = leadingInt(input.stats.ac) ?? 10;
  const hp = leadingInt(input.stats.hp) ?? 0;
  const perception = leadingInt(input.stats.pas_perception);
  const stealth = leadingInt(input.stats.pas_stealth);
  const movement = extractMovement(input.stats.speed, input.features);

  const weaponDamages = new Map<string, number>();
  const allActionDamages = new Map<string, number>();
  const limitedActionNames = new Set<string>();
  let maxHit: number | null = null;
  let maxDc: number | null = null;
  let meleeReach = 0;
  let rangedDistance = 0;
  let bestAtWill = 0;
  let bestLimited = 0;
  let bonusDpr = 0;
  let onHitDpr = 0;
  let regenHp = 0;

  const hardSet = new Set<string>();
  const softSet = new Set<string>();
  let canLock = false;
  let freeLock = false;
  let forcedMovement = false;
  let areaControl = false;
  let multiConditionTurn = false;
  let multiRoundCondition = false;

  let hasParryOrDodge = false;
  let hasAllyProtect = false;
  let hasEvasion = false;
  let hasSummon = false;
  let hasAllyCommand = false;
  let hasEngulfOrCorrode = false;
  let hasStealthUtility = false;
  let hasActionSurge = false;
  let chargeExtraDmg = 0;
  let chargeBonusRef: string | null = null;
  let reactionHitRiderDmg = 0;
  let hasBonusOrAttackHeal = false;
  let hasUndeadFortitude = false;
  let hasDamageTransfer = false;
  let hasLimitedMagicImmunity = false;
  let hasMagicResistance = false;
  let legendaryResistance = 0;
  let hasAlwaysAdvantage = false;
  let hasPackTactics = false;
  let hasActiveAction = false;
  let hasSlottedSpellcasting = false;
  let hasInnateSpellcasting = false;
  let hasCorruptedText = false;

  const hasEnlargeBonus = input.features.some(
    (f) => (f.type ?? "").trim().toLowerCase() === "bonus" && /^enlarge\b/i.test(f.name.trim())
  );

  const negatedRe =
    /\b(?:immune|resistant|resistance|advantage on sav(?:es|ing throws))\b[^.]*?\bconditions?\b|\b(?:isn't|is not|aren't|are not|can't be|cannot be|not|immune to(?: the)?|resistant to(?: the)?|against being|ends? the)\s+(?:\w+\s+(?:or|and)\s+)?\w+/gi;

  const expandedFeatures: Array<{ name: string; type?: string; text: string }> = [];
  for (const raw of input.features) {
    const parts = splitAttackBodies(raw.name, raw.text);
    if (parts) expandedFeatures.push(...parts);
    else expandedFeatures.push(raw);
  }

  for (const f of expandedFeatures) {
    const ftype = (f.type ?? "trait").trim().toLowerCase();
    const fname = f.name.trim();
    const cleanName = fname.replace(/\s*\([^)]*\)\s*$/, "").trim();
    const flat = plain(f.text);
    const isLimited =
      /\((?:Recharge|\d+\s*\/\s*Day|Recharges)/i.test(`${fname} ${flat.slice(0, 40)}`) ||
      /\bexpends?\s+([2-9]|\d{2,})\s+charges?\b/i.test(flat.slice(0, 80));

    if (/^Modified (?:Trait|Action):/i.test(fname)) {
      hasCorruptedText = true;
    }

    // Track hit bonus, reach, range, and save DCs across all features
    for (const hm of flat.matchAll(/([+-]\d+)(?:\s+(?:to\s+)?hit|\s*,\s*(?:reach|range))\b/gi)) {
      const val = parseInt(hm[1], 10);
      if (maxHit === null || val > maxHit) maxHit = val;
    }
    for (const dm of flat.matchAll(/\b(?:spell save )?DC\s*(\d+)/gi)) {
      const val = parseInt(dm[1], 10);
      // Ignore fixed Undead Fortitude "DC 5 + damage" or regurgitation DC 10+CON when higher DCs exist
      if (maxDc === null || val > maxDc) maxDc = val;
    }
    const reachMatch = flat.match(/\breach\s+(\d+)\s*(?:ft|feet)/i);
    if (reachMatch) meleeReach = Math.max(meleeReach, parseInt(reachMatch[1], 10));
    else if (/\bMelee\s+(?:Weapon|Spell)\s+Attack\b/i.test(flat)) meleeReach = Math.max(meleeReach, 5);

    const rangeMatch = flat.match(/\brange\s+(\d+)(?:\/\d+)?\s*(?:ft|feet)/i);
    if (rangeMatch) rangedDistance = Math.max(rangedDistance, parseInt(rangeMatch[1], 10));
    const withinMatch = flat.match(/\bwithin\s+(\d+)\s*(?:ft\.?|feet)\b/i);
    if (withinMatch && ftype === "action") rangedDistance = Math.max(rangedDistance, parseInt(withinMatch[1], 10));

    // Conditions inflicted (filtering out negated/immune clauses)
    if (ftype !== "trait" || /\bsav(?:e|ing throw)|DC\s*\d+/i.test(flat)) {
      const dealt = flat.replace(negatedRe, " ");
      if (/\b(?:target|creature|each|DC\s*\d+)\b/i.test(dealt)) {
        let condsHere = 0;
        for (const hc of HARD_LOCK_CONDITIONS) {
          if (new RegExp(`\\b${hc}\\b`, "i").test(dealt)) {
            hardSet.add(hc);
            canLock = true;
            condsHere++;
            if (ftype === "bonus" || ftype === "reaction" || ftype === "legendary") freeLock = true;
          }
        }
        if (/\b(?:charmed|enslaved|dominated|swallowed|banished)\b/i.test(dealt)) {
          hardSet.add("charmed");
          if (/\b(?:enslaved|dominated|swallowed|banished|incapacitated|under .* control)\b/i.test(dealt)) {
            canLock = true;
            if (ftype === "bonus" || ftype === "reaction" || ftype === "legendary") freeLock = true;
          }
          condsHere++;
        }
        for (const sc of SOFT_CONDITIONS) {
          if (new RegExp(`\\b${sc}\\b`, "i").test(dealt)) {
            softSet.add(sc);
            condsHere++;
          }
        }
        if (condsHere >= 2) multiConditionTurn = true;
        if (
          condsHere >= 1 &&
          /\b(?:1 minute|end of each of its turns|escape DC|until .* (?:dies|ends))\b/i.test(dealt)
        ) {
          multiRoundCondition = true;
        }
      }
    }

    if (
      /\b(?:pushed|pulled|knocks? .* prone|knocked prone|teleports? (?:the|a|one) (?:target|creature)|hurls?|throws?)\b/i.test(
        flat
      )
    ) {
      forcedMovement = true;
    }
    if (
      /\b(?:difficult terrain|speed (?:becomes|is reduced to|drops to) 0|wall of|lightly obscured|heavily obscured)\b/i.test(
        flat
      )
    ) {
      areaControl = true;
    }

    // Trait-specific adjustments
    if (ftype === "trait") {
      if (/^magic resistance$/i.test(cleanName) || /\badvantage on sav(?:es|ing throws) against spells\b/i.test(flat)) {
        hasMagicResistance = true;
      }
      if (
        /^limited magic immunity$/i.test(cleanName) ||
        /\bimmune to spells of \d+(?:st|nd|rd|th) (?:circle|level) or lower\b/i.test(flat)
      ) {
        hasLimitedMagicImmunity = true;
      }
      if (/^damage transfer$/i.test(cleanName)) {
        hasDamageTransfer = true;
      }
      const lr = fname.match(/^Legendary Resistances?\s*\((\d+)\/Day\)/i);
      if (lr) legendaryResistance = Math.max(legendaryResistance, parseInt(lr[1], 10));
      const reg = flat.match(/\bregains?\s+(\d+)\s*(?:HP|hit points)\s+at the start of/i);
      if (reg) regenHp = Math.max(regenHp, parseInt(reg[1], 10));
      if (/undead fortitude/i.test(cleanName)) hasUndeadFortitude = true;
      if (/^evasion$/i.test(cleanName)) hasEvasion = true;
      if (/^(?:blood frenzy|reckless|unseen attacker|greater invisibility)$/i.test(cleanName)) {
        hasAlwaysAdvantage = true;
      }
      if (/^pack tactics$/i.test(cleanName)) hasPackTactics = true;

      // Passive on-hit retaliation or damaging aura (ToV Calculating Damage Per Round: On-Hit Damage)
      if (
        /\b(?:touches|hits (?:it|the [\w' -]+?) with a melee attack|starts its turn within|start of each of .* turns, each creature within|ends each of .* turns)\b/i.test(
          flat
        ) &&
        !/\b(?:sunlight|running water|inside an object|when .* dies)\b/i.test(flat)
      ) {
        const d = extractClauseDamage(flat);
        if (d > 0) {
          const hasSave = /\bDC\s*\d+/i.test(flat);
          const triggers = Math.max(1, (effectiveCrNum <= 4 ? 2 : effectiveCrNum <= 12 ? 3 : 4) - (hasSave ? 1 : 0));
          onHitDpr += d * triggers * (hasSave ? 0.5 : 0.75);
        }
      }
      if (/^action surge\b/i.test(cleanName)) hasActionSurge = true;
      if (/\bmoves at least \d+ (?:feet|ft\.?) (?:straight|in a straight line) toward\b/i.test(flat)) {
        const cExtra = flat.match(/\btakes an extra (\d+)\s*(?:\(([^)]+)\))?\s+[a-z]+\s+damage/i);
        if (cExtra) {
          const expr = cExtra[2]?.replace(/\s+/g, "");
          chargeExtraDmg = Math.max(
            chargeExtraDmg,
            expr && isRollable(expr) ? averageOf(expr) : parseInt(cExtra[1], 10)
          );
        }
        const cBonus = flat.match(
          /\bcan make (?:one|another) ([A-Za-z\u2019' -]+?) attack against it as a bonus action/i
        );
        if (cBonus) chargeBonusRef = cBonus[1].trim();
      }
      if (/\b(?:transparent|false appearance|invisibility)\b/i.test(cleanName)) {
        hasStealthUtility = true;
      }
      if (/\booze cube|corrosive\b/i.test(cleanName)) {
        hasEngulfOrCorrode = true;
      }
      if (/innate spellcasting/i.test(fname)) hasInnateSpellcasting = true;
      if (/\bis a \d+(?:st|nd|rd|th)-(?:level|circle) spellcaster\b/i.test(flat)) {
        hasSlottedSpellcasting = true;
        const est = estimateSlottedSpellcaster(flat);
        if (est) {
          bestLimited = Math.max(bestLimited, est.burstDpr);
          bestAtWill = Math.max(bestAtWill, est.sustainedDpr);
          hasActiveAction = true;
        }
      }
    }

    if (ftype === "reaction") {
      if (
        /\b(?:parry|uncanny dodge|shield)\b/i.test(cleanName) ||
        /\b(?:adds? \d+ to its AC|increasing its AC by \d+|halves the attack'?s damage|damage .* takes .* is reduced by half)\b/i.test(
          flat
        )
      ) {
        hasParryOrDodge = true;
      }
      if (
        /\b(?:ally|friendly creature|another creature)\b/i.test(flat) &&
        /\b(?:take the damage instead|taking the damage instead|adds? \d+ to .* AC|imposes? disadvantage|becomes the (?:new )?target)\b/i.test(
          flat
        )
      ) {
        hasAllyProtect = true;
      }
      if (/^rampage$/i.test(cleanName)) {
        const rAtk = flat.match(/\bmake one ([A-Za-z\u2019' -]+?) attack\b/i);
        if (rAtk && !chargeBonusRef) chargeBonusRef = rAtk[1].trim();
      }
      const addHit = flat.match(/\bhits with .+? it can add (\d+)\s*(?:\(([^)]+)\))?\s+[a-z]+\s+damage/i);
      if (addHit) {
        const expr = addHit[2]?.replace(/\s+/g, "");
        reactionHitRiderDmg = Math.max(
          reactionHitRiderDmg,
          expr && isRollable(expr) ? averageOf(expr) : parseInt(addHit[1], 10)
        );
      }
    }

    if (ftype === "bonus") {
      const d = extractClauseDamage(flat, { enlarged: hasEnlargeBonus });
      if (d > 0 && /\b(?:to hit|DC\s*\d+)\b/i.test(flat)) {
        bonusDpr = Math.max(bonusDpr, isLimited ? d / 3 : d);
        hasActiveAction = true;
      }
      if (/^rampage$/i.test(cleanName)) {
        const rAtk = flat.match(/\bmake one ([A-Za-z\u2019' -]+?) attack\b/i);
        if (rAtk && !chargeBonusRef) chargeBonusRef = rAtk[1].trim();
      }
      if (/\b(?:friendly creatures?|allies|ally)\b[^.]*?\b(?:reaction|advantage on .* attack)\b/i.test(flat)) {
        hasAllyCommand = true;
      }
      if (/\bregains?\b[^.]{0,40}\b(?:HP|hit points)\b/i.test(flat)) {
        hasBonusOrAttackHeal = true;
      }
    }

    if (ftype === "action") {
      hasActiveAction = true;
      if (/^invisibility|change shape$/i.test(cleanName)) hasStealthUtility = true;
      if (/^engulf\b/i.test(cleanName)) {
        hasEngulfOrCorrode = true;
        const ongoing = flat.match(/\btakes\s+(\d+)\s*(?:\(([^)]+)\))?\s+[a-z]+\s+damage at the start of each/i);
        if (ongoing) {
          const expr = ongoing[2]?.replace(/\s+/g, "");
          const ongVal = expr && isRollable(expr) ? averageOf(expr) : parseInt(ongoing[1], 10);
          bestAtWill = Math.max(bestAtWill, extractClauseDamage(flat) + ongVal * 0.65);
        }
      }
      if (
        /\b(?:friendly creatures?|allies|ally)\b[^.]*?\b(?:reaction|advantage on .* attack|make one .* attack)\b/i.test(
          flat
        )
      ) {
        hasAllyCommand = true;
      }
      if (/innate spellcasting/i.test(fname)) hasInnateSpellcasting = true;
      if (/spellcasting/i.test(fname)) {
        if (/\bis a \d+(?:st|nd|rd|th)-(?:level|circle) spellcaster\b|\(\d+\s+slots?\)/i.test(flat)) {
          hasSlottedSpellcasting = true;
          const est = estimateSlottedSpellcaster(flat);
          if (est) {
            bestLimited = Math.max(bestLimited, est.burstDpr);
            bestAtWill = Math.max(bestAtWill, est.sustainedDpr);
          }
        }
        continue;
      }
      if (/^(?:[\w\u2019' -]+:\s*)?mul(?:ti|it)attack(?:\s*\([^)]*\))?$/i.test(fname)) continue;

      const isAtk = /[+-]\d+(?:\s+(?:to\s+)?hit\b|\s*,\s*(?:reach|range)\b)/i.test(flat);
      let d = extractClauseDamage(flat, { enlarged: hasEnlargeBonus });

      // Multi-ray actions ("shoots four of the following magical eye rays")
      const rays = flat.match(/\bshoots\s+(two|three|four|five|six|\d+)\s+of the following\b/i);
      if (rays) {
        const nRays = WORD_NUMBERS[rays[1].toLowerCase()] ?? parseInt(rays[1], 10);
        const rayRolls = [...flat.matchAll(/(\d+)\s*\(([^)]+)\)\s+[a-z]+\s+damage/gi)];
        if (rayRolls.length > 0) {
          const avgRay = rayRolls.reduce((s, rm) => s + parseInt(rm[1], 10), 0) / Math.max(rayRolls.length, 6);
          d = Math.max(d, avgRay * nRays);
        }
      } else if (!isAtk && d > 0 && /\bDC\s*\d+/i.test(flat)) {
        // ToV AoE target multiplier:
        // Small area (<=10 ft radius/within, <=30 ft line, <=15 ft cone): 1 failed + 1 saved
        // Larger area: 1 failed + 2 saved
        const isArea =
          /\b(?:each|all|every) creatures?\b|\b\d+-foot[- ](?:cone|line|cube|sphere|radius|emanation|cylinder|square)/i.test(
            flat
          );
        if (isArea) {
          const small = /\bwithin (?:5|10) (?:feet|ft\.?)|(?:10|15)-foot[- ]cone|(?:15|20|30)-foot[- ]line/i.test(flat);
          const savedTargets = small ? 1 : 2;
          const halfOnSave = /\bhalf (?:as much|the) damage\b/i.test(flat);
          d = d * (1 + (halfOnSave ? 0.5 * savedTargets : 0));
        }
      }

      if (isAtk && d > 0) {
        weaponDamages.set(cleanName, d);
        if (/\bregains?\b[^.]{0,40}\b(?:HP|hit points)\b/i.test(flat)) hasBonusOrAttackHeal = true;
        // Hard lock riding directly on a damaging attack = free lock!
        const hitDealt = flat.replace(negatedRe, " ");
        if (HARD_LOCK_CONDITIONS.some((hc) => new RegExp(`\\b${hc}\\b`, "i").test(hitDealt))) {
          freeLock = true;
        }
      }
      if (d > 0) {
        allActionDamages.set(cleanName, d);
        if (isLimited) {
          limitedActionNames.add(cleanName);
          bestLimited = Math.max(bestLimited, d);
        } else {
          bestAtWill = Math.max(bestAtWill, d);
        }
      }

      if (
        /\b(?:summons?|conjures?|calls? (?:forth|up to|\d+)|animates?|creates? [^.]{0,30}?(?:undead|allies|minions|servants|swarms|spawn))\b/i.test(
          flat
        ) &&
        !/\bsummoned by\b/i.test(flat)
      ) {
        hasSummon = true;
      }
    }
  }

  // Incorporate resolved spells / modelled actions when supplied by the CLI loader
  if (input.modelledActions) {
    for (const a of input.modelledActions) {
      hasActiveAction = true;
      if (a.kind === "weapon" || a.kind === "spell-attack") {
        maxHit = maxHit === null ? a.hitBonus : Math.max(maxHit, a.hitBonus);
        const extra = ("extra" in a && a.extra ? a.extra : []).reduce((s, e) => s + averageOf(e.expr), 0);
        const d = averageOf(a.damage.expr) + extra;
        if ("limit" in a && a.limit) bestLimited = Math.max(bestLimited, d);
        else bestAtWill = Math.max(bestAtWill, d);
      } else if (a.kind === "multiattack") {
        const d = a.swings.reduce((sum, sw) => {
          const ex = (sw.extra ?? []).reduce((s, e) => s + averageOf(e.expr), 0);
          return sum + averageOf(sw.damage.expr) + ex;
        }, 0);
        bestAtWill = Math.max(bestAtWill, d);
      } else if (a.kind === "save") {
        maxDc = maxDc === null ? a.dc : Math.max(maxDc, a.dc);
        const raw = averageOf(a.damage.expr);
        if (raw > 0) {
          const mult = a.area ? 1 + (a.onSuccess === "half" ? 1.0 : 0) : 1;
          const d = raw * mult;
          if (a.limit) bestLimited = Math.max(bestLimited, d);
          else bestAtWill = Math.max(bestAtWill, d);
        }
      }
    }
  }

  // Evaluate Multiattack count & damage
  let attackCount = weaponDamages.size > 0 ? 1 : 0;
  for (const f of expandedFeatures) {
    if (/^(?:[\w\u2019' -]+:\s*)?mul(?:ti|it)attack(?:\s*\([^)]*\))?$/i.test(f.name.trim())) {
      const res = evaluateMultiattack(f.text, weaponDamages, allActionDamages, limitedActionNames);
      if (res) {
        attackCount = Math.max(attackCount, res.count);
        bestAtWill = Math.max(bestAtWill, res.damage);
        if (res.limitedDamage) bestLimited = Math.max(bestLimited, res.limitedDamage);
      }
      if (canLock && /\b(?:can (?:also )?use|uses .* then makes)\b/i.test(plain(f.text))) {
        freeLock = true;
      }
    }
  }
  if (input.modelledActions) {
    for (const a of input.modelledActions) {
      if (a.kind === "multiattack") attackCount = Math.max(attackCount, a.swings.length);
    }
  }

  // Legendary actions DPR
  let legendaryDpr = 0;
  const legPoints = input.legendaryPoints ?? 3;
  if (input.legendaryActions && input.legendaryActions.length > 0) {
    let bestPerPoint = 0;
    for (const la of input.legendaryActions) {
      let d = 0;
      if (la.action.kind === "weapon" || la.action.kind === "spell-attack") {
        const ex = ("extra" in la.action && la.action.extra ? la.action.extra : []).reduce(
          (s, e) => s + averageOf(e.expr),
          0
        );
        d = averageOf(la.action.damage.expr) + ex;
      } else if (la.action.kind === "save") {
        d = averageOf(la.action.damage.expr) * (la.action.area ? (la.action.onSuccess === "half" ? 1.5 : 1) : 1);
      }
      bestPerPoint = Math.max(bestPerPoint, d / Math.max(1, la.cost));
    }
    legendaryDpr = bestPerPoint * legPoints;
  }
  {
    // Pure parse of legendary features (handles "makes one Grave Strike or Sickening Ray attack" too)
    let bestPerPoint = 0;
    for (const f of expandedFeatures) {
      if ((f.type ?? "").toLowerCase() !== "legendary") continue;
      const cost = parseInt(f.name.match(/\(Costs (\d+) Actions?\)/i)?.[1] ?? "1", 10);
      const flat = plain(f.text);
      let d = extractClauseDamage(flat);
      if (d === 0) {
        const ref = flat.match(/\bmakes (?:an?|one) (.+?) attack\b/i)?.[1];
        if (ref) {
          for (const alt of ref.split(/\s+or\s+/i)) {
            const want = stemAttack(alt);
            if (!want) continue;
            for (const [k, v] of weaponDamages) {
              if (stemAttack(k) === want) d = Math.max(d, v);
            }
          }
        }
      }
      const oncePerRound = /\bcan['\u2019]?t take this action again until\b/i.test(flat);
      if (oncePerRound) {
        bestPerPoint = Math.max(bestPerPoint, d / legPoints);
      } else {
        bestPerPoint = Math.max(bestPerPoint, d / Math.max(1, cost));
      }
    }
    legendaryDpr = Math.max(legendaryDpr, bestPerPoint * legPoints);
  }

  const condMult = multiConditionTurn ? 1.08 : multiRoundCondition ? 1.05 : 1.0;
  const advMult = hasAlwaysAdvantage ? 1.05 : hasPackTactics ? 1.03 : 1.0;

  let chargeBonusDmg = 0;
  if (chargeBonusRef) {
    const want = stemAttack(chargeBonusRef);
    for (const [k, v] of weaponDamages) {
      if (stemAttack(k) === want) chargeBonusDmg = Math.max(chargeBonusDmg, v);
    }
  }
  const effectiveBonusDpr = bonusDpr + reactionHitRiderDmg + chargeBonusDmg * 0.5;
  const round1Peak = Math.max(bestLimited, bestAtWill * (hasActionSurge ? 2 : 1) + chargeExtraDmg);

  const sustainedRaw = bestAtWill + effectiveBonusDpr + legendaryDpr + onHitDpr;
  const burstRaw = round1Peak + effectiveBonusDpr + legendaryDpr + onHitDpr;
  const sustainedDpr = Math.round(sustainedRaw * condMult * advMult * 10) / 10;
  const burstDpr = Math.round(burstRaw * condMult * advMult * 10) / 10;
  const dpr3Round = Math.round(((burstRaw + sustainedRaw * 2) / 3) * condMult * advMult * 10) / 10;
  const dprRatio = dprMid > 0 ? Math.round((dpr3Round / dprMid) * 100) / 100 : 1;

  // Role & subrole resolution
  const roleGuess = guessRole({
    name: input.name,
    type: input.type,
    cr: effectiveCrNum,
    ac,
    hp,
    speed: input.stats.speed ?? "",
    features: input.features,
    actions: input.modelledActions ?? [],
  });
  const writtenSub = parseSubrole(input.subrole);
  const writtenRole = parseRole(input.role) ?? (writtenSub ? roleOfSubrole(writtenSub) : undefined);
  const finalRole = writtenRole ?? roleGuess.role;
  const finalSubrole =
    writtenSub && roleOfSubrole(writtenSub) === finalRole
      ? writtenSub
      : writtenRole
        ? bestSubrole(roleGuess, writtenRole)
        : roleGuess.subrole;

  // Official ToV Hit Points Adjustment Table
  const parsedDef = defencesOf(
    { resistant: input.stats.resistant, immune: input.stats.immune, vulnerable: input.stats.vulnerable },
    (traitName) =>
      input.features.find((f) => f.name.trim().toLowerCase().endsWith(traitName.trim().toLowerCase()))?.text
  );
  const adjustments: HpAdjustment[] = [];
  const pushAdj = (pct: number, reason: string) => {
    if (pct !== 0) adjustments.push({ pct, reason });
  };

  if (ac < row.acMin)
    pushAdj((row.acMin - ac) * 5, `AC ${ac} is ${row.acMin - ac} below CR ${row.crText} min (${row.acMin})`);
  if (ac > row.acMax)
    pushAdj(-(ac - row.acMax) * 5, `AC ${ac} is ${ac - row.acMax} above CR ${row.crText} max (${row.acMax})`);
  if (movement.walk < 30 && movement.fly < 30 && movement.swim < 30) {
    pushAdj(5, "primary speed below 30 ft.");
  }
  if (parsedDef.vulnerable.length > 0) {
    pushAdj(
      parsedDef.vulnerable.length * 8,
      `${parsedDef.vulnerable.length} damage vulnerabilit${parsedDef.vulnerable.length === 1 ? "y" : "ies"}`
    );
  }
  const condDefs = new Set([...parsedDef.conditionImmune, ...parsedDef.conditionResistant]).size;
  if (condDefs >= 3) pushAdj(-5, `${condDefs} condition resistances/immunities`);

  const dmgDefs = new Set([...parsedDef.immune, ...parsedDef.resistant]);
  const hasNonmagicalBps = [...dmgDefs].some((d) => d.startsWith("nonmagical"));
  const elementalDefCount =
    [...dmgDefs].filter((d) => !d.startsWith("nonmagical")).length + (hasNonmagicalBps && effectiveCrNum < 17 ? 1 : 0);
  if (effectiveCrNum < 8 && elementalDefCount === 1 && hasNonmagicalBps) {
    pushAdj(-10, "nonmagical weapon resistance below CR 8");
  } else if (elementalDefCount === 1 && effectiveCrNum <= 19) {
    pushAdj(-5, "1 damage resistance/immunity");
  } else if (elementalDefCount >= 2) {
    pushAdj(-Math.floor(elementalDefCount / 2) * 8, `${elementalDefCount} damage resistances/immunities`);
  }

  if (hasMagicResistance) pushAdj(-5, "Magic Resistance");
  if (legendaryResistance > 0) pushAdj(-5, `Legendary Resistance (${legendaryResistance}/Day)`);
  if (hasUndeadFortitude) pushAdj(-5, "Undead Fortitude");
  if (hasBonusOrAttackHeal) pushAdj(-5, "self-healing on attack or bonus action");
  if (regenHp > 0) {
    const unit = effectiveCrNum <= 12 ? 8 : 5;
    pushAdj(-Math.max(1, Math.floor(regenHp / 5)) * unit, `Regeneration (${regenHp} HP/turn)`);
  }
  if (hasSummon) pushAdj(-10, "summons or creates allies");
  if (movement.traits.includes("flyby")) pushAdj(-10, "Flyby");
  if (hasEvasion) pushAdj(-10, "Evasion");
  if (hasParryOrDodge) pushAdj(-10, "defensive AC/damage-halving reaction");
  if (freeLock) pushAdj(-10, "turn-denying lockdown without losing damage");
  if (hasDamageTransfer) pushAdj(-35, "Damage Transfer");
  if (hasLimitedMagicImmunity) pushAdj(-40, "Limited Magic Immunity");

  const rawAdjSum = adjustments.reduce((s, a) => s + a.pct, 0);
  const clampedAdj = Math.max(-65, Math.min(65, rawAdjSum));
  const expectedHp = Math.max(1, Math.round(row.hp * (1 + clampedAdj / 100)));
  const hpRatio = expectedHp > 0 ? Math.round((hp / expectedHp) * 100) / 100 : 1;
  const rawHpRatio = row.hp > 0 ? Math.round((hp / row.hp) * 100) / 100 : 1;

  const acDelta = ac < row.acMin ? ac - row.acMin : ac > row.acMax ? ac - row.acMax : 0;

  const archetype = resolveArchetypeBaseline({
    cr: effectiveCrNum,
    typeLine: input.type ?? "",
    role: finalRole,
    subrole: finalSubrole,
    tags: roleGuess.tags,
    rawAdjSum,
    acDelta,
    hasAllyProtect,
    dprRatio,
    rangedDistance,
    movement,
    hasSummon,
    hasAllyCommand,
    hasEngulfOrCorrode,
    hasStealthUtility,
  });

  // Effective Defensive, Offensive, and Composite CR
  const normalizedHp = hp / Math.max(0.35, 1 + clampedAdj / 100);
  const defRow = defensiveCrOf(normalizedHp);
  // Give control/leader/niche-utility creatures partial offensive credit when they carry appropriate save DCs, summons, or hazard traits
  const supportFloorDpr =
    (finalRole === "controller" && (canLock || areaControl)) ||
    archetype.id === "command-summoner" ||
    archetype.id === "engulf-ooze" ||
    archetype.id === "utility-companion"
      ? Math.max(dpr3Round, dprMid * 0.75)
      : dpr3Round;
  const offRow = offensiveCrOf(supportFloorDpr, maxHit, maxDc);
  const defStep = crStep(defRow.cr);
  const offStep = crStep(offRow.cr);
  const effStep = Math.round((defStep + offStep) / 2);
  const effRow = crRowAtStep(effStep);
  const printedStep = crStep(effectiveCrNum);
  const stepDelta = crNum === null ? 0 : effStep - printedStep;

  const atkDelta =
    maxHit === null ? null : maxHit < row.atkMin ? maxHit - row.atkMin : maxHit > row.atkMax ? maxHit - row.atkMax : 0;
  const dcDelta =
    maxDc === null ? null : maxDc < row.dcMin ? maxDc - row.dcMin : maxDc > row.dcMax ? maxDc - row.dcMax : 0;

  const flags: BalanceFlag[] = [];

  if (crNum === null) {
    if (scalingSummon) {
      flags.push({
        code: "scaling-summon",
        severity: "info",
        message:
          "Formula-scaled summon/companion (CR —): consider authoring as `rpg stat.summon` rather than `stat.monster`.",
      });
    }
    return {
      status: "non-cr",
      sourceKind,
      cr: {
        printed: input.cr ?? "—",
        numeric: null,
        defensive: "—",
        offensive: "—",
        effective: "—",
        stepDelta: 0,
      },
      role: { role: finalRole, subrole: finalSubrole, tags: roleGuess.tags, written: !!writtenRole },
      stats: {
        pb: 2,
        ac: { value: ac, range: [row.acMin, row.acMax], delta: 0 },
        hp: { value: hp, tableBase: 0, adjustmentPct: 0, adjustments: [], expected: hp, ratio: 1, rawRatio: 1 },
        attackBonus: { value: maxHit, range: [row.atkMin, row.atkMax], delta: null },
        saveDc: { value: maxDc, range: [row.dcMin, row.dcMax], delta: null },
        perception,
        stealth,
      },
      movement,
      offense: {
        attackCount,
        attacksTwiceOrMore: attackCount >= 2,
        meleeReach,
        rangedDistance,
        sustainedDpr,
        burstDpr,
        dpr3Round,
        dprRange: [0, 0],
        dprRatio: 1,
        bonusDpr,
        legendaryDpr,
        onHitDpr: Math.round(onHitDpr * 10) / 10,
      },
      control: {
        canLock,
        freeLock,
        hardConditions: [...hardSet],
        softConditions: [...softSet],
        forcedMovement,
        areaControl,
      },
      flags,
      summary: scalingSummon ? "Formula-scaled summon (no fixed CR)." : "No numeric Challenge Rating.",
    };
  }

  // Flag checks for numeric-CR creatures (evaluated against the creature's Niche Archetype Baseline)
  const tolerance = archetype;
  const archLabel =
    archetype.id === "standard" ? `${finalRole}/${finalSubrole}` : `${archetype.label} [${finalRole}/${finalSubrole}]`;

  if (!hasActiveAction) {
    const harmlessCritter = effectiveCrNum === 0 && hp <= 15 && input.features.length > 0;
    if (!harmlessCritter) {
      flags.push({
        code: "missing-actions",
        severity: "error",
        message: "Statblock has no actions (likely truncated during PDF import or incomplete template block).",
      });
    }
  }
  if (hasCorruptedText) {
    flags.push({
      code: "corrupted-text",
      severity: "error",
      message:
        "Contains template delta headings (`Modified Trait:` / `Modified Action:`) instead of standalone features.",
    });
  }

  if (effectiveCrNum >= 0.5 && hpRatio < tolerance.hpFloor) {
    flags.push({
      code: "undertuned-hp",
      severity: hpRatio < tolerance.hpFloor * 0.8 ? "error" : "warn",
      message: `HP ${hp} is ${Math.round((1 - hpRatio) * 100)}% below ToV CR ${row.crText} expected ~${expectedHp} (${archLabel} floor ${Math.round(tolerance.hpFloor * 100)}%).`,
    });
  } else if (effectiveCrNum >= 1 && hpRatio > tolerance.hpCeiling) {
    flags.push({
      code: "overtuned-hp",
      severity: "warn",
      message: `HP ${hp} is ${Math.round((hpRatio - 1) * 100)}% above ToV CR ${row.crText} expected ~${expectedHp} (${archLabel} ceiling ${Math.round(tolerance.hpCeiling * 100)}%).`,
    });
  }

  if (effectiveCrNum >= 0.5 && tolerance.dprFloor > 0 && dprRatio < tolerance.dprFloor && hasActiveAction) {
    flags.push({
      code: "undertuned-dpr",
      severity: dprRatio < tolerance.dprFloor * 0.65 ? "error" : "warn",
      message: `3-round DPR ${dpr3Round} is below ToV CR ${row.crText} target ${row.dprMin}–${row.dprMax} (${Math.round(dprRatio * 100)}% of midpoint; ${archLabel} floor ${Math.round(tolerance.dprFloor * 100)}%).`,
    });
  } else if (effectiveCrNum >= 1 && dprRatio > tolerance.dprCeiling) {
    flags.push({
      code: "overtuned-dpr",
      severity: "warn",
      message: `3-round DPR ${dpr3Round} is ${Math.round(dprRatio * 100)}% of ToV CR ${row.crText} midpoint (${row.dprMin}–${row.dprMax}).`,
    });
  }

  if (effectiveCrNum >= 1 && atkDelta !== null && atkDelta <= -2) {
    flags.push({
      code: "low-attack-bonus",
      severity: "warn",
      message: `Attack bonus ${maxHit! >= 0 ? "+" : ""}${maxHit} is below ToV CR ${row.crText} range (+${row.atkMin} to +${row.atkMax}).`,
    });
  } else if (effectiveCrNum >= 1 && atkDelta !== null && atkDelta >= 3) {
    flags.push({
      code: "high-attack-bonus",
      severity: "info",
      message: `Attack bonus +${maxHit} exceeds ToV CR ${row.crText} range (+${row.atkMin} to +${row.atkMax}).`,
    });
  }

  if (
    effectiveCrNum >= 1 &&
    dcDelta !== null &&
    dcDelta <= -3 &&
    (finalRole === "controller" || roleGuess.tags.includes("caster"))
  ) {
    flags.push({
      code: "low-save-dc",
      severity: "warn",
      message: `Save DC ${maxDc} is below ToV CR ${row.crText} range (${row.dcMin}–${row.dcMax}).`,
    });
  } else if (effectiveCrNum >= 1 && dcDelta !== null && dcDelta >= 3) {
    flags.push({
      code: "high-save-dc",
      severity: "info",
      message: `Save DC ${maxDc} exceeds ToV CR ${row.crText} range (${row.dcMin}–${row.dcMax}).`,
    });
  }

  if (
    effectiveCrNum >= 2 &&
    attackCount === 1 &&
    archetype.id !== "swarm-troop" &&
    archetype.id !== "engulf-ooze" &&
    !roleGuess.tags.includes("caster") &&
    dprRatio < 0.85 &&
    (finalRole === "soldier" || finalRole === "striker")
  ) {
    flags.push({
      code: "single-attack",
      severity: "warn",
      message: `Makes only 1 attack/turn at CR ${row.crText} (84% of ToV CR >= 1/2 foes have Multiattack) with ${dpr3Round} DPR vs ${row.dprMin}–${row.dprMax}.`,
    });
  }

  if (hasSlottedSpellcasting) {
    flags.push({
      code: "slotted-spellcasting",
      severity: "warn",
      message: "Uses legacy 5e class-level spell slots instead of ToV `At will` / `N/day` action-only Spellcasting.",
    });
  } else if (hasInnateSpellcasting && sourceKind !== "official-tov") {
    flags.push({
      code: "innate-spellcasting",
      severity: "info",
      message: "Uses 5e `Innate Spellcasting` naming; ToV unifies monster magic under the `Spellcasting` action.",
    });
  }

  if (sourceKind !== "official-tov") {
    const typeCheck = checkMissingTypeResilience(input.type ?? "", input.stats, input.features, hp);
    if (typeCheck.missingResilience) {
      flags.push({
        code: "missing-type-resilience",
        severity: "info",
        message: `Lacks standard ToV creature-type trait: ${typeCheck.missingResilience}.`,
      });
    }
    if (typeCheck.oddSwarmHp) {
      flags.push({
        code: "odd-swarm-hp",
        severity: "info",
        message: `Swarm has odd HP (${hp}); ToV swarms always use even HP for clean half-HP thresholds.`,
      });
    }
  }

  // Overall status classification
  let status: BalanceStatus = "balanced";
  const hasBroken = flags.some((f) => f.code === "missing-actions" || f.code === "corrupted-text");
  const hasUnder =
    flags.some((f) => f.code === "undertuned-hp" || f.code === "undertuned-dpr") ||
    (effectiveCrNum >= 1 &&
      stepDelta <= -2 &&
      (hpRatio < tolerance.hpFloor + 0.05 || dprRatio < tolerance.dprFloor + 0.08));
  const hasOver = flags.some((f) => f.code === "overtuned-hp" || f.code === "overtuned-dpr") && stepDelta >= 2;
  const hasConversion = flags.some(
    (f) => f.code === "slotted-spellcasting" || f.code === "missing-type-resilience" || f.code === "innate-spellcasting"
  );

  if (hasBroken) status = "broken";
  else if (hasUnder) status = "undertuned";
  else if (hasOver) status = "overtuned";
  else if (hasConversion && sourceKind !== "official-tov") status = "needs-conversion";

  const summary =
    status === "balanced"
      ? `Matches ToV CR ${row.crText} (${finalRole}/${finalSubrole}): HP ${hp}/~${expectedHp}, DPR ${dpr3Round} (${row.dprMin}–${row.dprMax}).`
      : flags
          .map((f) => f.message)
          .slice(0, 3)
          .join(" ");

  return {
    status,
    sourceKind,
    cr: {
      printed: row.crText,
      numeric: crNum,
      defensive: defRow.crText,
      offensive: offRow.crText,
      effective: effRow.crText,
      stepDelta,
    },
    role: {
      role: finalRole,
      subrole: finalSubrole,
      tags: roleGuess.tags,
      written: !!writtenRole,
    },
    archetype,
    stats: {
      pb: row.pb,
      ac: { value: ac, range: [row.acMin, row.acMax], delta: acDelta },
      hp: {
        value: hp,
        tableBase: row.hp,
        adjustmentPct: clampedAdj,
        adjustments,
        expected: expectedHp,
        ratio: hpRatio,
        rawRatio: rawHpRatio,
      },
      attackBonus: { value: maxHit, range: [row.atkMin, row.atkMax], delta: atkDelta },
      saveDc: { value: maxDc, range: [row.dcMin, row.dcMax], delta: dcDelta },
      perception,
      stealth,
    },
    movement,
    offense: {
      attackCount,
      attacksTwiceOrMore: attackCount >= 2,
      meleeReach,
      rangedDistance,
      sustainedDpr,
      burstDpr,
      dpr3Round,
      dprRange: [row.dprMin, row.dprMax],
      dprRatio,
      bonusDpr,
      legendaryDpr,
      onHitDpr: Math.round(onHitDpr * 10) / 10,
    },
    control: {
      canLock,
      freeLock,
      hardConditions: [...hardSet],
      softConditions: [...softSet],
      forcedMovement,
      areaControl,
    },
    flags,
    summary,
  };
}

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/**
 * Compares a monster's metrics against the empirical Official ToV cohort at the same CR and subrole
 * (falling back to same CR + role, or ±1 CR step when exact peers are fewer than 2).
 */
export function compareToOfficialCohort(
  target: NicheCandidate,
  officialPool: NicheCandidate[]
): CohortComparison | null {
  const targetCr = target.balance.cr.numeric;
  if (targetCr === null) return null;
  const targetStep = crStep(targetCr);
  const { role, subrole } = target.balance.role;

  let scope: CohortComparison["cohortScope"] = "exact-subrole";
  let peers = officialPool.filter(
    (o) =>
      o.note !== target.note &&
      o.balance.cr.numeric !== null &&
      crStep(o.balance.cr.numeric) === targetStep &&
      o.balance.role.role === role &&
      o.balance.role.subrole === subrole
  );

  if (peers.length < 2) {
    scope = "same-role";
    peers = officialPool.filter(
      (o) =>
        o.note !== target.note &&
        o.balance.cr.numeric !== null &&
        Math.abs(crStep(o.balance.cr.numeric) - targetStep) <= 1 &&
        o.balance.role.role === role &&
        o.balance.role.subrole === subrole
    );
  }
  if (peers.length < 2) {
    scope = "same-role";
    peers = officialPool.filter(
      (o) =>
        o.note !== target.note &&
        o.balance.cr.numeric !== null &&
        crStep(o.balance.cr.numeric) === targetStep &&
        o.balance.role.role === role
    );
  }
  if (peers.length === 0) {
    scope = "same-cr";
    peers = officialPool.filter(
      (o) =>
        o.note !== target.note &&
        o.balance.cr.numeric !== null &&
        Math.abs(crStep(o.balance.cr.numeric) - targetStep) <= 1
    );
  }
  if (peers.length === 0) return null;

  const medHp = Math.round(median(peers.map((p) => p.balance.stats.hp.value)));
  const medEffHp = Math.round(median(peers.map((p) => p.balance.stats.hp.ratio)) * 100) / 100;
  const medAc = Math.round(median(peers.map((p) => p.balance.stats.ac.value)) * 10) / 10;
  const medDpr = Math.round(median(peers.map((p) => p.balance.offense.dpr3Round)) * 10) / 10;
  const multiShare =
    Math.round((peers.filter((p) => p.balance.offense.attacksTwiceOrMore).length / peers.length) * 100) / 100;
  const lockShare = Math.round((peers.filter((p) => p.balance.control.canLock).length / peers.length) * 100) / 100;

  return {
    cohortScope: scope,
    peerCount: peers.length,
    samplePeers: peers.slice(0, 5).map((p) => p.basename),
    medianHp: medHp,
    medianEffectiveHpRatio: medEffHp,
    medianAc: medAc,
    medianDpr3Round: medDpr,
    multiattackShare: multiShare,
    lockShare,
    hpVsCohortRatio: medHp > 0 ? Math.round((target.balance.stats.hp.value / medHp) * 100) / 100 : 1,
    dprVsCohortRatio: medDpr > 0 ? Math.round((target.balance.offense.dpr3Round / medDpr) * 100) / 100 : 1,
  };
}

/** Normalizes a monster name so `Bard, A`, `Bard ᴷ`, `Giant Honey Bee ᴷ`, and `Honey Bee, Giant` collide cleanly while keeping anatomical `Type N` castes distinct. */
export function canonicalMonsterName(raw: string): string {
  return raw
    .replace(/[ᴰºᴷ]/g, "")
    .replace(/\(\s*(type\s+\w+)\s*\)/gi, ", $1")
    .replace(/\([^)]*\)/g, "")
    .replace(/,\s*A\s*$/i, "")
    .trim()
    .toLowerCase()
    .replace(/^([^,]+),\s*(?!type\s+\w+\b)(.+)$/i, "$2 $1")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

const NOVELTY_NAMES =
  /\b(?:tetrahedrooze|hexahedrooze|octahedrooze|decahedrooze|dodecahedrooze|icosahedrooze|gelatinooze|garlycanthrope|space hamsters|minimic|mirrormic|koboldzilla|kobold mech|rakitten|pygmy rakshasa mewling)\b/i;

const BOSS_PART_NAMES =
  /\b(?:brood chrysalis|tavern mimic brain|decrepit hyphan|vigorous hyphan|tar-rasque brittlebone|janky koboldzilla|tuned koboldzilla)\b/i;

const CAMPAIGN_NAMED_NPCS = new Set([
  "bundelle wobblecog",
  "crookley benth",
  "durignal steelhewer",
  "enxiir",
  "falyntar",
  "iwyn",
  "maerla vocht",
  "muirdram warcrag",
]);

/**
 * Evaluates every monster in the bestiary pool for niche saturation, exact/near duplicates,
 * adventure boss-part props, novelty joke entries, and scaling summons stored as `stat.monster`.
 */
export function analyzeBestiaryNiches(pool: NicheCandidate[]): Map<string, NicheFlag[]> {
  const out = new Map<string, NicheFlag[]>();
  const add = (note: string, flag: NicheFlag) => {
    out.set(note, [...(out.get(note) ?? []), flag]);
  };

  // Group by canonical creature name
  const byName = new Map<string, NicheCandidate[]>();
  for (const c of pool) {
    const key = canonicalMonsterName(c.basename);
    byName.set(key, [...(byName.get(key) ?? []), c]);
  }

  for (const [, group] of byName) {
    if (group.length <= 1) continue;
    const officials = group.filter((g) => g.balance.sourceKind === "official-tov");
    const adapted = group.filter((g) => g.balance.sourceKind !== "official-tov");

    if (officials.length > 0 && adapted.length > 0) {
      for (const a of adapted) {
        add(a.note, {
          kind: "duplicate-official",
          reason: `Superseded by official ToV statblock (${officials.map((o) => `${o.basename} [CR ${o.balance.cr.printed}]`).join(", ")}).`,
          peers: officials.map((o) => o.basename),
        });
      }
    } else if (officials.length > 1) {
      // Check cross-folder or suffix duplicates among official notes (e.g. Selkie vs Selkie ᴷ, druid-forms vs steeds)
      const primary =
        officials.find((o) => !/[ᴷᴰº]/.test(o.basename) && (o.folder.startsWith("families/") || o.folder === "npcs")) ??
        officials[0];
      for (const dup of officials) {
        if (dup.note === primary.note) continue;
        add(dup.note, {
          kind: "duplicate-folder",
          reason: `Duplicate of ${primary.basename} (${primary.folder}); keep one canonical note and transclude or alias if needed.`,
          peers: [primary.basename],
        });
      }
    } else if (adapted.length > 1) {
      // Multiple adapted versions of the same creature (e.g. Performer ᴰ vs Performer ᴷ, Yuan-ti Malison Type 1/2/3)
      const [keep, ...rest] = adapted;
      for (const dup of rest) {
        add(dup.note, {
          kind: "duplicate-adapted",
          reason: `Multiple adapted statblocks cover this exact creature alongside ${keep.basename}; consolidate or keep one.`,
          peers: [keep.basename],
        });
      }
    }
  }

  // Per-monster structural / thematic / niche-crowding checks
  const isMainFolder = (folder: string) => folder.startsWith("families/") || folder === "npcs";
  const familyOfficial = pool.filter((c) => isMainFolder(c.folder) && c.balance.sourceKind === "official-tov");

  for (const c of pool) {
    const clean = canonicalMonsterName(c.basename);
    const isReviewed = c.balance.status === "reviewed";
    if (c.balance.flags.some((f) => f.code === "scaling-summon")) {
      add(c.note, {
        kind: "scaling-summon",
        reason: "Spell/item summon with formula AC/HP (`CR —`) filed as `stat.monster` instead of `stat.summon`.",
      });
    }
    if (!isReviewed && BOSS_PART_NAMES.test(clean)) {
      add(c.note, {
        kind: "boss-part",
        reason:
          "Encounter-specific boss phase, organ, or CR-cloned variant from a single hunt module rather than a reusable bestiary creature.",
      });
    } else if (!isReviewed && NOVELTY_NAMES.test(clean)) {
      add(c.note, {
        kind: "novelty",
        reason:
          "Novelty/pun creature (dice-shaped ooze, pun lycanthrope, or joke swarm) that clashes with standard ToV tone outside comedic one-shots.",
      });
    } else if (!isReviewed && CAMPAIGN_NAMED_NPCS.has(clean)) {
      add(c.note, {
        kind: "campaign-npc",
        reason:
          "Book-specific named NPC built around 3rd-party rune items and 2014 spell slots; generic ToV NPCs + lineage/role templates fill this slot.",
      });
    }

    // Crowded niche check: adapted creature in families/ where >= 3 Official ToV creatures already occupy
    // the exact same (CR, creatureType, role, subrole) and this statblock adds no unique control/summon/teleport hook.
    if (
      !isReviewed &&
      isMainFolder(c.folder) &&
      c.balance.sourceKind !== "official-tov" &&
      c.balance.cr.numeric !== null
    ) {
      const exactPeers = familyOfficial.filter(
        (o) =>
          o.balance.cr.numeric === c.balance.cr.numeric &&
          o.creatureType === c.creatureType &&
          o.balance.role.role === c.balance.role.role &&
          o.balance.role.subrole === c.balance.role.subrole
      );
      const hasDistinctHook =
        c.balance.control.canLock ||
        c.balance.movement.teleport > 0 ||
        c.balance.movement.fly > 0 ||
        c.balance.movement.burrow > 0 ||
        c.balance.role.tags.includes("caster") ||
        c.balance.role.tags.includes("legendary");

      if (exactPeers.length >= 3 && !hasDistinctHook) {
        add(c.note, {
          kind: "crowded-niche",
          reason: `Crowded CR ${c.balance.cr.printed} ${c.creatureType} ${c.balance.role.role}/${c.balance.role.subrole} niche already covered by ${exactPeers.length} official ToV statblocks (${exactPeers
            .slice(0, 4)
            .map((p) => p.basename)
            .join(", ")}) without a distinct mobility, spellcasting, or lockdown hook.`,
          peers: exactPeers.map((p) => p.basename),
        });
      }
    }
  }

  return out;
}
