import { describe, expect, it } from "vitest";
import { collectResourceDecls, resolveDialOps } from "../lonelog/dial-ops";
import { parseLonelog } from "../lonelog/parser";
import { fillDerivedResults } from "./die-edits";
import { tallyGroupTravel } from "./group-travel";
import { travel, withGroupTravel } from "./party-cards";
import { groupIntoProse } from "./prose-grouper";
import { buildSidebarItems, withActorRefs, withCheckResults } from "./prose-model";

// The play step's own path (`withRolls` in placeholder-popover.tsx): read the rolled lines, give each actor
// their modifiers, judge the checks, tally the Group Travel Check from the judged lines, then write it all.
const MODS: Record<string, Record<string, number>> = {
  Lilith: { Persuasion: 5 },
  Talon: { Survival: 3 },
  Kowyn: { Athletics: 4 },
  Jacqui: { Perception: 2 },
};
const read = (text: string) =>
  withCheckResults(
    withActorRefs(buildSidebarItems(groupIntoProse(parseLonelog(text))), (actor, name) => MODS[actor]?.[name])
  );
function play(text: string): string {
  const judged = read(text);
  const resultOf = (line: string) => judged.flatMap((i) => i.rows).find((r) => r.source === line)?.derivedResult;
  const tallied = withGroupTravel(text, resultOf);
  return fillDerivedResults(tallied, tallied === text ? judged : read(tallied));
}

describe("a Travel stage, played", () => {
  const stage = travel({
    destination: "Wisdom's Path",
    miles: 200,
    pace: "normal",
    dc: 14,
    length: "Medium",
    roles: [
      { role: "Leader", who: "Lilith", skill: "Persuasion" },
      { role: "Outrider", who: "Talon", skill: "Survival" },
      { role: "Quartermaster", who: "Kowyn", skill: "Athletics" },
      { role: "Sentry", who: "Jacqui", skill: "Perception" },
    ],
  });
  const rolled = (totals: number[]) => {
    let k = 0;
    return stage.replace(/\]\]= vs/g, () => `]]=${totals[k++]} vs`);
  };

  it("judges each check, then sets the encounters from how many passed", () => {
    // The number after `=` is the check's total: 6, 4 and 13 miss DC 14, 19 makes it. Half or more failed, so
    // a Medium journey's 2 encounters become 3.
    expect(
      play(rolled([6, 4, 19, 13]))
        .split("\n")
        .slice(1)
    ).toEqual([
      "d(Lilith): Leader | d20+[[Persuasion]]=6 vs DC 14 -> Failure",
      "d(Talon): Outrider | d20+[[Survival]]=4 vs DC 14 -> Failure",
      "d(Kowyn): Quartermaster | d20+[[Athletics]]=19 vs DC 14 -> Success",
      "d(Jacqui): Sentry | d20+[[Perception]]=13 vs DC 14 -> Failure",
      "=> {{outcome?}} [Time: +67h] [JD=14] [JE=3]",
      "(rule: Group Travel Check · Medium journey · 1 of 4 succeeded, half or more of the party failed: 2 +1 = 3 encounters)",
    ]);
  });

  it("takes one off when the whole party passes", () => {
    expect(
      play(rolled([15, 14, 16, 20]))
        .split("\n")
        .slice(-2)
    ).toEqual([
      "=> {{outcome?}} [Time: +67h] [JD=14] [JE=1]",
      "(rule: Group Travel Check · Medium journey · 4 of 4 succeeded, the whole party succeeded: 2 −1 = 1 encounter)",
    ]);
  });

  it("waits while a check is unrolled", () => {
    const partly = stage.replace("]]= vs", "]]=6 vs");
    expect(play(partly)).toContain("2 encounters before the checks");
  });
});

describe("a stage appended before its dice were rolled", () => {
  // Append pressed with the checks unrolled: the note keeps the count before the checks.
  const appended = travel({
    destination: "Wisdom's Path",
    pace: "normal",
    dc: 14,
    length: "Medium",
    roles: [
      { role: "Leader", who: "Lilith", skill: "Persuasion" },
      { role: "Outrider", who: "Talon", skill: "Survival" },
    ],
  }).replace("{{outcome?}}", "We set off at dawn.");

  it("stays as it was while a check is unrolled", () => {
    const one = appended.replace("[[Persuasion]]= vs", "[[Persuasion]]=17 vs");
    expect(tallyGroupTravel(one, (a, n) => MODS[a]?.[n])).toBe(one);
  });

  it("is worked out on the Log's Save once the dice are rolled there", () => {
    // 17 makes DC 14, 9 doesn't: half the party failed.
    const rolled = appended
      .replace("[[Persuasion]]= vs", "[[Persuasion]]=17 vs")
      .replace("[[Survival]]= vs", "[[Survival]]=9 vs");
    expect(
      tallyGroupTravel(rolled, (a, n) => MODS[a]?.[n])
        .split("\n")
        .slice(-2)
    ).toEqual([
      "=> We set off at dawn. [JD=14] [JE=3]",
      "(rule: Group Travel Check · Medium journey · 1 of 2 succeeded, half or more of the party failed: 2 +1 = 3 encounters)",
    ]);
  });

  it("leaves a log with no stage waiting untouched", () => {
    const log = "@(Talon) Sneaks\nd(Talon): Stealth | d20+[[Stealth]]=12 vs DC 10 ->";
    expect(tallyGroupTravel(log)).toBe(log);
  });
});

describe("the encounters left", () => {
  // As On the Road declares it in the vault.
  const decls = collectResourceDecls([
    { resources: [{ dial: { abbr: "JE", name: "Encounters left", min: 0, max: 6, default: 0 } }] },
  ]);
  const left = (log: string) => [...resolveDialOps(parseLonelog(log), decls).values()].flat().map((op) => op.current);

  it("is set by the stage and goes down one for each Journey card played, never below none", () => {
    const log = [
      "@(Party) Travels to Wisdom's Path — normal pace",
      "=> We set off. [JE=3]",
      "gen: Forests Journey",
      "=> A Chance Meeting [JE-1]",
      "gen: Forests Journey",
      "=> Natural Wonders [JE-1]",
      "gen: Forests Journey",
      "=> Monster Hunt [JE-1]",
      "gen: Forests Journey",
      "=> One more than the journey owed [JE-1]",
    ].join("\n");
    expect(left(log)).toEqual([3, 2, 1, 0, 0]);
  });
});
