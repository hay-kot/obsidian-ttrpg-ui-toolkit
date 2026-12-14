import { describe, it, expect } from "vitest";
import {
  endSession,
  groupCheck,
  longRest,
  loot,
  lootPaths,
  luck,
  shop,
  shortRest,
  travel,
  travelPlan,
  weather,
  groupTravelOutcome,
  journeyDifficulty,
  JOURNEY_TERRAIN,
  JOURNEY_WEATHER,
  TERRAIN_DIFFICULTY,
  WEATHER_DIFFICULTY,
  lengthOfMiles,
  withGroupTravel,
  type JourneyLength,
  type PartyMember,
} from "./party-cards";

const kowyn: PartyMember = {
  name: "Kowyn",
  hp: { current: 1, max: 10 },
  con: 2,
  hitDice: [{ die: "d8", left: 1, max: 1 }],
  uses: [
    { name: "Nature's Gift", spent: 1, max: 2, recovery: "on long rest" },
    { name: "Wild Shape", spent: 1, max: 2, recovery: "on short rest" },
  ],
  slots: [{ circle: 1, spent: 2 }],
  exhaustion: 1,
};
const talon: PartyMember = {
  name: "Talon",
  hp: { current: 5, max: 10 },
  con: 0,
  hitDice: [{ die: "d10", left: 0, max: 1 }],
  uses: [],
  slots: [],
};

describe("shortRest", () => {
  it("rolls each hit die spent + CON, spends them, and brings back what recharges on a short rest", () => {
    expect(shortRest([{ member: kowyn, dice: { d8: 1 } }]).split("\n")).toEqual([
      "@(Party) Short rest",
      "@(Kowyn) Spends a hit die",
      "d: Healing | 1d8+2=",
      "=> {{outcome?}} [Kowyn/Hit Dice-1] [Kowyn/Wild Shape+1] [Time: +1h]",
    ]);
  });

  it("records a short rest on the road with [JE+1] and no (rule:) line", () => {
    expect(shortRest([{ member: kowyn, dice: {} }], 1, true).split("\n")).toEqual([
      "@(Party) Short rest on the road",
      "=> {{outcome?}} [Kowyn/Wild Shape+1] [Time: +1h] [JE+1]",
    ]);
  });
});

describe("longRest", () => {
  it("gives each back their HP, half their hit dice, long-rest uses and slots — and a level of exhaustion", () => {
    const { text, skipped } = longRest([kowyn, talon]);
    expect(text.split("\n")).toEqual([
      "@(Party) Long rest",
      "=> {{outcome?}} [PC:Kowyn|HP 10] [Kowyn/Nature's Gift+1] [Kowyn/Wild Shape+1] [Kowyn/1st-Circle Slot+2] [Kowyn/Exhaustion-1] [PC:Talon|HP 10] [Talon/Hit Dice+1] [Time: +8h]",
    ]);
    expect(skipped).toEqual([]);
  });

  it("gives nothing to whoever's at 0 HP, nor to anyone when it's interrupted", () => {
    expect(longRest([{ ...talon, hp: { current: 0, max: 10 } }]).skipped).toEqual([
      { name: "Talon", why: "at 0 HP — a long rest needs at least 1" },
    ]);
    expect(longRest([kowyn], { interrupted: true }).text).toContain("Interrupted — no benefit");
  });
});

describe("loot", () => {
  it("puts each thing in its own place — a found Pouch filled, then carried on — and splits the coins", () => {
    const rows = [
      { name: "Arrows", link: true, qty: 1 },
      { name: "Pouch", link: true, qty: 1 },
      { name: "Sling bullets", link: true, qty: 15 },
      { name: "Dagger", link: true, qty: 1 },
    ];
    const paths = lootPaths(rows, [
      { to: "dest", path: ["Talon"] },
      { to: "dest", path: ["Kowyn's Bag"] },
      { to: "found", row: 1 },
      undefined,
    ]);
    expect(paths).toEqual([["Talon"], ["Kowyn's Bag"], ["Kowyn's Bag", "[[Pouch]]"], undefined]);
    expect(
      loot({
        items: rows.map((r, i) => ({ ...r, ...(paths[i] ? { path: paths[i] } : {}) })),
        coins: { gp: 20 },
        split: ["Talon", "Kowyn"],
      }).split("\n")
    ).toEqual([
      "@(Party) Loots the fallen",
      "=> {{outcome?}} [Inv:Talon/[[Arrows]]+1] [Inv:Kowyn's Bag/[[Pouch]]+1] [Inv:Kowyn's Bag/[[Pouch]]/[[Sling bullets]]+15] [Talon/GP+10] [Kowyn/GP+10]",
    ]);
  });

  it("goes nowhere into a container left behind, or into itself", () => {
    const rows = [
      { name: "Pouch", qty: 1 },
      { name: "Gem", qty: 1 },
    ];
    expect(lootPaths(rows, [undefined, { to: "found", row: 0 }])).toEqual([undefined, undefined]);
    expect(
      lootPaths(rows, [
        { to: "found", row: 1 },
        { to: "found", row: 0 },
      ])
    ).toEqual([undefined, undefined]);
  });
});

