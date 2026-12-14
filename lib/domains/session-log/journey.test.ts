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

  it("writes each Preparation at DC 13 before the role checks, with no (rule:) line", () => {
    const lines = stage.split("\n");
    expect(lines[1]).toBe("d(Talon): Prepare · Chart Course | d20+[[INT]]= vs DC 13 ->");
    expect(lines[2]).toBe("d(Kowyn): Prepare · Pack Up | d20+[[Athletics]]= vs DC 13 ->");
    expect(lines.some((l) => l.startsWith("(rule:"))).toBe(false);
    expect(stage).toContain("[JD=18]");
  });

  it("moves the Journey Difficulty by their results, judges role checks against it, and stays idempotent", () => {
    // Chart Course 15 (success, −5) and Pack Up 9 (failure); the role checks 12 and 14.
    const settled = withJourneyRules(roll(stage, [15, 9, 12, 14]), byTotal);
    const out = settled.split("\n");
    expect(out.some((l) => l.startsWith("(rule:"))).toBe(false);
    expect(out.find((l) => l.startsWith("d(Talon): Prepare"))).toBe(
      "d(Talon): Prepare · Chart Course | d20+[[INT]]=15 vs DC 13 -> Success"
    );
    expect(out.find((l) => l.startsWith("d(Kowyn): Prepare"))).toBe(
      "d(Kowyn): Prepare · Pack Up | d20+[[Athletics]]=9 vs DC 13 -> Failure"
    );
    expect(out.find((l) => l.startsWith("d(Lilith)"))).toBe(
      "d(Lilith): Leader | d20+[[Persuasion]]=12 vs DC 13 -> Failure"
    );
    // 12 misses 13, 14 makes it: half failed, a Short journey's 1 encounter becomes 2.
    expect(out.find((l) => l.startsWith("=>"))).toBe("=> {{outcome?}} [Time: +23h] [JD=13] [JE=2]");
    // Running again does not subtract Chart Course −5 a second time.
    expect(withJourneyRules(settled, byTotal)).toBe(settled);
  });

  it("emits tracked (effect:) lines for Preparation perks that outlive the check", () => {
    const withPerk = travel({
      destination: "Wisdom's Path",
      miles: 70,
      pace: "normal",
      dc: 18,
      length: "Short",
      roles: [{ role: "Outrider", who: "Talon", skill: "Survival" }],
      preparations: [{ who: "Jacqui", name: "Research", check: "History" }],
    });
    const out = withJourneyRules(roll(withPerk, [16, 19]), byTotal);
    expect(out).toContain(
      "(effect: Party · Research · each may reroll a failed check once before the journey ends · until journey's end)"
    );
    expect(withJourneyRules(out, byTotal)).toBe(out);
  });

  it("never takes the Journey Difficulty below 10", () => {
    const low = stage.replace(/18/g, "12");
    const out = withPreparations(
      low.replace("[[INT]]= vs", "[[INT]]=15 vs").replace("[[Athletics]]= vs", "[[Athletics]]=16 vs"),
      byTotal(low)
    );
    expect(out).toContain("[JD=10]");
    expect(out).toContain("vs DC 10 ->");
  });

  it("keeps a role check waiting while a Preparation is unrolled", () => {
    const partly = stage.replace("[[INT]]= vs", "[[INT]]=15 vs");
    const out = withJourneyRules(partly, byTotal);
    expect(out).toContain("[JD=18]");
    expect(out).toContain("d(Talon): Prepare · Chart Course | d20+[[INT]]=15 vs DC 13 ->");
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

  it("works a lead check out without emitting a (rule:) line", () => {
    const meeting = encounterOf("A Chance Meeting")!;
    const text = roll(encounterLeadText({ type: meeting, who: "Lilith", check: "Insight", dc: 15 }), [16]);
    const out = withJourneyRules(text, byTotal);
    expect(out).toContain("d(Lilith): Leader check | d20+[[Insight]]=16 vs DC 15 -> Success");
    expect(out).not.toContain("(rule:");
    expect(leadEffect(encounterOf("A Place to Rest")!.lead!, "by5").dice).toBe("2d20kh1");
    expect(leadEffect(encounterOf("Deadly Fight")!.lead!, "failure").skip).toBe(true);
  });

  it("uses the role's result for another's when it lifts the tier, annotating the replaced roll", () => {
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
    // 2 of 4 succeed (half): Jacqui's success stands for Lilith's, so 3 of 4, more than half.
    const out = withJourneyRules(roll(text, [10, 9, 16, 18]), byTotal);
    expect(out).toContain("d(Lilith): Insight | d20+[[Insight]]=10 vs DC 15 -> Failure (Sentry stands in)");
    expect(out).not.toContain("(rule:");
  });

  it("tags each member for a tier's effects, emits carry-over (effect:) lines, and adds an encounter where the book does", () => {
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
    const out = withJourneyRules(roll(text, [3, 4]), byTotal);
    expect(out.split("\n").find((l) => l.startsWith("=>"))).toBe("=> {{outcome?}} [Lilith/Luck-1] [Talon/Luck-1]");
    expect(out).toContain("(effect: Party · Natural Wonders · disadvantage on next check or save · until used)");
    // Re-running does not duplicate tags or effects.
    expect(withJourneyRules(out, byTotal)).toBe(out);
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
    expect(out).toContain("d(Talon): CON save | 2d20kl1+[[CON]]=8 vs DC 15 -> Failure");
    expect(out).not.toContain("(rule:");
  });

  it("counts the tiers as the book does", () => {
    expect([tierOf(4, 4), tierOf(3, 4), tierOf(2, 4), tierOf(0, 4)]).toEqual(["all", "most", "few", "none"]);
  });
});

