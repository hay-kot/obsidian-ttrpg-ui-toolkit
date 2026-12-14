import { describe, it, expect } from "vitest";
import { parseLonelog } from "lib/domains/lonelog/parser";
import { groupIntoProse } from "./prose-grouper";
import { buildSidebarItems } from "./prose-model";
import { roundEconomies, slotsUsed, withRoundEconomy, type KindOf } from "./round-economy";

const segments = (lines: string[]) => groupIntoProse(parseLonelog(lines.join("\n")));
// Each card as it's taken: Nature's Gift a bonus action, Shield a reaction, the rest actions.
const kindOf: KindOf = (_actor, name, text) => {
  const card = name ?? text.split(/\s+/)[0];
  if (/nature's gift/i.test(card)) return "bonus";
  if (/shield/i.test(card)) return "reaction";
  if (/ducks/i.test(card)) return undefined;
  return "action";
};
const fight = [
  "[COMBAT]",
  "T1",
  "R(Kowyn)",
  '@(Kowyn) @[[Kowyn]].action("Icicle Javelin º") → Kobold',
  "d: Attack | d20+6=17 vs AC 13",
  '@(Kowyn) @[[Kowyn]].action("Nature\'s Gift") → Jacqui',
  "d: Healing | 2d4=8",
  "@(Kowyn) ducks behind a boulder",
  '@(Talon) @[[Talon Pallton|Talon]].action("Shield")',
  "R(Talon)",
  "@(Talon) Longbow → Kobold",
  "d: Attack | d20+6=15 vs AC 12",
  "@(Talon) Longbow → Kobold",
  "d: Attack | d20+6=9 vs AC 12",
];

describe("a round's economy", () => {
  it("counts its owner's action, bonus action and attacks — narration aside", () => {
    const [kowyn, talon] = [...roundEconomies(segments(fight), kindOf).values()];
    expect(kowyn).toMatchObject({ owner: "Kowyn", action: 1, bonus: 1, reaction: 0, attacks: 1, reacted: ["Talon"] });
    expect(kowyn.used).toEqual({ action: ["Icicle Javelin º"], bonus: ["Nature's Gift"], reaction: [] });
    expect(kowyn.reactions).toEqual([{ actor: "Talon", name: "Shield" }]);
    expect(talon).toMatchObject({ action: 2, bonus: 0, reaction: 0, attacks: 2, reacted: [] });
  });

  it("ends with the turn, or the fight", () => {
    const segs = segments(["[COMBAT]", "R(Kowyn)", "@(Kowyn) Dash", "[/COMBAT]", "@(Kowyn) Rests"]);
    expect([...roundEconomies(segs, kindOf).values()][0].action).toBe(1);
  });

  it("counts a Multiattack as one action, its attacks its own — up to its count", () => {
    const multi = (_a: string, name?: string) =>
      name === "Multiattack" ? { count: 2, attacks: ["Parts-Filled Sling"] } : undefined;
    const sling = (to: string) => [
      `@(Tinkerer) @[[Kobold, Tinkerer|Tinkerer]].action("Parts-Filled Sling") → ${to}`,
      "d: Attack | d20+4=21 vs AC 16",
    ];
    const lines = (n: number) => [
      "[COMBAT]",
      "R(Tinkerer)",
      '@(Tinkerer) @[[Kobold, Tinkerer|Tinkerer]].action("Multiattack")',
      ...Array.from({ length: n }, (_, i) => sling(i % 2 ? "Talon" : "Jacqui")).flat(),
    ];
    const [two] = [...roundEconomies(segments(lines(2)), kindOf, multi).values()];
    expect([two.action, two.attacks, two.multiattack?.strikes.length]).toEqual([1, 2, 2]);
    // A third sling is one attack too many: an action of its own, flagged.
    const [three] = [...roundEconomies(segments(lines(3)), kindOf, multi).values()];
    expect([three.action, three.attacks]).toEqual([2, 3]);
  });

  it("draws a Multiattack's line and its attacks together inside the actor's unified turn card", () => {
    const multi = (_a: string, name?: string) => (name === "Multiattack" ? { count: 2, attacks: [] } : undefined);
    const segs = segments([
      "[COMBAT]",
      "R(Tinkerer)",
      '@(Tinkerer) @[[Kobold, Tinkerer|Tinkerer]].action("Multiattack")',
      '@(Tinkerer) @[[Kobold, Tinkerer|Tinkerer]].action("Sling") → Jacqui',
      "d: Attack | d20+4=21 vs AC 16",
      '@(Tinkerer) @[[Kobold, Tinkerer|Tinkerer]].action("Sling") → Talon',
      "d: Attack | d20+4=9 vs AC 16",
    ]);
    const items = withRoundEconomy(buildSidebarItems(segs), roundEconomies(segs, kindOf, multi));
    expect(items).toHaveLength(1);
    expect(items[0].kind).toBe("turn");
    expect(items[0].rows[0].content).toBe("Tinkerer's round");
    expect(items[0].rows[1].pills[0]).toEqual({ name: "Multiattack", value: "2 attacks", kind: "multiattack" });
    expect(items[0].rows.some((r) => r.content.includes('action("Multiattack")'))).toBe(false);
  });

  it("counts what rides with an attack when it's a bonus action of its own", () => {
    const rides: KindOf = (_a, name) => (name === "Wind Up" ? "bonus" : name === "Mystic Mark" ? undefined : "action");
    const segs = segments([
      "[COMBAT]",
      "R(Lilith)",
      '@(Lilith) @[[Lilith]].action("Glaive") → T. Kobold with @[[Lilith]].action("Wind Up")',
      "d: Attack | d20+5=21 vs AC 12",
      "R(Talon)",
      '@(Talon) @[[Talon Pallton|Talon]].action("Longbow") → Kobold with @[[Talon Pallton|Talon]].action("Mystic Mark")',
      "d: Attack | d20+6=15 vs AC 12",
    ]);
    const [lilith, talon] = [...roundEconomies(segs, rides).values()];
    expect([lilith.action, lilith.bonus]).toEqual([1, 1]);
    expect([talon.action, talon.bonus]).toEqual([1, 0]);
  });

  it("says what a creature has spent now — its round's action and bonus, its reaction since", () => {
    const segs = segments(fight.slice(0, 9));
    const economies = roundEconomies(segs, kindOf);
    expect(slotsUsed(segs, economies, "Kowyn")).toEqual({
      action: ["Icicle Javelin º"],
      bonus: ["Nature's Gift"],
      reaction: [],
    });
    // Talon reacted in Kowyn's round, before his own round came: it's spent.
    expect(slotsUsed(segs, economies, "Talon").reaction).toEqual(["Shield"]);
    const later = segments(fight);
    expect(slotsUsed(later, roundEconomies(later, kindOf), "Kowyn")).toEqual({ action: [], bonus: [], reaction: [] });
  });

  it("groups an Opportunity Attack with the attack it holds — someone else's, in this round", () => {
    const holds = (_a: string, name?: string) =>
      name === "Opportunity Attack" ? { count: 1, attacks: [] } : undefined;
    const reacts: KindOf = (_a, name) => (name === "Opportunity Attack" ? "reaction" : name ? "action" : undefined);
    const segs = segments([
      "[COMBAT]",
      "R(Kobold, Elite)",
      "@(Kobold, Elite) [Mv: L7>I7] Moves",
      '@(Lilith) @[[Lilith]].action("Opportunity Attack")',
      '@(Lilith) @[[Lilith]].action("Glaive") → Kobold, Elite',
      "d: Attack | d20+6=15 vs AC 14",
    ]);
    const economies = roundEconomies(segs, reacts, holds);
    const [elite] = [...economies.values()];
    expect([elite.action, elite.reacted, elite.reactions]).toEqual([
      0,
      ["Lilith"],
      [{ actor: "Lilith", name: "Opportunity Attack" }],
    ]);
    const items = withRoundEconomy(buildSidebarItems(segs), economies);
    expect(items).toHaveLength(1);
    const glaiveRow = items[0].rows.find((r) => r.content.includes("Glaive"));
    expect(items[0].rows.some((r) => r.content.includes("Opportunity Attack"))).toBe(false);
    expect([glaiveRow?.dividerBefore, glaiveRow?.pills[0]]).toEqual([
      true,
      { name: "Opportunity Attack", value: "1 attack", kind: "multiattack" },
    ]);
  });

  it("spends a reaction from the reactor's own latest round — it lasts until their next", () => {
    const reacts: KindOf = (_a, name) => (name === "Opportunity Attack" ? "reaction" : name ? "action" : undefined);
    const segs = segments([
      "[COMBAT]",
      "T1",
      "R(Lilith)",
      '@(Lilith) @[[Lilith]].action("Glaive") → Kobold, Elite',
      "T2",
      "R(Kobold, Elite)",
      "@(Kobold, Elite) [Mv: L7>I7] Moves",
      '@(Lilith) @[[Lilith]].action("Opportunity Attack")',
    ]);
    const economies = roundEconomies(segs, reacts);
    const [lilith, elite] = [...economies.values()];
    expect([lilith.reaction, lilith.used.reaction]).toEqual([1, ["Opportunity Attack (in Kobold, Elite's round)"]]);
    expect([elite.reaction, elite.reacted]).toEqual([0, ["Lilith"]]);
    expect(slotsUsed(segs, economies, "Lilith").reaction).toEqual(["Opportunity Attack (in Kobold, Elite's round)"]);
  });

  it("is written on the round line", () => {
    const segs = segments(fight);
    const items = withRoundEconomy(buildSidebarItems(segs), roundEconomies(segs, kindOf));
    const line = items.find((i) => i.kind === "turn");
    expect(line?.rows[0].economy?.bonus).toBe(1);
  });

  it("counts explicit .bonus() and .reaction() calls and unequipped .action() attacks", () => {
    const none: KindOf = () => undefined;
    const segs = segments([
      "[COMBAT]",
      "T1",
      "R(Lilith)",
      '@(Lilith) @[[Lilith]].action("Glaive") → Stenar A',
      "d: Attack | d20+6=16 vs 13 -> Success",
      '@(Lilith) @[[Lilith]].bonus("Trip") → Stenar A',
      "R(Stenar A)",
      '@(Stenar A) @[[Stenar|Stenar A]].action("Smash") → Lilith',
      "d: Attack | d20+4=24 vs 16 -> Success",
      '@(Lilith) @[[Lilith]].reaction("Disarming Parry ᴷ")',
    ]);
    const [lilith, stenar] = [...roundEconomies(segs, none).values()];
    expect(lilith).toMatchObject({ action: 1, bonus: 1, reaction: 1, attacks: 1 });
    expect(lilith.used).toEqual({
      action: ["Glaive"],
      bonus: ["Trip"],
      reaction: ["Disarming Parry ᴷ (in Stenar A's round)"],
    });
    expect(stenar).toMatchObject({ action: 1, bonus: 0, reaction: 0, attacks: 1, reacted: ["Lilith"] });
  });

  it("groups a Multiattack call from an ally NPC even without a loaded statblock", () => {
    const none: KindOf = () => undefined;
    const segs = segments([
      "[COMBAT]",
      "T1",
      "R(The huntsman)",
      '@(The huntsman) @[[Scout|The huntsman]].action("Multiattack") → Stenar B',
      '@(The huntsman) @[[Scout|The huntsman]].action("Shortsword") → Stenar B',
      "d: Attack | d20+4=16 vs 13 -> Success",
      '@(The huntsman) @[[Scout|The huntsman]].action("Shortsword") → Stenar B',
      "d: Attack | d20+4=23 vs 13 -> Success",
    ]);
    const economies = roundEconomies(segs, none);
    const [huntsman] = [...economies.values()];
    expect(huntsman).toMatchObject({ action: 1, attacks: 2 });
    expect(huntsman.multiattack?.strikes.length).toBe(2);
    const items = withRoundEconomy(buildSidebarItems(segs), economies);
    expect(items).toHaveLength(2); // Turn 1 + Huntsman's unified turn card
    expect(items[1].kind).toBe("turn");
    expect(items[1].rows[1].pills[0]).toEqual({ name: "Multiattack", value: "2 attacks", kind: "multiattack" });
  });

  it("strips wikilink markup from reacted actor labels", () => {
    const none: KindOf = () => undefined;
    const segs = segments([
      "[COMBAT]",
      "T1",
      "R(Stenar B)",
      "T2",
      "R(Kowyn)",
      '@([[Stenar|Stenar B]]) [Mv: I5] @[[Stenar|Stenar B]].reaction("Rock Step")',
    ]);
    const [stenarB, kowyn] = [...roundEconomies(segs, none).values()];
    expect(kowyn.reacted).toEqual(["Stenar B"]);
    expect(kowyn.reactions).toEqual([{ actor: "Stenar B", name: "Rock Step" }]);
    expect(stenarB.reaction).toBe(1);
  });

  it("joins a combatant's round into one inRound turn card, stops after [/COMBAT], and collapses consecutive Surprised turns", () => {
    const segs = segments([
      "[COMBAT]",
      "T1",
      "R(Jacqui Ilitul)",
      "@(Jacqui) Surprised",
      "R(Talon Pallton)",
      "@(Talon) Surprised",
      "R(Kowyn)",
      '@(Kowyn) @[[Kowyn]].action("Icicle Javelin") → Kobold',
      '@(Kowyn) @[[Kowyn]].action("Nature\'s Gift") → Jacqui',
      "[/COMBAT]",
      "@(Party) Short rest",
    ]);
    const items = withRoundEconomy(buildSidebarItems(segs), roundEconomies(segs, kindOf));
    const flags = items.map((i) => [i.kind, !!i.inRound, i.rows[0].content]);
    expect(flags).toEqual([
      ["round", false, "Turn 1"],
      ["turn", true, "Surprised — Jacqui, Talon (skip first turn)"],
      ["turn", true, "Kowyn's round"],
      ["action", false, "Short rest"],
    ]);
  });

  it("reconciles turn-end self -prone onto an earlier Stands up step in the same turn card", () => {
    const segs = segments([
      "[COMBAT]",
      "T3",
      "R(Kowyn)",
      "@(Kowyn) Stands up",
      '@(Kowyn) @[[Kowyn]].action("Magnetobolt º") → Stenar B',
      "d: Attack | 2d20kh1+6=[4,16]=22 vs 13 -> Success",
      "d: Force damage | 1d6=5",
      "d: Stenar B · STR save (Magnetobolt) | d20+2=10 vs 14 -> Failure",
      "=> Kowyn scrambled up and yanked it flat. [PC:Kowyn|-prone] [F:Stenar B|+prone]",
    ]);
    const items = withRoundEconomy(buildSidebarItems(segs), roundEconomies(segs, kindOf));
    const turnCard = items.find((i) => i.kind === "turn")!;
    const standRow = turnCard.rows.find((r) => r.content === "Stands up")!;
    const magRow = turnCard.rows.find((r) => r.content.includes("Magnetobolt"))!;
    expect(standRow.inflicts).toEqual([{ add: false, condition: "prone" }]);
    expect(magRow.inflicts).toBeUndefined();
  });
});
