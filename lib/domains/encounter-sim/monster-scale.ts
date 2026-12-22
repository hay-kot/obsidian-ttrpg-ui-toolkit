/**
 * Signature-preserving CR scaling and fluid statblock resolution for Tales of the Valiant.
 *
 * Implements and extends the Game Master's Guide ("Modifying a Stat Block: Altering CR",
 * "Spellcasting Template", and "Creating a Stat Block") with empirical cohort rules
 * derived from all 1,431 vault statblocks:
 *
 * 1. **Niche Archetype Signature Preservation**: Captures the baseline statblock's
 *    `NicheArchetype` (`standard`, `glass-caster`, `stacked-defender`, `mobile-skirmisher`,
 *    `command-summoner`, `engulf-ooze`, `swarm-troop`, `utility-companion`) plus its relative
 *    HP ratio, DPR ratio, AC offset, Attack offset, and Save DC offset, keeping its combat
 *    feel intact at the target CR.
 * 2. **PB, Ability Modifiers, Save Proficiency Gates, & Passives**: Adjusts proficiency bonus
 *    across CR brackets (`+2` at CR 0–4 through `+9` at CR 29–30), adds or sheds secondary
 *    save proficiencies to match ToV tier expectations (`CR 0–4: ≤1`, `CR 5–8: ≥1`,
 *    `CR 9–12: ≥2`, `CR 13–16: ≥3`, `CR 17+: ≥4`), and updates `pas_perception` / `pas_stealth`.
 * 3. **Fluid Feature & Action-Economy Tiering**:
 *    - Honors explicit `min_cr` / `max_cr` gates on fluid statblock features;
 *    - Adjusts `Multiattack` swing count across CR bands (shedding `Multiattack` at CR 0–1/4,
 *      synthesizing 2-attack `Multiattack` when scaling single-attackers up to CR 2+, and
 *      scaling 2 ↔ 3 swings across Tier 2–4);
 *    - Prunes spells above the GMG *Spellcasting Template* circle ceiling when scaling down;
 *    - Sheds `Legendary Resistance` and `legendary` actions when scaling a boss down below CR 3.
 * 4. **Idiomatic Damage Dice & Closed-Loop Expected HP**: Rewrites `+X to hit`, `DC Y`, and
 *    `avg (NdS + mod)` damage expressions into standard polyhedral dice (`d4..d12`) and
 *    solves ToV `expectedHp` in closed loop so the scaled creature lands cleanly on target CR.
 *
 * Pure: no Obsidian and no I/O.
 */

import { isFeatureActiveAtCr, parseCrNumeric } from "../statblocks/monster-fields";
import {
  crRowAtStep,
  evaluateMonsterBalance,
  parseMonsterCr,
  tovCrRow,
  TOV_CR_TABLE,
  type MonsterBalance,
  type NicheArchetype,
  type TovCrRow,
} from "./monster-balance";
import { crStep } from "./monster-role";
import { ABILITY_KEYS, type AbilityKey } from "./types";

export interface ScalableFeature {
  name?: string;
  type?: string;
  text: string;
  min_cr?: string | number;
  max_cr?: string | number;
  /** Optional CR for which this feature's numbers were explicitly authored/evaluated. */
  authored_cr?: string | number;
  source?: string;
}

export interface ScaleMonsterInput {
  name: string;
  type: string;
  cr: string;
  role?: string;
  subrole?: string;
  habitat?: string;
  treasure?: string;
  category?: string;
  source?: string;
  image?: string;
  stats: Record<string, string>;
  abilities: Record<AbilityKey, number>;
  unknownAbilities?: AbilityKey[];
  /** Resolved features at baseline CR ( plus any fluid gated features from the raw YAML). */
  features: ScalableFeature[];
  /** Optional body text after `---` in the `stat.monster` fence. */
  body?: string;
}

export interface ScaleRankOverrides {
  name?: string;
  type?: string;
  role?: string;
  subrole?: string;
  image?: string;
  source?: string;
  habitat?: string;
  treasure?: string;
  stats?: Record<string, string>;
  abilities?: Partial<Record<AbilityKey, number>>;
}

export interface ScaleMonsterOptions {
  /** Target CR (`"1/4"`, `"5"`, `12`). Either `cr` or `steps` is required. */
  cr?: string | number;
  /** Relative CR step shift along `TOV_CR_TABLE` (e.g. `-2` or `+3`). */
  steps?: number;
  /** Optional new creature name (also rewrites self-references in inline feature prose). */
  name?: string;
  /** Preserve baseline relative HP/DPR/AC offsets within archetype tolerances (default `true`). */
  preserveSignature?: boolean;
  /** Optional lookup of lowercased spell name -> spell circle (`0` = cantrip, `1`..`9`). */
  spellCircles?: ReadonlyMap<string, number> | Record<string, number>;
  /**
   * Behavior when `targetCr` exceeds the highest authored CR (`maxAuthoredCr`):
   * - `"stats-only"`: scales HP, AC, PB, abilities/saves, passives, `+to hit`, `DC`, and damage
   *   dice while freezing the feature list, Multiattack swing count, and spell list.
   * - `"tier-features"` (default for `rpg statblock scale` homebrew): also synthesizes/scales Multiattack swings.
   */
  upscaleMode?: "stats-only" | "tier-features";
  /** Highest CR explicitly authored on the statblock or its ranks (defaults to max of `fromCr` and feature gates). */
  maxAuthoredCr?: number;
  /** Optional stat/ability/metadata overrides pinned by a named rank at or near `targetCr`. */
  rankOverrides?: ScaleRankOverrides;
  /** Optional numeric CRs of named `ranks:` on the monster, used to anchor gated feature reference CRs. */
  rankCrs?: number[];
}

export interface ScaleMonsterChanges {
  fromCr: string;
  toCr: string;
  stepDelta: number;
  pb: { from: number; to: number };
  ac: { from: number; to: number };
  hp: { from: number; to: number };
  attackBonus: { from: number | null; to: number | null };
  saveDc: { from: number | null; to: number | null };
  dpr3Round: { from: number; to: number };
  archetype: NicheArchetype;
  multiattackSwings: { from: number; to: number };
  maxSpellCircle: number;
  addedFeatures: string[];
  shedFeatures: string[];
  shedSpells: string[];
  saveProficienciesAdded: AbilityKey[];
  saveProficienciesShed: AbilityKey[];
  notes: string[];
}

export interface ScaleMonsterResult {
  data: Record<string, unknown>;
  features: Array<{ name: string; type?: string; text: string }>;
  before: MonsterBalance;
  after: MonsterBalance;
  changes: ScaleMonsterChanges;
}

const DIE_SIZES = [4, 6, 8, 10, 12] as const;

const COUNT_TO_WORD: Record<number, string> = {
  1: "one",
  2: "two",
  3: "three",
  4: "four",
  5: "five",
};

const WORD_TO_COUNT: Record<string, number> = {
  one: 1,
  a: 1,
  an: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
};

