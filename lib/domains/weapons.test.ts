import { describe, expect, it } from "vitest";
import { AbilityBlock } from "lib/types";
import {
  abilityResetOn,
  applyReset,
  formatDamage,
  formatSubtitle,
  formatUsage,
  parseWeaponsBlock,
  resolveWeapon,
  toggleUse,
} from "./weapons";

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

describe("parseWeaponsBlock layout", () => {
  it("defaults to rows and accepts cards", () => {
    expect(parseWeaponsBlock("items: []").layout).toBe("rows");
    expect(parseWeaponsBlock("layout: cards\nitems: []").layout).toBe("cards");
    expect(parseWeaponsBlock("layout: bogus\nitems: []").layout).toBe("rows");
  });
});

describe("magic item fields", () => {
  it("builds the item card subtitle", () => {
    expect(formatSubtitle({ type: "longsword", rarity: "rare", attunement: true })).toBe(
      "Weapon (longsword), rare (requires attunement)"
    );
    expect(formatSubtitle({ type: "any sword", rarity: "legendary", attunement: "by a paladin" })).toBe(
      "Weapon (any sword), legendary (requires attunement by a paladin)"
    );
    expect(formatSubtitle({ name: "Club" })).toBeUndefined();
  });

  it("formats ability usage", () => {
    expect(formatUsage(1, "dawn")).toBe("1/Dawn");
    expect(formatUsage(1, "short rest")).toBe("1/Short rest");
    expect(formatUsage(3, "regains 1d3 at dawn")).toBe("3 charges, regains 1d3 at dawn");
    expect(formatUsage(3, undefined)).toBe("3 charges");
    expect(formatUsage(undefined, undefined)).toBeUndefined();
  });

  it("resolves extra damage, abilities, and save DCs", () => {
    const w = resolveWeapon(
      {
        name: "Dagger of Venom",
        damage: "1d4",
        bonus: 1,
        extra_damage: [{ damage: "2d6", type: "fire", condition: "while ignited" }, { type: "cold" }],
        abilities: [{ name: "Venom", uses: 1, recharge: "dawn", save: { ability: "con", dc: 15 } }],
        description: "Black blade",
      },
      block(10, 10),
      2
    );
    expect(w.extraDamage).toEqual([{ damage: "2d6", type: "fire", condition: "while ignited" }]);
    expect(w.abilities).toEqual([
      {
        key: "dagger of venom::venom",
        name: "Venom",
        description: undefined,
        uses: 1,
        recharge: "Dawn",
        usage: "1/Dawn",
        resetOn: [{ event: "long-rest" }],
        save: "DC 15 CON",
      },
    ]);
    expect(w.description).toBe("Black blade");
  });
});

describe("ability use tracking", () => {
  it("reads state_key from the block", () => {
    expect(parseWeaponsBlock("state_key: din-weapons\nitems: []").state_key).toBe("din-weapons");
    expect(parseWeaponsBlock("items: []").state_key).toBeUndefined();
  });

  it("infers the reset event from recharge unless reset_on is set", () => {
    expect(abilityResetOn({ recharge: "dawn" })).toEqual([{ event: "long-rest" }]);
    expect(abilityResetOn({ recharge: "short rest" })).toEqual([{ event: "short-rest" }]);
    expect(abilityResetOn({ recharge: "dawn", reset_on: [{ event: "long-rest", amount: 2 }] })).toEqual([
      { event: "long-rest", amount: 2 },
    ]);
  });

  it("toggles boxes like consumables", () => {
    let state = { used: {} };
    state = toggleUse(state, "k", 1);
    expect(state.used).toEqual({ k: 2 });
    state = toggleUse(state, "k", 0);
    expect(state.used).toEqual({ k: 0 });
  });

  it("resets matching abilities, fully or by amount", () => {
    const w = resolveWeapon(
      {
        name: "Trident",
        abilities: [
          { name: "Dominate", uses: 3, reset_on: [{ event: "long-rest", amount: 2 }] },
          { name: "Splash", uses: 1, recharge: "short rest" },
        ],
      },
      block(10, 10),
      2
    );
    const state = { used: { "trident::dominate": 3, "trident::splash": 1 } };
    expect(applyReset(state, w.abilities, "long-rest").used).toEqual({ "trident::dominate": 1, "trident::splash": 1 });
    expect(applyReset(state, w.abilities, "short-rest").used).toEqual({ "trident::dominate": 3, "trident::splash": 0 });
  });
});
