/**
 * A companion's statblock (`rpg stat.companion`): a bonded creature from
 * Stibbles' Codex of Companions (or an adopted bestiary pet) that carries a
 * Personality and grows over time through Bond Strength (1–20), Bonus Hit Dice,
 * Bond Boons, and Ability Training — never an enemy CR encounter monster.
 *
 * Pure domain module: no Obsidian runtime or I/O.
 */

import type { AbilityScores, ResolvedStatFeature, StatFeatureEntry } from "./types";

function formatModifier(value: number): string {
  return value >= 0 ? `+${value}` : String(value);
}

export const ABILITY_KEYS = ["str", "dex", "con", "int", "wis", "cha"] as const;
export type AbilityKey = (typeof ABILITY_KEYS)[number];

export const CLEVER_SKILLS = ["Arcana", "Insight", "Nature", "Perception", "Stealth", "Survival"] as const;
export type CleverSkill = (typeof CLEVER_SKILLS)[number];

export const ANCIENT_ELEMENTS = ["acid", "cold", "fire", "lightning", "poison"] as const;
export const DURABILITY_DAMAGE_TYPES = [
  "acid",
  "bludgeoning",
  "cold",
  "fire",
  "force",
  "lightning",
  "necrotic",
  "piercing",
  "poison",
  "psychic",
  "radiant",
  "slashing",
  "thunder",
] as const;

export const RARITY_TRACKING_DC: Record<string, number> = {
  "very common": 8,
  common: 12,
  uncommon: 15,
  rare: 18,
  "very rare": 20,
};

export interface TamingTierInfo {
  tier: string;
  dc: number;
  successes: number;
  note?: string;
}

const TAMING_TIERS: Array<{ key: string; label: string; dc: number; successes: number }> = [
  { key: "very easy", label: "Very Easy", dc: 8, successes: 1 },
  { key: "easy", label: "Easy", dc: 12, successes: 2 },
  { key: "average", label: "Average", dc: 16, successes: 3 },
  { key: "hard", label: "Hard", dc: 20, successes: 4 },
  { key: "very hard", label: "Very Hard", dc: 25, successes: 5 },
];

export function parseRarityDc(rarity?: string): number | undefined {
  if (!rarity) return undefined;
  return RARITY_TRACKING_DC[rarity.trim().toLowerCase()];
}

export function parseTamingInfo(taming?: string): TamingTierInfo | undefined {
  if (!taming) return undefined;
  const trimmed = taming.trim();
  const lower = trimmed.toLowerCase();
  // Match longest keys first ("very easy" before "easy", "very hard" before "hard").
  const sorted = [...TAMING_TIERS].sort((a, b) => b.key.length - a.key.length);
  for (const t of sorted) {
    if (lower.startsWith(t.key)) {
      const rest = trimmed.slice(t.key.length).trim();
      const note = rest.replace(/^\(|\)$/g, "").trim() || undefined;
      return { tier: t.label, dc: t.dc, successes: t.successes, ...(note ? { note } : {}) };
    }
  }
  return undefined;
}

export interface CompanionPersonalityDef {
  name: string;
  category: "common" | "evil";
  roll: number;
  /** +1 (capped at score 20) / -1 (floored at score 2) score adjustments. */
  scoreMods?: Partial<Record<AbilityKey, number>>;
  acBonus?: number;
  attackBonus?: number;
  damageBonus?: number;
  initiativeBonus?: number;
  /** Adjustment to walking speed in feet (e.g. -5 for Relaxed). */
  speedDelta?: number;
  /** Adjustment to starting Bond Strength (e.g. +2 Friendly, -2 Aggressive/Cruel). */
  startingBondDelta?: number;
  /** Skill bonuses/penalties by skill name (e.g. { Stealth: 2, Athletics: -2 }). */
  skillMods?: Record<string, number>;
  /** True for Clever (+1 to one chosen skill). */
  choosesCleverSkill?: boolean;
  saveAdv?: string[];
  saveDisadv?: string[];
  conditionImmunities?: string[];
  summary: string;
  extraFeature?: {
    name: string;
    type?: "action" | "bonus" | "reaction";
    text: string;
  };
}

export const COMPANION_PERSONALITIES: CompanionPersonalityDef[] = [
  {
    name: "Brave",
    category: "common",
    roll: 1,
    scoreMods: { con: 1, int: -1 },
    saveAdv: ["vs. frightened"],
    saveDisadv: ["DEX"],
    summary:
      "+1 CON (max 20), −1 INT (min 2); advantage on saves vs. [[Frightened|frightened]], disadvantage on DEX saves.",
  },
  {
    name: "Chatty",
    category: "common",
    roll: 2,
    scoreMods: { cha: 1, dex: -1 },
    skillMods: { Stealth: -2 },
    summary: "+1 CHA (max 20), −1 DEX (min 2); −2 to DEX (Stealth) checks; gains the Taunt action.",
    extraFeature: {
      name: "Taunt (1/Short or Long Rest)",
      type: "action",
      text: "The companion taunts one hostile creature that can hear it. The target must succeed on a DC 10 CHA save or have disadvantage on attack rolls until the start of the companion’s next turn.",
    },
  },
  {
    name: "Childish",
    category: "common",
    roll: 3,
    scoreMods: { cha: 1 },
    acBonus: 1,
    attackBonus: -1,
    saveDisadv: ["vs. charmed"],
    summary: "+1 CHA (max 20), +1 AC, −1 penalty to attack rolls, disadvantage on saves vs. [[Charmed|charmed]].",
  },
  {
    name: "Clever",
    category: "common",
    roll: 4,
    scoreMods: { int: 1, str: -1 },
    choosesCleverSkill: true,
    saveDisadv: ["CON"],
    summary: "+1 INT (max 20), −1 STR (min 2); +1 bonus to a chosen study/scout skill; disadvantage on CON saves.",
  },
  {
    name: "Cowardly",
    category: "common",
    roll: 5,
    scoreMods: { dex: 1, str: -1 },
    saveDisadv: ["vs. frightened"],
    summary:
      "+1 DEX (max 20), −1 STR (min 2); gains +15 ft. speed until the end of its next turn after taking damage or becoming [[Frightened|frightened]]; disadvantage on saves vs. [[Frightened|frightened]].",
  },
  {
    name: "Creative",
    category: "common",
    roll: 6,
    scoreMods: { int: 1, con: -1 },
    skillMods: { Perception: -2 },
    summary:
      "+1 INT (max 20), −1 CON (min 2); −2 to WIS (Perception) checks; during a rest, can craft a tiny nonmagical trinket (6-inch cube, worth under 3 gp).",
  },
  {
    name: "Energetic",
    category: "common",
    roll: 7,
    scoreMods: { dex: 1, con: -1 },
    initiativeBonus: 2,
    skillMods: { Perception: -2 },
    summary: "+1 DEX (max 20), −1 CON (min 2); +2 to initiative checks, −2 to WIS (Perception) checks.",
  },
  {
    name: "Friendly",
    category: "common",
    roll: 8,
    scoreMods: { wis: -1 },
    startingBondDelta: 2,
    skillMods: { Persuasion: 2 },
    saveDisadv: ["vs. charmed"],
    summary:
      "+2 starting Bond Strength, −1 WIS (min 2); +2 to CHA (Persuasion) checks, disadvantage on saves vs. [[Charmed|charmed]].",
  },
  {
    name: "Generous",
    category: "common",
    roll: 9,
    scoreMods: { cha: 1, int: -1 },
    summary:
      "+1 CHA (max 20), −1 INT (min 2); up to once per day brings a small found gift worth up to 5 gp; −5 lb. carrying capacity.",
  },
  {
    name: "Grumpy",
    category: "common",
    roll: 10,
    scoreMods: { wis: 1, cha: -1 },
    skillMods: { Persuasion: -2 },
    saveAdv: ["vs. charmed"],
    summary:
      "+1 WIS (max 20), −1 CHA (min 2); advantage on saves vs. [[Charmed|charmed]], −2 to CHA (Persuasion) checks.",
  },
  {
    name: "Hardy",
    category: "common",
    roll: 11,
    scoreMods: { con: 1, dex: -1 },
    conditionImmunities: ["poisoned"],
    summary:
      "+1 CON (max 20), −1 DEX (min 2); immune to [[Poisoned|poisoned]]; requires twice as much food and water (or +10 minutes per short rest if unfed).",
  },
  {
    name: "Impulsive",
    category: "common",
    roll: 12,
    scoreMods: { wis: -1 },
    acBonus: 1,
    saveAdv: ["DEX"],
    summary:
      "+1 AC, −1 WIS (min 2); advantage on DEX saves; up to once per combat (at the GM’s discretion), spends its turn on a harmless whim.",
  },
  {
    name: "Lazy",
    category: "common",
    roll: 13,
    scoreMods: { con: 1, dex: -1 },
    initiativeBonus: -2,
    summary: "+1 CON (max 20), −1 DEX (min 2); magic cannot put it to sleep; −2 to initiative checks.",
  },
  {
    name: "Moody",
    category: "common",
    roll: 14,
    scoreMods: { cha: 1, wis: -1 },
    skillMods: { Performance: 2 },
    saveDisadv: ["vs. charmed"],
    summary:
      "+1 CHA (max 20), −1 WIS (min 2); +2 to CHA (Performance) checks, disadvantage on saves vs. [[Charmed|charmed]].",
  },
  {
    name: "Nervous",
    category: "common",
    roll: 15,
    scoreMods: { con: -1 },
    initiativeBonus: 2,
    skillMods: { Perception: 2 },
    saveDisadv: ["vs. exhaustion"],
    summary:
      "−1 CON (min 2); +2 to WIS (Perception) checks, +2 to initiative checks, disadvantage on saves against exhaustion.",
  },
  {
    name: "Proud",
    category: "common",
    roll: 16,
    scoreMods: { cha: 1, str: -1 },
    skillMods: { Performance: 2 },
    summary: "+1 CHA (max 20), −1 STR (min 2); +2 to CHA (Performance) checks, −10 lb. carrying capacity.",
  },
  {
    name: "Quiet",
    category: "common",
    roll: 17,
    scoreMods: { dex: 1, str: -1 },
    skillMods: { Stealth: 2, Athletics: -2 },
    summary: "+1 DEX (max 20), −1 STR (min 2); +2 to DEX (Stealth) checks, −2 to STR (Athletics) checks.",
  },
  {
    name: "Relaxed",
    category: "common",
    roll: 18,
    scoreMods: { dex: -1 },
    acBonus: 1,
    speedDelta: -5,
    saveAdv: ["vs. frightened"],
    summary: "+1 AC, −1 DEX (min 2), −5 ft. walking speed; advantage on saves vs. [[Frightened|frightened]].",
  },
  {
    name: "Stupid",
    category: "common",
    roll: 19,
    scoreMods: { con: 1, int: -1 },
    saveAdv: ["WIS"],
    saveDisadv: ["INT"],
    summary: "+1 CON (max 20), −1 INT (min 2); advantage on WIS saves, disadvantage on INT saves.",
  },
  {
    name: "Wise",
    category: "common",
    roll: 20,
    scoreMods: { wis: 1, str: -1 },
    skillMods: { Insight: 1, Survival: 1 },
    saveDisadv: ["STR"],
    summary:
      "+1 WIS (max 20), −1 STR (min 2); +1 to WIS (Insight) and WIS (Survival) checks, disadvantage on STR saves.",
  },
  // Evil / Unruly Personalities (d6)
  {
    name: "Aggressive",
    category: "evil",
    roll: 1,
    scoreMods: { str: 1, cha: -1 },
    attackBonus: 1,
    startingBondDelta: -2,
    summary: "+1 STR (max 20), −1 CHA (min 2); +1 bonus to attack rolls, −2 starting Bond Strength (min 1).",
  },
  {
    name: "Devious",
    category: "evil",
    roll: 2,
    scoreMods: { cha: -1 },
    skillMods: { Deception: 2, Perception: 2 },
    summary:
      "−1 CHA (min 2); +2 to CHA (Deception) and WIS (Perception) checks; pulls up to two harmless pranks per day at the GM’s discretion.",
  },
  {
    name: "Cruel",
    category: "evil",
    roll: 3,
    scoreMods: { str: 1, cha: -1 },
    damageBonus: 1,
    startingBondDelta: -2,
    summary: "+1 STR (max 20), −1 CHA (min 2); +1 bonus to damage rolls, −2 starting Bond Strength (min 1).",
  },
  {
    name: "Greedy",
    category: "evil",
    roll: 4,
    scoreMods: { int: -1 },
    saveAdv: ["CON"],
    summary:
      "−1 INT (min 2); +10 lb. carrying capacity, advantage on CON saves; during each rest, pilfers and hides (or swallows) 1d6 coins or tiny baubles.",
  },
  {
    name: "Nasty",
    category: "evil",
    roll: 5,
    scoreMods: { dex: 1, wis: -1 },
    skillMods: { "Sleight of Hand": 2 },
    saveDisadv: ["CON"],
    summary: "+1 DEX (max 20), −1 WIS (min 2); +2 to DEX (Sleight of Hand) checks, disadvantage on CON saves.",
  },
  {
    name: "Stinky",
    category: "evil",
    roll: 6,
    scoreMods: { con: 1, cha: -1 },
    skillMods: { Acrobatics: 2, Persuasion: -2 },
    summary: "+1 CON (max 20), −1 CHA (min 2); +2 to DEX (Acrobatics) checks, −2 to CHA (Persuasion) checks.",
  },
];