/** Built-in circle fallback for common core 5e/ToV spells when no vault spell map is supplied. */
const CORE_SPELL_CIRCLES: Record<string, number> = {
  "acid splash": 0,
  " arcane bolt": 0,
  chill_touch: 0,
  "chill touch": 0,
  "dancing lights": 0,
  "eldritch blast": 0,
  "fire bolt": 0,
  guidance: 0,
  light: 0,
  "mage hand": 0,
  mending: 0,
  message: 0,
  "minor illusion": 0,
  "poison spray": 0,
  prestidigitation: 0,
  "produce flame": 0,
  "ray of frost": 0,
  resistance: 0,
  "sacred flame": 0,
  "shocking grasp": 0,
  thaumaturgy: 0,
  "vicious mockery": 0,
  bane: 1,
  bless: 1,
  "burning hands": 1,
  charm: 1,
  "charm person": 1,
  command: 1,
  "cure wounds": 1,
  "detect magic": 1,
  "disguise self": 1,
  entangle: 1,
  "faerie fire": 1,
  "feather fall": 1,
  "fog cloud": 1,
  "guiding bolt": 1,
  "healing word": 1,
  "hellish rebuke": 1,
  "inflict wounds": 1,
  "mage armor": 1,
  "magic missile": 1,
  sanctuary: 1,
  shield: 1,
  "shield of faith": 1,
  sleep: 1,
  thunderwave: 1,
  aid: 2,
  blindness: 2,
  "blindness/deafness": 2,
  blur: 2,
  darkness: 2,
  "detect thoughts": 2,
  "gust of wind": 2,
  "heat metal": 2,
  hold: 2,
  "hold person": 2,
  invisibility: 2,
  levitate: 2,
  "mirror image": 2,
  "misty step": 2,
  moonbeam: 2,
  "pass without trace": 2,
  restoration: 2,
  "lesser restoration": 2,
  "scorching ray": 2,
  shatter: 2,
  silence: 2,
  "spiritual weapon": 2,
  suggestion: 2,
  web: 2,
  "animate dead": 3,
  "bestow curse": 3,
  blink: 3,
  "call lightning": 3,
  counterspell: 3,
  daylight: 3,
  "dispel magic": 3,
  fear: 3,
  fireball: 3,
  fly: 3,
  "gaseous form": 3,
  glyph: 3,
  haste: 3,
  "hypnotic pattern": 3,
  "lightning bolt": 3,
  "major image": 3,
  revivify: 3,
  "sleet storm": 3,
  slow: 3,
  "spirit guardians": 3,
  "stinking cloud": 3,
  tongues: 3,
  "vampiric touch": 3,
  "water breathing": 3,
  banishment: 4,
  blight: 4,
  confusion: 4,
  "dimension door": 4,
  "freedom of movement": 4,
  "greater invisibility": 4,
  "hallucinatory terrain": 4,
  "ice storm": 4,
  locate: 4,
  polymorph: 4,
  stoneskin: 4,
  "wall of fire": 4,
  cloudkill: 5,
  "cone of cold": 5,
  contagion: 5,
  dominate: 5,
  "dominate person": 5,
  "flame strike": 5,
  geas: 5,
  "greater restoration": 5,
  "hold monster": 5,
  "insect plague": 5,
  "mass cure wounds": 5,
  scrying: 5,
  seeming: 5,
  telekinesis: 5,
  "teleportation circle": 5,
  "wall of force": 5,
  "wall of stone": 5,
  "chain lightning": 6,
  "circle of death": 6,
  disintegrate: 6,
  eyebite: 6,
  "globe of invulnerability": 6,
  harm: 6,
  heal: 6,
  "mass suggestion": 6,
  sunbeam: 6,
  "true seeing": 6,
  "wall of ice": 6,
  "wall of thorns": 6,
  etherealness: 7,
  "finger of death": 7,
  "fire storm": 7,
  forcecage: 7,
  "mirage arcane": 7,
  "plane shift": 7,
  "prismatic spray": 7,
  regenerate: 7,
  "reverse gravity": 7,
  teleport: 7,
  "antimagic field": 8,
  "dominate monster": 8,
  "greater dominate": 8,
  earthquake: 8,
  feeblemind: 8,
  "holy aura": 8,
  "incendiary cloud": 8,
  maze: 8,
  "mind blank": 8,
  "power word stun": 8,
  sunburst: 8,
  "astral projection": 9,
  foresight: 9,
  gate: 9,
  "meteor swarm": 9,
  "power word kill": 9,
  "prismatic wall": 9,
  shapechange: 9,
  "time stop": 9,
  "true polymorph": 9,
  weird: 9,
  wish: 9,
};

function clamp(n: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, n));
}

function leadingInt(raw: string | undefined, fallback: number): number {
  const m = raw?.match(/^\s*(\d+)/);
  return m ? parseInt(m[1], 10) : fallback;
}

function replaceLeadingInt(raw: string | undefined, next: number): string {
  if (!raw || !raw.trim()) return String(next);
  return /^\s*\d+/.test(raw) ? raw.replace(/^\s*\d+/, String(next)) : String(next);
}

/** Maximum spell circle allowed by the GMG *Spellcasting Template* table (p. 217). */
export function maxSpellCircleForCr(cr: number): number {
  if (cr <= 1) return 1;
  if (cr <= 4) return 3;
  if (cr <= 8) return 4;
  if (cr <= 12) return 6;
  if (cr <= 16) return 7;
  if (cr <= 20) return 8;
  return 9;
}

/** Recommended Multiattack swing count by ToV CR band and baseline swing count. */
export function targetSwingsForCr(
  fromCr: number,
  toCr: number,
  baseSwings: number,
  opts: { isCaster: boolean; isSwarm: boolean }
): number {
  if (opts.isSwarm) return 1;
  if (toCr <= 0.25) return 1;
  if (toCr === 0.5) return baseSwings >= 2 ? 2 : 1;
  if (toCr <= 4) {
    if (baseSwings >= 2) return Math.min(baseSwings, 3);
    // Single-attacker scaled up >= 2 steps into CR 1-4 (unless pure spellcaster) gains 2-swing Multiattack
    return !opts.isCaster && crStep(toCr) - crStep(fromCr) >= 2 && toCr >= 1 ? 2 : 1;
  }
  if (toCr <= 10) {
    if (baseSwings >= 3) return 3;
    if (baseSwings === 2) return toCr >= 8 && fromCr <= 3 && !opts.isCaster ? 3 : 2;
    return opts.isCaster ? 2 : 2;
  }
  if (toCr <= 16) {
    if (baseSwings >= 3) return Math.min(baseSwings, 4);
    return opts.isCaster && baseSwings <= 2 ? 2 : 3;
  }
  return Math.max(baseSwings, opts.isCaster ? 3 : 3);
}

/**
 * Synthesize an idiomatic RPG dice expression `avg (NdS + mod)` whose average
 * matches `targetAvg` as closely as possible while keeping dice count reasonable (`1..12`).
 */
