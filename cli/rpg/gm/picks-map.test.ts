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

  it("is a phone page: a sticky Copy bar, one initiative strip, a banner while a card is armed", () => {
    const html = renderPicksMapPage(SPEC, {
      levels: [
        {
          id: "l1",
          name: "L1",
          cols: 10,
          rows: 10,
          vtt: null,
          tokens: [{ name: "Talon", col: 2, row: 2, side: "pc" }],
        },
      ],
    });
    // The window scrolls (not body), so the Copy bar can stick to the bottom of the screen.
    expect(html).toContain("html, body { height: auto; overflow: visible;");
    expect(html).toContain(".pk-copy { position: sticky; bottom: 0;");
    // The picks text stays one tap away, and Clear is away from Copy.
    expect(html).toContain('<textarea id="pk-out" readonly hidden');
    expect(html).toContain('id="pk-show"');
    expect(html.indexOf('id="pk-reset"')).toBeLessThan(html.indexOf('class="pk-copy"'));
    // The map's token chips give way to one strip in initiative order; its hint says only how to pan and zoom.
    expect(html).toContain(".tokens-strip { display: none; }");
    expect(html).toContain("className = 'pk-strip'");
    expect(html).toContain('<span id="coord-readout">Drag to pan · pinch or +/− to zoom</span>');
    expect(html).toContain("className = 'pk-banner'");
    // The owner's picks: the fog stays on (vision only), the map leaves room for a card, words wait behind a button.
    expect(html).toContain("#btn-fog,");
    expect(html).toContain(".app { height: min(55vh, 720px);");
    expect(html).toContain("'+ Words or a note'");
    // An unarmed tap never moves a PC.
    expect(html).toContain("Tap Move on map or Aim on map on a card first");
    // Every script on the page parses.
    const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
    expect(scripts).toHaveLength(2);
    for (const s of scripts) expect(() => new Function(s)).not.toThrow();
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
