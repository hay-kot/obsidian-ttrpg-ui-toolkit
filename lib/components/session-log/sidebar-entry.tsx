/**
 * Sidebar entry — the shared renderer for one mechanical lonelog entry.
 *
 * Renders a `SidebarItem` as the small icon | content | dateline table used in
 * the Log sidebar. Extracted so the same markup (and therefore the same dice
 * glyphs, formula contests, datelines, and icons) renders both in the live Log
 * sidebar and in a feature's read-only "Example" showcase.
 *
 * Pass an `edit` context to make dice / thresholds / scene lines editable (the
 * live sidebar). Omit it for a static, read-only render (the example) — dice
 * render as fixed glyphs and scene lines as plain text.
 */

import * as React from "react";
import { Lucide } from "lib/ui/primitives/Lucide";
import { ActorPill } from "./action-call";
import { CardSpreadRow } from "./card-spread-view";
import { combatantKey } from "lib/domains/session-log/initiative";
import { InlineMarkdown } from "./inline-markdown";
import { ChoiceOnlyView, ChoiceSelect, DieChip, FormulaView, WordPicker, type DieEditContext } from "./formula";
import {
  editableTerms,
  formatDiceValue,
  parseFormulaLine,
  rollDiceFaces,
  rollDie,
  termSlotInitial,
  termRolledValue,
  termSlots,
} from "lib/domains/session-log/formula";
import { buildResultPicker, splitResultChoice, splitResultPicker } from "lib/domains/session-log/choice";
import type { ConditionChange } from "lib/domains/session-log/conditions";
import type { RoundEconomy } from "lib/domains/session-log/round-economy";
import { ListSheetModal } from "./list-sheet-modal";
import { TableRollContext } from "./table-roll-context";
import { coalescePills, dieEditKey, resultEditKey } from "lib/domains/session-log/prose-model";
import type { SidebarItem, SidebarRow, RowIcon, SceneRowData, SidebarPill } from "lib/domains/session-log/prose-model";
import type { ChoiceAt } from "lib/domains/session-log/choice";

export interface SceneEditValue {
  number: string;
  name: string;
}

/** Write-back wiring that makes an entry's values editable (live sidebar only). */
export interface SidebarEditContext {
  dieEdits: Record<string, string>;
  /** `nth` is which occurrence of `source` the row is (`SidebarRow.sourceNth`). */
  onDieChange: (source: string, raw: string, slot: number, value: string, nth?: number) => void;
  onResultChange: (source: string, value: string, nth?: number) => void;
  /** Scene-line editing — optional. When omitted, scene rows render read-only
   *  (the feature example edits dice but not scenes). */
  sceneEdits?: Record<string, SceneEditValue>;
  onSceneChange?: (original: string, next: SceneEditValue) => void;
  /** Swap one token on a source line (`[Characters@]` → `[Characters@ Bertha]`)
   *  — powers the list picker and its dice. `nth` names WHICH occurrence of a
   *  repeated line to edit. Omitted in read-only renders. */
  onTokenChange?: (source: string, from: string, to: string, nth: number) => void;
}

/** True when a detail row carries a formula with at least one editable term. */
export function hasEditableValue(rows: SidebarRow[]): boolean {
  return rows.some((row) => {
    if (!(row.detail || row.rollable) || !row.source) return false;
    // Every formula on the line, so a party roll counts as editable as any other.
    return (parseFormulaLine(row.content) ?? []).some((f) => editableTerms(f).length > 0);
  });
}

function RowIconView({ icon }: { icon: RowIcon }) {
  if (!icon) return null;
  if ("glyph" in icon) return <span className="lonelog-row-glyph">{icon.glyph}</span>;
  const Comp = (Lucide as unknown as Record<string, React.ComponentType<{ size?: number; className?: string }>>)[
    icon.lucide
  ];
  return Comp ? <Comp size={15} className="lonelog-row-lucide" /> : null;
}

/** A foe's health as of this entry — `HP 19/26 · surprised`, or its end state — shown on hover. */
function FoeHealth({ foe }: { foe: { current?: number; max?: number; state?: string; conditions?: string[] } }) {
  const hp =
    foe.current != null
      ? `HP ${foe.current}${foe.max != null ? `/${foe.max}` : ""}`
      : foe.max != null
        ? `HP ${foe.max}`
        : "";
  const text = [hp, ...(foe.conditions ?? []), foe.state].filter(Boolean).join(" · ");
  if (!text) return null;
  const down = foe.state != null || foe.current === 0;
  return <span className={`lonelog-foe-health${down ? " is-down" : ""}`}>{text}</span>;
}

/**
 * An entry's tags as a typographic "dateline" run: each tag is a muted
 * small-caps key (tinted by category) followed by its emphasized value.
 */
