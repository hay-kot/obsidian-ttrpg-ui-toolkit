import { AbilityBlock, AbilityScores, RawWeapon, WeaponItem, WeaponsBlock } from "lib/types";
import { parseYamlObject } from "lib/utils/yaml";
import { calculateModifier } from "./dnd/modifiers";
import { getTotalScore } from "./abilities";

const ABILITY_ALIASES: Record<string, keyof AbilityScores> = {
  strength: "strength",
  str: "strength",
  dexterity: "dexterity",
  dex: "dexterity",
  constitution: "constitution",
  con: "constitution",
  intelligence: "intelligence",
  int: "intelligence",
  wisdom: "wisdom",
  wis: "wisdom",
  charisma: "charisma",
  cha: "charisma",
};

export function parseWeaponsBlock(yamlString: string): WeaponsBlock {
  const parsed = parseYamlObject<WeaponsBlock>(yamlString);
  const items = Array.isArray(parsed?.items) ? parsed.items : [];
  return { items: items.filter((item): item is RawWeapon => item != null && typeof item === "object") };
}

function abilityModifier(ability: keyof AbilityScores, block: AbilityBlock): number {
  return calculateModifier(getTotalScore(block.abilities[ability], ability, block.bonuses));
}

function hasProperty(raw: RawWeapon, property: string): boolean {
  return (raw.properties ?? []).some((p) => String(p).toLowerCase() === property);
}

/** Picks the attack ability: an explicit `ability`, else the higher of STR/DEX for finesse weapons, else STR. */
export function weaponAbility(raw: RawWeapon, block: AbilityBlock): keyof AbilityScores {
  const explicit = raw.ability ? ABILITY_ALIASES[String(raw.ability).toLowerCase()] : undefined;
  if (explicit) return explicit;

  if (hasProperty(raw, "finesse")) {
    return abilityModifier("dexterity", block) > abilityModifier("strength", block) ? "dexterity" : "strength";
  }
  return "strength";
}

export function formatDamage(dice: string, flat: number): string {
  if (flat === 0) return dice;
  return flat > 0 ? `${dice}+${flat}` : `${dice}${flat}`;
}

export function resolveWeapon(raw: RawWeapon, block: AbilityBlock, proficiencyBonus: number): WeaponItem {
  const ability = weaponAbility(raw, block);
  const mod = abilityModifier(ability, block);
  const magic = Number(raw.bonus) || 0;
  const proficient = raw.proficient !== false;

  const damage = raw.damage ? String(raw.damage) : "";

  return {
    name: String(raw.name ?? "Unnamed Weapon"),
    ability: ability.substring(0, 3).toUpperCase(),
    attackBonus: mod + magic + (proficient ? proficiencyBonus : 0),
    damage: damage ? formatDamage(damage, mod + magic) : "",
    damageType: raw.damage_type ? String(raw.damage_type) : undefined,
    versatileDamage: raw.versatile ? formatDamage(String(raw.versatile), mod + magic) : undefined,
    range: raw.range ? String(raw.range) : undefined,
    properties: (raw.properties ?? []).map(String),
    notes: raw.notes ? String(raw.notes) : undefined,
  };
}
