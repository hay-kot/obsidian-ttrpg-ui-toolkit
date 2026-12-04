import { beforeEach, describe, expect, it, vi } from "vitest";
import { parseLonelog } from "../../domains/lonelog/parser";
import { editableTerms, parseFormulaLine } from "../../domains/session-log/formula";
import { groupIntoProse } from "../../domains/session-log/prose-grouper";
import {
  buildSidebarItems,
  withActorRefs,
  withCheckResults,
  type SidebarItem,
  type SidebarRow,
} from "../../domains/session-log/prose-model";
import { usePreviewRolls } from "./use-preview-rolls";

// One hook, one state: enough of React to call it as a component would, render after render.
const state: { value?: unknown } = {};
vi.mock("react", () => ({
  useState: (init: unknown) => {
    if (!("value" in state)) state.value = init;
    return [
      state.value,
      (next: unknown) => {
        state.value = typeof next === "function" ? (next as (v: unknown) => unknown)(state.value) : next;
      },
    ];
  },
}));

const MODS: Record<string, Record<string, number>> = { Talon: { Survival: 2 }, Lilith: { Athletics: 6 } };
const readLog = (t: string): SidebarItem[] =>
  withCheckResults(
    withActorRefs(buildSidebarItems(groupIntoProse(parseLonelog(t))), (actor, name) => MODS[actor]?.[name])
  );

const TEXT = [
  "@(Party) Travels to Wisdom's Path",
  "d(Talon): Outrider · Blaze the Trail | d20+[[Survival]]= vs DC 18 ->",
  "d(Lilith): Quartermaster · Share the Load | d20+[[Athletics]]= vs DC 18 ->",
  "=> {{outcome?}}",
].join("\n");

/** Types a face on the preview's die of the row whose line has `who`, as a click or typing would. */
function type(who: string, face: string): string {
  const shown = readLog(usePreviewRolls(readLog).withRolls(TEXT).text);
  const row = shown.flatMap((i) => i.rows).find((r) => r.source?.includes(`d(${who})`)) as SidebarRow;
  const die = editableTerms(parseFormulaLine(row.content, { vars: row.vars, refs: row.refs })![0])[0];
  usePreviewRolls(readLog).editFor(shown).onDieChange(row.source!, die.raw, 0, face);
  return usePreviewRolls(readLog).withRolls(TEXT).text;
}

const lineOf = (text: string, who: string) => text.split("\n").find((l) => l.startsWith(`d(${who})`));

describe("usePreviewRolls", () => {
  beforeEach(() => {
    delete state.value;
  });

  it("writes a die typed in the preview into its line and judges it", () => {
    const text = type("Talon", "17");
    expect(lineOf(text, "Talon")).toBe(
      "d(Talon): Outrider · Blaze the Trail | d20+[[Survival]]=19 vs DC 18 -> Success"
    );
    expect(lineOf(text, "Lilith")).toBe("d(Lilith): Quartermaster · Share the Load | d20+[[Athletics]]= vs DC 18 ->");
  });

  it("rerolls a die already rolled: the line and its result follow the new roll", () => {
    type("Talon", "17");
    type("Lilith", "18");
    // The preview's line now reads `d20+[[Survival]]=19`: a second roll of it must still reach the text.
    const text = type("Talon", "5");
    expect(lineOf(text, "Talon")).toBe("d(Talon): Outrider · Blaze the Trail | d20+[[Survival]]=7 vs DC 18 -> Failure");
    expect(lineOf(text, "Lilith")).toBe(
      "d(Lilith): Quartermaster · Share the Load | d20+[[Athletics]]=24 vs DC 18 -> Success"
    );
  });

  it("counts a rerolled die as rolled", () => {
    type("Talon", "17");
    type("Talon", "4");
    expect(usePreviewRolls(readLog).unrolled(TEXT)).toBe(1);
  });
});
