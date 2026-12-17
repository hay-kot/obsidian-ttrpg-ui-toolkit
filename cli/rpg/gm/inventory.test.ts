import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { boot } from "../app";
import { containerRows, partyInventory, renderInventory } from "./inventory";
import { reactionCasting, reactionSentences } from "./reactions";

function vault(): string {
  const root = mkdtempSync(join(tmpdir(), "rpg-inv-"));
  const put = (path: string, text: string) => {
    mkdirSync(join(root, path, ".."), { recursive: true });
    writeFileSync(join(root, path), text);
  };
  put(
    "game/binder/One.md",
    [
      "---",
      "pcs:",
      '  - "[[Ana]]"',
      "---",
      "# One",
      "```rpg log",
      "=> S01 The road",
      "=> We took what they had. [Inv:Ana's Bag/[[Healing Draft]]+1] [Inv:Ana/Quiver/[[Arrows]]+2]",
      "```",
    ].join("\n")
  );
  put(
    "game/party/characters/Ana.md",
    [
      "# Ana",
      "```rpg character.inventory",
      "items:",
      '  - name: "[[Quiver]]"',
      "    contents:",
      '      - name: "[[Arrows]]"',
      "        qty: 18",
      '  - name: "[[Ana\'s Bag]]"',
      "    container: main",
      "currency:",
      "  gp: 9",
      "  sp: 0",
      "```",
    ].join("\n")
  );
  put(
    "game/party/collected/Ana's Bag.md",
    [
      "# Ana's Bag",
      "```rpg item.container",
      "name: Ana's Bag",
      "sections:",
      "  - name: Party",
      "    items:",
      '      - "[[Healing Draft]]"',
      "      - name: Jar of lamp oil",
      "        notes: About a gallon",
      "```",
    ].join("\n")
  );
  return root;
}

describe("the party's inventory", () => {
  it("reads a container note's sections and contents", () => {
    expect(
      containerRows(
        'items:\n  - "[[Rope]]"\nsections:\n  - name: Spare\n    items:\n      - name: "[[Sack]]"\n        contents:\n          - name: Beef'
      ).rows
    ).toEqual([
      { path: [], name: "Rope" },
      { path: ["Spare"], name: "Sack" },
      { path: ["Spare", "Sack"], name: "Beef" },
    ]);
  });

  it("lists the sheets, the containers they carry, and the log's changes, marked when the note lists them", async () => {
    const inv = await partyInventory(boot(vault()), "One");
    expect(inv.holders.map((h) => [h.name, h.carriedBy])).toEqual([
      ["Ana", undefined],
      ["Ana's Bag", "Ana"],
    ]);
    expect(inv.holders[0].currency).toEqual({ gp: 9 });
    expect(inv.changes).toEqual([
      { where: ["Ana's Bag"], name: "Healing Draft", delta: 1, depleted: false, onNote: true },
      { where: ["Ana", "Quiver"], name: "Arrows", delta: 2, depleted: false, onNote: true },
    ]);
    const text = renderInventory(inv, "healing");
    expect(text).toContain("## Ana's Bag (carried by Ana)");
    expect(text).toContain("- Party › Healing Draft");
    expect(text).toContain("- Ana's Bag › Healing Draft: +1 (the note lists it too)");
    expect(text).not.toContain("Arrows");
  });
});

describe("the party's reactions", () => {
  it("keeps the sentences that spend a reaction, not those that take one away", () => {
    expect(
      reactionSentences(
        "You trained hard. - When a creature within reach makes a melee attack against a target other than you, as a reaction you can make a melee weapon attack against it. - You gain +1 AC."
      )
    ).toEqual([
      "When a creature within reach makes a melee attack against a target other than you, as a reaction you can make a melee weapon attack against it.",
    ]);
    expect(reactionSentences("The creature is turned. It can't take any reactions.")).toEqual([]);
  });
  it("reads a reaction spell's trigger from its casting time", () => {
    expect(
      reactionCasting("1 reaction, which you take when you drop to 0 hit points as a result of taking damage")
    ).toBe("when you drop to 0 hit points as a result of taking damage");
    expect(reactionCasting("1 action")).toBeUndefined();
  });
});