function TagStrip({ tags, edit, inline }: { tags: SidebarPill[]; edit?: SidebarEditContext; inline?: boolean }) {
  const renderPill = (tag: SidebarPill, i: number) => {
    // A consult pill (`[Characters?]`) is PICKABLE: the reader can override
    // the rolled entry, which is written back into the token as `?= entry`.
    const pickable = tag.options && tag.options.length > 0 && tag.source && tag.token && edit?.onTokenChange;
    const isListBlock = !pickable && !!tag.items && tag.items.length > 0 && !tag.dice?.length;
    const nameNode = (
      <span className="lonelog-tag-name">
        {tag.sheet ? (
          // The list name opens the printed sheet — which rolls land
          // where, and how a repeated entry occupies several slots.
          <button
            type="button"
            className="lonelog-tag-key lonelog-tag-key--sheet"
            title={`Show the ${tag.name} sheet`}
            onClick={(e) => {
              e.stopPropagation();
              const app = (globalThis as unknown as { app?: unknown }).app;
              if (app) new ListSheetModal(app as never, tag.sheet!.decl, tag.sheet!.entries).open();
            }}
          >
            {tag.name}
          </button>
        ) : (
          <span className="lonelog-tag-key">{tag.name}</span>
        )}
      </span>
    );
    if (isListBlock) {
      return (
        <span key={i} className={`lonelog-tag kind-${tag.kind} is-list-block`}>
          <span className="lonelog-tag-head">
            {nameNode}
            {tag.listCount != null && <span className="lonelog-tag-count">{tag.listCount}</span>}
          </span>
          <span className="lonelog-tag-items">
            {tag.items!.map((entry, j) => (
              <span key={j} className="lonelog-tag-item">
                {tag.listOp && <span className="lonelog-tag-op">{tag.listOp}</span>}
                <span className="lonelog-tag-item-text">{entry}</span>
              </span>
            ))}
          </span>
        </span>
      );
    }
    const hasDrawDice = !!tag.dice && tag.dice.length > 0;
    const opSigil = tag.token && /@!/.test(tag.token) ? "@!" : "@";
    return (
      /* Three sections: NAME | DICE | VALUES. Each is present only when it
         has something to say, so an add pill is name + values while a draw
         is all three (with `→` pointing to the drawn entry). */
      <span key={i} className={`lonelog-tag kind-${tag.kind}`} title={tag.title}>
        {nameNode}
        {tag.listCount != null && <span className="lonelog-tag-count">{tag.listCount}</span>}

        {hasDrawDice && (
          <span className="lonelog-tag-dice">
            {tag.dice!.map((d, j) => {
              // Editing a roll rewrites the whole token, so every value is
              // sent together — the others keep what they had.
              const write = (raw: string) => {
                const next = tag.dice!.map((o, k) => (k === j ? (raw === "" ? undefined : Number(raw)) : o.value));
                // Positional: the log records WHAT was rolled, never which die.
                const spec = tag.dice!.map((_o, k) => `r${k + 1}=${next[k] ?? ""}`).join(" ");
                edit!.onTokenChange!(tag.source!, tag.token!, `[${tag.name}${opSigil} ${spec}]`, tag.sourceNth ?? 0);
              };
              const editable = tag.source && tag.token && edit?.onTokenChange;
              const shown = d.value != null ? String(d.value) : "";
              const role = d.label === "sec" ? "Section" : "Row";
              return (
                <DieChip
                  key={`d${j}`}
                  sides={d.sides}
                  sidesLabel={String(d.sides)}
                  label={d.label}
                  value={shown}
                  // Parenthesised, so appending "— click to reroll" does not read
                  // as a sentence with two dashes in it.
                  title={`${role} roll (d${d.sides})`}
                  edit={editable ? { onChange: write, max: d.sides } : undefined}
                  // The section and row dice reroll like any other: the draw is
                  // two rolls, so each is thrown on its own rather than as a pair.
                  onRoll={editable ? () => write(String(rollDie(d.sides))) : undefined}
                />
              );
            })}
          </span>
        )}

        {(tag.value || pickable) && (
          <span className="lonelog-tag-values">
            {hasDrawDice && (
              <span className="lonelog-formula-yields" aria-hidden="true">
                →
              </span>
            )}
            {pickable ? (
              // Same quiet inline control a follow-up choice uses: a label
              // that sizes to the selection, not a boxed <select>.
              <ChoiceSelect
                choice={{ options: tag.options!, selected: tag.value ?? "", raw: tag.token! }}
                label={tag.name}
                onPick={(picked) =>
                  edit!.onTokenChange!(tag.source!, tag.token!, `[${tag.name}${opSigil} ${picked}]`, tag.sourceNth ?? 0)
                }
              />
            ) : (
              tag.value && (
                <>
                  <span className="lonelog-tag-val">{tag.value}</span>
                  {tag.detail && <span className="lonelog-tag-detail">({tag.detail})</span>}
                </>
              )
            )}
          </span>
        )}
      </span>
    );
  };

  // Compact bulk carryover list blocks (>6 total list items in one strip, e.g. Log 2's
  // 5 threads + 15 characters) behind a neat summary disclosure so carryover never
  // creates a 774px wall of chips.
  const isBulkList = (t: SidebarPill) =>
    !(t.options && t.options.length > 0 && t.source && t.token && edit?.onTokenChange) &&
    !!t.items &&
    t.items.length > 0 &&
    !t.dice?.length;
  const bulkLists = tags.filter(isBulkList);
  const totalListItems = bulkLists.reduce((sum, t) => sum + (t.items?.length ?? 0), 0);
  if (!inline && totalListItems > 6) {
    const regular = tags.filter((t) => !isBulkList(t));
    const summaryParts = bulkLists.map((t) => `${t.listCount ?? t.items!.length} ${t.name.toLowerCase()}`);
    return (
      <span className="lonelog-tag-strip">
        {regular.map((t, i) => renderPill(t, i))}
        <details className="lonelog-carryover-lists" onClick={(e) => e.stopPropagation()}>
          <summary className="lonelog-carryover-summary">Carried over · {summaryParts.join(" · ")}</summary>
          <div className="lonelog-carryover-body">{bulkLists.map((t, i) => renderPill(t, regular.length + i))}</div>
        </details>
      </span>
    );
  }

  return <span className={`lonelog-tag-strip${inline ? " is-inline" : ""}`}>{tags.map(renderPill)}</span>;
}

