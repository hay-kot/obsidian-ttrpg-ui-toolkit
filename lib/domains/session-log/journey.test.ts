import { describe, expect, it } from "vitest";
import { withJourneyRules, type Judge } from "./group-travel";
import {
  arriveText,
  bestCheck,
  encounterGroupText,
  encounterLeadText,
  encounterOf,
  journeyState,
  leadEffect,
  tierOf,
  withPreparations,
} from "./journey";
import { travel } from "./party-cards";

/** A judge that reads only what each line has written after its arrow (as these tests write them). */
const written: Judge = () => () => undefined;
/** A judge as the Log works: the total after `=` against the DC. */
const byTotal: Judge = () => (line) => {
  const total = line.match(/=\s*(\d+)\s+vs\b/)?.[1];
  const dc = line.match(/vs DC (\d+)/)?.[1];
  return total && dc ? (Number(total) >= Number(dc) ? "Success" : "Failure") : undefined;
};
/** The text with its rolls written in, in order (`]]=` and `]]+2=`). */
const roll = (text: string, totals: number[]) => {
  let k = 0;
  return text.replace(/\]\](\+\d+|-\d+)?= vs/g, (_m, plus) => `]]${plus ?? ""}=${totals[k++]} vs`);
};

describe("Preparations before setting out", () => {
  const stage = travel({
    destination: "Wisdom's Path",
    miles: 70,
    pace: "normal",
    dc: 18,
    length: "Short",
    roles: [
      { role: "Leader", who: "Lilith", skill: "Persuasion" },
      { role: "Outrider", who: "Talon", skill: "Survival" },
    ],
    preparations: [
      { who: "Talon", name: "Chart Course", check: "INT" },
      { who: "Kowyn", name: "Pack Up", check: "Athletics" },
    ],
  });

  it("writes each Preparation at DC 13 before the role checks, and waits for them", () => {
    const lines = stage.split("\n");
    expect(lines[1]).toBe("d(Talon): Prepare · Chart Course | d20+[[INT]]= vs DC 13 ->");
    expect(lines[2]).toBe("d(Kowyn): Prepare · Pack Up | d20+[[Athletics]]= vs DC 13 ->");
    expect(lines).toContain("(rule: Preparations · Journey Difficulty 18 before them)");
    expect(stage).toContain("[JD=18]");
  });

  it("moves the Journey Difficulty by their results, and judges the role checks against it", () => {
    // Chart Course 15 (success, −5) and Pack Up 9 (failure); the role checks 12 and 14.
    const out = withJourneyRules(roll(stage, [15, 9, 12, 14]), byTotal).split("\n");
    expect(out.find((l) => l.startsWith("(rule: Preparations"))).toBe(
      "(rule: Preparations · Chart Course −5, Kowyn failed Pack Up · Journey Difficulty 18 → 13)"
    );
    expect(out.find((l) => l.startsWith("d(Lilith)"))).toBe("d(Lilith): Leader | d20+[[Persuasion]]=12 vs DC 13 ->");
    expect(out.find((l) => l.startsWith("=>"))).toContain("[JD=13]");
    // 12 misses 13, 14 makes it: half failed, a Short journey's 1 encounter becomes 2.
    expect(out[out.length - 1]).toBe(
      "(rule: Group Travel Check · Short journey · 1 of 2 succeeded, half or more of the party failed: 1 +1 = 2 encounters)"
    );
  });

  it("never takes the Journey Difficulty below 10", () => {
    const low = stage.replace(/18/g, "12");
    const out = withPreparations(
      low.replace("[[INT]]= vs", "[[INT]]=15 vs").replace("[[Athletics]]= vs", "[[Athletics]]=16 vs"),
      byTotal(low)
    );
    expect(out).toContain("Chart Course −5, Pack Up −2 · Journey Difficulty 12 → 10 (no lower than 10)");
  });

  it("keeps a role check waiting while a Preparation is unrolled", () => {
    const partly = roll(stage, [15]).replace(/\]\]= vs/g, "]]= vs");
    expect(withJourneyRules(partly, byTotal)).toContain("before them");
  });
});

describe("roles held twice or shared", () => {
  it("rolls a member's second role with disadvantage, a shared role once with advantage", () => {
    const lines = travel({
      destination: "x",
      pace: "normal",
      dc: 15,
      length: "Short",
      roles: [
        { role: "Leader", who: "Lilith", skill: "Persuasion", also: "Bram" },
        { role: "Sentry", who: "Lilith", skill: "Perception" },
      ],
    }).split("\n");
    expect(lines[1]).toBe("d(Lilith): Leader, with Bram | 2d20kh1+[[Persuasion]]= vs DC 15 ->");
    expect(lines[2]).toBe("d(Lilith): Sentry (second role) | 2d20kl1+[[Perception]]= vs DC 15 ->");
  });
});

