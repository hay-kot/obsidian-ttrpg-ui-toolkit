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

const FUSED_OPERATOR_FIELD = /(?:^|[A-Za-z0-9_])(?:prefix|suffix|contains|like)$/i;
const LEADING_OPERATOR_WORD = /^(?:prefix|suffix|contains|like)(?:\b|[A-Z0-9_])/i;

/**
 * Explain why a `.filter(...)` expression is malformed, or return `null` when
 * {@link parseFilterExpr} accepts it.
 */
export function filterExprError(raw: string): string | null {
  const trimmed = typeof raw === "string" ? raw.trim() : String(raw ?? "").trim();
  if (!trimmed) return "Empty .filter() expression";
  if (/^([\w.]+)\s*===/.test(trimmed) || /^([\w.]+)\s*!==/.test(trimmed)) {
    return `Invalid operator in .filter(${trimmed}): use "==" or "!="`;
  }
  if (/^([\w.]+)\s*=(?!=)\s*(.*)$/.test(trimmed)) {
    return `Invalid operator in .filter(${trimmed}): use "==" instead of "="`;
  }
  if (/^([\w.]+)\s*(?:<=?|>=?)\s*(.+)$/.test(trimmed)) {
    return `Unsupported comparison operator in .filter(${trimmed})`;
  }
  if (/^(?:==|!=)\s*/.test(trimmed) || /(?:==|!=)\s*$/.test(trimmed)) {
    return `Incomplete comparison in .filter(${trimmed})`;
  }
  const likeKeyword = trimmed.match(/^([\w.]+)\s+like(?:\s+(.*))?$/i);
  if (likeKeyword) {
    const rhs = (likeKeyword[2] ?? "").trim();
    const slash = rhs.match(/^\/(.+)\/$/);
    if (!slash) {
      return `Invalid .filter(${trimmed}): "like" requires a /pattern/ regular expression`;
    }
    try {
      new RegExp(slash[1], "i");
      return null;
    } catch (err) {
      return `Invalid regex in .filter(${trimmed}): ${(err as Error)?.message ?? err}`;
    }
  }
  if (/^(?:prefix|suffix|contains|like)\b/i.test(trimmed) || /\s+(?:prefix|suffix|contains|like)$/i.test(trimmed)) {
    return `Incomplete operator in .filter(${trimmed})`;
  }
  if (parseFilterExpr(trimmed) === null) {
    return `Invalid .filter(${trimmed}): expected "field == value", "field != value", "field contains value", "value prefix field", "value suffix field", or "field like /pattern/"`;
  }
  return null;
}

export function parseFilterExpr(raw: string): FilterExpr | null {
  const trimmed = typeof raw === "string" ? raw.trim() : String(raw ?? "").trim();
  if (!trimmed) return null;

  // Reject `===`, `!==`, single `=`, `<`/`>`, and dangling `==` / `!=`.
  if (
    /^([\w.]+)\s*(?:===|!==|=(?!=)|<=?|>=?)/.test(trimmed) ||
    /^(?:==|!=)/.test(trimmed) ||
    /(?:==|!=)\s*$/.test(trimmed)
  ) {
    return null;
  }

  // field == value
  const eqMatch = trimmed.match(/^([\w.]+)\s*==\s*(.+)$/);
  if (eqMatch) return { type: "eq", field: eqMatch[1], value: unquote(eqMatch[2]) };

  // field != value
  const neqMatch = trimmed.match(/^([\w.]+)\s*!=\s*(.+)$/);
  if (neqMatch) return { type: "neq", field: neqMatch[1], value: unquote(neqMatch[2]) };

  // field like /pattern/ (must compile as a valid regex; bare `field like foo` is rejected)
  if (/^([\w.]+)\s+like(?:\s|$)/i.test(trimmed)) {
    const likeMatch = trimmed.match(/^([\w.]+)\s+like\s+\/(.+)\/$/);
    if (!likeMatch) return null;
    try {
      new RegExp(likeMatch[2], "i");
    } catch {
      return null;
    }
    return { type: "like", field: likeMatch[1], value: likeMatch[2] };
  }

  // value prefix field
  const prefixMatch = trimmed.match(/^(.+?)\s+prefix\s+([\w.]+)$/);
  if (prefixMatch) return { type: "prefix", field: prefixMatch[2], value: unquote(prefixMatch[1]) };

  // value suffix field
  const suffixMatch = trimmed.match(/^(.+?)\s+suffix\s+([\w.]+)$/);
  if (suffixMatch) return { type: "suffix", field: suffixMatch[2], value: unquote(suffixMatch[1]) };

  // field contains value
  const containsMatch = trimmed.match(/^([\w.]+)\s+contains\s+(.+)$/);
  if (containsMatch) return { type: "contains", field: containsMatch[1], value: unquote(containsMatch[2]) };

  // Reject dangling or fused operator keywords (e.g. `Bprefix name`, `B prefixname`, `sourcecontains X`).
  if (/^(?:prefix|suffix|contains|like)\b/i.test(trimmed) || /\s+(?:prefix|suffix|contains|like)$/i.test(trimmed)) {
    return null;
  }

  // Fallback: treat simple `field value` as `field == value` unless either side looks like a fused operator typo.
  const spaceMatch = trimmed.match(/^([\w.]+)\s+(.+)$/);
  if (spaceMatch) {
    const [, field, rhs] = spaceMatch;
    if (FUSED_OPERATOR_FIELD.test(field) || LEADING_OPERATOR_WORD.test(rhs.trim())) {
      return null;
    }
    if (/[=!<>]/.test(field) || /^(?:[=!<>]|like\b)/i.test(rhs.trim())) {
      return null;
    }
    return { type: "eq", field, value: unquote(rhs) };
  }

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
