import type { AbilityScores } from "./domains/dnd/types";
export type { AbilityScores } from "./domains/dnd/types";

export type Frontmatter = {
  proficiency_bonus: number;
  level?: number;
  spellcasting_ability?: string;
  character_file?: string;
  [key: string]: unknown; // Allow other frontmatter properties
};

export type AbilityBlock = {
  abilities: AbilityScores;
  bonuses: GenericBonus[];
  proficiencies: string[];
  advantage?: Partial<Record<keyof AbilityScores, boolean>>;
  disadvantage?: Partial<Record<keyof AbilityScores, boolean>>;
};

// An GenericBonus is an additional property for the ability block
// that allows for custom additions to score points. This helps users
// add things from feats, or other sources that might modify the score.
export type GenericBonus = {
  name: string;
  target: keyof AbilityScores;
  value: number;
  modifies?: "saving_throw" | "score"; // Defaults to 'saving_throw'
};

export type StatItem = {
  label: string;
  value: string | number;
  sublabel?: string;
};

export type StatsBlock = {
  items: StatItem[];
  grid?: {
    columns?: number;
  };
  dense?: boolean;
};

export type SkillsBlock = {
  proficiencies: string[];
  expertise: string[];
  half_proficiencies: string[];
  bonuses: SkillsBlockBonus[];
  advantage?: Record<string, string | boolean>;
  disadvantage?: Record<string, string | boolean>;
};

export type SkillsBlockBonus = GenericBonus;

export type HitDice = {
  dice: string;
  value: number;
  reset_on?: ResetConfig[];
};

export type RawHitDice = {
  dice: string;
  value: number | string; // Allow string for template support (e.g., "{{frontmatter.level}}")
  reset_on?: string | string[] | RawResetConfig[]; // Recovery rules for this dice type, overrides the block-level reset
};

export type HealthBlock = {
  label: string;
  state_key: string;
  health: number | string; // Allow string for template support
  temp_max_health?: number | string | RawTempMaxHealth; // Bare amount, or an object carrying a note
  hitdice?: RawHitDice | RawHitDice[]; // Support both single and multiple hit dice
  death_saves?: boolean | "always";
  reset_on?: string | string[]; // Event type(s) that trigger a reset, defaults to 'long-rest'
};

// As authored — hp and note may still be template strings
export type RawTempMaxHealth = {
  hp: number | string;
  note?: string; // What granted the bonus, shown as a tooltip. A bare amount has no note.
};

export type TempMaxHealth = {
  hp: number;
  note?: string;
};

// As authored — amounts may still be template strings (e.g. "{{floor (divide frontmatter.level 2)}}")
export type RawResetConfig = {
  event: string;
  amount?: number | string;
};

export type ResetConfig = {
  event: string;
  amount?: number; // If undefined, resets completely
};

export type ConsumableBlock = {
  label: string;
  state_key: string;
  uses: number | string; // Allow string for template support (e.g., "{{modifier abilities.charisma}}")
  reset_on?: string | string[] | RawResetConfig[]; // Event type(s) that trigger a reset (e.g., 'long-rest', ['short-rest', 'long-rest'], [{event: 'short-rest', amount: 1}])
};

export type ParsedConsumableBlock = Omit<ConsumableBlock, "reset_on" | "uses"> & {
  uses: number; // Always resolved to a number after template processing
  reset_on?: RawResetConfig[]; // Normalized to always be an array of objects
};

// After parsing — reset_on is normalized to objects, but value and amounts may still be template strings
export type UnresolvedHitDice = Omit<RawHitDice, "reset_on"> & { reset_on?: RawResetConfig[] };

// Before template resolution — hitdice values may still be template strings
export type UnresolvedHealthBlock = Omit<HealthBlock, "reset_on" | "hitdice" | "temp_max_health"> & {
  reset_on?: RawResetConfig[];
  hitdice?: UnresolvedHitDice[];
  temp_max_health?: RawTempMaxHealth; // Normalized from the bare-amount form at parse time
};

// After template resolution — all values are numbers
export type ParsedHealthBlock = Omit<HealthBlock, "reset_on" | "hitdice" | "health" | "temp_max_health"> & {
  health: number | string;
  temp_max_health?: TempMaxHealth;
  reset_on?: ResetConfig[];
  hitdice?: HitDice[];
};

