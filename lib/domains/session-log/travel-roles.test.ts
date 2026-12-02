import { describe, expect, it } from "vitest";
import {
  bestOption,
  checksHint,
  checksOf,
  fitSkill,
  optionOf,
  optionPicks,
  roleRule,
  roleSection,
  splitPick,
  TRAVEL_ROLE_RULES,
} from "./travel-roles";
import { travel } from "./party-cards";

describe("travel roles (Uncharted Journeys)", () => {
  it("offers each role only the checks its options give it, the default first", () => {
    expect(checksOf("Leader")).toEqual(["Persuasion", "Insight", "Performance", "CHA (Musical Instrument)"]);
    expect(checksOf("Outrider")).toEqual(["Survival", "Nature", "WIS (Navigator Tools)", "INT (Navigator Tools)"]);
    expect(checksOf("Quartermaster")?.slice(0, 2)).toEqual(["Athletics", "CON (Athletics)"]);
    expect(checksOf("Sentry")).toEqual(["Perception", "Stealth", "DEX (Charlatan Tools)", "CHA (Charlatan Tools)"]);
  });

  it("names the book's options for the Group Travel Check, each with its checks", () => {
    expect(optionPicks("Leader")).toEqual([
      "Outward Confidence · Persuasion",
      "Inward Resolve · Insight",
      "A Song in Your Heart · Performance",
      "A Song in Your Heart · CHA (Musical Instrument)",
    ]);
    expect(optionOf("Outrider", "Survival")).toBe("Blaze the Trail");
    expect(optionOf("Quartermaster", "CON (Athletics)")).toBe("Share the Load");
    expect(splitPick("First Watch · Perception")).toEqual({ option: "First Watch", check: "Perception" });
  });

  it("picks a member's best option by their sheet, the book's order breaking a tie", () => {
    const sheet: Record<string, number> = { Athletics: 6, "CON (Athletics)": 4, "STR (Smithing Tools)": 4 };
    expect(bestOption("Quartermaster", "Lilith", (_who, n) => sheet[n])).toEqual({
      option: "Share the Load",
      check: "Athletics",
    });
    const jacqui: Record<string, number> = { Persuasion: 0, Insight: 0, Performance: 0 };
    expect(bestOption("Leader", "Jacqui", (_who, n) => jacqui[n])?.option).toBe("Outward Confidence");
    expect(bestOption("Sentry", "Kowyn")).toEqual({ option: "First Watch", check: "Perception" });
  });

  it("writes the option on the role's line, as the book's example tells it", () => {
    const lines = travel({
      destination: "Wisdom's Path",
      pace: "normal",
      dc: 18,
      length: "Short",
      roles: [
        { role: "Leader", who: "Jacqui", skill: "Performance", option: "A Song in Your Heart" },
        { role: "Quartermaster", who: "Lilith", skill: "CON (Athletics)", option: "Share the Load" },
      ],
    }).split("\n");
    expect(lines[1]).toBe("d(Jacqui): Leader · A Song in Your Heart | d20+[[Performance]]= vs DC 18 ->");
    expect(lines[2]).toBe("d(Lilith): Quartermaster · Share the Load | d20+[[CON (Athletics)]]= vs DC 18 ->");
  });

  it("finds a role however it is typed, and none the rules don't name", () => {
    expect(roleRule("  sentry ")?.role).toBe("Sentry");
    expect(checksOf("Cook")).toBeUndefined();
  });

  it("keeps an allowed skill, and puts anything else back to the role's first", () => {
    expect(fitSkill("Outrider", "Nature")).toBe("Nature");
    // Survival was the old Quartermaster default; the rules say Athletics.
    expect(fitSkill("Quartermaster", "Survival")).toBe("Athletics");
    // A stored or renamed pick that no longer fits.
    expect(fitSkill("Sentry", "Persuasion")).toBe("Perception");
    expect(fitSkill("Quartermaster", "CON (Athletics)")).toBe("CON (Athletics)");
    // A role the rules don't name takes any skill.
    expect(fitSkill("Cook", "Arcana")).toBe("Arcana");
  });

  it("says the book's options and the Role Ability under the row", () => {
    expect(checksHint(roleRule("Leader")!)).toBe(
      "Options: Outward Confidence (Persuasion), Inward Resolve (Insight) or A Song in Your Heart (Performance or Musical Instrument). Ability: Inspirational Resolve."
    );
    expect(checksHint(roleRule("Quartermaster")!)).toBe(
      "Options: Share the Load (Athletics or CON (Athletics)), Good As New (Smithing Tools or Clothier Tools) or A Warm Meal (Provisioner Tools). Ability: Well Prepared."
    );
    expect(TRAVEL_ROLE_RULES.map((r) => r.ability)).toEqual([
      "Inspirational Resolve",
      "Find the Path",
      "Well Prepared",
      "Ever Vigilant",
    ]);
  });
});

describe("a role's section of the Roles note", () => {
  // As the vault's note keeps them: inside a rule.tab fence, one role in lower case.
  const note = [
    "# 01. Roles",
    "```rpg rule.tab",
    "name: Roles",
    "---",
    "## Roles",
    "Each Role has a Role Ability.",
    "### Leader",
    "The Leader keeps up party morale.",
    "",
    "Group Travel Check You can make one of the following checks.",
    "- **Outward Confidence:** Make a **Charisma (Persuasion)** check.",
    "### sentry",
    "The Sentry acts as the lookout.",
    "```",
    "````rpg rule.tab",
    "## Classes",
    "### Bard",
    "````",
  ].join("\n");

  it("reads from the role's heading to the next one, with its checks", () => {
    expect(roleSection(note, "Leader")).toBe(
      [
        "The Leader keeps up party morale.",
        "",
        "Group Travel Check You can make one of the following checks.",
        "- **Outward Confidence:** Make a **Charisma (Persuasion)** check.",
      ].join("\n")
    );
  });

  it("matches a heading in any case, and stops at the end of its block", () => {
    expect(roleSection(note, "Sentry")).toBe("The Sentry acts as the lookout.");
  });

  it("has nothing for a role the note doesn't hold", () => {
    expect(roleSection(note, "Cook")).toBeUndefined();
  });
});