function SceneEditor({
  scene,
  value,
  onChange,
}: {
  scene: SceneRowData;
  value: SceneEditValue;
  onChange: (original: string, next: SceneEditValue) => void;
}) {
  const stop = (e: React.SyntheticEvent) => e.stopPropagation();
  return (
    <span className="lonelog-scene-edit">
      {"Start Scene("}
      <input
        type="text"
        className="lonelog-scene-input lonelog-scene-num"
        aria-label="Scene number"
        value={value.number}
        size={Math.max(value.number.length, 1)}
        spellCheck={false}
        autoCapitalize="off"
        autoCorrect="off"
        onClick={stop}
        onKeyDown={stop}
        onChange={(e) => onChange(scene.original, { number: e.target.value, name: value.name })}
      />
      {"): “"}
      <input
        type="text"
        className="lonelog-scene-input lonelog-scene-name"
        aria-label="Scene name"
        value={value.name}
        size={Math.max(value.name.length, 1)}
        onClick={stop}
        onKeyDown={stop}
        onChange={(e) => onChange(scene.original, { number: value.number, name: e.target.value })}
      />
      {"”"}
    </span>
  );
}

/**
 * One button for the rolls of rows that share a line (a Start and its Ending): it rolls them all at
 * once, while each die still rolls on its own. Shown only where there is more than one die.
 */
function RollBoth({ rows, edit }: { rows: SidebarRow[]; edit: SidebarEditContext }) {
  const dice = rows.flatMap((r) => {
    if (!r.source) return [];
    const f = parseFormulaLine(r.content, { vars: r.vars, refs: r.refs })?.[0];
    return (f ? editableTerms(f) : []).flatMap((term) =>
      term.kind === "dice" ? [{ source: r.source!, nth: r.sourceNth ?? 0, term }] : []
    );
  });
  if (dice.length < 2) return null;
  return (
    <button
      type="button"
      className="lonelog-roll-both"
      title={`Roll ${dice.map((d) => d.term.spec).join(" and ")} together`}
      aria-label="Roll all the dice on this line"
      onClick={(e) => {
        e.stopPropagation();
        for (const d of dice)
          edit.onDieChange(d.source, d.term.raw, 0, formatDiceValue(d.term, rollDiceFaces(d.term)), d.nth);
      }}
    >
      <Lucide.Dices size={14} />
      <span>Roll</span>
    </button>
  );
}

/** A name made without a die: one name as text, or several as a picker for the reader to take one. */
function PickedName({
  text,
  sourcePath,
  onChange,
}: {
  text: string;
  sourcePath: string;
  onChange?: (value: string) => void;
}) {
  const words = splitResultPicker(text);
  if (!words.picker)
    return (
      <span className="lonelog-name-made">
        <InlineMarkdown source={text} sourcePath={sourcePath} />
      </span>
    );
  const picker = words.picker;
  return (
    <WordPicker
      picker={picker}
      {...(onChange
        ? {
            onPick: (selected: string) =>
              onChange(buildResultPicker(words.before, picker.options, selected, words.after)),
          }
        : {})}
    />
  );
}