export function synthesizeDamageDice(
  targetAvg: number,
  preferredDie = 8,
  mod = 0,
  opts: { allowMod?: boolean; maxDice?: number } = {}
): { avg: number; expr: string; count: number; sides: number; mod: number } {
  const allowMod = opts.allowMod ?? true;
  const maxDice = opts.maxDice ?? 14;
  const effectiveMod = allowMod ? mod : 0;
  const goal = Math.max(1, targetAvg);

  if (goal <= 1 && effectiveMod <= 0) {
    return { avg: 1, expr: "1d4 - 1", count: 1, sides: 4, mod: -1 };
  }

  let best: {
    err: number;
    diePenalty: number;
    countPenalty: number;
    count: number;
    sides: number;
    mod: number;
  } | null = null;

  const modCandidates = allowMod
    ? [
        ...new Set([
          effectiveMod,
          Math.min(effectiveMod, Math.max(0, Math.floor(goal - 3.5))),
          Math.min(effectiveMod, Math.max(0, Math.floor(goal - 2.5))),
        ]),
      ]
    : [0];
  for (const sides of DIE_SIZES) {
    const dieAvg = (sides + 1) / 2;
    for (const m of modCandidates) {
      const idealCount = clamp(Math.round((goal - m) / dieAvg), 1, maxDice);
      for (const count of new Set([Math.max(1, idealCount - 1), idealCount, Math.min(maxDice, idealCount + 1)])) {
        const exactAvg = count * dieAvg + m;
        if (exactAvg < 1) continue;
        const err = Math.abs(exactAvg - goal);
        const diePenalty =
          Math.abs(sides - preferredDie) * 0.45 + (preferredDie >= 8 && sides === 4 && goal >= 5 ? 1.25 : 0);
        // Prefer 1-6 dice when possible rather than 11d4
        const countPenalty = count > 6 ? (count - 6) * 0.25 : 0;
        if (
          !best ||
          err < best.err ||
          (err === best.err && diePenalty + countPenalty < best.diePenalty + best.countPenalty)
        ) {
          best = { err, diePenalty, countPenalty, count, sides, mod: m };
        }
      }
    }
  }

  const chosen = best ?? { count: 1, sides: preferredDie, mod: effectiveMod };
  const finalAvg = Math.max(1, Math.floor((chosen.count * (chosen.sides + 1)) / 2 + chosen.mod));
  const modPart = chosen.mod > 0 ? ` + ${chosen.mod}` : chosen.mod < 0 ? ` - ${Math.abs(chosen.mod)}` : "";
  return {
    avg: finalAvg,
    expr: `${chosen.count}d${chosen.sides}${modPart}`,
    count: chosen.count,
    sides: chosen.sides,
    mod: chosen.mod,
  };
}

function lookupSpellCircle(
  rawSpell: string,
  spellCircles?: ReadonlyMap<string, number> | Record<string, number>
): number | null {
  const cleaned = rawSpell
    .replace(/^\[\[|\]\]$/g, "")
    .split("|")
    .pop()!
    .replace(/\([^)]*\)/g, "")
    .replace(/[*_]/g, "")
    .trim()
    .toLowerCase();
  if (!cleaned) return null;
  if (spellCircles) {
    if ("get" in spellCircles && typeof spellCircles.get === "function") {
      const v = spellCircles.get(cleaned);
      if (v !== undefined) return v;
    } else {
      const rec = spellCircles as Record<string, number>;
      if (cleaned in rec) return rec[cleaned];
    }
  }
  return CORE_SPELL_CIRCLES[cleaned] ?? null;
}

function pruneSpellcastingText(
  text: string,
  maxCircle: number,
  spellCircles?: ReadonlyMap<string, number> | Record<string, number>
): { text: string; shed: string[] } {
  const shed: string[] = [];
  const lines = text.split("\n");
  const outLines: string[] = [];

  for (const line of lines) {
    const listMatch = line.match(
      /^(\s*(?:[-*]\s*)?(?:\*+)?(?:\d+\s*\/\s*day(?:\s+each)?|at[- ]will)(?:\*+)?\s*:\s*)(.+)$/i
    );
    if (!listMatch) {
      outLines.push(line);
      continue;
    }
    const prefix = listMatch[1];
    const isAtWill = /at[- ]will/i.test(prefix);
    const items = listMatch[2]
      .split(/,\s*(?![^()]*\))/)
      .map((s) => s.trim())
      .filter(Boolean);
    const kept: string[] = [];
    for (const item of items) {
      const circle = lookupSpellCircle(item, spellCircles);
      const allowedMax = isAtWill
        ? maxCircle === 0
          ? 0
          : Math.min(maxCircle, maxCircle >= 9 ? 3 : maxCircle >= 8 ? 2 : 1)
        : maxCircle;
      // Keep At-Will cantrips and 1st-circle wards/utility (detect magic, mage armor) above CR 0
      if (circle !== null && circle > 0 && circle > allowedMax) {
        shed.push(item.replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (_, a, b) => b || a));
      } else {
        kept.push(item);
      }
    }
    if (kept.length > 0) {
      outLines.push(`${prefix}${kept.join(", ")}`);
    }
  }

  return { text: outLines.join("\n"), shed };
}

function rewriteCreatureName(text: string, oldName: string, newName: string): string {
  if (!oldName || !newName || oldName.toLowerCase() === newName.toLowerCase()) return text;
  const cleanOld = oldName.replace(/[ᴷᴰºᴴ]/g, "").trim();
  const cleanNew = newName.replace(/[ᴷᴰºᴴ]/g, "").trim();
  const oldNatural = cleanOld.includes(", ") ? `${cleanOld.split(", ")[1]} ${cleanOld.split(", ")[0]}` : cleanOld;
  const newNatural = cleanNew.includes(", ") ? `${cleanNew.split(", ")[1]} ${cleanNew.split(", ")[0]}` : cleanNew;
  const oldLo = oldNatural.toLowerCase();
  const newLo = newNatural.toLowerCase();
  if (oldLo === newLo) return text;
  const escaped = oldNatural.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  let pattern = `\\bthe\\s+${escaped}\\b`;
  if (newLo.startsWith(`${oldLo} `)) {
    const suffix = newNatural.slice(oldNatural.length).trim();
    if (suffix) {
      const escapedSuffix = suffix.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      pattern += `(?!\\s+${escapedSuffix}\\b)`;
    }
  }
  return text.replace(new RegExp(pattern, "gi"), (m) => {
    const cap = m.startsWith("The");
    return `${cap ? "The" : "the"} ${newLo}`;
  });
}

