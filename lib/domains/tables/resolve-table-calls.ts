/**
 * Resolve dynamic `@call` directives on a `TableDef` into concrete `TableRow`s,
 * auto-numbering the leading die column (`|d*|`) and updating its face count
 * (`d*` → `d142`) so both `renderTableBlock` (with pagination & footer rolls)
 * and GM Screen / CLI generators (`tableDie`, `resolveTableRoll`) work
 * identically to static Markdown tables.
 */

import { formatLine } from "../lists/format-line";
import { resolveRecords, type ListSource } from "../lists/resolve-entries";
import { parseCall } from "../references/parse-call";
import { normalizeColumnKey } from "./parse-table-block";
import { parseWeightColumn } from "./roll";
import type { TableDef, TableRow } from "./types";

function plainSortText(cell: string): string {
  return cell
    .replace(/\[\[[^\]|\n]*\\?\|([^\]\n]*)\]\]/g, "$1")
    .replace(/\[\[([^\]\n]+)\]\]/g, "$1")
    .replace(/[*_~`]/g, "")
    .trim();
}

export async function resolveTableCalls(
  def: TableDef,
  sourcePath: string,
  source: ListSource,
  officialSources: string[] = []
): Promise<TableDef> {
  if (!def.calls || def.calls.length === 0) return def;

  const colCount = def.columns.length;
  const perSpec = await Promise.all(
    def.calls.map(async (spec) => {
      const parsed = parseCall(spec.call);
      if (!parsed) return [];
      const records = await resolveRecords(parsed, sourcePath, source, new Set(), officialSources);
      return records.map((rec) => {
        const values = spec.cells.map((tpl) => formatLine(tpl, rec.fields).trim());
        return {
          sortKey: plainSortText(values[0] ?? rec.name),
          values,
        };
      });
    })
  );

  const seen = new Set<string>();
  const dynamicItems: Array<{ sortKey: string; values: string[] }> = [];
  for (const item of perSpec.flat()) {
    const key = item.values.join("\u0000");
    if (seen.has(key)) continue;
    seen.add(key);
    dynamicItems.push(item);
  }
  dynamicItems.sort((a, b) => a.sortKey.localeCompare(b.sortKey, undefined, { numeric: true, sensitivity: "base" }));

  const autoNumber = colCount >= 2 && dynamicItems.every((it) => it.values.length === colCount - 1);
  let nextRoll = 1;
  if (autoNumber && def.rows.length > 0) {
    const existing = parseWeightColumn(def.rows, 0);
    nextRoll = existing ? existing.max + 1 : def.rows.length + 1;
  }

  const dynamicRows: TableRow[] = dynamicItems.map((it, idx) => ({
    cells: autoNumber
      ? [{ value: String(nextRoll + idx) }, ...it.values.map((v) => ({ value: v }))]
      : it.values.map((v) => ({ value: v })),
  }));

  const rows: TableRow[] = [...def.rows, ...dynamicRows];
  let columnLabels = def.columnLabels;
  let columns = def.columns;
  let headerRows = def.headerRows;
  let keyColumn = def.keyColumn;

  const totalMax = autoNumber ? nextRoll + dynamicRows.length - 1 : 0;
  const dieHeaderMatch = (def.columnLabels[0] ?? "").trim().match(/^(\d*d)$/i);
  if (dieHeaderMatch) {
    const dieLabel = `${dieHeaderMatch[1]}${Math.max(1, totalMax)}`;
    columnLabels = [dieLabel, ...def.columnLabels.slice(1)];
    columns = [normalizeColumnKey(dieLabel), ...def.columns.slice(1)];
    if (def.keyColumn === def.columns[0]) keyColumn = columns[0];
    if (def.headerRows.length > 0) {
      const lastIdx = def.headerRows.length - 1;
      headerRows = def.headerRows.map((hr, idx) =>
        idx === lastIdx && hr.cells.length > 0
          ? { ...hr, cells: [{ ...hr.cells[0], value: dieLabel }, ...hr.cells.slice(1)] }
          : hr
      );
    }
  }

  return {
    ...def,
    rows,
    columnLabels,
    columns,
    headerRows,
    keyColumn,
  };
}