const PERSONALITY_MAP = new Map<string, CompanionPersonalityDef>(
  COMPANION_PERSONALITIES.map((p) => [p.name.toLowerCase(), p])
);

export function findPersonality(name?: string): CompanionPersonalityDef | undefined {
  if (!name) return undefined;
  return PERSONALITY_MAP.get(name.trim().toLowerCase());
}

export interface BondBoonDef {
  name: string;
  prereqType?: string;
  prereqAbility?: { ability: AbilityKey; minScore: number };
  choiceKind?: "element" | "damage";
  acBonus?: number;
  speedBonus?: number;
  doubleHitDice?: boolean;
  strAttackDamageBonus?: number;
  rangedAttackBonus?: number;
  saveAdv?: string[];
  tremorsenseBonus?: boolean;
  addsFireResistance?: boolean;
  featureType?: "action" | "bonus" | "reaction";
  text: string;
}

export const BOND_BOONS: BondBoonDef[] = [
  {
    name: "Alien Armor",
    prereqType: "Aberration",
    featureType: "reaction",
    text: "*(1/Short or Long Rest)* When hit by an attack, phase momentarily out of reality, causing that attack to miss.",
  },
  {
    name: "Ancient Attunement",
    prereqType: "Dragon",
    choiceKind: "element",
    acBonus: 1,
    text: "Gains +1 AC and resistance to a chosen draconic damage type (acid, cold, fire, lightning, or poison).",
  },
  {
    name: "Blink Jump",
    featureType: "bonus",
    text: "*(1/Short or Long Rest)* Teleport up to 30 feet to an unoccupied space the companion can see.",
  },
  {
    name: "Bulked Up Beastie",
    prereqAbility: { ability: "str", minScore: 18 },
    strAttackDamageBonus: 1,
    saveAdv: ["STR"],
    text: "+1 bonus to STR-based attack and damage rolls, double carrying capacity, and advantage on STR checks and STR saves.",
  },
  {
    name: "Companion Combat Training",
    text: "If physically able to wield a weapon, gains proficiency with one simple weapon of your choice.",
  },
  {
    name: "Deadly Duelist",
    text: "During [[05. Dueling Other Companions|companion duels]], has advantage on initiative rolls and +1 to attack and damage rolls.",
  },
  {
    name: "Doubled Durability",
    prereqAbility: { ability: "con", minScore: 18 },
    doubleHitDice: true,
    saveAdv: ["CON"],
    text: "Hit Dice pool (and bonus HP from Hit Dice) is doubled, and the companion has advantage on CON saves.",
  },
  {
    name: "Earthen Awareness",
    prereqAbility: { ability: "wis", minScore: 18 },
    tremorsenseBonus: true,
    text: "Gains tremorsense 60 ft. (or doubles existing tremorsense) and cannot be surprised while not [[Incapacitated|incapacitated]].",
  },
  {
    name: "Elemental Expansion",
    prereqType: "Elemental",
    featureType: "action",
    text: "*(1/Long Rest)* Split off 1d2 ephemeral elemental echoes with the companion’s base statistics in unoccupied spaces within 15 ft. (acting on its initiative) for up to 1 hour or until reduced to 0 HP.",
  },
  {
    name: "Faerie Tricks",
    prereqType: "Fey",
    featureType: "action",
    text: "*(1/Day at midnight)* Cast [[Disguise Self|disguise self]] (lasting up to 8 hours) without material components.",
  },
  {
    name: "Fancy Footwork",
    prereqAbility: { ability: "dex", minScore: 16 },
    text: "When subjected to an effect allowing a DEX save for half damage, takes no damage on a success and half damage on a failure.",
  },
  {
    name: "Focused Senses",
    prereqType: "Beast",
    featureType: "action",
    text: "*(1/Long Rest)* Double movement speeds and gain advantage on WIS (Perception) checks for 1 minute.",
  },
  {
    name: "Getting Angry",
    featureType: "action",
    text: "Goad a nearby foe: the next attack roll against the companion before the start of its next turn has advantage; if that attack hits, the companion can use its reaction to make one melee attack with advantage, dealing an extra 1d4 damage on a hit.",
  },
  {
    name: "Holy Healing Burst",
    prereqType: "Celestial",
    featureType: "action",
    text: "*(1/Long Rest)* Restore 2d6 HP to each friendly creature within 10 feet.",
  },
  {
    name: "I Go, I Stay",
    prereqType: "Construct",
    text: "If destroyed without being disintegrated or melted down, scattered parts creep back together over 1d4 days, reassembling at 1 HP.",
  },
  {
    name: "Inspiring Attitude",
    prereqAbility: { ability: "cha", minScore: 18 },
    featureType: "bonus",
    text: "*(1/Short or Long Rest)* Bolster one creature within 60 ft.; once within 10 minutes, it can roll 1d10 and add it to one check, attack, or save after rolling the d20.",
  },
  {
    name: "It Can Talk?",
    prereqAbility: { ability: "int", minScore: 16 },
    text: "Learns to speak one language that its handler knows.",
  },
  {
    name: "Lucky Brawler",
    text: "*(1/Short or Long Rest)* Reroll a d20 on an attack roll before the outcome is declared and use the new roll.",
  },
  {
    name: "Magically Inspired",
    text: "Learns one [[Arcane]] cantrip of your choice (using the highest of INT, WIS, or CHA as its spellcasting ability).",
  },
  {
    name: "Monstrous Mutation",
    prereqType: "Monstrosity",
    featureType: "action",
    text: "*(1/Short or Long Rest)* Cast [[Alter Self|alter self]] on itself (lasting up to 8 hours, no concentration required).",
  },
  {
    name: "Natural Nutrition",
    prereqType: "Plant",
    text: "At dawn each day, grows 1d4 + 1 nourishing berries; eating one as an action restores 1 HP and provides a day’s nourishment.",
  },
  {
    name: "Playing Dirty",
    featureType: "bonus",
    text: "*(1/Short or Long Rest)* Immediately after hitting a creature with an attack, impose disadvantage on that target’s next weapon attack roll.",
  },
  {
    name: "Ranged Professional",
    rangedAttackBonus: 2,
    text: "Gains a +2 bonus to ranged attack rolls.",
  },
  {
    name: "Return Fire",
    prereqType: "Fiend",
    addsFireResistance: true,
    featureType: "reaction",
    text: "Gains resistance to fire damage, and once per long rest can cast [[Hellish Rebuke|hellish rebuke]] at 1st circle (DC 14 DEX save).",
  },
  {
    name: "Root Surge",
    prereqType: "Plant",
    featureType: "action",
    text: "*(1/Long Rest)* Cast [[Entangle|entangle]] (DC 14 STR save).",
  },
  {
    name: "Spiritual Fortitude",
    text: "*(1/Short or Long Rest)* When damage (other than radiant or a critical hit) reduces the companion to 0 HP, make a CON save (DC = 5 + damage taken) to drop to 1 HP instead.",
  },
  {
    name: "Sticky Mitosis",
    prereqType: "Ooze",
    text: "Once every 1d4 + 1 weeks, can spend 8 hours dividing to bud an identical ooze (starting at Bond Strength 6 if you have an open companion slot).",
  },
  {
    name: "Still Not Dead",
    prereqType: "Undead",
    text: "When reduced to 0 HP without its body being destroyed outright, can continue acting normally for 1 minute before collapsing.",
  },
  {
    name: "Strong-Willed",
    text: "Massive damage only causes instant death at 3× max HP remaining, and when knocked unconscious and stable, regains 1 HP after 1 minute.",
  },
  {
    name: "Swift Stride",
    speedBonus: 10,
    text: "Walking speed increases by 10 feet.",
  },
  {
    name: "Swift Strike",
    text: "When taking the Attack action on its turn, makes one additional weapon attack.",
  },
  {
    name: "Toughened Hide",
    acBonus: 2,
    text: "Gains a +2 bonus to AC.",
  },
  {
    name: "Trained Durability",
    choiceKind: "damage",
    text: "Gains resistance to one chosen damage type (to which the companion is not vulnerable).",
  },
];

