import {
  AbilityBlock,
  AbilityScores,
  ExtraDamage,
  RawExtraDamage,
  RawWeapon,
  RawWeaponAbility,
  WeaponAbility,
  WeaponItem,
  WeaponsBlock,
  WeaponsLayout,
} from "lib/types";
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
  const layout: WeaponsLayout = parsed?.layout === "cards" ? "cards" : "rows";
  return { layout, items: objectsOnly<RawWeapon>(parsed?.items) };
}

function objectsOnly<T>(value: unknown): T[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is T => item != null && typeof item === "object");
}

function abbreviate(ability: keyof AbilityScores): string {
  return ability.substring(0, 3).toUpperCase();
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

function capitalize(text: string): string {
  return text.replace(/\b\w/g, (c) => c.toUpperCase());
}

/** "1/Dawn" for a short recharge word, "3 charges, regains 1d3 at dawn" otherwise. */
export function formatUsage(uses: number | undefined, recharge: string | undefined): string | undefined {
  if (!uses) return recharge ? capitalize(recharge) : undefined;
  if (!recharge) return `${uses} ${uses === 1 ? "charge" : "charges"}`;
  if (/^[a-z ]+$/i.test(recharge)) return `${uses}/${capitalize(recharge)}`;
  return `${uses} charges, ${recharge}`;
}

/** "Weapon (longsword), rare (requires attunement by a paladin)" */
export function formatSubtitle(raw: RawWeapon): string | undefined {
  const parts: string[] = [];
  const type = raw.type ? `Weapon (${String(raw.type)})` : "";
  let rarity = raw.rarity ? String(raw.rarity) : "";

  if (raw.attunement) {
    const attunement =
      typeof raw.attunement === "string" ? `requires attunement ${raw.attunement}` : "requires attunement";
    rarity = rarity ? `${rarity} (${attunement})` : `(${attunement})`;
  }

  if (type) parts.push(type);
  if (rarity) parts.push(rarity);
  return parts.length ? parts.join(", ") : undefined;
}

function resolveExtraDamage(raw: RawExtraDamage): ExtraDamage | null {
  if (!raw.damage) return null;
  return {
    damage: String(raw.damage),
    type: raw.type ? String(raw.type) : undefined,
    condition: raw.condition ? String(raw.condition) : undefined,
  };
}

function resolveAbility(raw: RawWeaponAbility): WeaponAbility {
  const saveAbility = raw.save?.ability ? ABILITY_ALIASES[String(raw.save.ability).toLowerCase()] : undefined;
  const save =
    raw.save?.dc != null ? `DC ${raw.save.dc}${saveAbility ? ` ${abbreviate(saveAbility)}` : ""}` : undefined;

  return {
    name: String(raw.name ?? "Ability"),
    description: raw.description ? String(raw.description) : undefined,
    usage: formatUsage(Number(raw.uses) || undefined, raw.recharge ? String(raw.recharge) : undefined),
    save,
  };
}

export function resolveWeapon(raw: RawWeapon, block: AbilityBlock, proficiencyBonus: number): WeaponItem {
  const ability = weaponAbility(raw, block);
  const mod = abilityModifier(ability, block);
  const magic = Number(raw.bonus) || 0;
  const proficient = raw.proficient !== false;

  const damage = raw.damage ? String(raw.damage) : "";

  return {
    name: String(raw.name ?? "Unnamed Weapon"),
    subtitle: formatSubtitle(raw),
    ability: abbreviate(ability),
    attackBonus: mod + magic + (proficient ? proficiencyBonus : 0),
    damage: damage ? formatDamage(damage, mod + magic) : "",
    damageType: raw.damage_type ? String(raw.damage_type) : undefined,
    versatileDamage: raw.versatile ? formatDamage(String(raw.versatile), mod + magic) : undefined,
    extraDamage: objectsOnly<RawExtraDamage>(raw.extra_damage)
      .map(resolveExtraDamage)
      .filter((d): d is ExtraDamage => d != null),
    range: raw.range ? String(raw.range) : undefined,
    properties: (raw.properties ?? []).map(String),
    description: raw.description ? String(raw.description) : undefined,
    abilities: objectsOnly<RawWeaponAbility>(raw.abilities).map(resolveAbility),
  };
}
