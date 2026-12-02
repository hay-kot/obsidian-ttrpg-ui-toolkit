import { useState } from "react";
import { applySwapsToBody, fillDerivedResults, pendingTermSwaps } from "../../domains/session-log/die-edits";
import { editableTerms, formatDiceValue, parseFormulaLine, rollDiceFaces } from "../../domains/session-log/formula";
import { withJourneyRules } from "../../domains/session-log/group-travel";
import { dieEditKey, type SidebarItem } from "../../domains/session-log/prose-model";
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
export function usePreviewRolls(readLog: (text: string) => SidebarItem[]): PreviewRolls {
  const [rolls, setRolls] = useState<Record<string, string>>({});

  const editsFor = (items: SidebarItem[], all: Record<string, string> = rolls): Record<string, string> => {
    const out: Record<string, string> = {};
    for (const [source, pos] of rowPositions(items)) {
      for (const [key, value] of Object.entries(all)) {
        const [p, raw, slot] = key.split("\u0000");
        if (Number(p) === pos) out[dieEditKey(source, raw, Number(slot))] = value;
      }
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
    const tallied = withJourneyRules(rolled, judge);
    const items = tallied === rolled ? judged : readLog(tallied);
    return { text: fillDerivedResults(tallied, items), items };
  };

  /** Each die of the text, by the key a roll is kept under. */
  const diceOf = (text: string) => {
    const items = readLog(text);
    const positions = rowPositions(items);
    return items
      .flatMap((i) => i.rows)
      .flatMap((r) => {
        const pos = r.source ? positions.get(r.source) : undefined;
        if (pos == null) return [];
        const f = parseFormulaLine(r.content, { vars: r.vars, refs: r.refs })?.[0];
        return (f ? editableTerms(f) : []).flatMap((term) =>
          term.kind === "dice" ? [{ key: `${pos}\u0000${term.raw}\u00000`, term }] : []
        );
      });
  };

  const editFor = (items: SidebarItem[]): SidebarEditContext => {
    const positions = rowPositions(items);
    return {
      dieEdits: editsFor(items),
      onDieChange: (source, raw, slot, value) => {
        const pos = positions.get(source);
        if (pos == null) return;
        setRolls((r) => ({ ...r, [`${pos}\u0000${raw}\u0000${slot}`]: value }));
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
