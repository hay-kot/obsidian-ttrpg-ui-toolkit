import { describe, it, expect } from "vitest";
import { parseLonelog } from "lib/domains/lonelog/parser";
import { groupIntoProse } from "./prose-grouper";
import { buildSidebarItems } from "./prose-model";
import { partyGroups, withPartyGroups } from "./party-groups";

const segments = (lines: string[]) => groupIntoProse(parseLonelog(lines.join("\n")));
const party = (a: string) => ["Kowyn", "Talon"].includes(a);

describe("partyGroups", () => {
  it("gathers a party card's members' entries after it, until anything else", () => {
    const segs = segments([
      "@(Party) Short rest",
      "@(Kowyn) Spends a hit die",
      "d: Healing | 1d8+2=9",
      "@(Talon) Spends a hit die",
      "d: Healing | 1d10=5",
      "=> They patched up. [Kowyn/Hit Dice-1] [Talon/Hit Dice-1]",
      "@(Kobold) Wakes up",
    ]);
    const groups = partyGroups(segs, party);
    expect([...groups.values()].map((m) => m.length)).toEqual([2]);
  });

  it("leaves a party card with no member entries alone", () => {
    expect(
      partyGroups(segments(["@(Party) Long rest", "=> Rested. [Time: +8h]", "@(Talon) Stretches"]), party).size
    ).toBe(0);
  });
});

describe("withPartyGroups", () => {
  it("hoists shared outcome pills from the last member up to the party block's top strip", () => {
    const segs = segments([
      "@(Party) Short rest",
      "@(Kowyn) Spends a hit die",
      "d: Healing | 1d8+2=9",
      "@(Talon) Spends a hit die",
      "d: Healing | 1d10=5",
      "=> Once we were sure the fight was done. [Kowyn/Hit Dice-1] [Talon/Hit Dice-1] [Time: +1h]",
    ]);
    const items = withPartyGroups(buildSidebarItems(segs), segs, party);
    expect(items).toHaveLength(2);
    expect(items.map((i) => i.group)).toEqual(["part", "last"]);
    expect(items[0].rows.flatMap((r) => r.pills)).toEqual([
      { name: "Short rest", value: "Party", kind: "multiattack" },
      { name: "Time", value: "+1h", kind: "time" },
      { name: "Hit Dice", kind: "dial" },
      { name: "Hit Dice", kind: "dial" },
    ]);
    // Last member keeps its outcome prose, with no duplicate tag strip in the middle.
    expect(items[1].rows.flatMap((r) => r.pills)).toEqual([]);
    expect(items[1].rows[items[1].rows.length - 1].content).toBe("Once we were sure the fight was done.");
  });

  it("drops a tag-only outcome row on the last member once its pills are hoisted", () => {
    const segs = segments([
      "@(Party) Short rest",
      "@(Kowyn) Spends a hit die",
      "d: Healing | 1d8+2=9",
      "@(Talon) Spends a hit die",
      "d: Healing | 1d10=5",
      "=> [Kowyn/Hit Dice-1] [Talon/Hit Dice-1] [Time: +1h]",
    ]);
    const items = withPartyGroups(buildSidebarItems(segs), segs, party);
    expect(items[0].rows.flatMap((r) => r.pills).map((p) => p.name)).toEqual([
      "Short rest",
      "Time",
      "Hit Dice",
      "Hit Dice",
    ]);
    expect(items[1].rows).toHaveLength(2);
    expect(items[1].rows.flatMap((r) => r.pills)).toEqual([]);
  });

  it("keeps per-member outcome pills on each member when earlier members have their own outcomes", () => {
    const segs = segments([
      "@(Party) Prepares",
      "@(Kowyn) Brews",
      "=> Ready. [Time: +10m]",
      "@(Talon) Scouts",
      "=> Clear. [Time: +20m]",
    ]);
    const items = withPartyGroups(buildSidebarItems(segs), segs, party);
    expect(items[0].rows.flatMap((r) => r.pills).map((p) => p.value)).toEqual(["Party", "+10m"]);
    expect(items[1].rows.flatMap((r) => r.pills).map((p) => p.value)).toEqual(["+20m"]);
  });
});
