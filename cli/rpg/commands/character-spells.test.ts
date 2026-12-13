import { describe, expect, it } from "vitest";
import { spellListsOf } from "./character";

describe("spellListsOf", () => {
  it("reads cantrips, prepared spells and rituals of each caster, links stripped", () => {
    const lists = spellListsOf({
      casters: {
        Druid: {
          cantrips: ["[[Shape Water ᴰ]]"],
          prepared: { "1": ["[[Speak with Animals]]", "[[Thunderwave|Thunder]]"] },
          rituals: { "1": ["[[Blood Print º]]"] },
        },
      },
    });
    expect(lists).toEqual([
      {
        caster: "Druid",
        cantrips: ["Shape Water ᴰ"],
        prepared: { "1": ["Speak with Animals", "Thunder"] },
        rituals: { "1": ["Blood Print º"] },
      },
    ]);
  });

  it("is empty with no spells block", () => {
    expect(spellListsOf(undefined)).toEqual([]);
  });
});
