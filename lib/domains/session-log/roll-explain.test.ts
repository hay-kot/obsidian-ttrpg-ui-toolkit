import { describe, expect, it } from "vitest";
import { explainRoll } from "./roll-explain";

describe("explainRoll", () => {
  it("tells a single d20 from its total, and checks the outcome", () => {
    const e = explainRoll("d: Jacqui · Insight | d20+6=26 vs DC 12 -> Success")!;
    expect(e.label).toBe("Jacqui · Insight");
    expect(e.natural).toBe(20);
    expect(e.modifier).toBe(6);
    expect(e.versus).toMatchObject({ threshold: 12, expected: "Success", outcome: "Success" });
    expect(e.problems).toEqual([]);
  });

  it("reads listed faces, what was kept, and flags a total that does not add up", () => {
    const adv = explainRoll("d: Attack | 2d20kh1+6=[11,4]=17 vs AC 13 -> Hit")!;
    expect(adv.pools[0]).toMatchObject({ faces: [11, 4], kept: [11] });
    expect(adv.natural).toBe(11);
    expect(explainRoll("d: Attack | 2d20kh1+6=[11,4]=19 vs AC 13 -> Hit")!.problems).toEqual([
      "The faces come to 17, but the line says 19.",
    ]);
  });

  it("flags an outcome written against its numbers, and a face no die has", () => {
    expect(explainRoll("d: Stealth | d20+2=12 vs DC 14 -> Success")!.problems[0]).toMatch(/is a failure/);
    expect(explainRoll("d: Stealth | d20+2=25")!.problems[0]).toMatch(/would have shown 23/);
  });

  it("gives the d20's range when another die beside it is not shown", () => {
    expect(explainRoll("d: Lilith · History | d20+2+1d4=16 vs DC 13 -> Success")!.naturalRange).toEqual([10, 13]);
  });

  it("reads pools written after the line, and a multiplier", () => {
    const e = explainRoll("d: Damage | 2d6+1d4=11 (2d6: 4,4)")!;
    expect(e.pools[0].faces).toEqual([4, 4]);
    expect(e.pools[1].kept).toEqual([3]);
    expect(explainRoll("d: Copper | 2d10*100=[6,6]=1200")!.fromFaces).toBe(1200);
  });

  it("is null for what is not a d: roll", () => {
    expect(explainRoll("o: Fate Chart (Likely) d100=63 -> No")).toBeNull();
    expect(explainRoll("=> We went on.")).toBeNull();
  });
});
