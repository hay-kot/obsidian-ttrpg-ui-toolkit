/**
 * The Group Travel Check worked out on a whole log body: each stage's checks judged as the Log judges them
 * (their actors' modifiers, then `vs DC`), and every stage whose checks are all judged gets its note and its
 * encounters left (`withGroupTravel`). The play step does this as a stage is played; the Log does it on Save,
 * for a stage appended before its dice were rolled and rolled later in the Log.
 */

import { parseLonelog } from "../lonelog/parser";
import { withGroupTravel } from "./party-cards";
import { groupIntoProse } from "./prose-grouper";
import { buildSidebarItems, withActorRefs, withCheckResults } from "./prose-model";

export function tallyGroupTravel(
  body: string,
  resolveRef?: (actor: string, name: string) => number | undefined
): string {
  // Only a body with a stage still waiting is read.
  if (!/^\(rule: Group Travel Check · .* before the checks\)\s*$/m.test(body)) return body;
  const items = buildSidebarItems(groupIntoProse(parseLonelog(body)));
  const judged = withCheckResults(resolveRef ? withActorRefs(items, resolveRef) : items);
  const results = new Map<string, string>();
  for (const row of judged.flatMap((i) => i.rows)) {
    if (row.source && row.derivedResult && !results.has(row.source)) results.set(row.source, row.derivedResult);
  }
  return withGroupTravel(body, (line) => results.get(line));
}
