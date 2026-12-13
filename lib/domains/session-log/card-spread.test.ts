import { describe, expect, it } from "vitest";
import { parseTableBlock } from "../tables/parse-table-block";
import { resolveGmBody } from "../gm/example";
import type { GMFeature } from "../features/types";
import { parseLonelog } from "../lonelog/parser";
import { resolveListOps, type ListDecl } from "../lonelog/list-ops";
import { groupIntoProse } from "./prose-grouper";
import { buildSidebarItems } from "./prose-model";
import { extractCardSpread, parseCardOutcome } from "./card-spread";

describe("@unique table directive & draw-without-replacement in resolveGmBody", () => {
  const deckTable = parseTableBlock(
    "draw-a-card",
    ["@unique", "|d4*|Card|", "|---|---|", "|1|Aberration|", "|2|Balance|", "|3|Comet|", "|4|Throne|"].join("\n")
  );

  const feature: GMFeature = {
    id: "card-reading-generator",
    name: "Card Reading Generator",
    generators: [
      {
        id: "card-reading-generator",
        name: "Card Reading Generator",
        steps: [{ work: "Spread", choices: ["Three-card spread"] }],
      },
    ],
    steps: [
      {
        choice: "Three-card spread",
        tables: ["@[[Deck]]#draw-a-card", "@[[Deck]]#draw-a-card", "@[[Deck]]#draw-a-card"],
        labels: ["Past", "Present", "Future"],
      },
    ],
  };

  const stepCtx = {
    tables: { "@[[Deck]]#draw-a-card": deckTable },
  };

  it("parses @unique on rpg table blocks", () => {
    expect(deckTable.unique).toBe(true);
  });

  it("steps duplicate rolls to the next undrawn card within a single gen: spread", () => {
    const body = [
      "gen: Card Reading Generator",
      "  Spread: [Three-card spread - Three-card spread]",
      "  + Past: @[[Deck]]#draw-a-card d4=2 -> ",
      "  + Present: @[[Deck]]#draw-a-card d4=2 -> ",
      "  + Future: @[[Deck]]#draw-a-card d4=2 -> ",
    ].join("\n");

    const out = resolveGmBody(body, [feature], stepCtx);
    expect(out).toBe(
      [
        "gen: Card Reading Generator",
        "  Spread: [Three-card spread - Three-card spread]",
        "  + Past: @[[Deck]]#draw-a-card d4=2 -> Balance",
        "  + Present: @[[Deck]]#draw-a-card d4=3 -> Comet",
        "  + Future: @[[Deck]]#draw-a-card d4=4 -> Throne",
      ].join("\n")
    );
  });

  it("resets drawn rows across separate gen: spreads in the same log", () => {
    const body = [
      "gen: Card Reading Generator",
      "  Spread: [Three-card spread - Three-card spread]",
      "  + Past: @[[Deck]]#draw-a-card d4=2 -> ",
      "? Next reading",
      "gen: Card Reading Generator",
      "  Spread: [Three-card spread - Three-card spread]",
      "  + Past: @[[Deck]]#draw-a-card d4=2 -> ",
    ].join("\n");

    const out = resolveGmBody(body, [feature], stepCtx);
    const matches = out.match(/d4=2 -> Balance/g) ?? [];
    expect(matches).toHaveLength(2);
  });
});

describe("Stateful deck/hand draw-and-discard ([Name@! …])", () => {
  const decls: Record<string, ListDecl> = {
    "Inspiration Hand": {
      name: "Inspiration Hand",
      default: "No cards left in the Inspiration Hand",
      entries: [],
      section: 10,
      max: 10,
    },
    "Encounter Deck": {
      name: "Encounter Deck",
      default: "Reshuffle the Encounter Deck",
      entries: ["Aberration", "Dragon", "Flames"],
      section: 10,
      max: 20,
    },
  };

  it("deals cards to Inspiration Hand, inspects them, and spends/discards with @!", () => {
    const log = [
      "=> Deal the party's hand. [Inspiration Hand+ Comet; Throne; Fates]",
      "? Check the hand. [Inspiration Hand?]",
      "=> Kowyn spends a card for inspiration. [Inspiration Hand@! Throne]",
      "? Remaining hand. [Inspiration Hand?]",
    ].join("\n");

    const parsed = parseLonelog(log);
    const resolved = resolveListOps(parsed, decls);

    // Line 0: added 3 cards
    expect(resolved.get(0)?.[0]?.count).toBe(3);
    expect(resolved.get(0)?.[0]?.entries).toEqual(["Comet", "Throne", "Fates"]);

    // Line 1: inspect shows all 3
    expect(resolved.get(1)?.[0]?.entry).toBe("Comet, Throne, Fates");
    expect(resolved.get(1)?.[0]?.count).toBe(3);

    // Line 2: spend & discard Throne -> count drops to 2
    expect(resolved.get(2)?.[0]?.entry).toBe("Throne");
    expect(resolved.get(2)?.[0]?.discard).toBe(true);
    expect(resolved.get(2)?.[0]?.count).toBe(2);

    // Line 3: inspect shows only Comet, Fates
    expect(resolved.get(3)?.[0]?.entry).toBe("Comet, Fates");
    expect(resolved.get(3)?.[0]?.count).toBe(2);
  });

  it("draws and discards from Encounter Deck by rolled slot ([Encounter Deck@! r1=3])", () => {
    const log = [
      "=> Draw random encounter (paired range 3-4 = slot 2). [Encounter Deck@! r1=3]",
      "? Remaining encounter cards. [Encounter Deck?]",
    ].join("\n");

    const parsed = parseLonelog(log);
    const resolved = resolveListOps(parsed, decls);

    expect(resolved.get(0)?.[0]?.entry).toBe("Dragon");
    expect(resolved.get(0)?.[0]?.count).toBe(2);
    expect(resolved.get(1)?.[0]?.entry).toBe("Aberration, Flames");
  });
});