describe("Journey's End", () => {
  it("saves each member with the Quartermaster's modifier, writes Arrival tier on the roll, and emits Temp HP when levels are known", () => {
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
    expect(text).not.toContain("(rule:");
    const out = withJourneyRules(roll(text, [16, 11]).replace("2d12kh1=", "2d12kh1=7"), byTotal, {
      levels: { Lilith: 2, Talon: 2 },
    });
    expect(out).toContain("[JE=0] [Talon/Exhaustion+1] [PC:Lilith|Temp HP 2]");
    expect(out).toContain("d(Jacqui): Arrival | 2d12kh1=7 -> Imminent Danger");
    expect(out).not.toContain("(rule:");
  });

  it("ends a catastrophe at once with no (rule:) line", () => {
    const out = arriveText({ outcome: "catastrophe", members: ["Lilith"], dc: 15, quartermaster: 0 });
    expect(out).toContain("[Lilith/Exhaustion+1] [JE=0]");
    expect(out).not.toContain("(rule:");
  });
});

describe("reading a journey back from the log", () => {
  it("finds roles, difficulty, encounters left, encounter rolled, road rest, and lead check (cleared by group check)", () => {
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
    expect(s.restedOnTheRoad).toBe(false);
    expect(s.roles).toEqual({ Leader: "Lilith", Sentry: "Jacqui" });
    expect(s.difficulty).toBe(13);
    expect(s.encountersLeft).toBe(1);
    expect(s.encounter).toBe("Danger Afoot");
    const later = `${log}\n${encounterLeadText({ type: encounterOf("Deadly Fight")!, who: "Jacqui", check: "Perception", dc: 13 })}`;
    const afterLead = withJourneyRules(roll(later, [15]), byTotal);
    expect(journeyState(afterLead).lead).toEqual({
      type: "Deadly Fight",
      result: "success",
    });
    // Group check clears `lead` even once resolved with no `(rule:)` line.
    const afterGroup = `${afterLead}\n@(Party) Encounter · Deadly Fight: the group check\nd(Lilith): Stealth | d20+[[Stealth]]=14 vs DC 13 -> Success\n=> Ready.`;
    expect(journeyState(afterGroup).lead).toBeUndefined();
    // Short rest on the road is detected without a `(rule:)` line.
    const withRoadRest = `${log}\n@(Party) Short rest on the road\n=> Patched up. [Time: +1h] [JE+1]`;
    expect(journeyState(withRoadRest).restedOnTheRoad).toBe(true);
    expect(journeyState(withRoadRest).encountersLeft).toBe(2);
    expect(journeyState(`${log}\n@(Party) Arrives at the journey's end`).inProgress).toBe(false);
    expect(written("")("x")).toBeUndefined();
  });
});