export type BadgeItem = {
  reverse?: boolean;
  label: string;
  value: string;
  sublabel: string;
};

export type BadgesBlock = {
  items: BadgeItem[];
  dense?: boolean;
  grid: {
    columns?: number;
  };
};

export type InitiativeConsumable = {
  label: string;
  state_key: string;
  uses: number;
  reset_on_round?: boolean;
};

export type InitiativeBlock = {
  state_key: string;
  items: InitiativeItem[];
  consumables?: InitiativeConsumable[];
};

export type InitiativeItem = {
  name: string;
  ac: number;
  link?: string;
  hp?: number | Record<string, number>;
};

export type SpellComponentsBlock = {
  casting_time?: string;
  range?: string;
  components?: string;
  duration?: string;
  save?: string;
  attack?: boolean;
  save_dc?: number;
  attack_bonus?: number;
};

export type SkillItem = {
  isProficient?: boolean;
  isExpert?: boolean;
  isHalfProficient?: boolean;
  hasAdvantage?: boolean;
  hasDisadvantage?: boolean;
  ability: string;
  label: string;
  modifier: number;
};

export type Ability = {
  label: string;
  total: number;
  modifier: number;
  isProficient: boolean;
  savingThrow: number;
};

export type EventButtonItem = {
  name: string;
  value: string | { event: string; amount: number }; // The event type that gets dispatched, or object with event and amount
};

export type EventButtonsBlock = {
  items: EventButtonItem[];
};

// As authored in a `weapons` block
export type RawWeapon = {
  name?: string;
  type?: string; // Base weapon, e.g. "longsword" or "any sword"
  rarity?: string;
  attunement?: boolean | string; // true, or a restriction such as "by a paladin"
  ability?: string; // Ability name or 3-letter abbreviation; finesse weapons default to the higher of STR/DEX
  proficient?: boolean; // Defaults to true
  bonus?: number; // Magic bonus, added to attack and damage
  damage?: string; // Damage dice, e.g. "1d8"
  damage_type?: string;
  versatile?: string; // Two-handed damage dice
  extra_damage?: RawExtraDamage[];
  range?: string;
  properties?: string[];
  description?: string;
  abilities?: RawWeaponAbility[];
};

export type RawExtraDamage = {
  damage?: string;
  type?: string;
  condition?: string; // Free text, e.g. "vs undead" or "on a 20"
};

export type RawWeaponAbility = {
  name?: string;
  description?: string;
  uses?: number;
  recharge?: string; // Shown as written, e.g. "dawn" or "regains 1d3 at dawn"
  reset_on?: string | string[] | RawResetConfig[]; // Defaults from `recharge`: short-rest if it says "short rest", else long-rest
  save?: { ability?: string; dc?: number };
};

export type WeaponsBlock = {
  layout: WeaponsLayout;
  state_key?: string; // Required to track ability uses
  items: RawWeapon[];
};

/** Renders markdown into an element. The plugin passes Obsidian's renderer; without one, text shows as-is. */
export type MarkdownRenderFn = (markdown: string, el: HTMLElement) => void;

// Used charges per ability, keyed by WeaponAbility.key
export type WeaponsState = {
  used: Record<string, number>;
};

export type WeaponsLayout = "rows" | "cards";

export type ExtraDamage = {
  damage: string;
  type?: string;
  condition?: string;
};

export type WeaponAbility = {
  key: string; // Stable state key: "<weapon>::<ability>", lowercased
  name: string;
  description?: string;
  uses?: number;
  recharge?: string; // Display label, e.g. "Dawn"
  usage?: string; // Static label when uses are not tracked, e.g. "1/Dawn" or "3 charges"
  resetOn: RawResetConfig[];
  save?: string; // e.g. "DC 15 CON"
};

export type WeaponItem = {
  name: string;
  subtitle?: string; // e.g. "Weapon (longsword), rare (requires attunement)"
  ability: string; // 3-letter abbreviation, e.g. "STR"
  attackBonus: number;
  damage: string; // Dice plus flat modifier, e.g. "1d8+4"
  damageType?: string;
  versatileDamage?: string;
  extraDamage: ExtraDamage[];
  range?: string;
  properties: string[];
  description?: string;
  abilities: WeaponAbility[];
};

// Re-export HealthState from healthpoints domain
export type { HealthState } from "./domains/healthpoints";