function rescaleDamageInText(text: string, scale: number, primaryModDelta: number, isPrimaryAttack: boolean): string {
  if (Math.abs(scale - 1) < 0.03 && primaryModDelta === 0) return text;

  // Match `avg (NdS + M)` or `avg (NdS)` followed by damage or HP keywords, or after `*Hit:*`
  const diceRe =
    /(\b\d+)\s*\(\s*(\d+)d(\d+)(?:\s*([+-])\s*(\d+))?\s*\)(\s*(?:[a-z]+\s+)?(?:damage|HP|hit points|temporary hit points))?/gi;
  let replacedAny = false;
  let updated = text.replace(diceRe, (full, avgStr, cntStr, sidesStr, sign, modStr, tail = "") => {
    // Do not rescale pure healing/temp HP unless scale moves significantly, or scale it proportionally too
    const oldAvg = parseInt(avgStr, 10);
    const sides = parseInt(sidesStr, 10);
    const hasMod = Boolean(sign && modStr);
    const oldMod = hasMod ? (sign === "-" ? -parseInt(modStr, 10) : parseInt(modStr, 10)) : 0;
    const newMod = hasMod
      ? isPrimaryAttack
        ? oldMod + primaryModDelta
        : Math.round(oldMod * clamp(scale, 0.5, 2.0))
      : 0;
    const targetAvg = Math.max(1, oldAvg * scale);
    const synth = synthesizeDamageDice(targetAvg, sides, newMod, { allowMod: hasMod });
    replacedAny = true;
    return `${synth.avg} (${synth.expr})${tail}`;
  });

  // Handle flat `*Hit:* 1 piercing damage` when scaling up
  if (!replacedAny && scale > 1.35) {
    updated = updated.replace(/(\*Hit:\*\s*)(\d+)(\s+[a-z]+\s+damage\b)/gi, (_, prefix, flatDmg, suffix) => {
      const targetAvg = Math.max(1, Math.round(parseInt(flatDmg, 10) * scale));
      if (targetAvg <= 1) return `${prefix}${flatDmg}${suffix}`;
      const synth = synthesizeDamageDice(targetAvg, 4, 0, { allowMod: false });
      return `${prefix}${synth.avg} (${synth.expr})${suffix}`;
    });
  }

  return updated;
}

function adjustMultiattackFeature(
  features: Array<{ name: string; type?: string; text: string }>,
  fromSwings: number,
  toSwings: number,
  creatureName: string
): { features: Array<{ name: string; type?: string; text: string }>; added: string[]; shed: string[] } {
  const added: string[] = [];
  const shed: string[] = [];
  const next = features.map((f) => ({ ...f }));
  const multiIdx = next.findIndex((f) => /^multiattack\b/i.test(f.name.trim()));

  if (toSwings <= 1 && multiIdx >= 0) {
    shed.push(next[multiIdx].name);
    next.splice(multiIdx, 1);
    return { features: next, added, shed };
  }

  if (toSwings >= 2 && multiIdx < 0) {
    // Find the first weapon/spell attack action to reference in Multiattack
    const firstAtk = next.find(
      (f) =>
        (f.type ?? "action") === "action" &&
        /\b(?:Melee|Ranged)\s+(?:Weapon|Spell)\s+Attack\b/i.test(f.text) &&
        !/\bRecharge\b|\d+\/Day/i.test(f.name)
    );
    if (firstAtk) {
      const cleanCreature = creatureName.replace(/[ᴷᴰº]/g, "").trim();
      const natural = cleanCreature.includes(", ")
        ? `${cleanCreature.split(", ")[1]} ${cleanCreature.split(", ")[0]}`.toLowerCase()
        : cleanCreature.toLowerCase();
      const countWord = COUNT_TO_WORD[toSwings] ?? String(toSwings);
      const multiFeature = {
        name: "Multiattack",
        type: "action",
        text: `The ${natural} makes ${countWord} ${firstAtk.name} attacks.`,
      };
      const firstActionIdx = next.findIndex((f) => (f.type ?? "trait") === "action");
      if (firstActionIdx >= 0) next.splice(firstActionIdx, 0, multiFeature);
      else next.push(multiFeature);
      added.push(`Multiattack (${countWord} attacks)`);
    }
    return { features: next, added, shed };
  }

  if (multiIdx >= 0 && toSwings !== fromSwings && toSwings >= 2) {
    const countWord = COUNT_TO_WORD[toSwings] ?? String(toSwings);
    let txt = next[multiIdx].text;
    // Case 1: "makes three X attacks" -> "makes two X attacks"
    const directRe = /\b(makes\s+)(one|two|three|four|five|\d+)(\s+[^.,;]+?\s+attacks?\b)/i;
    if (directRe.test(txt) && !/\band\s+(?:one|two|three|a)\b/i.test(txt)) {
      txt = txt.replace(directRe, `$1${countWord}$3`);
    } else if (toSwings < fromSwings) {
      // Compound multiattack ("makes one Bite attack and two Claw attacks"): reduce the plural clause first
      txt = txt.replace(/\b(two|three|four)(\s+[^.,;]+?\s+attacks?\b)/i, (m, w, rest) => {
        const cur = WORD_TO_COUNT[String(w).toLowerCase()] ?? 2;
        const nextCnt = Math.max(1, cur - (fromSwings - toSwings));
        const nextWord = COUNT_TO_WORD[nextCnt] ?? String(nextCnt);
        return `${nextWord}${rest.replace(/attacks\b/i, nextCnt === 1 ? "attack" : "attacks")}`;
      });
    } else {
      // Increasing compound multiattack: boost the main plural clause
      txt = txt.replace(/\b(two|three|one)(\s+[^.,;]+?\s+attacks?\b)/i, (m, w, rest) => {
        const cur = WORD_TO_COUNT[String(w).toLowerCase()] ?? 1;
        const nextCnt = cur + (toSwings - fromSwings);
        const nextWord = COUNT_TO_WORD[nextCnt] ?? String(nextCnt);
        return `${nextWord}${rest.replace(/attack\b/i, nextCnt > 1 ? "attacks" : "attack")}`;
      });
    }
    next[multiIdx] = { ...next[multiIdx], text: txt };
  }

  return { features: next, added, shed };
}

function resolveTargetRow(fromCr: number, options: ScaleMonsterOptions): TovCrRow {
  if (options.cr !== undefined) {
    const parsed = parseMonsterCr(String(options.cr));
    if (parsed === null) {
      throw new Error(`Invalid target CR "${options.cr}" (use 0, 1/8, 1/4, 1/2, or 1..30).`);
    }
    return tovCrRow(parsed);
  }
  if (options.steps !== undefined) {
    const nextStep = clamp(crStep(fromCr) + Math.trunc(options.steps), 0, TOV_CR_TABLE.length - 1);
    return crRowAtStep(nextStep);
  }
  throw new Error("scaleMonsterStatblock requires either options.cr or options.steps.");
}

/**
 * Scales a resolved `stat.monster` statblock to a target CR (or relative CR step delta),
 * preserving its Niche Archetype combat signature while tiering PB, saves, Multiattack,
 * spell circles, attack bonuses, save DCs, idiomatic damage dice, and ToV expected HP.
 */
