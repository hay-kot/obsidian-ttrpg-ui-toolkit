import { describe, expect, it } from "vitest";
import { combatTrailKey, entryWords, headTrailKey, logTrails, nodeTrailKey, TRAIL_START } from "./log-trails";
import type { ProseScene, SidebarItem } from "./prose-model";

const item = (id: number): SidebarItem => ({ id, kind: "action", rows: [] });
const para = (...ids: number[]) => ({
  kind: "paragraph" as const,
  fragments: ids.map((sourceId) => ({ text: `t${sourceId}`, sourceId })),
});
const ids = (m: Map<string, SidebarItem[]>, key: string) => (m.get(key) ?? []).map((i) => i.id);

describe("logTrails", () => {
  it("puts each entry under the passage it led to, and the ones after it up to the next passage", () => {
    const scenes: ProseScene[] = [{ nodes: [para(2), para(5)] } as ProseScene];
    const m = logTrails(scenes, [1, 2, 3, 4, 5, 6].map(item));
    expect(ids(m, TRAIL_START)).toEqual([1]);
    expect(ids(m, nodeTrailKey(0, 0))).toEqual([2, 3, 4]);
    expect(ids(m, nodeTrailKey(0, 1))).toEqual([5, 6]);
  });

  it("starts a scene's run after its heading when the heading came from an entry", () => {
    const scenes: ProseScene[] = [
      { nodes: [para(1)] } as ProseScene,
      { head: { number: "S2", context: "Next", sourceId: 3, fromConsequence: true }, nodes: [para(5)] } as ProseScene,
    ];
    const m = logTrails(scenes, [1, 2, 3, 4, 5].map(item));
    expect(ids(m, nodeTrailKey(0, 0))).toEqual([1, 2]);
    expect(ids(m, headTrailKey(1))).toEqual([3, 4]);
    expect(ids(m, nodeTrailKey(1, 0))).toEqual([5]);
  });

  it("counts every line a fight tells as the fight's", () => {
    const scenes: ProseScene[] = [
      {
        nodes: [
          para(1),
          {
            kind: "combat",
            sourceId: 3,
            nodes: [{ kind: "beat", actor: "Talon", fragments: [{ text: "hits", sourceId: 4 }] }],
          },
          para(8),
        ],
      } as ProseScene,
    ];
    const m = logTrails(scenes, [1, 2, 3, 4, 6, 8].map(item));
    expect(ids(m, nodeTrailKey(0, 0))).toEqual([1, 2]);
    // the fight's own line under its header, its actions' entries in the fight
    expect(ids(m, nodeTrailKey(0, 1))).toEqual([3]);
    expect(ids(m, combatTrailKey(0, 1, 0))).toEqual([4, 6]);
    expect(ids(m, nodeTrailKey(0, 2))).toEqual([8]);
  });

  it("gives each turn and each action of a fight its own run", () => {
    const beat = (sourceId: number) => ({
      kind: "beat" as const,
      actor: "Talon",
      fragments: [{ text: "hits", sourceId }],
    });
    const scenes: ProseScene[] = [
      {
        nodes: [
          {
            kind: "combat",
            sourceId: 1,
            nodes: [
              { kind: "turn", number: 1, sourceId: 2 },
              beat(4),
              beat(6),
              { kind: "turn", number: 2, sourceId: 8 },
              beat(10),
            ],
          },
        ],
      } as ProseScene,
    ];
    const m = logTrails(scenes, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11].map(item));
    expect(ids(m, nodeTrailKey(0, 0))).toEqual([1]);
    expect(ids(m, combatTrailKey(0, 0, 0))).toEqual([2, 3]);
    expect(ids(m, combatTrailKey(0, 0, 1))).toEqual([4, 5]);
    expect(ids(m, combatTrailKey(0, 0, 2))).toEqual([6, 7]);
    expect(ids(m, combatTrailKey(0, 0, 3))).toEqual([8, 9]);
    expect(ids(m, combatTrailKey(0, 0, 4))).toEqual([10, 11]);
  });

  it("keeps reading order when a later passage tells an earlier roll", () => {
    const scenes: ProseScene[] = [{ nodes: [para(4), para(2)] } as ProseScene];
    const m = logTrails(scenes, [2, 4, 5].map(item));
    expect(ids(m, TRAIL_START)).toEqual([2]);
    expect(ids(m, nodeTrailKey(0, 1))).toEqual([4, 5]);
  });

  it("puts everything at the top when there is no prose", () => {
    const m = logTrails([], [1, 2].map(item));
    expect(ids(m, TRAIL_START)).toEqual([1, 2]);
  });

  it("summarizes scene checks, oracle answers, roll outcomes, and tag-only pill cards in entryWords", () => {
    expect(
      entryWords({
        id: 1,
        kind: "oracle",
        rows: [
          { icon: { glyph: "?" }, content: 'Does the "Wenna\'s, the Hunt Talk" scene happen?', pills: [] },
          { icon: null, detail: true, content: "d10=4 vs CF -> Expected Scene", pills: [] },
          {
            icon: { lucide: "CornerDownRight" },
            content: 'Start Scene(14): "Wenna\'s"',
            pills: [],
            scene: { original: "S14 Wenna's", number: "14", name: "Wenna's", hadS: true },
          },
        ],
      })
    ).toBe("Expected Scene");

    expect(
      entryWords({
        id: 2,
        kind: "oracle",
        rows: [
          { icon: { glyph: "?" }, content: "Is Bram fit to talk?", pills: [] },
          { icon: { lucide: "Dices" }, content: "d100=24 → Yes", pills: [] },
        ],
      })
    ).toBe("Is Bram fit → Yes");

    expect(
      entryWords({
        id: 3,
        kind: "consequence",
        rows: [
          {
            icon: null,
            content: "",
            pills: [
              { name: "Characters", value: "+Nell, Bram (17)", kind: "list", items: ["Nell", "Bram"], listOp: "+" },
            ],
          },
        ],
      })
    ).toBe("+2 characters");
  });
});
