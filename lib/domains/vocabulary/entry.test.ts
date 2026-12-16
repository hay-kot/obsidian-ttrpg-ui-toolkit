import { describe, expect, it } from "vitest";
import { imageLinkpath, vocabularyEntryOf } from "./entry";

describe("vocabularyEntryOf", () => {
  it("is null for a note that isn't vocabulary", () => {
    expect(vocabularyEntryOf(undefined, "Oak")).toBeNull();
    expect(vocabularyEntryOf({ title: "x" }, "Oak")).toBeNull();
    expect(vocabularyEntryOf({ vocabulary: false }, "Oak")).toBeNull();
  });

  it("takes `vocabulary: true` as the note's name alone", () => {
    expect(vocabularyEntryOf({ vocabulary: true }, "Oak")).toEqual({ term: "Oak" });
  });

  it("reads the card's fields", () => {
    expect(
      vocabularyEntryOf(
        {
          vocabulary: {
            translation: "carvalho",
            summary: " A broad tree. ",
            image: "[[oak-tree.jpg|300]]",
            credit: "Photo by A, CC BY-SA 4.0",
          },
        },
        "Oak"
      )
    ).toEqual({
      term: "Oak",
      translation: "carvalho",
      summary: "A broad tree.",
      image: "oak-tree.jpg",
      credit: "Photo by A, CC BY-SA 4.0",
    });
  });

  it("joins a list of translations", () => {
    expect(vocabularyEntryOf({ vocabulary: { translation: ["riacho", "ribeiro"] } }, "Brook")?.translation).toBe(
      "riacho, ribeiro"
    );
  });
});

describe("imageLinkpath", () => {
  it("reads a wikilink, an embed or a path", () => {
    expect(imageLinkpath("![[a b.jpg]]")).toBe("a b.jpg");
    expect(imageLinkpath("[[a.jpg#x]]")).toBe("a.jpg");
    expect(imageLinkpath("pictures/a.jpg")).toBe("pictures/a.jpg");
    expect(imageLinkpath("  ")).toBeUndefined();
  });
});
