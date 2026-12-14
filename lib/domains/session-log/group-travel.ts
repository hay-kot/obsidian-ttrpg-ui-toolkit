/**
 * A journey's rules worked out on the lines the party's cards wrote, once their dice are judged: the
 * Preparations (which move the Journey Difficulty, so the role checks are judged again after them), the
 * Group Travel Check, an Encounter's lead and group checks, and the Journey's End. The play step does it as
 * a card is played; the Log does it on Save, for checks rolled later in the Log.
 */

import { parseLonelog } from "../lonelog/parser";
import { hasPendingJourney, withArrival, withEncounter, withPreparations } from "./journey";
import { withGroupTravel } from "./party-cards";
import { groupIntoProse } from "./prose-grouper";
import { buildSidebarItems, withActorRefs, withCheckResults } from "./prose-model";

/** How a text's check lines were judged: a line's result, by its (trimmed) text. */
export type Judge = (text: string) => (line: string) => string | undefined;

export interface JourneyRuleOptions {
  /** Each member's character level, used to emit `[PC:who|Temp HP <level>]` on arrival. */
  levels?: Record<string, number>;
}

/** Every journey rule the text is waiting on, worked out where its dice allow. */
export function withJourneyRules(text: string, judge: Judge, opts?: JourneyRuleOptions): string {
  const first = judge(text);
  const prepared = withPreparations(text, first);
  // The Preparations put the role checks to a new DC: judged again against it.
  const results = prepared === text ? first : judge(prepared);
  return withArrival(withEncounter(withGroupTravel(prepared, results), results), results, opts?.levels);
}

/** The Log's judge: each check's result as the Log works it out, its actors' modifiers known. */
export function logJudge(resolveRef?: (actor: string, name: string) => number | undefined): Judge {
  return (text) => {
    const items = buildSidebarItems(groupIntoProse(parseLonelog(text)));
    const judged = withCheckResults(resolveRef ? withActorRefs(items, resolveRef) : items);
    const results = new Map<string, string>();
    for (const row of judged.flatMap((i) => i.rows)) {
      if (row.source && row.derivedResult && !results.has(row.source)) results.set(row.source, row.derivedResult);
    }
    return (line) => results.get(line);
  };
}

/** A log body with every journey stage that was waiting worked out (the Log's Save). */
export function tallyGroupTravel(
  body: string,
  resolveRef?: (actor: string, name: string) => number | undefined,
  opts?: JourneyRuleOptions
): string {
  // Only a body with something still waiting is read.
  if (!hasPendingJourney(body)) return body;
  return withJourneyRules(body, logJudge(resolveRef), opts);
}