function RowContent({
  row,
  sourcePath,
  edit,
  onChoice,
  attachedRule,
  attachedMeta,
}: {
  row: SidebarRow;
  sourcePath: string;
  edit?: SidebarEditContext;
  onChoice?: (selected: string, at?: ChoiceAt) => void;
  attachedRule?: boolean;
  attachedMeta?: boolean;
}) {
  const tableRoll = React.useContext(TableRollContext);
  // A pick says which line's dropdown it is, so its own generator is the one rewritten.
  const pick = onChoice
    ? (selected: string) => onChoice(selected, row.source ? { source: row.source, nth: row.sourceNth ?? 0 } : undefined)
    : undefined;
  if (row.scene) {
    // Read-only: render the scene line as plain text. Editable (live sidebar):
    // inline inputs, only when an onSceneChange handler is wired.
    if (!edit?.onSceneChange) return <InlineMarkdown source={row.content} sourcePath={sourcePath} />;
    const value = edit.sceneEdits?.[row.scene.original] ?? { number: row.scene.number, name: row.scene.name };
    return <SceneEditor scene={row.scene} value={value} onChange={edit.onSceneChange} />;
  }
  if (row.detail) {
    // A line can hold SEVERAL checks — a party roll, one per character. A single one
    // keeps the path it always had, so nothing about an ordinary row changes.
    const formulas = parseFormulaLine(row.content, { vars: row.vars, refs: row.refs });
    const formula = formulas?.length === 1 ? formulas[0] : null;
    const party = formulas && formulas.length > 1 ? formulas : null;
    const source = row.source;
    const nth = row.sourceNth ?? 0;
    // A dieless line whose content is just a `[a/b/c - ]` token is a GM-picks
    // step (`GMGenStep.choices`) — no formula, but it still renders a dropdown
    // rather than literal text. Tested on the TOKEN, not on the element (a JSX
    // element is always truthy, so it can't be used as a `??` fallback).
    const hasChoice = !formula && !party && splitResultChoice(row.content).choice != null;
    // An unrolled / forced outcome (`Alterations: Not rolled -> Interrupt Scene`)
    // carries no die, but still yields a story outcome — render it with the same
    // arrow + emphasized result as rolled formula lines.
    const yieldMatch =
      !formula && !party && !hasChoice && !row.pickOnly ? row.content.match(/^(.*?)\s*(?:->|→)\s*(.+)$/) : null;
    // A table roll with no result yet reads its row as soon as the die shows a
    // value, pending or saved, so the outcome appears before the Log is saved.
    // The die a row shows, pending or saved: what its first dice term reads.
    const dieValue = (src: string, content: string, nth: number): number | undefined => {
      if (!edit) return undefined;
      const f = parseFormulaLine(content, { vars: row.vars, refs: row.refs })?.[0];
      const term = f && editableTerms(f).find((t) => t.kind === "dice");
      if (!term) return undefined;
      const slots = Array.from(
        { length: termSlots(term) },
        (_, i) => edit.dieEdits[dieEditKey(src, term.raw, i, nth)] ?? termSlotInitial(term, i)
      );
      // A pool's slots hold its dice (`[4,5]`): the row is found by their sum.
      return termRolledValue(term, slots);
    };
    const REF = /@?\[\[[^\]\n]+\]\](?:#[\w./-]+)?/;
    // A name's second roll: the rows of its parts, what their dice show, and its own die.
    const previewPick = (r: SidebarRow): string | undefined => {
      if (!tableRoll || r.pick == null || !r.pickFrom?.length) return undefined;
      const refs = r.pickFrom.map((f) => f.source.match(REF)?.[0] ?? "");
      const rolls = r.pickFrom.map((f) => dieValue(f.source, f.content, f.nth ?? 0));
      if (!refs[0] || refs.some((x) => !x) || rolls.some((n) => n == null)) return undefined;
      const own = r.pickOnly || !r.source ? undefined : dieValue(r.source, r.content, r.sourceNth ?? 0);
      if (!r.pickOnly && own == null) return undefined;
      return tableRoll(refs[0], 0, { spec: r.pick, rolls: rolls as number[], refs, roll: own });
    };
    const pickPreview = (): string | undefined => previewPick(row);
    // A name row with no die: what it holds, else what the rows above make of it so far.
    const pickedText = row.pickOnly && !row.content ? (pickPreview() ?? "") : row.content;
    // A table roll with no result yet reads its row as soon as the die shows a
    // value, pending or saved, so the outcome appears before the Log is saved.
    const rollPreview = (): string | undefined => {
      if (!tableRoll || !edit || !source || !formula || formula.result == null || formula.result.trim() !== "")
        return undefined;
      if (row.pick != null) return pickPreview();
      // The ref is hidden from `content` on a word-pair row; `source` keeps the raw line.
      const ref = source.match(REF)?.[0];
      const n = ref ? dieValue(source, row.content, nth) : undefined;
      if (!ref || n == null) return undefined;
      return tableRoll(ref, n, row.pickedBy ? { spec: row.pickedBy.spec, part: row.pickedBy.part } : undefined);
    };
    // Dice/thresholds + result become inputs only when an edit context can
    // locate the source line; otherwise FormulaView renders static glyphs.
    const die: DieEditContext | undefined =
      edit && source
        ? {
            valueFor: (term, slot) =>
              edit.dieEdits[dieEditKey(source, term.raw, slot, nth)] ?? termSlotInitial(term, slot),
            onChange: (term, slot, value) => edit.onDieChange(source, term.raw, slot, value, nth),
            resultValue:
              formula?.result != null
                ? (edit.dieEdits[resultEditKey(source, nth)] ?? rollPreview() ?? formula.result)
                : undefined,
            onResultChange: (value) => edit.onResultChange(source, value, nth),
            // What a part of a name offers is worked out from its die, not typed over.
            ...(row.pickedBy ? { resultReadOnly: true } : {}),
            // A sum's stored total is expression text, not a term — swap it directly.
            onTokenSwap: edit.onTokenChange ? (from, to) => edit.onTokenChange!(source, from, to, nth) : undefined,
          }
        : undefined;
    return (
      <span className={`lonelog-row-detail${row.child ? " is-child" : ""}`}>
        <span className="lonelog-row-bullet" aria-hidden="true">
          {row.child ? "+" : "•"}
        </span>
        {row.label && <span className="lonelog-row-label">{row.label}</span>}
        {party ? (
          <span className="lonelog-party">
            {party.map((f, i) => (
              <FormulaView key={i} formula={f} edit={die} />
            ))}
          </span>
        ) : formula ? (
          <FormulaView formula={formula} edit={die} onChoice={pick} named={!!row.combatant} />
        ) : hasChoice ? (
          <ChoiceOnlyView
            text={row.content}
            label={row.label}
            onChoice={pick}
            onResultChange={source && edit ? (value) => edit.onResultChange(source, value, nth) : undefined}
          />
        ) : row.pickOnly ? (
          <PickedName
            text={edit && source ? (edit.dieEdits[resultEditKey(source, nth)] ?? pickedText) : pickedText}
            sourcePath={sourcePath}
            {...(edit && source ? { onChange: (value: string) => edit.onResultChange(source, value, nth) } : {})}
          />
        ) : yieldMatch ? (
          <span className="lonelog-detail-outcome">
            {yieldMatch[1].trim() && (
              <span className="lonelog-detail-reason">
                <InlineMarkdown source={yieldMatch[1].trim()} sourcePath={sourcePath} />
              </span>
            )}
            <span className="lonelog-formula-yields" aria-hidden="true">
              →
            </span>
            <span className="lonelog-formula-result">
              <InlineMarkdown source={yieldMatch[2].trim()} sourcePath={sourcePath} />
            </span>
          </span>
        ) : (
          (() => {
            const pureNote = row.content.match(/^\(note:\s*(.+)\)$/i);
            if (pureNote) {
              const body = pureNote[1].trim();
              if (body.length > 110) {
                const preview = body.split(/\s*·\s*/)[0].trim();
                const summary = preview.length > 68 ? `${preview.slice(0, 65).trimEnd()}…` : preview;
                return (
                  <details className="lonelog-rule-disclosure is-inline-note" onClick={(e) => e.stopPropagation()}>
                    <summary className="lonelog-rule-summary">{summary}</summary>
                    <div className="lonelog-rule-body">
                      <InlineMarkdown source={body} sourcePath={sourcePath} />
                    </div>
                  </details>
                );
              }
              return (
                <span className="lonelog-note-footnote">
                  <InlineMarkdown source={body} sourcePath={sourcePath} />
                </span>
              );
            }
            const trailingNote = row.content.match(/^(.+?)\s+\(note:\s*(.+)\)$/i);
            if (trailingNote) {
              return (
                <>
                  <InlineMarkdown source={trailingNote[1].trim()} sourcePath={sourcePath} />
                  <span className="lonelog-note-inline">
                    {" · "}
                    <InlineMarkdown source={trailingNote[2].trim()} sourcePath={sourcePath} />
                  </span>
                </>
              );
            }
            return <InlineMarkdown source={row.content} sourcePath={sourcePath} />;
          })()
        )}
        {row.foe && <FoeHealth foe={row.foe} />}
        {row.spawns && (
          <span className="lonelog-row-spawns" aria-label="generates the following steps">
            …
          </span>
        )}
      </span>
    );
  }
  // A top-level roll row (`d: 3d8!=19`) carries a formula too, so it renders as
  // dice rather than as text. Read-only unless it is ROLLABLE (an `o:` line, which
  // keeps its source): then its dice roll and take typed values like a working
  // line's, while its answer stays derived from the roll.
  const formulas = parseFormulaLine(row.content, { vars: row.vars, refs: row.refs });
  if (formulas) {
    const source = row.source;
    const nth = row.sourceNth ?? 0;
    const rollEdit: DieEditContext | undefined =
      row.rollable && edit && source
        ? {
            valueFor: (term, slot) =>
              edit.dieEdits[dieEditKey(source, term.raw, slot, nth)] ?? termSlotInitial(term, slot),
            onChange: (term, slot, value) => edit.onDieChange(source, term.raw, slot, value, nth),
          }
        : undefined;
    return (
      <>
        {row.label && <span className="lonelog-row-label">{row.label}</span>}
        {formulas.length > 1 ? (
          <span className="lonelog-party">
            {formulas.map((f, i) => (
              <FormulaView key={i} formula={f} edit={rollEdit} />
            ))}
          </span>
        ) : (
          <FormulaView formula={formulas[0]} edit={rollEdit} />
        )}
        {row.leaves && <TargetLeft leaves={row.leaves} extraLeaves={row.extraLeaves} sourcePath={sourcePath} />}
        {row.inflicts && <Inflicts changes={row.inflicts} />}
      </>
    );
  }
  if (row.effect) {
    const eff = row.effect;
    if (!eff.active) {
      return (
        <span className="lonelog-effect is-ended">
          <span className="lonelog-effect-name">{eff.name}</span> <span className="lonelog-effect-until">ended</span>
        </span>
      );
    }
    const showWho = eff.who && !/^party$/i.test(eff.who);
    return (
      <span className="lonelog-effect is-active">
        {showWho && <span className="lonelog-effect-who">{eff.who} · </span>}
        <span className="lonelog-effect-name">{eff.name}</span>
        {eff.detail && (
          <span className="lonelog-effect-detail">
            {" · "}
            <InlineMarkdown source={eff.detail} sourcePath={sourcePath} />
          </span>
        )}
        {eff.until && <span className="lonelog-effect-until"> ({eff.until})</span>}
      </span>
    );
  }
  if (row.verdict) {
    return (
      <span className={`lonelog-verdict is-${row.verdict}`}>
        <InlineMarkdown source={row.content} sourcePath={sourcePath} />
      </span>
    );
  }
  if (row.rule && attachedRule) {
    const split = row.content.match(/^([A-Z][A-Za-z0-9' -]{1,36}):\s+(.+)$/);
    const title = split?.[1]?.trim();
    const body = split ? split[2] : row.content;
    if (row.content.length > 110) {
      return (
        <details className="lonelog-rule-disclosure" onClick={(e) => e.stopPropagation()}>
          <summary className="lonelog-rule-summary">{title ? `Rule · ${title}` : "Rule note"}</summary>
          <div className="lonelog-rule-body">
            <InlineMarkdown source={body} sourcePath={sourcePath} />
          </div>
        </details>
      );
    }
    return (
      <span className="lonelog-rule-footnote">
        {title && <span className="lonelog-rule-title">{title}: </span>}
        <InlineMarkdown source={body} sourcePath={sourcePath} />
      </span>
    );
  }
  if (row.metaKind && attachedMeta) {
    const split = row.content.match(/^([A-Z][A-Za-z0-9' -]{1,36}):\s+(.+)$/);
    const title = split?.[1]?.trim();
    const body = split ? split[2] : row.content;
    if (row.content.length > 110) {
      return (
        <details className="lonelog-rule-disclosure is-note" onClick={(e) => e.stopPropagation()}>
          <summary className="lonelog-rule-summary">{title ? `Note · ${title}` : "Note"}</summary>
          <div className="lonelog-rule-body">
            <InlineMarkdown source={body} sourcePath={sourcePath} />
          </div>
        </details>
      );
    }
    return (
      <span className="lonelog-note-footnote">
        {title && <span className="lonelog-rule-title">{title}: </span>}
        <InlineMarkdown source={body} sourcePath={sourcePath} />
      </span>
    );
  }
  if ((row.rule || row.metaKind) && !attachedRule && !attachedMeta && row.content.length > 180) {
    const split = row.content.match(/^([A-Z][A-Za-z0-9' -]{1,42}):\s+(.+)$/);
    const lead = split ? split[1].trim() : `${row.content.slice(0, 72).trimEnd()}…`;
    const body = split ? split[2] : row.content;
    return (
      <details className="lonelog-rule-disclosure is-standalone" onClick={(e) => e.stopPropagation()}>
        <summary className="lonelog-rule-summary">
          {row.label && <span className="lonelog-row-label">{row.label}</span>}
          <span className="lonelog-rule-lead">{lead}</span>
        </summary>
        <div className="lonelog-rule-body">
          <InlineMarkdown source={body} sourcePath={sourcePath} />
        </div>
      </details>
    );
  }
  const shownActors = row.actorPill
    ? [row.actorPill.label, ...(row.actorPill.page ? [row.actorPill.page] : [])]
    : undefined;
  const isActionHeader =
    !row.detail &&
    !row.scene &&
    !row.rule &&
    (!!row.actorPill ||
      (!!row.icon && "glyph" in row.icon && row.icon.glyph === "@") ||
      /^@?\[\[[^\]]+\]\]\.\w+\(/.test(row.content));
  const qualifierMatch = isActionHeader ? row.content.match(/^(.*\S)\s+(\([^()]+\))\s*$/) : null;
  const mainContent = qualifierMatch ? qualifierMatch[1] : row.content;
  const qualifier = qualifierMatch ? qualifierMatch[2] : undefined;
  return (
    <>
      {row.actorPill && (
        <>
          <ActorPill label={row.actorPill.label} page={row.actorPill.page} sourcePath={sourcePath} />{" "}
        </>
      )}
      {row.label && <span className="lonelog-row-label">{row.label}</span>}
      {mainContent && <InlineMarkdown source={mainContent} sourcePath={sourcePath} alreadyShownActors={shownActors} />}
      {qualifier && (
        <>
          {" "}
          <span className="lonelog-action-qualifier">
            <InlineMarkdown source={qualifier} sourcePath={sourcePath} alreadyShownActors={shownActors} />
          </span>
        </>
      )}
      {row.inflicts && <Inflicts changes={row.inflicts} />}
      {row.economy && <RoundTally economy={row.economy} />}
    </>
  );
}

/**
 * A round's tally, on its line: the owner's action, bonus action and reaction
 * — each a slot, filled once used, flagged past one (a feature may allow it) —
 * the attacks made, and who else reacted in it.
 */
function RoundTally({ economy }: { economy: RoundEconomy }) {
  // Its hover says what spent it: `bonus: Wind Up (with Glaive)`.
  const slot = (label: string, n: number, used: string[], note?: string) => {
    const desc = n === 0 ? `No ${label} yet` : `${label}: ${used.join(", ")}${n > 1 ? " — more than one" : ""}`;
    return (
      <data
        value={n}
        className={`lonelog-economy-slot${n > 0 ? " is-used" : ""}${n > 1 ? " is-over" : ""}`}
        title={desc}
        aria-label={desc}
      >
        {label}
        {note && <span className="lonelog-economy-sub">· {note}</span>}
        {n > 1 && ` ×${n}`}
      </data>
    );
  };
  const attackLabel = `${economy.attacks} attack${economy.attacks > 1 ? "s" : ""}`;
  return (
    <span className="lonelog-economy" role="group" aria-label={`${economy.owner}'s round economy`}>
      {slot("action", economy.action, economy.used.action, economy.multiattack ? "multi" : undefined)}
      {slot("bonus", economy.bonus, economy.used.bonus)}
      {slot("reaction", economy.reaction, economy.used.reaction)}
      {economy.attacks > 0 && (
        <data value={economy.attacks} className="lonelog-economy-attacks" title={attackLabel} aria-label={attackLabel}>
          <span aria-hidden="true">⚔</span> {economy.attacks}
        </data>
      )}
      {economy.reacted.length > 0 && (
        <small
          className="lonelog-economy-reacted"
          title={economy.reactions.map((r) => `${r.actor}: ${r.name}`).join(", ")}
        >
          {economy.reacted.join(", ")} reacted
        </small>
      )}
    </span>
  );
}

/** The conditions an entry gave its target (`pinned`) or lifted, by what left them. */
function Inflicts({ changes }: { changes: Array<ConditionChange & { who?: string }> }) {
  return (
    <span className="lonelog-row-inflicts">
      {changes.map((c) => (
        <span
          key={`${c.who ?? ""}:${c.add ? "+" : "-"}${c.condition}`}
          className={`lonelog-row-inflict${c.add ? "" : " is-lifted"}`}
          title={`${c.who ? `${c.who}: ` : ""}${c.add ? "Leaves it" : "Frees it from being"} ${c.condition}${c.from ? ` (${c.from})` : ""}`}
        >
          {c.who ? `${c.who} · ` : ""}
          {c.add ? `+${c.condition}` : `−${c.condition}`}
        </span>
      ))}
    </span>
  );
}

/** What a damage row left its target(s) with: `→ Fat Kobold, A KO` (and `· Stenar B 15/21 HP` for AoE). */
function TargetLeft({
  leaves,
  extraLeaves,
  sourcePath,
}: {
  leaves: { target: string; left: string };
  extraLeaves?: Array<{ target: string; left: string }>;
  sourcePath: string;
}) {
  const all = [leaves, ...(extraLeaves ?? [])];
  return (
    <span className="lonelog-row-leaves">
      <span className="lonelog-row-leaves-arrow" aria-hidden="true">
        →
      </span>{" "}
      {all.map((entry, idx) => (
        <React.Fragment key={`${entry.target}:${idx}`}>
          {idx > 0 && <span className="lonelog-row-leaves-sep"> · </span>}
          <InlineMarkdown source={entry.target} sourcePath={sourcePath} className="lonelog-row-leaves-target" />{" "}
          <span className={`lonelog-row-leaves-left${entry.left === "KO" ? " is-ko" : ""}`}>{entry.left}</span>
        </React.Fragment>
      ))}
    </span>
  );
}

export interface SidebarEntryProps {
  item: SidebarItem;
  sourcePath: string;
  /** When present, dice / scene lines are editable (live sidebar). */
  edit?: SidebarEditContext;
  /** Highlight the entry as selected (live sidebar). */
  selected?: boolean;
  /** Anchor registration for scroll syncing (live sidebar). */
  anchorRef?: (el: HTMLElement | null) => void;
  /** Click/keyboard selection handler (live sidebar). Omit for a static entry. */
  onSelect?: (id: number) => void;
  /** Something inside the entry was touched (a die, a pick): it stays open while it is worked on. */
  onInteract?: (id: number) => void;
  /** Choice-token pick override (feature example: insert the generated line). */
  onChoice?: (selected: string, at?: ChoiceAt) => void;
}

/**
 * One mechanical entry as a small `icon | content | dateline` table. Shared by
 * the live Log sidebar and the read-only feature Example showcase.
 */
/** What a tap inside an entry is meant for when it is not the entry itself. */
const ENTRY_CONTROLS =
  ".lonelog-roll-chip, .lonelog-roll-full, .lonelog-row-detail.is-child, .lonelog-tarot-card, button, select, input, textarea, a, [role='button']";

export function SidebarEntry({
  item,
  sourcePath,
  edit,
  selected,
  anchorRef,
  onSelect,
  onInteract,
  onChoice,
}: SidebarEntryProps) {
  const joinedAfter = (ri: number) => {
    const out: SidebarRow[] = [];
    for (let j = ri + 1; item.rows[j]?.joined && item.rows[j].detail; j++) out.push(item.rows[j]);
    return out;
  };
  const isPillsOnly = (row: SidebarRow) =>
    !row.actorPill &&
    !row.scene &&
    !row.detail &&
    !row.content &&
    row.pills.length > 0 &&
    !row.economy &&
    !row.foe &&
    !row.effect &&
    !row.verdict;
  const isEmptyRow = (row: SidebarRow) =>
    !row.actorPill &&
    !row.scene &&
    !row.detail &&
    !row.content &&
    row.pills.length === 0 &&
    !row.economy &&
    !row.foe &&
    !row.effect &&
    !row.verdict;

  const isPurePillsCard = item.rows.every((r) => isPillsOnly(r) || isEmptyRow(r));
  const pureHeaderIcon = isPurePillsCard ? (item.rows.find(isPillsOnly)?.icon ?? null) : null;

  // Partition pills so consequence/loot/resource tags stay inline or at the bottom of
  // the card instead of hoisting above `?`/`@` headers or overriding the card's icon:
  //   - Pure pills-only cards render a single icon + TagStrip row.
  //   - Normal cards keep only leading absorbed setup pills + card-level framing pills
  //     (`MULTIATTACK`, `SHORT REST`, `CF` / scene `CHAOS FACTOR`) in `topPills` (with no
  //     `↳` icon override), keep step-level `MOVE`/`WARN` and `o:` Fate Chart pills inline
  //     on the exact step row that owns them, and collect trailing state/loot/list pills
  //     into `footerPills` at the bottom of the card.
  const firstContentIdx = item.rows.findIndex((r) => !isPillsOnly(r) && !isEmptyRow(r));
  const isStepInlinePill = (p: SidebarPill, row: SidebarRow): boolean => {
    if (row.icon && "lucide" in row.icon && row.icon.lucide === "Dices") return true;
    if (p.kind === "multiattack") return true;
    const isConsequence = !!row.icon && "lucide" in row.icon && row.icon.lucide === "CornerDownRight";
    if (!isConsequence && (p.kind === "move" || p.kind === "move-over" || p.kind === "warn")) return true;
    return false;
  };
  const isTopFramingPill = (p: SidebarPill, ri: number): boolean => {
    if (ri < firstContentIdx) return true;
    if (p.kind === "multiattack") return ri === firstContentIdx;
    if (ri === firstContentIdx && (item.kind === "oracle" || item.kind === "world-event")) {
      if (p.kind === "cf" || (p.kind === "dial" && !p.pcOp)) return true;
    }
    return false;
  };

  const topRaw: SidebarPill[] = [];
  const footerRaw: SidebarPill[] = [];
  const inlineByRow = new Map<number, SidebarPill[]>();

  if (!isPurePillsCard) {
    // Suppress footer/top `[PC:Name|HP±N]` pills when an inline `→ Name X/Y HP` badge
    // already renders on a damage/healing roll row in the same card.
    const leavesActors = new Set<string>();
    for (const r of item.rows) {
      if (r.leaves) leavesActors.add(combatantKey(r.leaves.target));
      for (const ex of r.extraLeaves ?? []) leavesActors.add(combatantKey(ex.target));
    }
    const isDuplicateHpPill = (p: SidebarPill): boolean =>
      !!p.hpActor && leavesActors.size > 0 && leavesActors.has(combatantKey(p.hpActor));

    const topDialKeys = new Set<string>();
    item.rows.forEach((row, ri) => {
      for (const p of row.pills) {
        if (isDuplicateHpPill(p)) continue;
        if (isTopFramingPill(p, ri) && p.dialKey && !p.pcOp) topDialKeys.add(p.dialKey.toUpperCase());
      }
    });
    item.rows.forEach((row, ri) => {
      for (const p of row.pills) {
        if (isDuplicateHpPill(p)) continue;
        const matchesTopDial = !!p.dialKey && !p.pcOp && topDialKeys.has(p.dialKey.toUpperCase());
        if (isTopFramingPill(p, ri) || matchesTopDial) {
          topRaw.push(p);
        } else if (isStepInlinePill(p, row)) {
          const list = inlineByRow.get(ri) ?? [];
          list.push(p);
          inlineByRow.set(ri, list);
        } else {
          footerRaw.push(p);
        }
      }
    });
  }

  const topPills = isPurePillsCard ? coalescePills(item.rows.flatMap((r) => r.pills)) : coalescePills(topRaw);
  const footerPills = isPurePillsCard ? [] : coalescePills(footerRaw);

  // Entries that nest inputs (scene editor or editable dice) can't be a button;
  // they stay mouse-clickable. Read-only entries are keyboard-activatable buttons.
  const editableEntry = !!edit && (item.rows.some((row) => row.scene) || hasEditableValue(item.rows));
  // A tap on a roll, a control or a generator's table line (where the dice are) is for that; only
  // the rest of the entry goes to it in the prose. A tap that just misses a die must not jump away.
  const select = (e: React.MouseEvent) => {
    const at = (e.target as HTMLElement | null)?.closest?.(ENTRY_CONTROLS);
    if (at && at !== e.currentTarget) return;
    onSelect?.(item.id);
  };
  const interaction = onSelect
    ? editableEntry
      ? {
          // Its inputs mean it can't be a button, but it can still be tabbed to and opened from the keyboard.
          role: "group" as const,
          tabIndex: 0,
          onClick: select,
          onKeyDown: (e: React.KeyboardEvent) => {
            if (e.target === e.currentTarget && (e.key === "Enter" || e.key === " ")) {
              e.preventDefault();
              onSelect(item.id);
            }
          },
        }
      : {
          role: "button" as const,
          tabIndex: 0,
          onClick: select,
          onKeyDown: (e: React.KeyboardEvent) => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              onSelect(item.id);
            }
          },
        }
    : {};

  const standaloneMetaKind = item.kind === "meta" ? item.rows[0]?.metaKind : undefined;

  return (
    <div
      ref={anchorRef}
      className={`lonelog-sidebar-item kind-${item.kind}${standaloneMetaKind ? ` meta-${standaloneMetaKind}` : ""}${item.inRound ? " in-round" : ""}${item.group ? ` in-multiattack is-${item.group}` : ""} ${selected ? "is-selected" : ""}`}
      {...interaction}
      // Captured, because the controls inside stop their clicks from reaching the entry.
      {...(onInteract ? { onClickCapture: () => onInteract(item.id), onFocusCapture: () => onInteract(item.id) } : {})}
    >
      <table className="lonelog-sidebar-table">
        <tbody>
          {topPills.length > 0 && (
            <tr>
              <td className="lonelog-row-icon">{pureHeaderIcon && <RowIconView icon={pureHeaderIcon} />}</td>
              <td className="lonelog-tag-strip-cell">
                <TagStrip tags={topPills} edit={edit} />
              </td>
            </tr>
          )}
          <CardSpreadRow item={item} sourcePath={sourcePath} edit={edit} />
          {item.rows.map((row, ri) => {
            if (isPillsOnly(row) || isEmptyRow(row) || (row.joined && item.rows[ri - 1]?.detail)) return null;
            if (row.detail) {
              return (
                <tr key={ri} className={row.dividerBefore ? "has-divider" : undefined}>
                  <td className="lonelog-row-detail-cell" colSpan={2}>
                    {joinedAfter(ri).length > 0 ? (
                      // Rows written `& label: …` ride on this one's line, each with its own die.
                      <div className="lonelog-row-joined">
                        {[row, ...joinedAfter(ri)].map((part, k) => (
                          <RowContent key={k} row={part} sourcePath={sourcePath} edit={edit} onChoice={onChoice} />
                        ))}
                        {edit && <RollBoth rows={[row, ...joinedAfter(ri)]} edit={edit} />}
                      </div>
                    ) : (
                      <RowContent row={row} sourcePath={sourcePath} edit={edit} onChoice={onChoice} />
                    )}
                  </td>
                </tr>
              );
            }
            const inlinePills = coalescePills(inlineByRow.get(ri) ?? []);
            const isOracleCall = !!row.icon && "lucide" in row.icon && row.icon.lucide === "Dices";
            const rowClasses = [
              row.rule ? "is-rule" : "",
              row.metaKind && item.kind !== "meta" ? "is-note" : "",
              row.verdict ? `is-verdict is-verdict-${row.verdict}` : "",
              row.effect ? `is-effect ${row.effect.active ? "is-effect-active" : "is-effect-ended"}` : "",
              row.dividerBefore ? "has-divider" : "",
            ]
              .filter(Boolean)
              .join(" ");
            return (
              <tr key={ri} className={rowClasses || undefined}>
                <td className="lonelog-row-icon">
                  <RowIconView icon={row.icon} />
                </td>
                <td className="lonelog-row-content">
                  {isOracleCall && inlinePills.length > 0 && (
                    <span className="lonelog-row-inline-pills is-before">
                      <TagStrip tags={inlinePills} edit={edit} inline />
                    </span>
                  )}
                  <RowContent
                    row={row}
                    sourcePath={sourcePath}
                    edit={edit}
                    onChoice={onChoice}
                    attachedRule={row.rule && item.kind !== "rule"}
                    attachedMeta={!!row.metaKind && item.kind !== "meta"}
                  />
                  {!isOracleCall && inlinePills.length > 0 && (
                    <span className="lonelog-row-inline-pills">
                      <TagStrip tags={inlinePills} edit={edit} inline />
                    </span>
                  )}
                </td>
              </tr>
            );
          })}
          {footerPills.length > 0 && (
            <tr className="lonelog-footer-pills-row">
              <td className="lonelog-row-icon" />
              <td className="lonelog-tag-strip-cell is-footer">
                <TagStrip tags={footerPills} edit={edit} />
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}