const BOON_MAP = new Map<string, BondBoonDef>(BOND_BOONS.map((b) => [b.name.toLowerCase(), b]));

/** Parse `"Ancient Attunement (fire)"` or `"Blink Jump"` into boon def + optional choice arg. */
export function parseBoonSelection(raw: string): { def?: BondBoonDef; name: string; choice?: string } {
  const trimmed = raw.trim();
  const m = trimmed.match(/^(.+?)\s*\(([^)]+)\)\s*$/);
  const baseName = (m ? m[1] : trimmed).trim();
  const choice = m ? m[2].trim().toLowerCase() : undefined;
  return { def: BOON_MAP.get(baseName.toLowerCase()), name: baseName, ...(choice ? { choice } : {}) };
}

export function formatBoonSelection(name: string, choice?: string): string {
  return choice ? `${name} (${choice})` : name;
}

export function boonQualifies(boon: BondBoonDef, typeLine: string, scores: AbilityScores): boolean {
  if (boon.prereqType) {
    const lowerType = typeLine.replace(/\[\[|\]\]/g, "").toLowerCase();
    if (!lowerType.includes(boon.prereqType.toLowerCase())) return false;
  }
  if (boon.prereqAbility) {
    if (scores[boon.prereqAbility.ability] < boon.prereqAbility.minScore) return false;
  }
  return true;
}

export const BONUS_HIT_DIE_MILESTONES = [11, 12, 14, 17, 20] as const;
export const BOND_BOON_MILESTONES = [12, 15, 19] as const;

export type CompanionStage = "egg" | "taming" | "bonded";

export interface EggTypeSpec {
  kind: string;
  ac: string;
  hp: string;
  resistant?: string;
  vulnerable?: string;
  formula: string;
  defaultDays: number;
  dice: { count: number; faces: number; bonus: number };
}

export const EGG_SPECS: EggTypeSpec[] = [
  {
    kind: "Aberration",
    ac: "10",
    hp: "4",
    resistant: "poison, psychic",
    vulnerable: "fire, piercing, slashing",
    formula: "1d4",
    defaultDays: 3,
    dice: { count: 1, faces: 4, bonus: 0 },
  },
  {
    kind: "Beast",
    ac: "8",
    hp: "2",
    resistant: "fire",
    vulnerable: "bludgeoning, slashing, thunder",
    formula: "2d6 + 18",
    defaultDays: 25,
    dice: { count: 2, faces: 6, bonus: 18 },
  },
  {
    kind: "Dragon",
    ac: "16",
    hp: "8",
    resistant: "acid, bludgeoning, cold, fire, lightning, thunder",
    formula: "6d6 + 84",
    defaultDays: 105,
    dice: { count: 6, faces: 6, bonus: 84 },
  },
  {
    kind: "Fey",
    ac: "12",
    hp: "3",
    resistant: "cold, fire",
    vulnerable: "necrotic",
    formula: "1d6 + 14",
    defaultDays: 18,
    dice: { count: 1, faces: 6, bonus: 14 },
  },
  {
    kind: "Monstrosity",
    ac: "12",
    hp: "4",
    resistant: "fire",
    vulnerable: "bludgeoning, slashing",
    formula: "1d6 + 8",
    defaultDays: 12,
    dice: { count: 1, faces: 6, bonus: 8 },
  },
];

export function eggSpecForType(typeLine: string): EggTypeSpec {
  const lower = typeLine.replace(/\[\[|\]\]/g, "").toLowerCase();
  return EGG_SPECS.find((e) => lower.includes(e.kind.toLowerCase())) ?? EGG_SPECS[1];
}

export function rollEggDays(spec: EggTypeSpec, rng: () => number = Math.random): number {
  let total = spec.dice.bonus;
  for (let i = 0; i < spec.dice.count; i++) {
    total += 1 + Math.floor(rng() * spec.dice.faces);
  }
  return total;
}

export function needsGrooming(typeLine: string): boolean {
  const lower = typeLine.replace(/\[\[|\]\]/g, "").toLowerCase();
  return !lower.includes("construct") && !lower.includes("ooze") && !lower.includes("undead");
}

export interface TrainingDrillState {
  progress: number;
  setbacks: number;
}

export type TrainingDrillsMap = Partial<Record<AbilityKey, TrainingDrillState>>;

export interface TrainingDrillRule {
  ability: AbilityKey;
  group: "physical" | "mental";
  target: number;
  unit: "days" | "weeks";
  checkLabel: string;
  setbackLimit?: number;
  setbackEffect?: string;
}

export function trainingDrillRule(
  ability: AbilityKey,
  scores: AbilityScores,
  abilities: AbilityScores,
  handlerIntMod = 0
): TrainingDrillRule {
  switch (ability) {
    case "str":
      return {
        ability,
        group: "physical",
        target: Math.max(1, abilities.str),
        unit: "weeks",
        checkLabel: `Haul full capacity for ${Math.max(1, abilities.str)} wk (+1 exhaustion for 1d6 d after)`,
      };
    case "dex":
      return {
        ability,
        group: "physical",
        target: 10,
        unit: "days",
        checkLabel: `1 hr/day catch · DEX save vs. DC ${scores.dex}`,
        setbackLimit: 3,
        setbackEffect: "3 failures → disadvantage on DEX drills until +1",
      };
    case "con":
      return {
        ability,
        group: "physical",
        target: Math.max(1, abilities.con),
        unit: "weeks",
        checkLabel: `Half rations/sleep for ${Math.max(1, abilities.con)} wk (Exhaustion 4 fails & −2 Bond)`,
      };
    case "int":
      return {
        ability,
        group: "mental",
        target: 10,
        unit: "days",
        checkLabel: `1 hr/day signals · INT save vs. DC ${16 - handlerIntMod}`,
      };
    case "wis":
      return {
        ability,
        group: "mental",
        target: 10,
        unit: "days",
        checkLabel: `1 hr/day scent/sound · WIS (Survival) vs. DC ${scores.wis}`,
      };
    case "cha":
      return {
        ability,
        group: "mental",
        target: 10,
        unit: "days",
        checkLabel: "1 hr + 10 gp/day pampering · Handler Persuasion vs. Pet Intimidation",
        setbackLimit: 3,
        setbackEffect: "3 losses in a row → shifts to Greedy or Proud",
      };
  }
}

