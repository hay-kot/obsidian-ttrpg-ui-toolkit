import { describe, expect, it } from "vitest";
import { plainName, type PicksSpec } from "./picks";
import { regionAround, renderPicksMapPage } from "./picks-map";
import { parseFocus } from "./picks-map-setup";

const SPEC: PicksSpec = {
  kind: "turn",
  title: "Round 1: The Hall",
  intro: ["Order: Talon (19), Zombie A (12)."],
  pcs: [
    {
      id: "talon",
      name: "Talon Pallton",
      stats: "AC **15** · HP **16/16**",
      fields: [
        { id: "move", label: "Movement", kind: "text" },
        {
          id: "action",
          label: "Action",
          kind: "one",
          options: [{ label: "Longbow", detail: "1d8+4 piercing" }],
          free: true,
        },
        { id: "target", label: "Target", kind: "one", options: [{ label: "—" }, { label: "Zombie A" }], default: "—" },
      ],
    },
  ],
  questions: [],
  sections: [{ title: "Foes", items: [{ name: "Zombie A", detail: "HP 9/16 </script>" }] }],
  copyHeader: "Round 1 picks",
};

describe("picks on the battle map", () => {
  it("writes one page: the map, the cards' spec and order, a Copy picks bar", () => {
    const html = renderPicksMapPage(SPEC, {
      levels: [
        {
          id: "l1",
          name: "L1",
          cols: 40,
          rows: 40,
          vtt: null,
          tokens: [
            { name: "Talon", col: 25, row: 17, side: "pc" },
            { name: "Zombie A", col: 22, row: 21, side: "foe" },
          ],
        },
      ],
      order: [
        { name: "Talon Pallton", init: 19, side: "pc" },
        { name: "Zombie A", init: 12, side: "foe" },
      ],
    });
    expect(html).toContain("<title>Round 1: The Hall</title>");
    expect(html.match(/claude:search/g)).toHaveLength(1);
    expect(html).toContain('id="pk-copy"');
    expect(html).toContain('"copyHeader":"Round 1 picks"');
    expect(html).toContain('"init":19');
    // The spec's text cannot close its script tag.
    expect(html).not.toContain("HP 9/16 </script>");
    // Fit shows the tokens with a margin.
    expect(html).toContain('"fitRegion":{"c0":18,"r0":13,"c1":29,"r1":25}');
    expect(html).toContain('"editing":false');
  });

  it("finds the squares around the tokens, inside the map", () => {
    expect(
      regionAround({
        id: "a",
        name: "a",
        cols: 10,
        rows: 10,
        vtt: null,
        tokens: [{ name: "T", col: 1, row: 8, side: "pc" }],
      })
    ).toEqual({
      c0: 0,
      r0: 4,
      c1: 5,
      r1: 9,
    });
    expect(regionAround({ id: "a", name: "a", cols: 10, rows: 10, vtt: null })).toBeUndefined();
  });

  it("reads --focus corners in either order", () => {
    expect(parseFocus("AE28:P15")).toEqual({ c0: 15, r0: 14, c1: 30, r1: 27 });
    expect(() => parseFocus("P15")).toThrow(/two corner squares/);
  });

  it("shows a log's linked names plainly", () => {
    expect(plainName("[[tales/bestiary/Zombie|Zombie A]]")).toBe("Zombie A");
    expect(plainName("[[Talon Pallton]]")).toBe("Talon Pallton");
    expect(plainName("[[a/b/Crawling Claw ᴰ.md]]")).toBe("Crawling Claw ᴰ");
  });
});