describe("travel", () => {
  it("writes a stage: where, how far, its time, each role's check and [JD]/[JE] with no (rule:) line", () => {
    expect(
      travel({
        destination: "Wisdom's Path",
        miles: 12,
        terrain: "forest",
        pace: "normal",
        dc: 14,
        roles: [
          { role: "Outrider", who: "Talon", skill: "Survival" },
          { role: "Sentry", who: "Kowyn", skill: "Perception" },
        ],
        length: "Medium",
      }).split("\n")
    ).toEqual([
      "@(Party) Travels to Wisdom's Path — 12 miles, medium journey, forest, normal pace",
      "d(Talon): Outrider | d20+[[Survival]]= vs DC 14 ->",
      "d(Kowyn): Sentry | d20+[[Perception]]= vs DC 14 ->",
      "=> {{outcome?}} [Time: +4h] [JD=14] [JE=2]",
    ]);
  });

  it("says the hours and which roles are skipped for having no one in them", () => {
    const plan = travelPlan({
      destination: "Wisdom's Path",
      miles: 12,
      pace: "slow",
      dc: 14,
      roles: [
        { role: "Leader", who: "", skill: "Persuasion" },
        { role: "Outrider", who: "Talon", skill: "Survival" },
        { role: "Sentry", who: "", skill: "Perception" },
      ],
      length: "Short",
      timeFactor: 2,
    });
    // 12 miles at 18 a day (2.25 an hour) is about 5h; unpleasant weather doubles it.
    expect(plan.hours).toBe(11);
    expect(plan.skipped).toEqual(["Leader", "Sentry"]);
    expect(plan.text.split("\n")).toEqual([
      "@(Party) Travels to Wisdom's Path — 12 miles, slow pace",
      "d(Talon): Outrider | d20+[[Survival]]= vs DC 14 ->",
      "=> {{outcome?}} [Time: +11h] [JD=14] [JE=1]",
    ]);
  });

  it("has no time without miles", () => {
    const plan = travelPlan({
      destination: "the next stop",
      pace: "normal",
      dc: 14,
      roles: [{ role: "Sentry", who: "", skill: "Perception" }],
      length: "Long",
    });
    expect(plan.hours).toBeUndefined();
    expect(plan.skipped).toEqual(["Sentry"]);
    expect(plan.text.split("\n")[1]).toBe("=> {{outcome?}} [JD=14] [JE=3]");
  });
});

describe("the Group Travel Check (Uncharted Journeys)", () => {
  it("measures a journey by its miles", () => {
    expect([undefined, 12, 149, 150, 499, 500, 999, 1000].map(lengthOfMiles)).toEqual([
      "Short",
      "Short",
      "Short",
      "Medium",
      "Medium",
      "Long",
      "Long",
      "Very Long",
    ]);
  });

  it("follows the table: all succeed -1 (at least 1), more than half 0, half or more fail +1, all fail +2", () => {
    const n = (results: boolean[], length: JourneyLength) => groupTravelOutcome(results, length).encounters;
    expect(n([true, true, true, true], "Medium")).toBe(1);
    expect(n([true, true, true, true], "Short")).toBe(1);
    expect(n([true, true, true, false], "Medium")).toBe(2);
    expect(n([true, true, false, false], "Medium")).toBe(3);
    expect(n([true, false, false, false], "Medium")).toBe(3);
    expect(n([false, false, false, false], "Medium")).toBe(4);
    expect(n([false, false, false, false], "Very Long")).toBe(6);
    expect(groupTravelOutcome([true, true, false, false], "Medium").outcome).toBe("half or more of the party failed");
  });

  // The book's example: a Medium journey, Survival and Athletics pass, Perception and Persuasion fail.
  const stage = [
    "@(Party) Travels to the Sunrise Institute — medium journey, normal pace",
    "d(Aoifra): Outrider | d20+[[Survival]]= vs DC 15 -> Success",
    "d(Ziony): Quartermaster | d20+[[Athletics]]= vs DC 15 -> Success",
    "d(Max): Sentry | d20+[[Perception]]= vs DC 15 -> Failure",
    "d(Havard): Leader | d20+[[Persuasion]]=",
    "=> {{outcome?}} [JE=2]",
  ];

  it("waits until every check is rolled", () => {
    const text = stage.join("\n");
    expect(withGroupTravel(text)).toBe(text);
  });

  it("then updates [JE] from how the party did with no (rule:) line", () => {
    const rolled = [...stage];
    rolled[4] = "d(Havard): Leader | d20+[[Persuasion]]=9 vs DC 15 -> Failure";
    expect(withGroupTravel(rolled.join("\n")).split("\n").slice(5)).toEqual(["=> {{outcome?}} [JE=3]"]);
  });

  it("reads a result the Log judged, fills -> Success/Failure, and cleans up a legacy pending note", () => {
    const judged = [
      ...stage.map((l) => l.replace(/ -> (Success|Failure)$/, " ->")),
      "(rule: Group Travel Check · Medium journey, 2 encounters before the checks)",
    ];
    judged[4] = "d(Havard): Leader | d20+[[Persuasion]]=18 vs DC 15 ->";
    const results: Record<string, string> = {
      [judged[1]]: "Success",
      [judged[2]]: "Success",
      [judged[3]]: "Failure",
      [judged[4]]: "Success",
    };
    const out = withGroupTravel(judged.join("\n"), (l) => results[l]).split("\n");
    expect(out[4]).toBe("d(Havard): Leader | d20+[[Persuasion]]=18 vs DC 15 -> Success");
    expect(out.slice(5)).toEqual(["=> {{outcome?}} [JE=2]"]);
  });

  it("leaves other cards' text alone", () => {
    const text = "@(Talon) Sneaks\nd(Talon): Stealth | d20+[[Stealth]]=12 vs DC 10 -> Success\n=> Unseen.";
    expect(withGroupTravel(text)).toBe(text);
  });
});

