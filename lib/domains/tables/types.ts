/**
 * Declarative RPG table — type definitions.
 *
 * A `rpg table.<name>` fence parses into a `TableDef`. Tables live inside
 * compendium docs (Cleric.md, Fighter.md, …) and are addressable from other
 * `rpg` blocks via `<source>:<name>` (e.g. `Cleric:progression`), with the
 * bare `<name>` form resolving within the same source doc.
 *
 * The table is a grid of `TableCell`s with optional `colspan` carried from
 * the tx-style `||` convention. Header rows (every row above the `---`
 * separator) are preserved as authored so multi-row headers round-trip.
 */

import type { BlockReview } from "../review/block-review";
import type { PaginationConfig, PaginationControls } from "./pagination";

/** Vertical alignment of a row-spanning (merged) cell's content. */
export type VAlign = "top" | "middle" | "bottom";

/** One cell of a table row. `colspan` = 1 is the default and is omitted. */
export interface TableCell {
  value: string;
  colspan?: number;
  /** Nesting depth signalled by leading `> ` in the cell (1 per `>`). */
  indent?: number;
  /**
   * True when the cell is a `^` vertical-merge marker — it carries no content
   * of its own and joins the cell directly above it (same grid column),
   * extending that anchor's rowspan. Set during body-row parsing. A marker
   * always occupies exactly one column: any `||` colspan is stripped, so
   * `colspan` is never set alongside `mergeUp`.
   */
  mergeUp?: boolean;
  /**
   * Explicit vertical alignment requested by a merge glyph (`^^` → top,
   * `^v` → bottom, `^-` → middle). Absent for a bare `^`, which inherits the
   * span's default (centred). Only meaningful when `mergeUp` is true.
   */
  mergeAlign?: VAlign;
  /**
   * Recognized `@modifier` tokens stripped from the cell's leading text:
   * `compact` (smaller font), `highlight-col` / `highlight-row` /
   * `highlight-cross` (category-band the column / row / both through this
   * cell — a cross when both axes are flagged), `header` (style the cell
   * like a header `<th>` without changing its tag), `middle` / `middle-col` /
   * `middle-row` / `middle-cross` (vertically centre the cell / column / row /
   * both). Absent when none.
   */
  mods?: string[];
}

/** One row of the table body. */
export interface TableRow {
  cells: TableCell[];
}

/**
 * One segment of a footer cell. Footer cells mix literal markdown with
 * embedded `{{ roll … }}` / `{{ oracle … }}` expressions; each source segment
 * is raw text, a parsed roll expression, or a parsed oracle expression.
 *
 * For `roll`: targets are the column keys (normalised) the rolled row should
 * display; `by` is the weight-column key override (falls back to `keyColumn`,
 * then the first column). `each` rolls every target column on its own die (the
 * columns are independent), and `join` is what goes between the values.
 *
 * For `oracle` (Mythic Fate Chart style): `dice` is the die to roll (default
 * `d100`); `answers` are the ordered outcome labels for the periods the
 * selected odds cell's thresholds carve out (default the four Mythic labels).
 * The oracle reads the table's currently-selected data cell at roll time.
 */
export type FooterSegment =
  | { kind: "text"; text: string }
  | { kind: "roll"; targets: string[]; by?: string; each?: boolean; join?: string }
  | { kind: "oracle"; dice: string; answers: string[] }
  | { kind: "paginate"; size: number; controls: PaginationControls };

/**
 * One cell within a `|= … =|` footer row. Each cell is independently
 * clickable; clicking re-rolls every `kind: "roll"` segment in the cell as
 * one atomic action. Cells with no roll segments are rendered as plain text
 * and are not interactive.
 */
export interface FooterCell {
  segments: FooterSegment[];
}

/** A full footer row: one-or-more cells separated by `|`. */
export interface FooterRow {
  cells: FooterCell[];
}

/**
 * One row of the table's footer, in source order. The footer is a flat list:
 *   - `cells`   — a multi-column row (`| a | b |`, e.g. an axis row).
 *   - `expr`    — a full-width `|= … =|` row (roll / oracle / paginate).
 *   - `divider` — a `|---|` line: a group divider rendered as a thin rule.
 * Consecutive `expr` rows with no divider between them get the ◆ ornament.
 */
export type FooterRowItem =
  | { kind: "cells"; cells: TableCell[] }
  | { kind: "expr"; cells: FooterCell[] }
  | { kind: "divider" };

/**
 * A single `rpg table.<name>` block.
 *
 * `columns` holds normalised column keys (lowercased, spaces → underscores)
 * used for programmatic lookup; `columnLabels` keeps the original header text
 * for rendering. `keyColumn` (optional) names the column whose values
 * uniquely identify a row — lookups like `row=3` resolve by matching that
 * column. `headerRows` holds every header row above the `---` separator so
 * a multi-row header (via `||` colspan) round-trips to `<thead>`.
 *
 * `footerRows` holds the parsed `|= … =|` roll-footer rows (MVP: one per
 * authored footer row). They render as sibling `.el-p > p > .dice-roller`
 * elements after the `<table>`, matching the Ribbons theme's dice-roller
 * convention so rolled values pick up the theme styling automatically.
 */
export interface TableCallSpec {
  /** `@[[folder/]].filter(...).block(...)` call expression. */
  call: string;
  /** Cell format templates (excluding auto-numbered weight column when omitted). */
  cells: string[];
}

export interface TableDef {
  /** The block's review lines (`@review fix roll: …`), when it is parsed with them. */
  reviews?: BlockReview[];
  /** Dynamic `@call` row sources resolved against the vault at render/load time. */
  calls?: TableCallSpec[];
  /** Local name inside the source doc (e.g. `progression`). */
  name: string;
  /** Parent compendium-doc name, set during aggregation (e.g. `Cleric`). */
  source?: string;
  /** Normalised column keys (lowercased, spaces/dashes → underscores). */
  columns: string[];
  /** Original column labels, in order. */
  columnLabels: string[];
  /** Body rows (not header). */
  rows: TableRow[];
  /** Every header row as authored — allows multi-row headers. */
  headerRows: TableRow[];
  /**
   * The table's footer, in source order — multi-column cell rows (e.g. an
   * axis row), full-width `|= … =|` expression rows (roll / oracle /
   * paginate), and `|---|` group dividers. Rendered into a shared `<tfoot>`.
   * Empty when the table has no footer rows.
   */
  footer: FooterRowItem[];
  /** Which column keys a row by value. Omitted ⇒ row-index lookup only. */
  keyColumn?: string;
  /** Caption from the trailing `[CAPTION #css/...]` footer. */
  caption?: string;
  /** True when the caption footer carried the `@title` modifier — render the
   *  caption larger and header-styled (same font family as the body). */
  captionTitle?: boolean;
  /** Classes from the footer (strings after `#`, e.g. `css/tx/table`). */
  classes: string[];
  /** Pagination config — from a `{{ paginate … }}` footer expression (or the
   *  legacy `@paginate` directive). Drives body-row slicing; the controls
   *  render at the footer expression's position (legacy: appended at the end). */
  pagination?: PaginationConfig;
  /** When true, the table wrapper scrolls horizontally (`@wide` directive). */
  wide?: boolean;
  /**
   * `@reroll`: a roll that lands on no row (a number the table lacks) is rolled again, so every
   * roll reads a row. The PDF import writes it on a table whose numbers have gaps.
   */
  reroll?: boolean;
  /**
   * `@unique`: draws within a multi-row `gen:` spread happen without replacement — a second roll in
   * the same spread that lands on an already-drawn row advances to the next undrawn row.
   */
  unique?: boolean;
}
