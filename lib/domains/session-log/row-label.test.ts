import { describe, expect, it } from "vitest";
import { labelBeforeRoll, splitRowLabel } from "./row-label";

describe("splitRowLabel", () => {
  it.each([
    ["+ In stock?: @[[note]]#stock-check d8= ->", "+ In stock?", "@[[note]]#stock-check d8= ->"],
    [
      "Adjective · Attribute · Noun: @[[note]]#name-components d20= ->",
      "Adjective · Attribute · Noun",
      "@[[note]]#name-components d20= ->",
    ],
    ["Shopping: bargain: d20= ->", "Shopping: bargain", "d20= ->"],
    ["  Scale: @[[note]]#business-scale 2d6=[5,4] ->", "Scale", "@[[note]]#business-scale 2d6=[5,4] ->"],
    ["Fate: 4dF=[1,0,-1,1] ->", "Fate", "4dF=[1,0,-1,1] ->"],
    ["Name: @pick(1,2) d6= ->", "Name", "@pick(1,2) d6= ->"],
    ["Alterations: d10=8 -> Swap: roll d6", "Alterations", "d10=8 -> Swap: roll d6"],
  ])("labels %s", (line, label, content) => {
    expect(splitRowLabel(line)).toEqual({ label, content });
  });

  it("has no label where the roll opens the line", () => {
    expect(splitRowLabel("d20=5 -> Hit")).toEqual({ content: "d20=5 -> Hit" });
    expect(labelBeforeRoll("@[[x]]#t d6= ->")).toBeUndefined();
  });

  it("reads a line that rolls nothing up to its first `: `", () => {
    expect(splitRowLabel("Roll: [a/b - a]: picked")).toEqual({ label: "Roll", content: "[a/b - a]: picked" });
    expect(labelBeforeRoll("Roll: [a/b - a]")).toBeUndefined();
  });

  it("does not take a word holding a d for a die", () => {
    expect(labelBeforeRoll("Old dwarf: said: hi")).toBeUndefined();
    expect(splitRowLabel("Bad d6s: d6=3")).toEqual({ label: "Bad d6s", content: "d6=3" });
  });
});
