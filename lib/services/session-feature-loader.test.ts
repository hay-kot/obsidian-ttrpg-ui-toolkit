import { describe, it, expect } from "vitest";
import { linkStem } from "./session-feature-loader";

describe("linkStem", () => {
  it("extracts the bare note stem from path-qualified and aliased wikilinks", () => {
    expect(linkStem("[[tales-of-the-valiant/worldbuilding/traits/classes/Druid|Druid]]")).toBe("Druid");
    expect(linkStem("[[tales-of-the-valiant/worldbuilding/traits/classes/Cleric.md#Channel Divinity|Cleric]]")).toBe(
      "Cleric"
    );
    expect(linkStem("[[Ranger]]")).toBe("Ranger");
    expect(linkStem("Fighter")).toBe("Fighter");
    expect(linkStem([["Kobold"]])).toBe("Kobold");
    expect(linkStem(undefined)).toBeUndefined();
    expect(linkStem("")).toBeUndefined();
  });
});
