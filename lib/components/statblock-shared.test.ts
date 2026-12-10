import { describe, expect, it, vi } from "vitest";

vi.mock("./markdown", () => ({ Markdown: () => null }));

import { groupFeatures } from "./statblock-shared";

describe("groupFeatures", () => {
  it("groups inline and referenced features into traits and action sections in order", () => {
    const { traits, sections } = groupFeatures([
      { name: "Heightened Smell", type: "trait", text: "Advantage on Perception.", source: "Traits#Heightened Smell" },
      { name: "Bound Guardian", type: "trait", text: "Called down from **Nyx**." },
      { name: "Bite", type: "action", text: "*Melee Weapon Attack:* +5 to hit.", source: "Traits#Bite" },
      { name: "Beak", type: "action", text: "*Melee Weapon Attack:* +3 to hit." },
      { name: "Quick Dart", type: "Bonus Action", text: "Moves 10 ft." },
      { name: "Wing Parry", type: "reaction", text: "Adds 2 to AC." },
      { name: "Sweep", type: "legendary", text: "Sweeps the area." },
      { name: "Untyped Trait", text: "Defaults to traits." },
    ]);

    expect(traits.map((f) => f.name)).toEqual(["Heightened Smell", "Bound Guardian", "Untyped Trait"]);
    expect(sections.action?.map((f) => f.name)).toEqual(["Bite", "Beak"]);
    expect(sections.bonus?.map((f) => f.name)).toEqual(["Quick Dart"]);
    expect(sections.reaction?.map((f) => f.name)).toEqual(["Wing Parry"]);
    expect(sections.legendary?.map((f) => f.name)).toEqual(["Sweep"]);
  });
});