export interface CompanionUpkeep {
  /** Short rests played together toward +1 Bond Strength (0..2; 3rd resets to 0 and adds +1 Bond). */
  playRests: number;
  /** Whether weekly grooming has been completed this week. */
  groomed: boolean;
}

export interface TamingProgress {
  successes: number;
  failures: number;
}

export interface EggProgress {
  days: number;
  targetDays: number;
  warmToday?: boolean;
  moistToday?: boolean;
}

/** Maximum Bond Strength gated by handler character level and active companion count. */
export function maxBondForHandler(characterLevel?: number, companionCount = 1, lordOfTheHerd = false): number {
  let byLevel = 20;
  if (characterLevel !== undefined && Number.isFinite(characterLevel) && characterLevel > 0) {
    if (characterLevel <= 1) byLevel = 11;
    else if (characterLevel === 2) byLevel = 13;
    else if (characterLevel === 3) byLevel = 15;
    else if (characterLevel === 4) byLevel = 17;
    else if (characterLevel === 5) byLevel = 19;
    else byLevel = 20;
  }
  let byCount = 20;
  if (companionCount === 2) byCount = 15;
  else if (companionCount >= 3) byCount = lordOfTheHerd ? 14 : 12;
  return Math.min(byLevel, byCount);
}

/** Minimum character level required to reach a given Bond Strength. */
export function requiredLevelForBond(bond: number): number {
  if (bond <= 11) return 1;
  if (bond <= 13) return 2;
  if (bond <= 15) return 3;
  if (bond <= 17) return 4;
  if (bond <= 19) return 5;
  return 6;
}

export interface CompanionProfile {
  rarity?: string;
  environment?: string;
  diet?: string;
  taming?: string;
  startingBond: number;
  suggestedPersonalities: string[];
  familiar?: boolean;
}

export interface CompanionVariant {
  key: string;
  name: string;
  label?: string;
  image?: string;
  type: string;
  habitat?: string;
  hitDice?: string;
  companion?: CompanionProfile;
  stats: Record<string, string>;
  scores: AbilityScores;
  abilities: AbilityScores;
  features: StatFeatureEntry[];
  lore?: string;
}

export interface CompanionBlock {
  name: string;
  image?: string;
  type: string;
  habitat?: string;
  source?: string;
  /** Optional link to a base species/monster note (`"[[Axolotl º]]"` or `"[[Cat]]"`). */
  base?: string;
  /** True when this note represents an adopted individual companion on disk. */
  adopted?: boolean;
  /** Optional handler character note link (`"[[Jacqui Ilitul]]"`). */
  handler?: string;
  companion: CompanionProfile;
  personality?: string;
  cleverSkill?: CleverSkill;
  /** Explicit Bond Strength (1–20); when absent, derived from startingBond + personality. */
  bond?: number;
  /** Active companion count on the handler (1–4) for multi-companion Bond cap. */
  companionCount?: number;
  lordOfTheHerd?: boolean;
  masterTrainer?: boolean;
  magicalBond?: boolean;
  stage?: CompanionStage;
  upkeep: CompanionUpkeep;
  tamingProgress?: TamingProgress;
  egg?: EggProgress;
  trainingDrills: TrainingDrillsMap;
  boons: string[];
  training: AbilityScores;
  hitDice?: string;
  stats: Record<string, string>;
  scores: AbilityScores;
  abilities: AbilityScores;
  features: StatFeatureEntry[];
  variants?: CompanionVariant[];
  activeVariant?: string;
  text?: string;
}

export function scoreToMod(score: number): number {
  return Math.floor((score - 10) / 2);
}

export function modToScore(mod: number): number {
  return 10 + mod * 2;
}

function parseAbilityMap(raw: unknown, fallback: AbilityScores): AbilityScores {
  const out: AbilityScores = { ...fallback };
  if (!raw || typeof raw !== "object") return out;
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    const key = k.trim().toLowerCase() as AbilityKey;
    if (!ABILITY_KEYS.includes(key)) continue;
    const n = typeof v === "number" ? v : parseFloat(String(v).replace(/^\+/, ""));
    if (Number.isFinite(n)) out[key] = n;
  }
  return out;
}

function parseStatsMap(raw: unknown): Record<string, string> {
  if (!raw || typeof raw !== "object") return {};
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (v === undefined || v === null || v === "") continue;
    out[k] = String(v);
  }
  return out;
}

function parseProfile(raw: unknown, fallbackBond = 6): CompanionProfile {
  const obj = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const sb = Number(obj.starting_bond ?? obj.startingBond ?? fallbackBond);
  const startingBond = Number.isFinite(sb) && sb >= 1 ? Math.round(sb) : fallbackBond;
  const rawSuggested = obj.suggested_personalities ?? obj.suggestedPersonalities ?? obj.suggested;
  const suggestedPersonalities = Array.isArray(rawSuggested)
    ? rawSuggested.map((s) => String(s).trim()).filter(Boolean)
    : typeof rawSuggested === "string"
      ? rawSuggested
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean)
      : [];
  const str = (v: unknown): string | undefined => (typeof v === "string" && v.trim() ? v.trim() : undefined);
  return {
    ...(str(obj.rarity) ? { rarity: str(obj.rarity) } : {}),
    ...(str(obj.environment) ? { environment: str(obj.environment) } : {}),
    ...(str(obj.diet) ? { diet: str(obj.diet) } : {}),
    ...(str(obj.taming) ? { taming: str(obj.taming) } : {}),
    startingBond,
    suggestedPersonalities,
    ...(obj.familiar === true ? { familiar: true } : {}),
  };
}

function parseFeaturesList(raw: unknown): StatFeatureEntry[] {
  if (!Array.isArray(raw)) return [];
  const out: StatFeatureEntry[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const f = item as Record<string, unknown>;
    if (typeof f.ref === "string" && f.ref.trim()) {
      out.push({ ...(f as { ref: string }), ref: f.ref.trim() });
    } else if (typeof f.text === "string" || typeof f.name === "string") {
      out.push({
        ...(typeof f.name === "string" ? { name: f.name } : {}),
        ...(typeof f.type === "string" ? { type: f.type } : {}),
        text: String(f.text ?? ""),
      });
    }
  }
  return out;
}

