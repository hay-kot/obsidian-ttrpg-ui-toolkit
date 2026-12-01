import { describe, expect, it } from "vitest";
import { parseLonelog } from "../lonelog/parser";
import { fillDerivedResults } from "./die-edits";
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
      "=> {{outcome?}} [Time: +67h]",
      "(rule: Group Travel Check · Medium journey · 1 of 4 succeeded, half or more of the party failed: 2 +1 = 3 encounters)",
    ]);
  });

  it("takes one off when the whole party passes", () => {
    expect(
      play(rolled([15, 14, 16, 20]))
        .split("\n")
        .slice(-2)
    ).toEqual([
      "=> {{outcome?}} [Time: +67h]",
      "(rule: Group Travel Check · Medium journey · 4 of 4 succeeded, the whole party succeeded: 2 −1 = 1 encounter)",
    ]);
  });

  it("waits while a check is unrolled", () => {
    const partly = stage.replace("]]= vs", "]]=6 vs");
    expect(play(partly)).toContain("2 encounters before the checks");
  });
});
