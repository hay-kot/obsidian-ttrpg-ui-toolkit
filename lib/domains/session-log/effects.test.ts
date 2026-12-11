import { describe, expect, it } from "vitest";
import { effectWarnings, openEffects } from "./effects";

const log = [
  "(effect: Lilith · Maintenance Rituals · glaive crits on 19-20 · until the next combat)",
  "(effect: Jacqui · Bless · +1d4 to attacks and saves · concentration)",
  "(effect-end: Bless)",
].join("\n");

describe("openEffects", () => {
  it("keeps an effect open until it is ended", () => {
    const e = openEffects(log);
    expect(e.map((x) => x.name)).toEqual(["Maintenance Rituals"]);
    expect(e[0]).toMatchObject({ who: "Lilith", until: "until the next combat", critFrom: 19 });
  });
  it("closes an effect with its name", () => {
    expect(openEffects(`${log}\n(effect-end: maintenance rituals)`)).toEqual([]);
  });
  it("renews an effect with the same name and owner", () => {
    const again = `${log}\n(effect-end: Maintenance Rituals)\n${log.split("\n")[0]}`;
    expect(openEffects(again)).toHaveLength(1);
  });
});

describe("effectWarnings", () => {
  const eff = openEffects(log);
  it("flags a natural 19 on an attack", () => {
    const w = effectWarnings(eff, ["d: Attack | 1d20+6=25 vs 11 -> Success"]);
    expect(w).toHaveLength(1);
    expect(w[0]).toContain("CRITICAL HIT");
  });
  it("is quiet below the range and for other rolls", () => {
    expect(effectWarnings(eff, ["d: Attack | 1d20+6=24 vs 11 -> Success", "d: Save | 1d20+2=22"])).toEqual([]);
  });
});
