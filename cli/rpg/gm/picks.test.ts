import { describe, expect, it } from "vitest";
import type { CharacterSheet } from "../commands/character";
import type { PartyInventory } from "./inventory";
import { renderPicksPage } from "./picks-page";
import {
  applyOverlay,
  blockedFor,
  campActivitiesOf,
  checkFor,
  longRestChoices,
  requirementsOf,
  toolFinder,
  toolStatus,
  type PicksSpec,
} from "./picks";

const NOTE = [
  "---",
  "tab-name: Roadkill",
  "---",
  "# Roadkill",
  "Intro to the chapter.",
  "```rpg rule.tab",
  "name: Cook",
  "---",
  "## cook",
  "**Requirement:** Proficiency with Cook’s Utensils, 1 Ration per party Member. You prepare a hearty meal to fortify the body and soul of your allies. Make a **DC 12 Wisdom (Survival)** Test to find herbs.",
  "```",
  "```rpg table.cook-table",
  "|1|A stew|",
  "```",
  "## Crash Course",
  "**Requirement:** Proficiency with the skill, tool, or weapon you are teaching. You take another under your wing, demonstrating your skill and teaching them to follow your lead for the day.",
  "## Go Shopping",
  "**Requirement:** Resting in a village or larger settlement. You restock, going out individually to find the best prices. Make three **DC 8 Charisma (Persuasion)** Tests.",
  "## Forage",
  "Banquets can be found in the wilderness for those who know where to look. Make a **DC 14 Wisdom (Survival)** or **Intelligence (Nature)** Test to identify safe herbs.",
  "## Pray for a Sign",
  "You spend a quiet moment praying to your god, asking for a sign to lead you. Make an **Intelligence** or **Wisdom (Religion)** Test to plead with the chosen deity.",
  "## J",
  "`@[[x/]].shallow()`",
].join("\n");

const sheet = {
  abilities: [
    { ability: "Wisdom", modifier: 4, saveProficient: true },
    { ability: "Charisma", modifier: 0, saveProficient: false },
    { ability: "Intelligence", modifier: 0, saveProficient: false },
  ],
  skills: [{ skill: "Survival", modifier: 6 }],
  traits: { Tools: ["[[Herbalist Tools]]"] },
  proficiencyBonus: 2,
} as unknown as CharacterSheet;

describe("campActivitiesOf", () => {
  const acts = campActivitiesOf(NOTE, "x.md");

  it("finds each activity with prose, not empty letter headings or tables", () => {
    expect(acts.map((a) => a.name)).toEqual(["Cook", "Crash Course", "Go Shopping", "Forage", "Pray For A Sign"]);
  });

  it("reads the requirement and the checks", () => {
    const cook = acts.find((a) => a.name === "Cook")!;
    expect(cook.requirement).toMatch(/^Proficiency with Cook’s Utensils/);
    expect(cook.checks).toEqual([{ dc: 12, ability: "WIS", skill: "Survival" }]);
    expect(cook.summary).not.toMatch(/Requirement|\*\*|A stew/);
  });

  it("gives a second way of a check the first one's DC, and reads either ability", () => {
    const by = (n: string) => acts.find((a) => a.name === n)!;
    expect(by("Forage").checks).toEqual([
      { dc: 14, ability: "WIS", skill: "Survival" },
      { dc: 14, ability: "INT", skill: "Nature" },
    ]);
    expect(by("Pray For A Sign").checks).toEqual([
      { ability: "INT", skill: "Religion" },
      { ability: "WIS", skill: "Religion" },
    ]);
  });

  it("lists what each activity needs, from its line, its prose and its tools", () => {
    const by = (n: string) => acts.find((a) => a.name === n)!;
    expect(by("Cook").requirements.join("; ")).toMatch(/Cook’s Utensils/);
    expect(by("Go Shopping").requirements.join("; ")).toMatch(/settlement/);
    expect(by("Pray For A Sign").requirements.length).toBeGreaterThan(0);
    expect(requirementsOf("You will need a bow and some arrows.", undefined, [])).toEqual(["a bow and some arrows"]);
  });

  it("marks what a PC lacks: a tool, a settlement; not a skill or weapon", () => {
    const by = (n: string) => acts.find((a) => a.name === n)!;
    expect(blockedFor(by("Cook"), ["[[Herbalist Tools]]"], "wild")).toBe("needs Cook’s Utensils");
    expect(blockedFor(by("Cook"), ["[[Cook's Utensils]]"], "wild")).toBeUndefined();
    expect(blockedFor(by("Crash Course"), [], "wild")).toBeUndefined();
    expect(blockedFor(by("Go Shopping"), [], "wild")).toBe("needs a settlement");
    expect(blockedFor(by("Go Shopping"), [], "settlement")).toBeUndefined();
  });

  it("works a check out with the PC's own bonus", () => {
    expect(checkFor({ dc: 14, ability: "WIS", skill: "Survival" }, sheet)).toBe("DC 14 WIS (Survival), you +6");
    // A skill tested with another ability keeps its proficiency on that ability's modifier.
    expect(checkFor({ ability: "CHA", skill: "Survival" }, sheet)).toBe("DC by table or GM, CHA (Survival), you +2");
    expect(checkFor({ dc: 10, ability: "INT", skill: "Herbalist Tools" }, sheet)).toBe(
      "DC 10 INT (Herbalist Tools), you +2"
    );
    expect(checkFor({ dc: 10, ability: "INT", skill: "Alchemist’s Supplies" }, sheet)).toBe(
      "DC 10 INT (Alchemist’s Supplies), not proficient, you +0"
    );
  });
});