describe("Encounters", () => {
  it("knows the twelve types, and picks each member's best allowed check", () => {
    expect(encounterOf("danger afoot")?.group.replacer).toBe("Sentry");
    const mods: Record<string, number> = { Insight: 1, Perception: 4, Stealth: 2 };
    expect(bestCheck("Jacqui", ["Insight", "Perception", "Stealth"], (_a, n) => mods[n])).toBe("Perception");
  });

  it("works a lead check out: the DC ±2, advantage or disadvantage, an ambush", () => {
    const meeting = encounterOf("A Chance Meeting")!;
    const text = roll(encounterLeadText({ type: meeting, who: "Lilith", check: "Insight", dc: 15 }), [16]);
    expect(withJourneyRules(text, byTotal)).toContain(
      "(rule: Encounter · A Chance Meeting · lead · success: the group check's DC is 2 lower)"
    );
    expect(leadEffect(encounterOf("A Place to Rest")!.lead!, "by5").dice).toBe("2d20kh1");
    expect(leadEffect(encounterOf("Deadly Fight")!.lead!, "failure").skip).toBe(true);
  });

  it("uses the role's result for another's when it lifts the tier, and puts the effects on the outcome", () => {
    const afoot = encounterOf("Danger Afoot")!;
    const text = encounterGroupText({
      type: afoot,
      picks: [
        { who: "Lilith", check: "Insight" },
        { who: "Talon", check: "Perception" },
        { who: "Kowyn", check: "Stealth" },
        { who: "Jacqui", check: "Perception" },
      ],
      dc: 15,
      replacer: "Jacqui",
    });
    expect(text.split("\n")[0]).toBe(
      "@(Party) Encounter · Danger Afoot: the group check (the Sentry, Jacqui, may stand in)"
    );
    // 2 of 4 succeed (half): Jacqui's success stands for Talon's, so 3 of 4, more than half.
    const out = withJourneyRules(roll(text, [10, 9, 16, 18]), byTotal);
    expect(out).toContain(
      "(rule: Encounter · Danger Afoot · 3 of 4 succeeded · the Sentry's result stands for Lilith's · the threat is spotted: neither side is surprised"
    );
  });

  it("tags each member for a tier's effects, and adds an encounter where the book does", () => {
    const wonder = encounterOf("Natural Wonders")!;
    const text = encounterGroupText({
      type: wonder,
      picks: [
        { who: "Lilith", check: "WIS save" },
        { who: "Talon", check: "WIS save" },
      ],
      dc: 15,
    });
    expect(text).toContain("d(Lilith): WIS save | d20+[[WIS]]= vs DC 15 ->");
    const out = withJourneyRules(roll(text, [3, 4]), byTotal).split("\n");
    expect(out.find((l) => l.startsWith("=>"))).toBe("=> {{outcome?}} [Lilith/Luck-1] [Talon/Luck-1]");
    const meeting = encounterGroupText({
      type: encounterOf("A Chance Meeting")!,
      picks: [{ who: "Lilith", check: "Persuasion" }],
      dc: 15,
    });
    expect(withJourneyRules(roll(meeting, [2]), byTotal)).toContain("=> {{outcome?}} [JE+1]");
  });

  it("gives each member their own result in A Bump in the Road", () => {
    const bump = encounterGroupText({
      type: encounterOf("A Bump in the Road")!,
      picks: [
        { who: "Lilith", check: "CON save" },
        { who: "Talon", check: "CON save" },
      ],
      dc: 15,
      dice: "2d20kl1",
    });
    expect(bump).toContain("2d20kl1+[[CON]]");
    const out = withJourneyRules(roll(bump, [17, 8]), byTotal);
    expect(out).toContain("=> {{outcome?}} [Talon/Exhaustion+1]");
    expect(out).toContain("Talon gains a level of exhaustion");
  });

  it("counts the tiers as the book does", () => {
    expect([tierOf(4, 4), tierOf(3, 4), tierOf(2, 4), tierOf(0, 4)]).toEqual(["all", "most", "few", "none"]);
  });
});

describe("Journey's End", () => {
  it("saves each member with the Quartermaster's modifier, then names the Sentry's arrival", () => {
    const text = arriveText({
      outcome: "arrive",
      members: ["Lilith", "Talon"],
      dc: 15,
      quartermaster: 2,
      sentry: "Jacqui",
      sentryWis: 2,
    });
    expect(text).toContain("d(Lilith): CON save | d20+[[CON]]+2= vs DC 15 ->");
    expect(text).toContain("d(Jacqui): Arrival | 2d12kh1=");
    const out = withJourneyRules(roll(text, [16, 11]).replace("2d12kh1=", "2d12kh1=7"), byTotal);
    expect(out).toContain("[JE=0] [Talon/Exhaustion+1]");
    expect(out).toContain("Lilith gains temporary hit points equal to their level");
    expect(out).toContain("arrival 7: Imminent Danger");
  });

  it("ends a catastrophe at once", () => {
    expect(arriveText({ outcome: "catastrophe", members: ["Lilith"], dc: 15, quartermaster: 0 })).toContain(
      "[Lilith/Exhaustion+1] [JE=0]"
    );
  });
});

describe("reading a journey back from the log", () => {
  it("finds the roles, the difficulty, the encounters left and the last encounter rolled", () => {
    const log = [
      "@(Party) Travels to Wisdom's Path — 70 miles, normal pace",
      "d(Lilith): Leader | d20+[[Persuasion]]=12 vs DC 13 -> Failure",
      "d(Jacqui): Sentry (second role) | 2d20kl1+[[Perception]]=14 vs DC 13 -> Success",
      "=> We set off. [JD=13] [JE=2]",
      "gen: Forests Journey",
      "  Roll: [## Encounters/Which encounter?/A Chance Meeting/Danger Afoot - Danger Afoot]",
      "=> [JE-1]",
    ].join("\n");
    const s = journeyState(log);
    expect(s.inProgress).toBe(true);
    expect(s.roles).toEqual({ Leader: "Lilith", Sentry: "Jacqui" });
    expect(s.difficulty).toBe(13);
    expect(s.encountersLeft).toBe(1);
    expect(s.encounter).toBe("Danger Afoot");
    const later = `${log}\n${encounterLeadText({ type: encounterOf("Deadly Fight")!, who: "Jacqui", check: "Perception", dc: 13 })}`;
    expect(journeyState(withJourneyRules(roll(later, [15]), byTotal)).lead).toEqual({
      type: "Deadly Fight",
      result: "success",
    });
    expect(journeyState(`${log}\n@(Party) Arrives at the journey's end`).inProgress).toBe(false);
    expect(written("")("x")).toBeUndefined();
  });
});