function defaultHitDiceForSize(typeLine: string, hpStr?: string): string {
  const m = String(hpStr ?? "").match(/\((\d+d\d+)/i);
  if (m) return m[1].toLowerCase();
  const lower = typeLine.toLowerCase();
  if (lower.includes("tiny")) return "1d4";
  if (lower.includes("small")) return "1d6";
  if (lower.includes("large")) return "1d10";
  if (lower.includes("huge")) return "1d12";
  return "1d8";
}

export function parseCompanionBlock(raw: Record<string, unknown>): CompanionBlock {
  const zeroMods: AbilityScores = { str: 0, dex: 0, con: 0, int: 0, wis: 0, cha: 0 };
  const hasAbilities = Boolean(raw.abilities && typeof raw.abilities === "object");
  const rawAbilities = parseAbilityMap(raw.abilities, zeroMods);
  const derivedScores: AbilityScores = {
    str: modToScore(rawAbilities.str),
    dex: modToScore(rawAbilities.dex),
    con: modToScore(rawAbilities.con),
    int: modToScore(rawAbilities.int),
    wis: modToScore(rawAbilities.wis),
    cha: modToScore(rawAbilities.cha),
  };
  const scores = parseAbilityMap(raw.scores, derivedScores);
  const abilities: AbilityScores = hasAbilities
    ? rawAbilities
    : {
        str: scoreToMod(scores.str),
        dex: scoreToMod(scores.dex),
        con: scoreToMod(scores.con),
        int: scoreToMod(scores.int),
        wis: scoreToMod(scores.wis),
        cha: scoreToMod(scores.cha),
      };

  const stats = parseStatsMap(raw.stats);
  const type = String(raw.type ?? "");
  const hitDice =
    typeof raw.hit_dice === "string" && raw.hit_dice.trim()
      ? raw.hit_dice.trim()
      : typeof raw.hitDice === "string" && raw.hitDice.trim()
        ? raw.hitDice.trim()
        : stats.hp
          ? defaultHitDiceForSize(type, stats.hp)
          : undefined;

  const companion = parseProfile(raw.companion);
  const training = parseAbilityMap(raw.training, zeroMods);
  const boons = Array.isArray(raw.boons) ? raw.boons.map((b) => String(b).trim()).filter(Boolean) : [];
  const str = (v: unknown): string | undefined => (typeof v === "string" && v.trim() ? v.trim() : undefined);
  const rawLink = (v: unknown): string | undefined => {
    if (typeof v === "string" && v.trim()) return v.trim();
    if (Array.isArray(v) && v.length === 1 && Array.isArray(v[0]) && typeof v[0][0] === "string") {
      return `[[${v[0][0]}]]`;
    }
    return undefined;
  };

  const callArgs = Array.isArray(raw._callArgs) ? raw._callArgs.map((a) => String(a).trim()) : [];
  const callParams =
    raw._callParams && typeof raw._callParams === "object" ? (raw._callParams as Record<string, unknown>) : {};

  // Parse variants (if any)
  let variants: CompanionVariant[] | undefined;
  if (raw.variants && typeof raw.variants === "object" && !Array.isArray(raw.variants)) {
    variants = [];
    for (const [key, vRaw] of Object.entries(raw.variants as Record<string, unknown>)) {
      if (!vRaw || typeof vRaw !== "object") continue;
      const vo = vRaw as Record<string, unknown>;
      const vAbil = parseAbilityMap(vo.abilities, abilities);
      const vDerivedScores: AbilityScores = {
        str: modToScore(vAbil.str),
        dex: modToScore(vAbil.dex),
        con: modToScore(vAbil.con),
        int: modToScore(vAbil.int),
        wis: modToScore(vAbil.wis),
        cha: modToScore(vAbil.cha),
      };
      const vScores = parseAbilityMap(vo.scores, vo.abilities ? vDerivedScores : scores);
      const vStats = { ...stats, ...parseStatsMap(vo.stats) };
      const vType = str(vo.type) ?? type;
      variants.push({
        key,
        name: str(vo.name) ?? String(raw.name ?? key),
        ...(str(vo.label) ? { label: str(vo.label) } : {}),
        ...(str(vo.image) ? { image: str(vo.image) } : {}),
        type: vType,
        ...(str(vo.habitat) ? { habitat: str(vo.habitat) } : {}),
        hitDice: str(vo.hit_dice ?? vo.hitDice) ?? (vo.stats ? defaultHitDiceForSize(vType, vStats.hp) : hitDice),
        ...(vo.companion ? { companion: parseProfile(vo.companion, companion.startingBond) } : {}),
        stats: vStats,
        scores: vScores,
        abilities: vo.abilities
          ? vAbil
          : {
              str: scoreToMod(vScores.str),
              dex: scoreToMod(vScores.dex),
              con: scoreToMod(vScores.con),
              int: scoreToMod(vScores.int),
              wis: scoreToMod(vScores.wis),
              cha: scoreToMod(vScores.cha),
            },
        features: vo.features ? parseFeaturesList(vo.features) : parseFeaturesList(raw.features),
        ...(str(vo.lore ?? vo.text) ? { lore: str(vo.lore ?? vo.text) } : {}),
      });
    }
  }

  let activeVariant = str(raw.default_variant ?? raw.activeVariant ?? callParams.variant);
  if (!activeVariant && variants?.length && callArgs.length) {
    for (const arg of callArgs) {
      if (arg.toLowerCase() === "no-lore") continue;
      const found = variants.find(
        (v) =>
          v.key.toLowerCase() === arg.toLowerCase() ||
          v.name.toLowerCase() === arg.toLowerCase() ||
          (v.label && v.label.toLowerCase() === arg.toLowerCase())
      );
      if (found) {
        activeVariant = found.key;
        break;
      }
    }
  }

  const hideLore = callArgs.some((a) => a.toLowerCase() === "no-lore");
  const textBody = hideLore ? undefined : str(raw.lore ?? raw.text);
  const rawBond = raw.bond !== undefined ? Number(raw.bond) : undefined;
  const cleverRaw = str(raw.clever_skill ?? raw.cleverSkill);
  const cleverSkill = CLEVER_SKILLS.find((s) => s.toLowerCase() === cleverRaw?.toLowerCase());

  const stageRaw = str(raw.stage)?.toLowerCase();
  const stage: CompanionStage | undefined =
    stageRaw === "egg" || stageRaw === "taming" || stageRaw === "bonded" ? stageRaw : undefined;

  const upkeepRaw =
    raw.upkeep && typeof raw.upkeep === "object" && !Array.isArray(raw.upkeep)
      ? (raw.upkeep as Record<string, unknown>)
      : {};
  const upkeep: CompanionUpkeep = {
    playRests: Math.max(0, Math.min(2, Math.round(Number(upkeepRaw.play_rests ?? upkeepRaw.playRests ?? 0) || 0))),
    groomed: Boolean(upkeepRaw.groomed),
  };

  const tamingRaw =
    raw.taming_progress && typeof raw.taming_progress === "object"
      ? (raw.taming_progress as Record<string, unknown>)
      : undefined;
  const tamingProgress: TamingProgress | undefined = tamingRaw
    ? {
        successes: Math.max(0, Math.round(Number(tamingRaw.successes ?? 0) || 0)),
        failures: Math.max(0, Math.round(Number(tamingRaw.failures ?? 0) || 0)),
      }
    : undefined;

  const eggRaw = raw.egg && typeof raw.egg === "object" ? (raw.egg as Record<string, unknown>) : undefined;
  const defaultEggTarget = eggSpecForType(type).defaultDays;
  const egg: EggProgress | undefined = eggRaw
    ? {
        days: Math.max(0, Math.round(Number(eggRaw.days ?? 0) || 0)),
        targetDays: Math.max(
          1,
          Math.round(Number(eggRaw.target_days ?? eggRaw.targetDays ?? defaultEggTarget) || defaultEggTarget)
        ),
        ...(eggRaw.warm_today !== undefined ? { warmToday: Boolean(eggRaw.warm_today) } : {}),
        ...(eggRaw.moist_today !== undefined ? { moistToday: Boolean(eggRaw.moist_today) } : {}),
      }
    : undefined;

  const trainingDrills: TrainingDrillsMap = {};
  if (raw.training_drills && typeof raw.training_drills === "object" && !Array.isArray(raw.training_drills)) {
    for (const [k, v] of Object.entries(raw.training_drills as Record<string, unknown>)) {
      const key = k.trim().toLowerCase() as AbilityKey;
      if (!ABILITY_KEYS.includes(key) || !v || typeof v !== "object") continue;
      const vo = v as Record<string, unknown>;
      const progress = Math.max(0, Math.round(Number(vo.progress ?? 0) || 0));
      const setbacks = Math.max(0, Math.round(Number(vo.setbacks ?? 0) || 0));
      if (progress > 0 || setbacks > 0) trainingDrills[key] = { progress, setbacks };
    }
  }

  return {
    name: String(raw.name ?? ""),
    ...(str(raw.image) ? { image: str(raw.image) } : {}),
    type,
    ...(str(raw.habitat) ? { habitat: str(raw.habitat) } : {}),
    ...(str(raw.source) ? { source: str(raw.source) } : {}),
    ...(rawLink(raw.base) ? { base: rawLink(raw.base) } : {}),
    ...(raw.adopted === true ? { adopted: true } : {}),
    ...(rawLink(raw.handler) ? { handler: rawLink(raw.handler) } : {}),
    companion,
    ...(str(raw.personality) ? { personality: str(raw.personality) } : {}),
    ...(cleverSkill ? { cleverSkill } : {}),
    ...(rawBond !== undefined && Number.isFinite(rawBond) ? { bond: Math.round(rawBond) } : {}),
    ...(typeof raw.companion_count === "number" ? { companionCount: raw.companion_count } : {}),
    ...(raw.lord_of_the_herd === true ? { lordOfTheHerd: true } : {}),
    ...(raw.master_trainer === true ? { masterTrainer: true } : {}),
    ...(raw.magical_bond === true ? { magicalBond: true } : {}),
    ...(stage ? { stage } : {}),
    upkeep,
    ...(tamingProgress ? { tamingProgress } : {}),
    ...(egg ? { egg } : {}),
    trainingDrills,
    boons,
    training,
    ...(hitDice ? { hitDice } : {}),
    stats,
    scores,
    abilities,
    features: parseFeaturesList(raw.features),
    ...(variants?.length ? { variants } : {}),
    ...(activeVariant ? { activeVariant } : {}),
    ...(textBody ? { text: textBody } : {}),
  };
}

export interface CompanionStateInput {
  variantKey?: string;
  stage?: CompanionStage;
  egg?: EggProgress;
  tamingProgress?: TamingProgress;
  personality?: string;
  cleverSkill?: CleverSkill;
  bond?: number;
  boons?: string[];
  training?: Partial<AbilityScores>;
  familiar?: boolean;
  handlerLevel?: number;
  handlerPb?: number;
  companionCount?: number;
  lordOfTheHerd?: boolean;
  masterTrainer?: boolean;
  magicalBond?: boolean;
}

export interface EvaluatedCompanion {
  name: string;
  type: string;
  stage: CompanionStage;
  headerBadge: string;
  image?: string;
  habitat?: string;
  lore?: string;
  profile: CompanionProfile;
  personality?: CompanionPersonalityDef;
  bond: number;
  minBond: number;
  maxBond: number;
  requiredHandlerLevel: number;
  bonusHitDice: number;
  totalHitDice: number;
  dieFaces: number;
  boonSlots: number;
  activeBoons: Array<{ def: BondBoonDef; choice?: string; raw: string }>;
  inactiveBoons: string[];
  baseScores: AbilityScores;
  scores: AbilityScores;
  baseAbilities: AbilityScores;
  abilities: AbilityScores;
  baseStats: Record<string, string>;
  stats: Record<string, string>;
  initiative: number;
  attackBonusDelta: number;
  strAttackDamageBonus: number;
  rangedAttackBonus: number;
  damageBonusDelta: number;
  addedFeatures: ResolvedStatFeature[];
  changedKeys: string[];
  was: Record<string, unknown>;
}

const SKILL_ABILITY: Record<string, AbilityKey> = {
  athletics: "str",
  acrobatics: "dex",
  "sleight of hand": "dex",
  stealth: "dex",
  arcana: "int",
  history: "int",
  investigation: "int",
  nature: "int",
  religion: "int",
  "animal handling": "wis",
  insight: "wis",
  medicine: "wis",
  perception: "wis",
  survival: "wis",
  deception: "cha",
  intimidation: "cha",
  performance: "cha",
  persuasion: "cha",
};

function parseHitDiceSpec(spec: string | undefined): { count: number; faces: number } {
  const m = String(spec ?? "1d6").match(/(\d+)d(\d+)/i);
  if (!m) return { count: 1, faces: 6 };
  return { count: Math.max(1, parseInt(m[1], 10)), faces: Math.max(4, parseInt(m[2], 10)) };
}

function parseSkillsString(raw?: string): Map<string, number> {
  const out = new Map<string, number>();
  if (!raw || raw === "—" || raw === "--") return out;
  for (const part of raw.split(",")) {
    const m = part.trim().match(/^([A-Za-z][A-Za-z ']+?)\s*([+-]\d+)$/);
    if (m) out.set(m[1].trim(), parseInt(m[2], 10));
  }
  return out;
}

/** Adjust weapon attack `+X to hit` and damage in resolved feature markdown when modifiers shift. */
export function adjustCompanionFeatureText(
  feature: ResolvedStatFeature,
  baseAbilities: AbilityScores,
  evalResult: EvaluatedCompanion
): ResolvedStatFeature {
  if (feature.added || !feature.text) return feature;
  const isWeaponAttack = /\*(?:Melee|Ranged|Melee or Ranged)\s+Weapon\s+Attack:\*/i.test(feature.text);
  if (!isWeaponAttack) return feature;

  const isRangedOnly = /\*Ranged\s+Weapon\s+Attack:\*/i.test(feature.text);
  // Infer whether the weapon attack keyed off DEX or STR on the base creature
  const strDelta = evalResult.abilities.str - baseAbilities.str;
  const dexDelta = evalResult.abilities.dex - baseAbilities.dex;
  const usesDex = isRangedOnly || baseAbilities.dex > baseAbilities.str;
  const abilDelta = usesDex ? dexDelta : strDelta;

  const hitDelta =
    abilDelta +
    evalResult.attackBonusDelta +
    (!usesDex ? evalResult.strAttackDamageBonus : 0) +
    (isRangedOnly ? evalResult.rangedAttackBonus : 0);
  const dmgDelta = abilDelta + evalResult.damageBonusDelta + (!usesDex ? evalResult.strAttackDamageBonus : 0);

  if (hitDelta === 0 && dmgDelta === 0) return feature;

  let text = feature.text;
  if (hitDelta !== 0) {
    text = text.replace(/([+-]\d+)\s+to\s+hit\b/i, (_m, rawHit) => {
      const next = parseInt(rawHit, 10) + hitDelta;
      return `${formatModifier(next)} to hit`;
    });
  }
  if (dmgDelta !== 0) {
    text = text.replace(
      /(\*Hit:\*\s*)(\d+)(\s*\(\d+d\d+)(\s*[+-]\s*\d+)?(\))/,
      (_m, p1, avgStr, dicePart, modPart, p5) => {
        const nextAvg = Math.max(1, parseInt(avgStr, 10) + dmgDelta);
        const curMod = modPart ? parseInt(modPart.replace(/\s+/g, ""), 10) : 0;
        const nextMod = curMod + dmgDelta;
        const modText = nextMod === 0 ? "" : nextMod > 0 ? ` + ${nextMod}` : ` - ${Math.abs(nextMod)}`;
        return `${p1}${nextAvg}${dicePart}${modText}${p5}`;
      }
    );
  }
  return { ...feature, text };
}

export function evaluateCompanion(block: CompanionBlock, state: CompanionStateInput = {}): EvaluatedCompanion {
  const variant =
    block.variants?.find((v) => v.key === (state.variantKey ?? block.activeVariant)) ?? block.variants?.[0];

  const baseName = variant?.name || block.name;
  const baseType = variant?.type || block.type;
  const baseImage = variant?.image ?? block.image;
  const baseHabitat = variant?.habitat ?? block.habitat;
  const baseLore = variant?.lore ?? block.text;
  const baseProfile: CompanionProfile = {
    ...(variant?.companion ?? block.companion),
    ...(state.familiar !== undefined ? { familiar: state.familiar } : {}),
  };
  const baseScores: AbilityScores = { ...(variant?.scores ?? block.scores) };
  const baseStats: Record<string, string> = { ...(variant?.stats ?? block.stats) };
  const baseHitDiceSpec = variant?.hitDice ?? block.hitDice ?? defaultHitDiceForSize(baseType, baseStats.hp);

  // Base abilities: keep explicit ToV overrides (e.g. folded saves) as delta on top of scoreToMod(baseScore)
  const rawBaseAbilities = variant?.abilities ?? block.abilities;
  const baseAbilities: AbilityScores = { ...rawBaseAbilities };

  const personalityName = state.personality !== undefined ? state.personality : block.personality;
  const personality = findPersonality(personalityName);
  const cleverSkill: CleverSkill = state.cleverSkill ?? block.cleverSkill ?? "Perception";

  const minBond = baseProfile.familiar ? 8 : 1;
  const companionCount = state.companionCount ?? block.companionCount ?? 1;
  const lordOfTheHerd = state.lordOfTheHerd ?? block.lordOfTheHerd ?? false;
  const maxBond = Math.max(minBond, maxBondForHandler(state.handlerLevel, companionCount, lordOfTheHerd));

  const defaultStartingBond = Math.min(
    maxBond,
    Math.max(minBond, baseProfile.startingBond + (personality?.startingBondDelta ?? 0))
  );
  const rawBond = state.bond !== undefined ? state.bond : block.bond !== undefined ? block.bond : defaultStartingBond;
  const bond = Math.min(maxBond, Math.max(minBond, Math.round(rawBond)));

  // Compute effective scores: Personality (+1 max 20, -1 min 2), then Ability Training (+training max 22)
  const trainingInput = state.training ?? block.training;
  const pbCap = state.handlerPb !== undefined && state.handlerPb > 0 ? state.handlerPb : 6;
  const scores: AbilityScores = { ...baseScores };
  for (const k of ABILITY_KEYS) {
    let s = baseScores[k];
    const pDelta = personality?.scoreMods?.[k] ?? 0;
    if (pDelta > 0) s = Math.min(20, s + pDelta);
    else if (pDelta < 0) s = Math.max(2, s + pDelta);
    const tPoints = Math.max(0, Math.min(pbCap, Math.round(trainingInput?.[k] ?? 0)));
    if (tPoints > 0) s = Math.min(22, s + tPoints);
    scores[k] = s;
  }

  const abilities: AbilityScores = { ...baseAbilities };
  for (const k of ABILITY_KEYS) {
    const scoreModDelta = scoreToMod(scores[k]) - scoreToMod(baseScores[k]);
    abilities[k] = baseAbilities[k] + scoreModDelta;
  }

  const stage: CompanionStage = state.stage ?? block.stage ?? "bonded";

  // Evaluate Bond Boon slots & active boons
  const boonSlots = stage === "bonded" ? BOND_BOON_MILESTONES.filter((m) => bond >= m).length : 0;
  const rawBoons = (state.boons ?? block.boons).slice(0, 3);
  const activeBoons: Array<{ def: BondBoonDef; choice?: string; raw: string }> = [];
  const inactiveBoons: string[] = [];
  rawBoons.forEach((rawBoon, idx) => {
    if (!rawBoon) return;
    const parsed = parseBoonSelection(rawBoon);
    if (idx >= boonSlots || !parsed.def || !boonQualifies(parsed.def, baseType, scores)) {
      inactiveBoons.push(rawBoon);
      return;
    }
    activeBoons.push({ def: parsed.def, choice: parsed.choice, raw: rawBoon });
  });

  // Hit Dice & HP progression
  const { count: baseHdCount, faces: dieFaces } = parseHitDiceSpec(baseHitDiceSpec);
  const bonusHitDice = stage === "bonded" ? BONUS_HIT_DIE_MILESTONES.filter((m) => bond >= m).length : 0;
  const doubleHd = activeBoons.some((b) => b.def.doubleHitDice);
  const rawTotalHd = baseHdCount + bonusHitDice;
  const totalHitDice = doubleHd ? rawTotalHd * 2 : rawTotalHd;

  const baseHpNum = parseInt(String(baseStats.hp ?? "1"), 10) || 1;
  const avgDieRoll = Math.ceil((dieFaces + 1) / 2);
  const perBonusDieHp = Math.max(1, avgDieRoll + abilities.con);
  const conModDelta = abilities.con - baseAbilities.con;
  const extraHdCount = totalHitDice - baseHdCount;
  const magicalBondActive = Boolean(state.magicalBond ?? block.magicalBond);
  const familiarBonusHp =
    baseProfile.familiar && magicalBondActive && state.handlerLevel && state.handlerLevel > 0 ? state.handlerLevel : 0;
  const effectiveHpNum = Math.max(
    1,
    baseHpNum + baseHdCount * conModDelta + extraHdCount * perBonusDieHp + familiarBonusHp
  );
  const conHpTerm = totalHitDice * abilities.con + familiarBonusHp;
  const hdFormula =
    conHpTerm === 0
      ? `${totalHitDice}d${dieFaces}`
      : conHpTerm > 0
        ? `${totalHitDice}d${dieFaces} + ${conHpTerm}`
        : `${totalHitDice}d${dieFaces} - ${Math.abs(conHpTerm)}`;

  // Armor Class
  const baseAcStr = String(baseStats.ac ?? "10");
  const baseAcNum = parseInt(baseAcStr, 10) || 10;
  const acNoteMatch = baseAcStr.match(/\(([^)]+)\)/);
  const dexModDelta = abilities.dex - baseAbilities.dex;
  const boonAcBonus = activeBoons.reduce((sum, b) => sum + (b.def.acBonus ?? 0), 0);
  const effectiveAcNum = baseAcNum + dexModDelta + (personality?.acBonus ?? 0) + boonAcBonus;
  const effectiveAcStr = acNoteMatch ? `${effectiveAcNum} (${acNoteMatch[1]})` : String(effectiveAcNum);

  // Speed
  const baseSpeedStr = String(baseStats.speed ?? "30 ft.");
  const walkSpeedDelta =
    (personality?.speedDelta ?? 0) + activeBoons.reduce((sum, b) => sum + (b.def.speedBonus ?? 0), 0);
  let effectiveSpeedStr = baseSpeedStr;
  if (walkSpeedDelta !== 0) {
    effectiveSpeedStr = baseSpeedStr.replace(/^(\d+)\s*ft\./, (m, feetStr) => {
      const baseFeet = parseInt(feetStr, 10);
      if (baseFeet === 0 && walkSpeedDelta < 0) return m;
      return `${Math.max(5, baseFeet + walkSpeedDelta)} ft.`;
    });
  }

  // Skills & Passive Perception / Stealth
  const skillMap = parseSkillsString(baseStats.skills);
  // Adjust existing skills for ability modifier shifts
  for (const [skillName, val] of skillMap.entries()) {
    const abil = SKILL_ABILITY[skillName.toLowerCase()];
    if (abil) skillMap.set(skillName, val + (abilities[abil] - baseAbilities[abil]));
  }
  const applySkillBonus = (skillName: string, delta: number) => {
    if (delta === 0) return;
    const existing = skillMap.get(skillName);
    if (existing !== undefined) {
      skillMap.set(skillName, existing + delta);
    } else {
      const abil = SKILL_ABILITY[skillName.toLowerCase()] ?? "wis";
      skillMap.set(skillName, abilities[abil] + delta);
    }
  };
  if (personality?.skillMods) {
    for (const [sk, delta] of Object.entries(personality.skillMods)) applySkillBonus(sk, delta);
  }
  if (personality?.choosesCleverSkill) {
    applySkillBonus(cleverSkill, 1);
  }

  const basePasPerc = parseInt(String(baseStats.pas_perception ?? 10 + baseAbilities.wis), 10);
  const percSkillDelta =
    abilities.wis -
    baseAbilities.wis +
    (personality?.skillMods?.Perception ?? 0) +
    (personality?.choosesCleverSkill && cleverSkill === "Perception" ? 1 : 0);
  const effectivePasPerc = basePasPerc + percSkillDelta;

  const basePasStealth = parseInt(String(baseStats.pas_stealth ?? 10 + baseAbilities.dex), 10);
  const stealthSkillDelta =
    abilities.dex -
    baseAbilities.dex +
    (personality?.skillMods?.Stealth ?? 0) +
    (personality?.choosesCleverSkill && cleverSkill === "Stealth" ? 1 : 0);
  const effectivePasStealth = basePasStealth + stealthSkillDelta;

  // Initiative
  const baseInit =
    baseStats.initiative !== undefined ? parseInt(baseStats.initiative, 10) || baseAbilities.dex : baseAbilities.dex;
  const initiative = baseInit + (abilities.dex - baseAbilities.dex) + (personality?.initiativeBonus ?? 0);

  // Saves notes (advantage/disadvantage from personality & boons)
  const saveNotes: string[] = [];
  if (baseStats.saves && baseStats.saves !== "—") saveNotes.push(baseStats.saves);
  const advList = [...(personality?.saveAdv ?? []), ...activeBoons.flatMap((b) => b.def.saveAdv ?? [])];
  const disadvList = [...(personality?.saveDisadv ?? [])];
  if (advList.length) saveNotes.push(`advantage (${Array.from(new Set(advList)).join(", ")})`);
  if (disadvList.length) saveNotes.push(`disadvantage (${Array.from(new Set(disadvList)).join(", ")})`);

  // Resistances & Immunities & Senses & Languages
  let resistant = baseStats.resistant ?? "";
  const addedRes: string[] = [];
  for (const b of activeBoons) {
    if (b.def.addsFireResistance) addedRes.push("fire");
    if (b.def.choiceKind === "element" && b.choice) addedRes.push(b.choice);
    if (b.def.choiceKind === "damage" && b.choice) addedRes.push(b.choice);
  }
  for (const r of addedRes) {
    if (!resistant.toLowerCase().includes(r.toLowerCase())) {
      resistant = resistant ? `${r}, ${resistant}` : r;
    }
  }

  let immune = baseStats.immune ?? "";
  for (const cond of personality?.conditionImmunities ?? []) {
    if (!immune.toLowerCase().includes(cond.toLowerCase())) {
      immune = immune ? `${cond}, ${immune}` : cond;
    }
  }

  let senses = baseStats.senses ?? "—";
  if (activeBoons.some((b) => b.def.tremorsenseBonus)) {
    if (/tremorsense\s+(\d+)\s*ft\./i.test(senses)) {
      senses = senses.replace(/tremorsense\s+(\d+)\s*ft\./i, (_m, n) => `tremorsense ${parseInt(n, 10) * 2} ft.`);
    } else {
      senses = senses === "—" || !senses ? "tremorsense 60 ft." : `tremorsense 60 ft., ${senses}`;
    }
  }

  let languages = baseStats.languages ?? "—";
  if (activeBoons.some((b) => b.def.name === "It Can Talk?")) {
    const note = "one language its handler speaks";
    if (!languages.toLowerCase().includes("handler")) {
      languages = languages === "—" || !languages ? note : `${languages}; ${note}`;
    }
  }

  // Assemble ordered stats dictionary
  const stats: Record<string, string> = {
    ac: effectiveAcStr,
    hp: `${effectiveHpNum} (${hdFormula})`,
    speed: effectiveSpeedStr,
  };
  if (initiative !== abilities.dex || baseStats.initiative !== undefined) {
    stats.initiative = formatModifier(initiative);
  }
  if (saveNotes.length) {
    stats.saves = saveNotes.join("; ");
  }
  if (skillMap.size > 0) {
    stats.skills = Array.from(skillMap.entries())
      .sort((a, b) => a[0].localeCompare(b[0]))
      .map(([k, v]) => `${k} ${formatModifier(v)}`)
      .join(", ");
  }
  stats.pas_perception = String(effectivePasPerc);
  stats.pas_stealth = String(effectivePasStealth);
  if (baseStats.vulnerable) stats.vulnerable = baseStats.vulnerable;
  if (resistant) stats.resistant = resistant;
  if (immune) stats.immune = immune;
  stats.senses = senses;
  stats.languages = languages;

  // Build added features from Personality, Bond Strength, and Bond Boons
  const addedFeatures: ResolvedStatFeature[] = [];

  if (personality) {
    const cleverNote = personality.choosesCleverSkill ? ` (+1 ${cleverSkill})` : "";
    addedFeatures.push({
      name: `Personality: ${personality.name}${cleverNote}`,
      text: personality.summary,
      added: true,
    });
    if (personality.extraFeature) {
      addedFeatures.push({
        name: personality.extraFeature.name,
        type: personality.extraFeature.type,
        text: personality.extraFeature.text,
        added: true,
      });
    }
  }

  const tamingSpec = parseTamingInfo(baseProfile.taming);
  const tamingProg = state.tamingProgress ?? block.tamingProgress ?? { successes: 0, failures: 0 };

  if (stage === "taming") {
    addedFeatures.push({
      name: `Unbonded (${tamingProg.successes}/${tamingSpec?.successes ?? 3} taming successes · DC ${tamingSpec?.dc ?? 12})`,
      text: "Not yet bonded: spend 1 hour of peaceful interaction per day and make a WIS (Animal Handling) check. Three total failures end taming attempts permanently.",
      added: true,
    });
  } else {
    // Bond Strength Features (Table 3)
    if (bond === 1) {
      addedFeatures.push({
        name: "Fragile Friendship (Bond 1)",
        text: "Wary and estranged: in combat the companion acts only to defend itself and ignores tactical commands. At the end of each long rest, there is a cumulative 5% chance it slips away until Bond Strength reaches 2+.",
        added: true,
      });
    }
    if (bond >= 4) {
      addedFeatures.push({
        name: "On the Lookout (Bond 4)",
        text: "While within 5 feet of the companion, its handler can use the companion’s WIS modifier in place of their own on WIS (Perception) checks.",
        added: true,
      });
    }
    if (bond >= 6) {
      addedFeatures.push({
        name: "Sharing is Caring (Bond 6)",
        text: "Once every 1d6 days in terrain with food and water, forages enough food and water for itself and one other creature.",
        added: true,
      });
    }
    if (bond >= 8) {
      addedFeatures.push({
        name: "Interesting Alliance (Bond 8)",
        text: "While within 10 feet of its handler, grants a +1 bonus to CHA (Persuasion) checks made to influence creatures of a similar temperament or ethos.",
        added: true,
      });
    }
    if (bond >= 10) {
      addedFeatures.push({
        name: "Small Sentinel (Bond 10)",
        text: "During a long rest, can stand one full watch shift, doubling its WIS modifier on WIS (Perception) checks during that watch.",
        added: true,
      });
    }
    if (bond >= 13) {
      addedFeatures.push({
        name: "Helping Hand (1/Short or Long Rest)",
        type: "bonus",
        text: "Grant its handler a +1d6 bonus to one attack roll or ability check made before the end of the handler’s next turn.",
        added: true,
      });
    }
    if (bond >= 18) {
      addedFeatures.push({
        name: "A Neat Trick (Bond 18)",
        type: "bonus",
        text: "Take the Dash, Disengage, or Dodge action.",
        added: true,
      });
    }
    if (bond >= 20 && !baseProfile.familiar) {
      addedFeatures.push({
        name: "Friends Till the End (Bond 20)",
        type: "reaction",
        text: "When its handler within a distance equal to the companion’s speed would be reduced to 0 HP by damage, dart to their side: become the target of a single-target attack instead, or halve the triggering area damage for both.",
        added: true,
      });
    }

    for (const b of activeBoons) {
      const label = b.choice ? `Bond Boon: ${b.def.name} (${b.choice})` : `Bond Boon: ${b.def.name}`;
      addedFeatures.push({
        name: label,
        ...(b.def.featureType ? { type: b.def.featureType } : {}),
        text: b.def.text,
        added: true,
      });
    }
  }

  // Diff marks vs base species stats
  const changedKeys: string[] = [];
  const was: Record<string, unknown> = {};
  const compareBaseHp = baseStats.hp ? `${baseHpNum}` : undefined;
  if (effectiveHpNum !== baseHpNum && compareBaseHp) {
    changedKeys.push("hp");
    was.hp = baseStats.hp;
  }
  if (effectiveAcStr !== baseAcStr) {
    changedKeys.push("ac");
    was.ac = baseAcStr;
  }
  if (effectiveSpeedStr !== baseSpeedStr) {
    changedKeys.push("speed");
    was.speed = baseSpeedStr;
  }
  if (String(effectivePasPerc) !== String(basePasPerc)) {
    changedKeys.push("pas_perception");
    was.pas_perception = String(basePasPerc);
  }
  if (String(effectivePasStealth) !== String(basePasStealth)) {
    changedKeys.push("pas_stealth");
    was.pas_stealth = String(basePasStealth);
  }
  for (const k of ABILITY_KEYS) {
    if (abilities[k] !== baseAbilities[k]) {
      changedKeys.push(`abilities.${k}`);
      was[`abilities.${k}`] = baseAbilities[k];
    }
  }

  if (stage === "egg") {
    const eggSpec = eggSpecForType(baseType);
    const eggProg = state.egg ?? block.egg ?? { days: 0, targetDays: eggSpec.defaultDays };
    const eggStats: Record<string, string> = {
      ac: eggSpec.ac,
      hp: eggSpec.hp,
      speed: "0 ft.",
      pas_perception: "0",
      pas_stealth: "0",
      ...(eggSpec.vulnerable ? { vulnerable: eggSpec.vulnerable } : {}),
      ...(eggSpec.resistant ? { resistant: eggSpec.resistant } : {}),
      immune: "blinded, charmed, deafened, exhaustion, frightened, paralyzed, poisoned, prone, stunned, unconscious",
      senses: "—",
      languages: "—",
    };
    const zeroAbil: AbilityScores = { str: -5, dex: -5, con: 0, int: -5, wis: -5, cha: -5 };
    return {
      name: `${baseName} Egg`,
      type: `Tiny ${eggSpec.kind} Egg`,
      stage: "egg",
      headerBadge: `Egg (${eggProg.days}/${eggProg.targetDays} d)`,
      ...(baseImage ? { image: baseImage } : {}),
      ...(baseHabitat ? { habitat: baseHabitat } : {}),
      ...(baseLore ? { lore: baseLore } : {}),
      profile: baseProfile,
      ...(personality ? { personality } : {}),
      bond,
      minBond,
      maxBond,
      requiredHandlerLevel: requiredLevelForBond(bond),
      bonusHitDice: 0,
      totalHitDice: 0,
      dieFaces,
      boonSlots: 0,
      activeBoons: [],
      inactiveBoons: [],
      baseScores,
      scores,
      baseAbilities,
      abilities: zeroAbil,
      baseStats,
      stats: eggStats,
      initiative: -5,
      attackBonusDelta: 0,
      strAttackDamageBonus: 0,
      rangedAttackBonus: 0,
      damageBonusDelta: 0,
      addedFeatures: [
        {
          name: `Incubation (${eggProg.days}/${eggProg.targetDays} warm & moist days · ${eggSpec.formula})`,
          text: "Needs 1+ hour/day of gentle warmth (perishes after 7 unheated days or >1 min open flame) and 8+ hours/day of moisture (1 pint water/week). Hatches into a bonded companion once all incubation days are met.",
          added: true,
        },
      ],
      changedKeys: [],
      was: {},
    };
  }

  const headerBadge =
    stage === "taming" ? `Taming ${tamingProg.successes}/${tamingSpec?.successes ?? 3}` : `Bond ${bond}`;

  return {
    name: baseName,
    type: baseType,
    stage,
    headerBadge,
    ...(baseImage ? { image: baseImage } : {}),
    ...(baseHabitat ? { habitat: baseHabitat } : {}),
    ...(baseLore ? { lore: baseLore } : {}),
    profile: baseProfile,
    ...(personality ? { personality } : {}),
    bond,
    minBond,
    maxBond,
    requiredHandlerLevel: requiredLevelForBond(bond),
    bonusHitDice,
    totalHitDice,
    dieFaces,
    boonSlots,
    activeBoons,
    inactiveBoons,
    baseScores,
    scores,
    baseAbilities,
    abilities,
    baseStats,
    stats,
    initiative,
    attackBonusDelta: personality?.attackBonus ?? 0,
    strAttackDamageBonus: activeBoons.reduce((sum, b) => sum + (b.def.strAttackDamageBonus ?? 0), 0),
    rangedAttackBonus: activeBoons.reduce((sum, b) => sum + (b.def.rangedAttackBonus ?? 0), 0),
    damageBonusDelta: personality?.damageBonus ?? 0,
    addedFeatures,
    changedKeys,
    was,
  };
}

/** Path for an adopted individual companion note in `<system>/adventuring/companions/<Name>.md`. */
export function adoptedCompanionPath(systemRoot: string, petName: string): string {
  const safe = petName.trim().replace(/[/\\:*?"<>|]+/g, "-");
  return `${systemRoot}/adventuring/companions/${safe}.md`;
}

/** Build the markdown file content for a newly adopted companion note. */
export function buildAdoptedCompanionNote(opts: {
  petName: string;
  speciesName: string;
  baseLink: string;
  variantKey?: string;
  stage?: CompanionStage;
  egg?: EggProgress;
  tamingProgress?: TamingProgress;
  handler?: string;
  personality?: string;
  cleverSkill?: CleverSkill;
  bond: number;
  familiar?: boolean;
  boons: string[];
  training: AbilityScores;
  source?: string;
}): string {
  const q = (s: string) => JSON.stringify(s);
  const lines: string[] = [
    "---",
    ...(opts.source ? [`source: ${q(opts.source)}`] : []),
    "cssclasses:",
    "  - note-statblock",
    "---",
    `# ${opts.petName.trim()}`,
    "```rpg stat.companion",
    `name: ${q(opts.petName.trim())}`,
    `base: ${q(opts.baseLink)}`,
    "adopted: true",
  ];
  if (opts.variantKey) lines.push(`default_variant: ${q(opts.variantKey)}`);
  if (opts.stage && opts.stage !== "bonded") lines.push(`stage: ${q(opts.stage)}`);
  if (opts.stage === "egg" && opts.egg) {
    lines.push("egg:", `  days: ${opts.egg.days}`, `  target_days: ${opts.egg.targetDays}`);
  }
  if (opts.stage === "taming" && opts.tamingProgress) {
    lines.push(
      "taming_progress:",
      `  successes: ${opts.tamingProgress.successes}`,
      `  failures: ${opts.tamingProgress.failures}`
    );
  }
  if (opts.handler) lines.push(`handler: ${q(opts.handler)}`);
  if (opts.personality) lines.push(`personality: ${q(opts.personality)}`);
  if (opts.personality?.toLowerCase() === "clever" && opts.cleverSkill) {
    lines.push(`clever_skill: ${q(opts.cleverSkill)}`);
  }
  lines.push(`bond: ${opts.bond}`);
  if (opts.familiar) {
    lines.push("companion:", "  familiar: true");
  }
  const cleanBoons = opts.boons.filter(Boolean);
  if (cleanBoons.length > 0) {
    lines.push("boons:");
    for (const b of cleanBoons) lines.push(`  - ${q(b)}`);
  }
  const hasTraining = ABILITY_KEYS.some((k) => (opts.training[k] ?? 0) > 0);
  if (hasTraining) {
    lines.push("training:");
    for (const k of ABILITY_KEYS) {
      if ((opts.training[k] ?? 0) > 0) lines.push(`  ${k}: ${opts.training[k]}`);
    }
  }
  lines.push("```", "");
  return lines.join("\n");
}
