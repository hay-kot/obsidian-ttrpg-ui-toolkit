import { useState } from "react";
import { applySwapsToBody, fillDerivedResults, pendingTermSwaps } from "../../domains/session-log/die-edits";
import {
  editableTerms,
  formatDiceValue,
  parseFormulaLine,
  rollDiceFaces,
  termSlots,
  type EditableTerm,
} from "../../domains/session-log/formula";
import { withJourneyRules, type JourneyRuleOptions } from "../../domains/session-log/group-travel";
import { dieEditKey, type SidebarItem, type SidebarRow } from "../../domains/session-log/prose-model";
import type { SidebarEditContext } from "./sidebar-entry";

/** A row's place among the rows that carry a source line: a key that survives the line's text changing as
 *  fields fill (a roll made before the DC is typed stays put). */
export function rowPositions(items: SidebarItem[]): Map<string, number> {
  const out = new Map<string, number>();
  let i = 0;
  for (const row of items.flatMap((it) => it.rows)) {
    if (row.source && !out.has(row.source)) out.set(row.source, i);
    if (row.source) i++;
  }
  return out;
}

/** A row's editable terms (its dice, its DC), in the order the line writes them. */
const termsOf = (row: SidebarRow): EditableTerm[] => {
  const f = parseFormulaLine(row.content, { vars: row.vars, refs: row.refs })?.[0];
  return f ? editableTerms(f) : [];
};

/** Where a roll is kept: the row's place, the term's place in its line, the die's slot. Not the term's text,
 *  which a roll changes (`d20+[[Survival]]=` becomes `…=19`): kept by text, a second roll of the same die would
 *  show in the preview but never reach the line, its result left from the first. */
const rollKey = (pos: number, term: number, slot: number) => `${pos}\u0000${term}\u0000${slot}`;

export interface PreviewRolls {
  /** A text with the preview's rolls written in, its checks' results filled, and a journey's rules worked out;
   *  `more` adds rolls not kept yet (those `freshRolls` makes). */
  withRolls: (text: string, more?: Record<string, string>) => { text: string; items: SidebarItem[] };
  /** The edit context that makes the preview's dice clickable (or typed into). */
  editFor: (items: SidebarItem[]) => SidebarEditContext;
  /** Rolls every die of the text not rolled yet. */
  rollAll: (text: string) => void;
  /** The dice of the text still unrolled. */
  unrolled: (text: string) => number;
  /** A roll for each die of the text not rolled yet, kept nowhere: for `withRolls` to write them at once. */
  freshRolls: (text: string) => Record<string, string>;
}

/**
 * The dice of a card's preview, rolled (or typed) where they show: each kept by its row's position, so it stays
 * on its line as the line's text changes. `readLog` is how the Log reads a text (entries, modifiers, results).
 */
export function usePreviewRolls(
  readLog: (text: string) => SidebarItem[],
  /** What the Log does to the lines once saved (a generator line's result), done to the preview's too. */
  settle?: (text: string) => string,
  journeyOpts?: JourneyRuleOptions
): PreviewRolls {
  const [rolls, setRolls] = useState<Record<string, string>>({});

  /** Each source row of the items with its place. */
  const placed = (items: SidebarItem[]) => {
    const positions = rowPositions(items);
    const seen = new Set<string>();
    return items
      .flatMap((i) => i.rows)
      .flatMap((row) => {
        if (!row.source || seen.has(row.source)) return [];
        seen.add(row.source);
        const pos = positions.get(row.source);
        return pos == null ? [] : [{ row, pos, terms: termsOf(row) }];
      });
  };

  const editsFor = (items: SidebarItem[], all: Record<string, string> = rolls): Record<string, string> => {
    const out: Record<string, string> = {};
    for (const { row, pos, terms } of placed(items)) {
      terms.forEach((term, t) => {
        for (let slot = 0; slot < termSlots(term); slot++) {
          const value = all[rollKey(pos, t, slot)];
          if (value != null) out[dieEditKey(row.source!, term.raw, slot)] = value;
        }
      });
    }
    return out;
  };

  const withRolls = (text: string, more?: Record<string, string>) => {
    const base = readLog(text);
    const rolled = applySwapsToBody(text, pendingTermSwaps(base, editsFor(base, more ? { ...rolls, ...more } : rolls)));
    const judged = readLog(rolled);
    // A journey's rules, once its checks are judged (the Preparations' new DC, the Group Travel Check, an
    // Encounter's tier, the arrival): only notes, DCs and outcome tags change, so the rolls keep their places.
    const judge = (t: string) => {
      const items = t === rolled ? judged : readLog(t);
      return (line: string) => items.flatMap((i) => i.rows).find((r) => r.source === line)?.derivedResult ?? undefined;
    };
    const journeyed = withJourneyRules(rolled, judge, journeyOpts);
    const tallied = settle ? settle(journeyed) : journeyed;
    const items = tallied === rolled ? judged : readLog(tallied);
    return { text: fillDerivedResults(tallied, items), items };
  };

  /** Each die of the text, by the key a roll is kept under. */
  const diceOf = (text: string) =>
    placed(readLog(text)).flatMap(({ pos, terms }) =>
      terms.flatMap((term, t) => (term.kind === "dice" ? [{ key: rollKey(pos, t, 0), term }] : []))
    );

  const editFor = (items: SidebarItem[]): SidebarEditContext => {
    const rows = placed(items);
    return {
      dieEdits: editsFor(items),
      onDieChange: (source, raw, slot, value) => {
        const at = rows.find((r) => r.row.source === source);
        const t = at ? at.terms.findIndex((term) => term.raw === raw) : -1;
        if (!at || t < 0) return;
        setRolls((r) => ({ ...r, [rollKey(at.pos, t, slot)]: value }));
      },
      onResultChange: () => {},
    };
  };

  const freshRolls = (text: string): Record<string, string> =>
    Object.fromEntries(
      diceOf(text)
        .filter((d) => !(d.key in rolls))
        .map((d) => [d.key, formatDiceValue(d.term, rollDiceFaces(d.term))])
    );

  return {
    withRolls,
    editFor,
    rollAll: (text) => {
      const fresh = freshRolls(text);
      if (Object.keys(fresh).length > 0) setRolls((r) => ({ ...r, ...fresh }));
    },
    unrolled: (text) => diceOf(text).filter((d) => !(d.key in rolls)).length,
    freshRolls,
  };
}
