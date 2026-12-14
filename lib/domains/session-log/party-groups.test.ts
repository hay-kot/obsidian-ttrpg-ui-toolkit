import { describe, it, expect } from "vitest";
import { parseLonelog } from "lib/domains/lonelog/parser";
import { resolveDialOps } from "lib/domains/lonelog/dial-ops";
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
  it("merges a party short rest and all member hit-die spends into one unified card", () => {
    const segs = segments([
      "@(Party) Short rest",
      "@(Kowyn) Spends a hit die",
      "d: Healing | 1d8+2=9",
      "@(Talon) Spends a hit die",
      "d: Healing | 1d10=5",
      "=> Once we were sure the fight was done. [Kowyn/Hit Dice-1] [Talon/Hit Dice-1] [Time: +1h]",
    ]);
    const items = withPartyGroups(buildSidebarItems(segs), segs, party);
    expect(items).toHaveLength(1);
    expect(items[0].rows[0].pills).toEqual([{ name: "Short rest", value: "Party", kind: "multiattack" }]);
    // Second member step starts with a visual sub-divider inside the unified card.
    const talonRow = items[0].rows.find((r) => r.actorPill?.label === "Talon");
    expect(talonRow?.dividerBefore).toBe(true);
    // Closing outcome row holds both prose and the coalesced rest pills for the card's footer.
    const lastRow = items[0].rows[items[0].rows.length - 1];
    expect(lastRow.content).toBe("Once we were sure the fight was done.");
    expect(lastRow.pills).toEqual([
      { name: "Time", value: "+1h", kind: "time" },
      { name: "Hit Dice", value: "−1 each · Kowyn, Talon", kind: "dial" },
    ]);
  });

  it("merges consecutive member hit-die spends even without an explicit @(Party) opener", () => {
    const segs = segments([
      "@(Kowyn) Spends a hit die",
      "d: Healing | 1d8+2=9",
      "@(Talon) Spends a hit die",
      "d: Healing | 1d10=5",
      "=> [Kowyn/Hit Dice-1] [Talon/Hit Dice-1] [Time: +1h]",
    ]);
    const items = withPartyGroups(buildSidebarItems(segs), segs, party);
    expect(items).toHaveLength(1);
    expect(items[0].rows[0].pills.map((p) => p.name)).toEqual(["Short rest"]);
    expect(items[0].rows.flatMap((r) => r.pills).map((p) => p.name)).toEqual(["Short rest", "Time", "Hit Dice"]);
  });

  it("combines multiple member steps with individual time outcomes into one card", () => {
    const segs = segments([
      "@(Party) Prepares",
      "@(Kowyn) Brews",
      "=> Ready. [Time: +10m]",
      "@(Talon) Scouts",
      "=> Clear. [Time: +20m]",
    ]);
    const items = withPartyGroups(buildSidebarItems(segs), segs, party);
    expect(items).toHaveLength(1);
    expect(items[0].rows.flatMap((r) => r.pills).map((p) => p.value)).toEqual(["Party", "+10m", "+20m"]);
  });

  it("unifies Short rest on the road (including legacy rule lines) and qualifies JE+1 as road rest", () => {
    const legacy = [
      "@(Party) Short rest on the road",
      "@(Kowyn) Spends a hit die",
      "d: Healing | 1d8+2=7",
      "(rule: Short rest on the road — +1 Encounter)",
      "=> Patched up under a dry overhang. [Kowyn/Hit Dice-1] [Time: +1h] [JE+1]",
    ].join("\n");
    const entries = parseLonelog(legacy);
    const segs = groupIntoProse(entries);
    const decls = { JE: { key: "JE", name: "Encounters left", default: 1, min: 0, max: 6 } };
    const items = withPartyGroups(buildSidebarItems(segs, resolveDialOps(entries, decls)), segs, party);
    expect(items).toHaveLength(1);
    expect(items[0].rows.some((r) => r.rule)).toBe(false);
    expect(items[0].rows.flatMap((r) => r.pills).find((p) => p.dialKey === "JE")).toMatchObject({
      detail: "road rest",
    });
  });
});
