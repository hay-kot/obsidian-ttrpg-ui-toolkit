import { describe, expect, it } from "vitest";
import { AbilityBlock } from "lib/types";
import { formatDamage, parseWeaponsBlock, resolveWeapon } from "./weapons";

function block(strength: number, dexterity: number): AbilityBlock {
  return {
    abilities: { strength, dexterity, constitution: 10, intelligence: 10, wisdom: 10, charisma: 10 },
    bonuses: [],
    proficiencies: [],
  };
}

describe("parseWeaponsBlock", () => {
  it("returns no items for empty or malformed input", () => {
    expect(parseWeaponsBlock("").items).toEqual([]);
    expect(parseWeaponsBlock("items: nope").items).toEqual([]);
  });

  it("drops non-object entries", () => {
    const parsed = parseWeaponsBlock("items:\n  - name: Dagger\n  - 5\n");
    expect(parsed.items).toEqual([{ name: "Dagger" }]);
  });
});

describe("resolveWeapon", () => {
  it("uses strength with proficiency by default", () => {
    const w = resolveWeapon({ name: "Longsword", damage: "1d8" }, block(16, 12), 3);
    expect(w.ability).toBe("STR");
    expect(w.attackBonus).toBe(6);
    expect(w.damage).toBe("1d8+3");
  });

  it("picks the higher of STR and DEX for finesse weapons", () => {
    const w = resolveWeapon({ name: "Rapier", damage: "1d8", properties: ["Finesse"] }, block(10, 18), 2);
    expect(w.ability).toBe("DEX");
    expect(w.attackBonus).toBe(6);
  });

  it("honors an explicit ability abbreviation", () => {
    const w = resolveWeapon({ name: "Longbow", ability: "dex", damage: "1d8" }, block(16, 14), 2);
    expect(w.ability).toBe("DEX");
  });

  it("adds the magic bonus to attack and damage, including versatile", () => {
    const w = resolveWeapon({ name: "Longsword +1", damage: "1d8", versatile: "1d10", bonus: 1 }, block(16, 10), 2);
    expect(w.attackBonus).toBe(6);
    expect(w.damage).toBe("1d8+4");
    expect(w.versatileDamage).toBe("1d10+4");
  });

  it("omits proficiency when proficient is false", () => {
    const w = resolveWeapon({ name: "Club", damage: "1d4", proficient: false }, block(8, 10), 2);
    expect(w.attackBonus).toBe(-1);
    expect(w.damage).toBe("1d4-1");
  });
});

describe("formatDamage", () => {
  it("drops a zero modifier", () => {
    expect(formatDamage("2d6", 0)).toBe("2d6");
  });
});