describe("tools in hand", () => {
  const inv = {
    session: "s.md",
    holders: [
      { name: "Ana", note: "a.md", rows: [{ path: [], name: "Herbalism Kit" }] },
      { name: "Bo", note: "b.md", rows: [{ path: [], name: "Cook's Utensils" }] },
      { name: "Bag", note: "bag.md", carriedBy: "Bo", rows: [{ path: ["Party"], name: "Thieves' Tools" }] },
    ],
    changes: [],
  } as unknown as PartyInventory;
  const find = toolFinder(inv, "Ana");
  const acts = campActivitiesOf(NOTE, "x.md");
  const cook = acts.find((a) => a.name === "Cook")!;

  it("says where the party carries a tool, or that nobody does", () => {
    expect(find("[[Herbalism Kit]]")).toBe("carried");
    expect(find("Cook’s Utensils")).toBe("with Bo");
    expect(find("Thieves’ Tools")).toBe("in Bag (Bo carries it)");
    expect(find("Smith's Tools")).toBeUndefined();
    expect(toolStatus("[[Smith's Tools]]", ["[[Smith's Tools]]"], find)).toBe(
      "Smith's Tools: proficient, none in the party's gear"
    );
  });

  it("greys an activity whose tool the PC knows but nobody carries", () => {
    expect(blockedFor(cook, ["[[Cook's Utensils]]"], "wild", find)).toBeUndefined();
    const none = toolFinder({ ...inv, holders: [] }, "Ana");
    expect(blockedFor(cook, ["[[Cook's Utensils]]"], "wild", none)).toMatch(/proficient, but none in the party's gear/);
  });
});

describe("longRestChoices", () => {
  it("keeps a choice made on a long rest, not a use that comes back", () => {
    expect(longRestChoices("When you long rest, you can switch one of you Known Forms for another.")).toHaveLength(1);
    expect(longRestChoices("You can change your list of prepared spells as part of a long rest.")).toHaveLength(1);
    expect(
      longRestChoices("Once you use this feature, you must complete a short or long rest before you can use it again.")
    ).toEqual([]);
    expect(longRestChoices("Once per long rest, you can use a bonus action to assume a guise.")).toEqual([]);
  });
});

describe("applyOverlay", () => {
  const base: PicksSpec = {
    kind: "camp",
    title: "Rest",
    pcs: [
      {
        id: "ana",
        name: "Ana",
        fields: [
          { id: "light", label: "Light", kind: "many", options: [] },
          { id: "note", label: "Notes", kind: "text" },
        ],
      },
    ],
    questions: [{ id: "food", label: "Food", kind: "text" }],
    sections: [],
    copyHeader: "Camp picks",
  };

  it("puts the scene's fields first, replaces by id, drops what it names", () => {
    const out = applyOverlay(base, {
      pcs: {
        ana: {
          fields: [
            { id: "noon", label: "At noon", kind: "one", options: [{ label: "Watch" }] },
            { id: "note", label: "What else", kind: "text" },
          ],
          drop: ["light"],
        },
        Bo: { fields: [{ id: "x", label: "X", kind: "text" }] },
      },
      questions: [{ id: "tisk", label: "Tisk", kind: "text" }],
      dropQuestions: ["food"],
      title: "The rest",
    });
    expect(out.title).toBe("The rest");
    expect(out.pcs[0].fields.map((f) => f.id)).toEqual(["noon", "note"]);
    expect(out.pcs[0].fields[1].label).toBe("What else");
    expect(out.pcs.map((p) => p.name)).toEqual(["Ana", "Bo"]);
    expect(out.questions.map((q) => q.id)).toEqual(["tisk"]);
  });
});

describe("applyOverlay recommendations", () => {
  it("replaces the odds-only picks with the GM's, each with its reason, and greys what the scene rules out", () => {
    const base: PicksSpec = {
      kind: "camp",
      title: "Rest",
      pcs: [
        {
          id: "ana",
          name: "Ana",
          fields: [
            {
              id: "campcraft",
              label: "Campcraft",
              kind: "one",
              options: [{ label: "Forage", recommended: true, why: "odds" }, { label: "Scope" }, { label: "Roadkill" }],
            },
          ],
        },
      ],
      questions: [],
      sections: [],
      copyHeader: "Camp picks",
    };
    const out = applyOverlay(base, {
      tweak: { campcraft: { Roadkill: { blocked: "done while travelling" } } },
      pcs: { Ana: { recommend: { campcraft: [{ label: "Scope", why: "the tower is in sight" }] } } },
    });
    const opts = out.pcs[0].fields[0].options!;
    expect(opts.find((o) => o.label === "Scope")).toMatchObject({ recommended: true, why: "the tower is in sight" });
    expect(opts.find((o) => o.label === "Forage")?.recommended).toBeUndefined();
    expect(opts.find((o) => o.label === "Roadkill")?.blocked).toBe("done while travelling");
  });
});

describe("renderPicksPage", () => {
  it("is one page with the spec inside, safe from a closing script tag", () => {
    const html = renderPicksPage({
      kind: "ask",
      title: "Q </script>",
      pcs: [],
      questions: [{ id: "q", label: "Why </script><b>?", kind: "text" }],
      sections: [],
      copyHeader: "Picks",
    });
    expect(html.startsWith("<!DOCTYPE html>")).toBe(true);
    expect(html.match(/<\/script>/g)).toHaveLength(2);
    expect(html).toContain("Copy picks");
    expect(html).not.toMatch(/https?:\/\//);
  });
});