export function scaleMonsterStatblock(input: ScaleMonsterInput, options: ScaleMonsterOptions): ScaleMonsterResult {
  const fromCr = parseMonsterCr(input.cr) ?? 0;
  const fromRow = tovCrRow(fromCr);
  const toRow = resolveTargetRow(fromCr, options);
  const toCr = toRow.cr;
  const stepDelta = crStep(toCr) - crStep(fromCr);
  const preserveSignature = options.preserveSignature ?? true;
  const rankOv = options.rankOverrides;
  const finalName = options.name?.trim() || rankOv?.name?.trim() || input.name;
  const effectiveType = rankOv?.type ?? input.type;
  const effectiveRole = rankOv?.role ?? input.role;
  const effectiveSubrole = rankOv?.subrole ?? input.subrole;
  const effectiveSource = rankOv?.source ?? input.source;
  const effectiveImage = rankOv?.image ?? input.image;
  const effectiveHabitat = rankOv?.habitat ?? input.habitat;
  const effectiveTreasure = rankOv?.treasure ?? input.treasure;

  let maxFeatureGateCr = fromCr;
  for (const f of input.features) {
    const lo = f.min_cr !== undefined ? parseCrNumeric(f.min_cr) : null;
    const hi = f.max_cr !== undefined ? parseCrNumeric(f.max_cr) : null;
    if (lo !== null && lo > maxFeatureGateCr) maxFeatureGateCr = lo;
    if (hi !== null && hi > maxFeatureGateCr) maxFeatureGateCr = hi;
  }
  const maxAuthoredCr = Math.max(fromCr, maxFeatureGateCr, options.maxAuthoredCr ?? fromCr);
  const statsOnlyUpscale = options.upscaleMode === "stats-only" && toCr > maxAuthoredCr + 1e-6;
  const featureGateCr = statsOnlyUpscale ? maxAuthoredCr : toCr;

  // Baseline active features at `fromCr`
  const baselineActive = input.features
    .filter((f) => isFeatureActiveAtCr(f, fromCr))
    .map((f) => ({ name: f.name ?? "", type: f.type, text: f.text }));

  const before = evaluateMonsterBalance({
    name: input.name,
    type: input.type,
    cr: fromRow.crText,
    role: input.role,
    subrole: input.subrole,
    source: input.source,
    stats: input.stats,
    abilities: input.abilities,
    features: baselineActive,
  });

  // Exact canonical baseline fast-path when viewing main CR (overlays any explicit main-rank overrides without re-synthesizing HP/AC/dice)
  if (stepDelta === 0) {
    const exactFeatures = baselineActive.map((f) => ({
      name: f.name,
      ...(f.type ? { type: f.type } : {}),
      text: rewriteCreatureName(f.text, input.name, finalName),
    }));
    const unknownSetExact = new Set<AbilityKey>(input.unknownAbilities ?? []);
    const mergedAbilities: Record<AbilityKey, number> = { ...input.abilities };
    let hasPinnedOverride = false;
    if (rankOv?.abilities) {
      for (const k of ABILITY_KEYS) {
        const pinned = rankOv.abilities[k];
        if (typeof pinned === "number" && Number.isFinite(pinned)) {
          mergedAbilities[k] = pinned;
          hasPinnedOverride = true;
        }
      }
    }
    const mergedStats: Record<string, string> = { ...input.stats };
    if (rankOv?.stats) {
      for (const [k, v] of Object.entries(rankOv.stats)) {
        if (v === "") {
          if (k in mergedStats) {
            delete mergedStats[k];
            hasPinnedOverride = true;
          }
        } else if (v && v.trim()) {
          mergedStats[k] = v;
          hasPinnedOverride = true;
        }
      }
    }
    const abilitiesExact: Record<string, string | number> = {};
    for (const k of ABILITY_KEYS) {
      abilitiesExact[k] = unknownSetExact.has(k) ? "—" : mergedAbilities[k];
    }
    const afterExact = hasPinnedOverride
      ? evaluateMonsterBalance({
          name: finalName,
          type: effectiveType,
          cr: toRow.crText,
          role: effectiveRole,
          subrole: effectiveSubrole,
          source: effectiveSource,
          stats: mergedStats,
          abilities: mergedAbilities,
          features: exactFeatures,
        })
      : before;
    const exactData: Record<string, unknown> = {
      name: finalName,
      ...(effectiveImage ? { image: effectiveImage } : {}),
      type: effectiveType,
      cr: toRow.crText,
      role: effectiveRole ?? afterExact.role.role,
      subrole: effectiveSubrole ?? afterExact.role.subrole,
      ...(effectiveHabitat ? { habitat: effectiveHabitat } : {}),
      ...(effectiveTreasure ? { treasure: effectiveTreasure } : {}),
      ...(input.category ? { category: input.category } : {}),
      stats: mergedStats,
      abilities: abilitiesExact,
      features: exactFeatures,
    };
    return {
      data: exactData,
      features: exactFeatures,
      before,
      after: afterExact,
      changes: {
        fromCr: fromRow.crText,
        toCr: toRow.crText,
        stepDelta: 0,
        pb: { from: fromRow.pb, to: toRow.pb },
        ac: { from: before.stats.ac.value, to: afterExact.stats.ac.value },
        hp: { from: before.stats.hp.value, to: afterExact.stats.hp.value },
        attackBonus: { from: before.stats.attackBonus.value, to: afterExact.stats.attackBonus.value },
        saveDc: { from: before.stats.saveDc.value, to: afterExact.stats.saveDc.value },
        dpr3Round: { from: before.offense.dpr3Round, to: afterExact.offense.dpr3Round },
        archetype: afterExact.archetype?.id ?? "standard",
        multiattackSwings: {
          from: Math.max(1, before.offense.attackCount),
          to: Math.max(1, afterExact.offense.attackCount),
        },
        maxSpellCircle: maxSpellCircleForCr(toCr),
        addedFeatures: [],
        shedFeatures: [],
        shedSpells: [],
        saveProficienciesAdded: [],
        saveProficienciesShed: [],
        notes: [],
      },
    };
  }

  const archetype = before.archetype;
  const archId: NicheArchetype = archetype?.id ?? "standard";
  const hpFloor = archetype?.hpFloor ?? 0.8;
  const hpCeil = archetype?.hpCeiling ?? 1.35;
  const dprFloor = archetype?.dprFloor ?? 0.72;
  const dprCeil = archetype?.dprCeiling ?? 1.85;

  const hpSignature = preserveSignature
    ? clamp(before.stats.hp.ratio, hpFloor + 0.05, Math.min(1.25, hpCeil - 0.05))
    : 1.0;
  const dprSignature = preserveSignature
    ? clamp(before.offense.dprRatio, Math.max(0.6, dprFloor + 0.05), Math.min(1.35, dprCeil - 0.15))
    : 1.0;

  const fromAcMid = (fromRow.acMin + fromRow.acMax) / 2;
  const toAcMid = (toRow.acMin + toRow.acMax) / 2;
  const acOffset = preserveSignature ? clamp(before.stats.ac.value - fromAcMid, -3, 3) : 0;
  const targetAc = Math.max(8, Math.round(toAcMid + acOffset));

  const fromAtkMid = (fromRow.atkMin + fromRow.atkMax) / 2;
  const toAtkMid = (toRow.atkMin + toRow.atkMax) / 2;
  const atkOffset =
    preserveSignature && before.stats.attackBonus.value !== null
      ? clamp(before.stats.attackBonus.value - fromAtkMid, -1, 1)
      : 0;
  const targetAtk = clamp(Math.round(toAtkMid + atkOffset), toRow.atkMin, toRow.atkMax);

  const fromDcMid = (fromRow.dcMin + fromRow.dcMax) / 2;
  const toDcMid = (toRow.dcMin + toRow.dcMax) / 2;
  const dcOffset =
    preserveSignature && before.stats.saveDc.value !== null ? clamp(before.stats.saveDc.value - fromDcMid, -1, 1) : 0;
  const targetDc = clamp(Math.round(toDcMid + dcOffset), toRow.dcMin, toRow.dcMax);

  // Scale abilities & save proficiencies across PB brackets
  const pbDelta = toRow.pb - fromRow.pb;
  const unknownSet = new Set<AbilityKey>(input.unknownAbilities ?? []);
  const nextAbilities: Record<AbilityKey, number> = { ...input.abilities };
  const rankedAbilities = ABILITY_KEYS.filter((k) => !unknownSet.has(k)).sort(
    (a, b) => input.abilities[b] - input.abilities[a]
  );
  const primaryKey = rankedAbilities[0] ?? "str";
  const baseStatShift = clamp(Math.round(stepDelta / 5), -4, 6);

  // Detect baseline save-proficient abilities (highest modifiers above raw stat curve)
  const initialProficientKeys = new Set<AbilityKey>();
  for (const k of rankedAbilities) {
    if (input.abilities[k] >= Math.max(3, 1 + fromRow.pb) && initialProficientKeys.size < fromRow.proficiencyMax) {
      initialProficientKeys.add(k);
    }
  }
  const proficientKeys = new Set<AbilityKey>(initialProficientKeys);

  // Shift primary + physical/casting stats gently and apply PB delta to proficient abilities
  for (const k of ABILITY_KEYS) {
    if (unknownSet.has(k)) continue;
    let val = input.abilities[k];
    if (k === primaryKey || k === "con") {
      val += baseStatShift;
    } else if (val >= 2 && stepDelta !== 0) {
      val += Math.trunc(baseStatShift / 2);
    }
    if (proficientKeys.has(k)) {
      val += pbDelta;
    }
    nextAbilities[k] = clamp(val, -5, 15);
  }

  const saveProficienciesAdded: AbilityKey[] = [];
  const saveProficienciesShed: AbilityKey[] = [];
  const savePriority: AbilityKey[] = ["wis", "con", "dex", "cha", "str", "int"];

  if (proficientKeys.size < toRow.proficiencyMin) {
    for (const candidate of savePriority) {
      if (proficientKeys.size >= toRow.proficiencyMin) break;
      if (unknownSet.has(candidate) || proficientKeys.has(candidate)) continue;
      proficientKeys.add(candidate);
      nextAbilities[candidate] = clamp(nextAbilities[candidate] + toRow.pb, -4, 15);
      saveProficienciesAdded.push(candidate);
    }
  } else if (proficientKeys.size > toRow.proficiencyMax) {
    const removable = [...proficientKeys].filter((k) => k !== primaryKey).reverse();
    for (const k of removable) {
      if (proficientKeys.size <= toRow.proficiencyMax) break;
      proficientKeys.delete(k);
      nextAbilities[k] = clamp(nextAbilities[k] - toRow.pb, -4, 15);
      saveProficienciesShed.push(k);
    }
  }

  if (rankOv?.abilities) {
    for (const k of ABILITY_KEYS) {
      const pinned = rankOv.abilities[k];
      if (typeof pinned === "number" && Number.isFinite(pinned)) {
        nextAbilities[k] = pinned;
      }
    }
  }

  const primaryModDelta = nextAbilities[primaryKey] - input.abilities[primaryKey];

  // Update stats (AC, passives separating raw ability delta from save-proficiency delta)
  const nextStats: Record<string, string> = { ...input.stats };
  nextStats.ac = replaceLeadingInt(input.stats.ac, targetAc);

  if (input.stats.pas_perception !== undefined) {
    const oldRawWis = input.abilities.wis - (initialProficientKeys.has("wis") ? fromRow.pb : 0);
    const newRawWis =
      rankOv?.abilities?.wis !== undefined
        ? nextAbilities.wis - (nextAbilities.wis >= Math.max(3, 1 + toRow.pb) ? toRow.pb : 0)
        : nextAbilities.wis - (proficientKeys.has("wis") ? toRow.pb : 0);
    const oldPerc = leadingInt(input.stats.pas_perception, 10 + oldRawWis);
    const percProf = oldPerc >= 10 + oldRawWis + fromRow.pb;
    const newPerc = oldPerc + (newRawWis - oldRawWis) + (percProf ? pbDelta : 0);
    nextStats.pas_perception = String(Math.max(1, newPerc));
  }
  if (input.stats.pas_stealth !== undefined) {
    const oldRawDex = input.abilities.dex - (initialProficientKeys.has("dex") ? fromRow.pb : 0);
    const newRawDex =
      rankOv?.abilities?.dex !== undefined
        ? nextAbilities.dex - (nextAbilities.dex >= Math.max(3, 1 + toRow.pb) ? toRow.pb : 0)
        : nextAbilities.dex - (proficientKeys.has("dex") ? toRow.pb : 0);
    const oldStealth = leadingInt(input.stats.pas_stealth, 10 + oldRawDex);
    const stealthProf = oldStealth >= 10 + oldRawDex + fromRow.pb;
    const newStealth = oldStealth + (newRawDex - oldRawDex) + (stealthProf ? pbDelta : 0);
    nextStats.pas_stealth = String(Math.max(1, newStealth));
  }

  if (rankOv?.stats) {
    for (const [k, v] of Object.entries(rankOv.stats)) {
      if (v === "") delete nextStats[k];
      else if (v && v.trim()) nextStats[k] = v;
    }
  }
  const hasPinnedHp = Boolean(rankOv?.stats?.hp && rankOv.stats.hp.trim());

  const notes: string[] = [];
  const addedFeatures: string[] = [];
  const shedFeatures: string[] = [];
  const shedSpells: string[] = [];

  // Filter features by fluid `min_cr` / `max_cr` gates + boss downscaling gates
  const rankCrs = options.rankCrs ?? [];
  const isAtExactAuthoredRank = rankCrs.some((r) => Math.abs(r - toCr) < 1e-6);
  const inferFeatureRefCr = (f: ScalableFeature, wasActive: boolean): number => {
    if (f.authored_cr !== undefined) {
      const explicit = parseCrNumeric(f.authored_cr);
      if (explicit !== null) return explicit;
    }
    const allActiveRanks = rankCrs.filter((r) => isFeatureActiveAtCr(f, r));
    if (allActiveRanks.some((r) => Math.abs(r - toCr) < 1e-6)) return toCr;
    if (allActiveRanks.length > 0) {
      const sorted = [...allActiveRanks].sort((a, b) => {
        const da = Math.abs(crStep(a) - crStep(toCr));
        const db = Math.abs(crStep(b) - crStep(toCr));
        if (da !== db) return da - db;
        if (Math.abs(a - fromCr) < 1e-6) return -1;
        if (Math.abs(b - fromCr) < 1e-6) return 1;
        return a - b;
      });
      return sorted[0];
    }
    if (wasActive) return fromCr;
    const minCr = f.min_cr !== undefined ? parseCrNumeric(f.min_cr) : null;
    const maxCr = f.max_cr !== undefined ? parseCrNumeric(f.max_cr) : null;
    if (minCr !== null && minCr > fromCr + 1e-6) return minCr;
    if (maxCr !== null && maxCr < fromCr - 1e-6) return maxCr;
    return fromCr;
  };

  let workingFeatures: Array<{ name: string; type?: string; text: string; refCr: number }> = [];
  const isBossKeep = effectiveSubrole === "solo" && toCr >= 4;
  let hadAuthoredMultiattackChange = false;

  for (const f of input.features) {
    const wasActive = isFeatureActiveAtCr(f, fromCr);
    const nowActive = isFeatureActiveAtCr(f, featureGateCr);
    const fname = f.name ?? "Feature";

    if (!nowActive) {
      if (wasActive) {
        shedFeatures.push(fname);
        if (/^multiattack\b/i.test(fname.trim())) hadAuthoredMultiattackChange = true;
      }
      continue;
    }
    if (!wasActive && nowActive) {
      addedFeatures.push(fname);
      if (/^multiattack\b/i.test(fname.trim())) hadAuthoredMultiattackChange = true;
    }

    // Shed Legendary Resistance & Legendary Actions when scaling a high-CR boss down below CR 3
    if (
      !isAtExactAuthoredRank &&
      toCr < 3 &&
      fromCr >= 5 &&
      !isBossKeep &&
      f.min_cr === undefined &&
      (f.type === "legendary" || /^legendary resistance\b/i.test(fname))
    ) {
      shedFeatures.push(fname);
      continue;
    }

    workingFeatures.push({
      name: fname,
      ...(f.type ? { type: f.type } : {}),
      text: rewriteCreatureName(f.text, input.name, finalName),
      refCr: inferFeatureRefCr(f, wasActive),
    });
  }

  // Prune Spellcasting circles when scaling down (freeze spell list on stats-only upscale or when Spellcasting was authored for toCr)
  const maxSpellCircle = maxSpellCircleForCr(toCr);
  const fromMaxSpellCircle = maxSpellCircleForCr(fromCr);
  if (!statsOnlyUpscale) {
    workingFeatures = workingFeatures.map((f) => {
      if (!/spellcasting/i.test(f.name) && !/\bcasts one of the following spells\b/i.test(f.text)) {
        return f;
      }
      if (toCr >= f.refCr - 1e-6) return f;
      const pruned = pruneSpellcastingText(f.text, maxSpellCircle, options.spellCircles);
      shedSpells.push(...pruned.shed);
      return { ...f, text: pruned.text };
    });
    if (toCr > fromCr && maxSpellCircle > fromMaxSpellCircle && before.role.tags.includes("caster")) {
      notes.push(
        `Spellcasting ceiling rose from ${fromMaxSpellCircle}th-circle to ${maxSpellCircle}th-circle (GMG Spellcasting Template): consider adding a ${maxSpellCircle}th-circle signature spell.`
      );
    }
  } else {
    notes.push(
      `Stats-only upscale above CR ${tovCrRow(maxAuthoredCr).crText}: features, Multiattack swings, and spell list frozen.`
    );
  }

  // Multiattack swing progression (frozen on stats-only upscale or when an authored `min_cr`/`max_cr` Multiattack gate already handled it)
  const isCaster = before.role.tags.includes("caster");
  const isSwarm = before.role.tags.includes("swarm") || /\bswarm\b/i.test(effectiveType);
  const fromSwings = Math.max(1, before.offense.attackCount);
  const existingMulti = workingFeatures.find((f) => /^multiattack\b/i.test(f.name.trim()));
  const multiAuthoredForToCr =
    isAtExactAuthoredRank ||
    (hadAuthoredMultiattackChange && (!existingMulti || Math.abs(crStep(toCr) - crStep(existingMulti.refCr)) <= 2));
  if (!statsOnlyUpscale && !multiAuthoredForToCr) {
    const refMap = new Map(workingFeatures.map((f) => [f.name, f.refCr]));
    const desiredSwings = targetSwingsForCr(fromCr, toCr, fromSwings, { isCaster, isSwarm });
    const multiAdjusted = adjustMultiattackFeature(workingFeatures, fromSwings, desiredSwings, finalName);
    workingFeatures = multiAdjusted.features.map((f) => ({
      ...f,
      refCr: refMap.get(f.name) ?? toCr,
    }));
    addedFeatures.push(...multiAdjusted.added);
    shedFeatures.push(...multiAdjusted.shed);
  }

  // Rewrite attack bonuses (+X to hit) and Save DCs (DC Y) relative to each feature's reference CR
  const baseMaxAtk = before.stats.attackBonus.value;
  const baseMaxDc = before.stats.saveDc.value;
  workingFeatures = workingFeatures.map((f) => {
    if (crStep(toCr) === crStep(f.refCr)) return f;
    const isFromBase = Math.abs(f.refCr - fromCr) < 1e-6;
    const refRow = tovCrRow(f.refCr);
    const refAtkBase = isFromBase ? baseMaxAtk : (refRow.atkMin + refRow.atkMax) / 2;
    const refDcBase = isFromBase ? baseMaxDc : (refRow.dcMin + refRow.dcMax) / 2;

    let txt = f.text;
    if (refAtkBase !== null) {
      const atkShift = Math.round(targetAtk - refAtkBase);
      if (atkShift !== 0) {
        txt = txt.replace(/([+-]\d+)(\s+to hit\b)/gi, (_, numStr, suffix) => {
          const nextHit = parseInt(numStr, 10) + atkShift;
          return `${nextHit >= 0 ? `+${nextHit}` : String(nextHit)}${suffix}`;
        });
      }
    }
    if (refDcBase !== null) {
      const dcShift = Math.round(targetDc - refDcBase);
      if (dcShift !== 0) {
        txt = txt.replace(/\b(spell save DC\s*|DC\s*)(\d+)\b(?!\s*\+\s*the damage)/gi, (_, prefix, dcStr) => {
          const oldVal = parseInt(dcStr, 10);
          const nextVal = clamp(oldVal + dcShift, 8, 27);
          return `${prefix}${nextVal}`;
        });
      }
    }
    return { ...f, text: txt };
  });

  // Measure intermediate 3-round DPR after Multiattack/spell/legendary adjustments, then rescale dice
  const toStep = crStep(toCr);
  const nextRow = toStep + 1 < TOV_CR_TABLE.length ? TOV_CR_TABLE[toStep + 1] : null;
  const prevRow = toStep > 0 ? TOV_CR_TABLE[toStep - 1] : null;
  const toDprMid = (toRow.dprMin + toRow.dprMax) / 2;
  const dprUpperSafe = nextRow ? (toDprMid + (nextRow.dprMin + nextRow.dprMax) / 2) / 2 - 0.6 : toRow.dprMax;
  const dprLowerSafe = prevRow ? (toDprMid + (prevRow.dprMin + prevRow.dprMax) / 2) / 2 + 0.6 : toRow.dprMin;
  const rawTargetDpr = toDprMid * dprSignature;
  const targetDpr = clamp(
    Math.round(rawTargetDpr * 10) / 10,
    toCr === 0 ? 1 : Math.max(toRow.dprMin, dprLowerSafe),
    Math.max(1, Math.min(toRow.dprMax, dprUpperSafe))
  );

  const midEval = evaluateMonsterBalance({
    name: finalName,
    type: effectiveType,
    cr: toRow.crText,
    role: effectiveRole,
    subrole: effectiveSubrole,
    source: effectiveSource,
    stats: { ...nextStats, hp: String(toRow.hp) },
    abilities: nextAbilities,
    features: workingFeatures,
  });

  if (midEval.offense.dpr3Round > 0 && stepDelta !== 0) {
    const rawScale = targetDpr / midEval.offense.dpr3Round;
    const clampedScale = clamp(rawScale, 0.08, 12);
    workingFeatures = workingFeatures.map((f) => {
      if (crStep(toCr) === crStep(f.refCr)) return f;
      const isFromBase = Math.abs(f.refCr - fromCr) < 1e-6;
      const modDelta = isFromBase ? primaryModDelta : Math.round((crStep(toCr) - crStep(f.refCr)) / 5);
      return {
        ...f,
        text: rescaleDamageInText(
          f.text,
          clampedScale,
          modDelta,
          (f.type ?? "trait") === "action" && /\bAttack:/i.test(f.text)
        ),
      };
    });

    // Fine-tune pass if discrete dice rounding left DPR outside [dprFloor, dprCeil]
    const postDmgEval = evaluateMonsterBalance({
      name: finalName,
      type: effectiveType,
      cr: toRow.crText,
      role: effectiveRole,
      subrole: effectiveSubrole,
      source: effectiveSource,
      stats: { ...nextStats, hp: String(toRow.hp) },
      abilities: nextAbilities,
      features: workingFeatures,
    });
    if (
      postDmgEval.offense.dpr3Round > 0 &&
      (postDmgEval.offense.dprRatio < dprFloor || postDmgEval.offense.dprRatio > dprCeil)
    ) {
      const nudge = clamp(targetDpr / postDmgEval.offense.dpr3Round, 0.5, 2.0);
      workingFeatures = workingFeatures.map((f) =>
        crStep(toCr) === crStep(f.refCr)
          ? f
          : {
              ...f,
              text: rescaleDamageInText(f.text, nudge, 0, false),
            }
      );
    }
  }

  // Closed-loop Expected HP calculation at `toRow` (honors explicit rank-pinned HP when present)
  const hpProbe = evaluateMonsterBalance({
    name: finalName,
    type: effectiveType,
    cr: toRow.crText,
    role: effectiveRole,
    subrole: effectiveSubrole,
    source: effectiveSource,
    stats: { ...nextStats, hp: String(toRow.hp) },
    abilities: nextAbilities,
    features: workingFeatures,
  });

  if (!hasPinnedHp) {
    const targetHp = Math.max(1, Math.round(hpProbe.stats.hp.expected * hpSignature));
    nextStats.hp = replaceLeadingInt(input.stats.hp, targetHp);
  }

  let after = evaluateMonsterBalance({
    name: finalName,
    type: effectiveType,
    cr: toRow.crText,
    role: effectiveRole,
    subrole: effectiveSubrole,
    source: effectiveSource,
    stats: nextStats,
    abilities: nextAbilities,
    features: workingFeatures,
  });

  // If asymmetric offense/defense left effectiveCr off by >= 1 step, pull HP toward `expected`
  if (!hasPinnedHp && after.cr.stepDelta !== 0) {
    const targetHp = Math.max(1, hpProbe.stats.hp.expected);
    nextStats.hp = replaceLeadingInt(input.stats.hp, targetHp);
    after = evaluateMonsterBalance({
      name: finalName,
      type: effectiveType,
      cr: toRow.crText,
      role: effectiveRole,
      subrole: effectiveSubrole,
      source: effectiveSource,
      stats: nextStats,
      abilities: nextAbilities,
      features: workingFeatures,
    });
  }

  if (Math.abs(stepDelta) > 5 && !statsOnlyUpscale) {
    notes.push(
      `Scaled across ${Math.abs(stepDelta)} CR steps (${fromRow.crText} -> ${toRow.crText}); GMG p. 216 recommends reviewing signature traits/spells when shifting more than 5 CR steps.`
    );
  }

  const abilitiesOut: Record<string, string | number> = {};
  for (const k of ABILITY_KEYS) {
    abilitiesOut[k] = unknownSet.has(k) ? "—" : nextAbilities[k];
  }

  const cleanFeaturesOut = workingFeatures.map((f) => ({
    name: f.name,
    ...(f.type ? { type: f.type } : {}),
    text: f.text,
  }));

  const data: Record<string, unknown> = {
    name: finalName,
    ...(effectiveImage ? { image: effectiveImage } : {}),
    type: effectiveType,
    cr: toRow.crText,
    role: effectiveRole ?? after.role.role,
    subrole: effectiveSubrole ?? after.role.subrole,
    ...(effectiveHabitat ? { habitat: effectiveHabitat } : {}),
    ...(effectiveTreasure ? { treasure: effectiveTreasure } : {}),
    ...(input.category ? { category: input.category } : {}),
    stats: nextStats,
    abilities: abilitiesOut,
    features: cleanFeaturesOut,
  };

  return {
    data,
    features: cleanFeaturesOut,
    before,
    after,
    changes: {
      fromCr: fromRow.crText,
      toCr: toRow.crText,
      stepDelta,
      pb: { from: fromRow.pb, to: toRow.pb },
      ac: { from: before.stats.ac.value, to: after.stats.ac.value },
      hp: { from: before.stats.hp.value, to: after.stats.hp.value },
      attackBonus: { from: before.stats.attackBonus.value, to: after.stats.attackBonus.value },
      saveDc: { from: before.stats.saveDc.value, to: after.stats.saveDc.value },
      dpr3Round: { from: before.offense.dpr3Round, to: after.offense.dpr3Round },
      archetype: after.archetype?.id ?? archId,
      multiattackSwings: { from: fromSwings, to: after.offense.attackCount },
      maxSpellCircle,
      addedFeatures,
      shedFeatures,
      shedSpells,
      saveProficienciesAdded,
      saveProficienciesShed,
      notes,
    },
  };
}
