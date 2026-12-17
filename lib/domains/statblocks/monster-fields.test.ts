import { describe, expect, it } from "vitest";
import { mapCategory, mapMonster, normalizeFeatures } from "./monster-fields";

describe("mapCategory", () => {
  it("maps the core fields and collapses blank placeholders", () => {
    const data = mapCategory({
      name: "Bears",
      subtitle: "Forest predators",
      habitat: "[[Forest]], [[Mountain]]",
      treasure: "__",
      text: "Massive omnivores of the wild.",
    });
    expect(data).toEqual({
      name: "Bears",
      level: undefined,
      subtitle: "Forest predators",
      habitat: "[[Forest]], [[Mountain]]",
      treasure: undefined,
      text: "Massive omnivores of the wild.",
    });
  });

  describe("level", () => {
    it("is undefined when omitted (component defaults to h2)", () => {
      expect(mapCategory({ name: "Druids" }).level).toBeUndefined();
    });

    it("accepts a number", () => {
      expect(mapCategory({ name: "Druids", level: 1 }).level).toBe(1);
    });

    it("accepts a numeric string", () => {
      expect(mapCategory({ name: "Druids", level: "3" }).level).toBe(3);
    });

    it("clamps to the 1–6 range", () => {
      expect(mapCategory({ name: "Druids", level: 0 }).level).toBe(1);
      expect(mapCategory({ name: "Druids", level: 9 }).level).toBe(6);
    });

    it("truncates fractional values", () => {
      expect(mapCategory({ name: "Druids", level: 2.7 }).level).toBe(2);
    });

    it("ignores non-numeric input", () => {
      expect(mapCategory({ name: "Druids", level: "huge" }).level).toBeUndefined();
    });
  });
});

describe("unknown ability scores", () => {
  it("marks scores written as — as unknown, counting them as 0", () => {
    const data = mapMonster({
      name: "Black Bear",
      abilities: { str: "—", dex: "—", con: 2, int: "?", wis: 1, cha: -2 },
    });
    expect(data.unknownAbilities).toEqual(["str", "dex", "int"]);
    expect(data.abilities).toMatchObject({ str: 0, con: 2, int: 0 });
    expect(mapMonster({ name: "Orc", abilities: { str: 3 } }).unknownAbilities).toBeUndefined();
  });
});

describe("normalizeFeatures — inline and referenced features", () => {
  it("keeps inline features alongside refs in the order written", () => {
    const data = mapMonster({
      name: "Nyxborn Tiger",
      features: [
        { ref: "@[[Traits]]#Pounce" },
        { name: "Bound Guardian", type: "trait", text: "Called down from **Nyx**." },
        "[[Heightened Smell]]",
        [["Mimicry"]],
        {
          name: "Beak",
          type: "action",
          text: "*Melee Weapon Attack:* +3 to hit, reach 5 ft., one target. *Hit:* 1 piercing damage.",
        },
      ],
    });
    expect(data.features).toEqual([
      { ref: "@[[Traits]]#Pounce" },
      { name: "Bound Guardian", type: "trait", text: "Called down from **Nyx**." },
      { ref: "[[Heightened Smell]]" },
      { ref: "[[Mimicry]]" },
      {
        name: "Beak",
        type: "action",
        text: "*Melee Weapon Attack:* +3 to hit, reach 5 ft., one target. *Hit:* 1 piercing damage.",
      },
    ]);
  });

  it("canonicalizes feature type variants and omits blank entries", () => {
    expect(
      normalizeFeatures([
        { name: "Skilled", type: "Trait", text: "Proficiency in Stealth." },
        { name: "Beak", type: "Actions", text: "Pecks." },
        { name: "Quick Step", type: "Bonus Action", text: "Moves 10 ft." },
        { name: "Parry", type: "Reactions", text: "+2 AC." },
        { name: "Tail", type: "Legendary Action", text: "Makes a Tail attack." },
        { name: "Untyped", text: "Defaults to a trait." },
        { text: "Nameless *markdown* note." },
        {},
        "__",
        { ref: "" },
        { ref: [["Bare Ref"]] },
      ])
    ).toEqual([
      { name: "Skilled", type: "trait", text: "Proficiency in Stealth." },
      { name: "Beak", type: "action", text: "Pecks." },
      { name: "Quick Step", type: "bonus", text: "Moves 10 ft." },
      { name: "Parry", type: "reaction", text: "+2 AC." },
      { name: "Tail", type: "legendary", text: "Makes a Tail attack." },
      { name: "Untyped", text: "Defaults to a trait." },
      { text: "Nameless *markdown* note." },
      { ref: "[[Bare Ref]]" },
    ]);
  });

  it("maps balance and source when present and omits blank placeholders", () => {
    const withBalance = mapMonster({
      name: "Frost Giant º",
      cr: "8",
      source: 'Adapted to **Tales of the Valiant** from **D&D 5e (2024)** "Monster Manual".',
      balance: { status: "undertuned", effective_cr: "6", dpr: 42 },
    });
    expect(withBalance.balance).toEqual({ status: "undertuned", effective_cr: "6", dpr: 42 });
    expect(withBalance.source).toContain("Monster Manual");

    const blank = mapMonster({ name: "Plain", balance: "__", source: "__" });
    expect(blank.balance).toBeUndefined();
    expect(blank.source).toBeUndefined();
  });

  it("filters fluid statblock features by min_cr and max_cr when cr is numeric", () => {
    const low = mapMonster({
      name: "Fluid Bandit",
      cr: "1/2",
      features: [
        { name: "Dagger", type: "action", text: "+4 to hit.", max_cr: "1" },
        { name: "Multiattack", type: "action", text: "Makes two attacks.", min_cr: 2 },
        { ref: "@[[Traits]]#Parry", min_cr: "1/2", max_cr: 8 },
      ],
    });
    expect(low.features.map((f) => ("ref" in f ? f.ref : f.name))).toEqual(["Dagger", "@[[Traits]]#Parry"]);

    const high = mapMonster({
      name: "Fluid Bandit",
      cr: "5",
      features: [
        { name: "Dagger", type: "action", text: "+4 to hit.", max_cr: "1" },
        { name: "Multiattack", type: "action", text: "Makes two attacks.", min_cr: 2 },
        { ref: "@[[Traits]]#Parry", min_cr: "1/2", max_cr: 8 },
      ],
    });
    expect(high.features.map((f) => ("ref" in f ? f.ref : f.name))).toEqual(["Multiattack", "@[[Traits]]#Parry"]);
  });
});
