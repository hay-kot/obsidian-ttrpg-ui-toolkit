/**
 * Filter expression evaluator for `.filter(expr)` chain calls.
 *
 * Supported expressions (no quotes needed for values):
 *   field == value        — equality
 *   field != value        — not equal
 *   field like /pattern/  — regex match
 *   value prefix field    — field starts with value
 *   value suffix field    — field ends with value
 *   field contains value  — field (string/array) contains value
 */

export interface FilterExpr {
  type: "eq" | "neq" | "like" | "prefix" | "suffix" | "contains";
  field: string;
  value: string;
}

function unquote(val: string): string {
  const trimmed = val.trim();
  if (
    trimmed.length >= 2 &&
    ((trimmed.startsWith('"') && trimmed.endsWith('"')) || (trimmed.startsWith("'") && trimmed.endsWith("'")))
  ) {
    return trimmed.slice(1, -1);
  }
  return trimmed;
}

export function parseFilterExpr(raw: string): FilterExpr | null {
  const trimmed = typeof raw === "string" ? raw.trim() : String(raw ?? "").trim();
  if (!trimmed) return null;

  // field == value
  const eqMatch = trimmed.match(/^([\w.]+)\s*==\s*(.+)$/);
  if (eqMatch) return { type: "eq", field: eqMatch[1], value: unquote(eqMatch[2]) };

  // field != value
  const neqMatch = trimmed.match(/^([\w.]+)\s*!=\s*(.+)$/);
  if (neqMatch) return { type: "neq", field: neqMatch[1], value: unquote(neqMatch[2]) };

  // field like /pattern/
  const likeMatch = trimmed.match(/^([\w.]+)\s+like\s+\/(.+)\/$/);
  if (likeMatch) return { type: "like", field: likeMatch[1], value: likeMatch[2] };

  // value prefix field
  const prefixMatch = trimmed.match(/^(.+?)\s+prefix\s+([\w.]+)$/);
  if (prefixMatch) return { type: "prefix", field: prefixMatch[2], value: unquote(prefixMatch[1]) };

  // value suffix field
  const suffixMatch = trimmed.match(/^(.+?)\s+suffix\s+([\w.]+)$/);
  if (suffixMatch) return { type: "suffix", field: suffixMatch[2], value: unquote(suffixMatch[1]) };

  // field contains value
  const containsMatch = trimmed.match(/^([\w.]+)\s+contains\s+(.+)$/);
  if (containsMatch) return { type: "contains", field: containsMatch[1], value: unquote(containsMatch[2]) };

  // Fallback: treat as field == value with space separator
  const spaceMatch = trimmed.match(/^([\w.]+)\s+(.+)$/);
  if (spaceMatch) return { type: "eq", field: spaceMatch[1], value: unquote(spaceMatch[2]) };

  return null;
}

function resolvePath(obj: Record<string, unknown>, path: string): unknown {
  if (Object.prototype.hasOwnProperty.call(obj, path)) return obj[path];
  const rawParts = path.split(".");
  // Preserve leading-dot YAML keys such as `.SUBCLASS.parent_class` → `[".SUBCLASS", "parent_class"]`.
  const parts =
    rawParts[0] === "" && rawParts.length >= 2 ? [`${rawParts[0]}.${rawParts[1]}`, ...rawParts.slice(2)] : rawParts;
  let cur: unknown = obj;
  for (const key of parts) {
    if (cur == null || typeof cur !== "object") return undefined;
    cur = (cur as Record<string, unknown>)[key];
  }
  return cur;
}

function stringify(val: unknown): string {
  if (val == null) return "";
  if (Array.isArray(val)) return val.map(stringify).join(",");
  return String(val);
}

export function evaluateFilter(expr: FilterExpr, data: Record<string, unknown>): boolean {
  const raw = resolvePath(data, expr.field);
  const fieldStr = stringify(raw);

  switch (expr.type) {
    case "eq":
      if (Array.isArray(raw)) return raw.some((v) => stringify(v) === expr.value);
      return fieldStr === expr.value;
    case "neq":
      if (Array.isArray(raw)) return !raw.some((v) => stringify(v) === expr.value);
      return fieldStr !== expr.value;
    case "like":
      try {
        return new RegExp(expr.value, "i").test(fieldStr);
      } catch {
        return false;
      }
    case "prefix":
      return fieldStr.startsWith(expr.value);
    case "suffix":
      return fieldStr.endsWith(expr.value);
    case "contains":
      if (Array.isArray(raw)) return raw.some((v) => stringify(v) === expr.value);
      return fieldStr.includes(expr.value);
  }
}