describe("Visual Tarot Card Spread extraction & orientation", () => {
  it("parses Upright and Reversed chained outcomes with signifiers and meanings", () => {
    const rev = parseCardOutcome(
      "↳ Aberration: Position: Reversed · Signifier: Place · Meaning: Nature overgrowing corruption (d10 8)"
    );
    expect(rev).toEqual({
      cardName: "Aberration",
      slug: "aberration",
      position: "Reversed",
      signifier: "Place",
      meaning: "Nature overgrowing corruption",
      subRoll: "d10 8",
    });

    const up = parseCardOutcome("Position: Upright · Signifier: Treasure · Meaning: A meteor-forged blade", "Comet");
    expect(up.cardName).toBe("Comet");
    expect(up.position).toBe("Upright");
    expect(up.signifier).toBe("Treasure");
  });

  it("builds Five-Card Cross and Adventure Spread layouts and ignores non-card generators", () => {
    const crossBody = [
      "gen: Card Reading Generator",
      "  Spread: [Five-card spread - Five-card spread]",
      "  + The Quest: @[[Appendix D]]#draw-a-card d66=9 -> [[01#Comet|Comet]]",
      "  + That Which Is Hidden: @[[Appendix D]]#draw-a-card d66=1 -> [[01#Aberration|Aberration]]",
      "  + That Which Is Needed: @[[Appendix D]]#draw-a-card d66=30 -> [[03#Key|Key]]",
      "  + The Challenge: @[[Appendix D]]#draw-a-card d66=23 -> [[02#Flames|Flames]]",
      "  + The Outcome: @[[Appendix D]]#draw-a-card d66=61 -> [[06#Throne|Throne]]",
    ].join("\n");

    const items = buildSidebarItems(groupIntoProse(parseLonelog(crossBody)));
    const spread = extractCardSpread(items[0], {
      tableRoll: (_ref, roll) =>
        roll === 1 ? "↳ Aberration: Position: Reversed · Signifier: Trap · Meaning: Psychic ward (d10 7)" : undefined,
    });
    expect(spread?.layout).toBe("cross-5");
    expect(spread?.cards).toHaveLength(5);
    expect(spread?.cards[0]?.cardName).toBe("Comet");
    expect(spread?.cards[1]?.cardName).toBe("Aberration");
    expect(spread?.cards[1]?.position).toBe("Reversed");

    // Non-card table (`#fortune-tellers`) returns null so ordinary text generators are untouched
    const seerItems = buildSidebarItems(
      groupIntoProse(
        parseLonelog(
          [
            "gen: Card Reading Generator",
            "  Spread: [Fortune teller - Fortune teller]",
            "  + Fortune teller: @[[Appendix C]]#fortune-tellers d6=4 -> A cackling hag",
          ].join("\n")
        )
      )
    );
    expect(extractCardSpread(seerItems[0])).toBeNull();
  });

  it("renders communal Inspiration Hand deals as face-up cards", () => {
    const decls: Record<string, ListDecl> = {
      "Inspiration Hand": {
        name: "Inspiration Hand",
        default: "Empty",
        entries: [],
        section: 10,
        max: 10,
      },
    };
    const entries = parseLonelog("=> Deal three cards face up. [Inspiration Hand+ Comet; Throne; Fates]");
    const listOps = resolveListOps(entries, decls);
    const items = buildSidebarItems(groupIntoProse(entries), undefined, listOps);
    const spread = extractCardSpread(items[0]);
    expect(spread?.layout).toBe("three");
    expect(spread?.cards.map((c) => c.cardName)).toEqual(["Comet", "Throne", "Fates"]);
  });
});