describe("the small party cards", () => {
  it("sets the weather, rolls a group check, hands out Luck", () => {
    expect(weather({ season: "Autumn", temperature: "warm", wind: "calm", sky: "clear" })).toBe(
      "=> {{outcome?}} [Weather: Autumn · warm · calm · clear]"
    );
    expect(
      groupCheck({ what: "Sneak past the camp", skill: "Stealth", dc: 12, members: ["Talon", "Lilith"] }).split("\n")[2]
    ).toBe("d(Lilith): Stealth | d20+[[Stealth]]= vs DC 12 ->");
    expect(luck({ members: ["Talon", "Kowyn"], why: "Survived the ambush" })).toBe(
      "@(Party) Earns Luck\n=> Survived the ambush [Talon/Luck+1] [Kowyn/Luck+1]"
    );
  });

  it("trades — items in and out, coins the other way", () => {
    expect(
      shop({
        who: "Talon",
        at: "the market",
        rows: [
          { item: "Rope", link: true, qty: 1, price: 1 },
          { item: "Dagger", link: true, qty: 1, price: 1, sell: true },
          { item: "Torch", qty: 2, price: 0.01 },
        ],
      }).split("\n")[1]
    ).toBe("=> {{outcome?}} [Inv:Talon/[[Rope]]+1] [Inv:Talon/[[Dagger]]-1] [Inv:Talon/Torch+2] [Talon/CP-2]");
  });

  it("buys ammunition by the bundle, writing its pieces", () => {
    expect(
      shop({ who: "Talon", rows: [{ item: "Arrows", link: true, qty: 2, price: 1, bundle: 20 }] }).split("\n")[1]
    ).toBe("=> {{outcome?}} [Inv:Talon/[[Arrows]]+40] [Talon/GP-2]");
  });

  it("adds up mixed coins", () => {
    expect(shop({ who: "Talon", rows: [{ item: "Lantern", qty: 1, price: 5.25 }] }).split("\n")[1]).toBe(
      "=> {{outcome?}} [Inv:Talon/Lantern+1] [Talon/GP-5] [Talon/SP-2] [Talon/CP-5]"
    );
  });

  it("ends the session with its XP for each", () => {
    expect(endSession({ members: ["Talon", "Kowyn"], xp: 50, why: "Reached the hut" })).toBe(
      "@(Party) Ends the session\n=> Reached the hut [Talon/XP+50] [Kowyn/XP+50]"
    );
  });
});

describe("the Journey Difficulty (Uncharted Journeys)", () => {
  it("is 10 + the weather's value + the terrain's, as the book's example", () => {
    // Spring showers (2) on a road then forest and hills, averaged (3): DC 15.
    expect(journeyDifficulty(2, 3)).toBe(15);
    expect(journeyDifficulty(3, 5)).toBe(18);
  });

  it("has the book's ten rows for each", () => {
    expect(Object.keys(JOURNEY_WEATHER)).toHaveLength(10);
    expect(Object.keys(JOURNEY_TERRAIN)).toHaveLength(10);
    expect(JOURNEY_TERRAIN[8]).toMatch(/high mountains/i);
  });

  it("starts from the map's weather and ground", () => {
    // Rain and wind on the map is the book's occasional rain; a forest is dense forest.
    expect(WEATHER_DIFFICULTY.unpleasant).toBe(3);
    expect(TERRAIN_DIFFICULTY.forest).toBe(6);
    expect(TERRAIN_DIFFICULTY.mountain).toBe(8);
    expect(TERRAIN_DIFFICULTY.urban).toBe(1);
  });
});
