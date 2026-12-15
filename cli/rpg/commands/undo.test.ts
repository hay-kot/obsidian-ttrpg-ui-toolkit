import { describe, expect, it } from "vitest";
import { lineDiff } from "./undo";

describe("lineDiff", () => {
  it("shows a moved line as one out and one in", () => {
    expect(lineDiff("a\nb\nc\nd", "a\nc\nb\nd")).toEqual({ removed: ["c"], added: ["c"] });
  });
  it("shows lines changed, added and taken away", () => {
    expect(lineDiff("a\nb\nc", "a\nB\nc\nd")).toEqual({ removed: ["b"], added: ["B", "d"] });
    expect(lineDiff("a\nb", "a\nb")).toEqual({ removed: [], added: [] });
  });
});
