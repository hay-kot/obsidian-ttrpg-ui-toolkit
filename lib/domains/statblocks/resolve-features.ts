import { parse as parseYAML } from "yaml";
import { isFeatureActiveAtCr, normalizeFeatureEntry, parseCrNumeric, pbForCrNumeric } from "./monster-fields";
import { isStatFeatureRef, type ResolvedStatFeature, type StatFeatureEntry } from "./types";

interface FeatureDetailsBody {
  id?: string;
  name?: string;
  type?: string;
  /** Path into the calling statblock (e.g. `abilities.dex`) whose value
   *  selects the tier when the stat block's feature ref omits `tier`. */
  auto?: string;
  text?: string;
  tiers?: Record<string, Record<string, unknown>>;
}

function parseFeatureDetailsBlock(raw: string): FeatureDetailsBody | null {
  const sepIdx = raw.indexOf("\n---\n");
  const sepEnd = raw.indexOf("\n---");
  const effectiveSep = sepIdx >= 0 ? sepIdx : sepEnd >= 0 && sepEnd + 4 >= raw.length ? sepEnd : -1;

  let yamlText: string;
  let bodyText: string | undefined;
  if (effectiveSep >= 0) {
    yamlText = raw.slice(0, effectiveSep);
    bodyText =
      raw
        .slice(effectiveSep + 4)
        .replace(/^\n+/, "")
        .replace(/\n+$/, "") || undefined;
  } else {
    yamlText = raw;
  }

  try {
    const parsed = parseYAML(yamlText);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    const obj = parsed as Record<string, unknown>;
    const result: FeatureDetailsBody = {};
    if (typeof obj.id === "string") result.id = obj.id;
    if (typeof obj.name === "string") result.name = obj.name;
    if (typeof obj.type === "string") result.type = obj.type;
    if (typeof obj.auto === "string") result.auto = obj.auto;
    if (typeof obj.text === "string") result.text = obj.text;
    else if (bodyText) result.text = bodyText;
    if (obj.tiers && typeof obj.tiers === "object" && !Array.isArray(obj.tiers)) {
      result.tiers = obj.tiers as Record<string, Record<string, unknown>>;
    }
    return result;
  } catch {
    return null;
  }
}

function extractFirstFeatureDetails(contents: string): FeatureDetailsBody | null {
  const re = /```+\s*rpg\s+feature\.details\s*\n([\s\S]*?)```+/;
  const m = contents.match(re);
  if (!m) return null;
  return parseFeatureDetailsBlock(m[1]);
}

/** A note's feature blocks by name and by id, read once per note text (a features note holds hundreds). */
const FEATURES_BY_TEXT = new Map<string, Map<string, FeatureDetailsBody>>();
const FEATURES_BY_TEXT_MAX = 200;

function extractFeatureByName(contents: string, blockName: string): FeatureDetailsBody | null {
  let byName = FEATURES_BY_TEXT.get(contents);
  if (!byName) {
    byName = new Map();
    const fallbackByName = new Map<string, FeatureDetailsBody>();
    const re = /```+\s*rpg\s+feature\.details\s*\n([\s\S]*?)```+/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(contents)) !== null) {
      const feature = parseFeatureDetailsBlock(m[1]);
      if (!feature) continue;
      if (feature.id && !byName.has(feature.id)) byName.set(feature.id, feature);
      // Prefer an unprefixed block (no `id`, or `id === name`) for bare `#Name` lookups
      // so an earlier creature-scoped `id: "Other: Name"` block does not shadow it.
      if (feature.name && (!feature.id || feature.id === feature.name) && !byName.has(feature.name)) {
        byName.set(feature.name, feature);
      }
      if (feature.name && !fallbackByName.has(feature.name)) {
        fallbackByName.set(feature.name, feature);
      }
    }
    for (const [k, v] of fallbackByName) {
      if (!byName.has(k)) byName.set(k, v);
    }
    if (FEATURES_BY_TEXT.size >= FEATURES_BY_TEXT_MAX) FEATURES_BY_TEXT.clear();
    FEATURES_BY_TEXT.set(contents, byName);
  }
  return byName.get(blockName) ?? null;
}

/** Parse `@[[File]]#BlockName` or `@[[File]]` or `[[File#Heading]]` or `[[File]]`. */
function parseRef(ref: string): { file: string; blockName?: string } {
  const atRef = ref.match(/^@\[\[([^\]]+)\]\](?:#(.+))?$/);
  if (atRef) {
    return { file: atRef[1].split("|")[0].trim(), blockName: atRef[2]?.trim() };
  }
  const wikiRef = ref.match(/^\[\[([^\]]+)\]\]$/);
  if (wikiRef) {
    const inner = wikiRef[1].split("|")[0].trim();
    const hashIdx = inner.indexOf("#");
    if (hashIdx >= 0) {
      return { file: inner.slice(0, hashIdx).trim(), blockName: inner.slice(hashIdx + 1).trim() };
    }
    return { file: inner };
  }
  return { file: ref };
}

/** Walk a dotted path (e.g. `abilities.dex`) into an object. */
function resolvePath(obj: Record<string, unknown>, path: string): unknown {
  let cur: unknown = obj;
  for (const key of path.split(".")) {
    if (cur == null || typeof cur !== "object") return undefined;
    cur = (cur as Record<string, unknown>)[key];
  }
  return cur;
}

function substituteText(text: string, params: Record<string, unknown>, selfProps: Record<string, unknown>): string {
  const ctx = { self: selfProps, ...params };

  // Replace all `{{ expr }}` blocks with their evaluated result.
  // Handles nested `{{ }}` inside ternary string literals by processing
  // from the innermost outward (the regex is non-greedy and we loop).
  let result = text;
  let prev = "";
  while (prev !== result) {
    prev = result;
    result = result.replace(/\{\{\s*((?:[^{}]|\{(?!\{)|\}(?!\}))*?)\s*\}\}/g, (_, expr) => {
      const val = evalExpr(expr.trim(), ctx);
      return val != null ? String(val) : "";
    });
  }
  return result;
}

/** Resolve a value token: dotted path, number, quoted string, function call, or bare word. */
function resolveToken(token: string, ctx: Record<string, unknown>): unknown {
  const t = token.trim();
  if (!t) return undefined;
  if (/^-?\d+(\.\d+)?$/.test(t)) return Number(t);
  if ((t.startsWith('"') && t.endsWith('"')) || (t.startsWith("'") && t.endsWith("'"))) {
    return t.slice(1, -1);
  }
  if (t === "true") return true;
  if (t === "false") return false;
  if (t === "null" || t === "undefined") return undefined;
  // Function call: `path.fn()` — split off the trailing `fn()` and resolve
  const fnMatch = t.match(/^(.+)\.(\w+)\(\)$/);
  if (fnMatch) {
    const obj = resolvePath(ctx, fnMatch[1]);
    return callBuiltin(obj, fnMatch[2]);
  }
  return resolvePath(ctx, t);
}

/** Built-in functions available on resolved values.
 *  Name convention: "Bear, Polar" → first_name = "polar", last_name = "bear".
 *  When no comma, both return the full (lowercased) name.
 *  When called on an object (e.g. `self`), reads its `.name` property. */
function callBuiltin(value: unknown, fn: string): unknown {
  let raw: string;
  if (typeof value === "string") {
    raw = value;
  } else if (value && typeof value === "object" && typeof (value as Record<string, unknown>).name === "string") {
    raw = (value as Record<string, unknown>).name as string;
  } else {
    raw = "";
  }
  const name = raw.toLowerCase();
  const commaIdx = name.indexOf(", ");
  switch (fn) {
    case "first_name":
      return commaIdx >= 0 ? name.slice(commaIdx + 2) : name;
    case "last_name":
      return commaIdx >= 0 ? name.slice(0, commaIdx) : name;
    case "name":
      return commaIdx >= 0 ? `${name.slice(commaIdx + 2)} ${name.slice(0, commaIdx)}` : name;
    default:
      return undefined;
  }
}

/** Evaluate a mini-expression: supports ternary, comparison, and arithmetic. */
function evalExpr(expr: string, ctx: Record<string, unknown>): unknown {
  // Ternary: `cond ? trueExpr : falseExpr` or `cond ? trueExpr` (no colon → "" on false)
  // Match the `?` that isn't inside quotes.
  const ternIdx = findTernary(expr);
  if (ternIdx >= 0) {
    const cond = expr.slice(0, ternIdx).trim();
    const rest = expr.slice(ternIdx + 1);
    const colonIdx = findColon(rest);
    let truePart: string;
    let falsePart: string;
    if (colonIdx >= 0) {
      truePart = rest.slice(0, colonIdx).trim();
      falsePart = rest.slice(colonIdx + 1).trim();
    } else {
      truePart = rest.trim();
      falsePart = "";
    }
    const condVal = evalExpr(cond, ctx);
    if (isTruthy(condVal)) {
      return evalExpr(truePart, ctx);
    }
    return falsePart ? evalExpr(falsePart, ctx) : "";
  }

  // Quoted string literal — return early before comparison/arithmetic parsing
  // so operators inside strings (like `< 2 crew`) aren't misinterpreted.
  if ((expr.startsWith('"') && expr.endsWith('"')) || (expr.startsWith("'") && expr.endsWith("'"))) {
    return expr.slice(1, -1);
  }

  // Comparison operators
  const cmpMatch = expr.match(/^(.+?)\s*(>=|<=|!=|==|>|<)\s*(.+)$/);
  if (cmpMatch) {
    const left = toNumber(evalExpr(cmpMatch[1].trim(), ctx));
    const right = toNumber(evalExpr(cmpMatch[3].trim(), ctx));
    if (left === null || right === null) return false;
    switch (cmpMatch[2]) {
      case ">":
        return left > right;
      case "<":
        return left < right;
      case ">=":
        return left >= right;
      case "<=":
        return left <= right;
      case "==":
        return left === right;
      case "!=":
        return left !== right;
    }
  }

  // Arithmetic: + - * / (left-to-right, no precedence beyond * / before + -).
  // `[\s\S]` (not `.`) lets the left operand span newlines so a multi-line
  // string literal in a branch (e.g. `'\nAt will: ' + at_will`) still parses.
  const arithMatch = expr.match(/^([\s\S]+?)\s*([+\-*/])\s*([^+\-*/]+)$/);
  if (arithMatch) {
    const leftRaw = evalExpr(arithMatch[1].trim(), ctx);
    const rightRaw = evalExpr(arithMatch[3].trim(), ctx);
    const left = toNumber(leftRaw);
    const right = toNumber(rightRaw);
    // `+` doubles as string concatenation: when either operand isn't numeric,
    // join their string forms (null/undefined → "") instead of bailing out.
    if (arithMatch[2] === "+" && (left === null || right === null)) {
      return (leftRaw == null ? "" : String(leftRaw)) + (rightRaw == null ? "" : String(rightRaw));
    }
    if (left === null || right === null) return null;
    switch (arithMatch[2]) {
      case "+":
        return left + right;
      case "-":
        return left - right;
      case "*":
        return left * right;
      case "/":
        return right !== 0 ? Math.floor(left / right) : 0;
    }
  }

  // Bare token (path or literal)
  return resolveToken(expr, ctx);
}

/** Find the top-level `?` index for ternary (not inside quotes). */
function findTernary(expr: string): number {
  let inQ: string | null = null;
  for (let i = 0; i < expr.length; i++) {
    const ch = expr[i];
    if (inQ) {
      if (ch === inQ) inQ = null;
    } else {
      if (ch === '"' || ch === "'") inQ = ch;
      else if (ch === "?") return i;
    }
  }
  return -1;
}

/** Find the top-level `:` for the false branch (not inside quotes). */
function findColon(expr: string): number {
  let inQ: string | null = null;
  for (let i = 0; i < expr.length; i++) {
    const ch = expr[i];
    if (inQ) {
      if (ch === inQ) inQ = null;
    } else {
      if (ch === '"' || ch === "'") inQ = ch;
      else if (ch === ":") return i;
    }
  }
  return -1;
}

function toNumber(val: unknown): number | null {
  if (typeof val === "number") return val;
  if (typeof val === "string") {
    const n = Number(val);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

function isTruthy(val: unknown): boolean {
  if (val == null) return false;
  if (typeof val === "boolean") return val;
  if (typeof val === "number") return val !== 0;
  if (typeof val === "string") return val !== "";
  return true;
}

function matchTierValues(
  tiers: Record<string, Record<string, unknown>>,
  tierKey: string | undefined
): Record<string, unknown> | undefined {
  if (tierKey != null) {
    if (tiers[tierKey]) return tiers[tierKey];
    const num = parseCrNumeric(tierKey);
    if (num !== null) {
      for (const [k, v] of Object.entries(tiers)) {
        const exact = parseCrNumeric(k);
        if (exact !== null && Math.abs(exact - num) < 1e-6) return v;
        const rangeMatch = k.trim().match(/^(\d+(?:\/\d+)?)\s*[-–]\s*(\d+(?:\/\d+)?)$/);
        if (rangeMatch) {
          const lo = parseCrNumeric(rangeMatch[1]);
          const hi = parseCrNumeric(rangeMatch[2]);
          if (lo !== null && hi !== null && num >= lo - 1e-6 && num <= hi + 1e-6) return v;
        }
        const plusMatch = k.trim().match(/^(?:>=\s*)?(\d+(?:\/\d+)?)\s*\+?$/);
        if (plusMatch && (k.includes("+") || k.trim().startsWith(">="))) {
          const lo = parseCrNumeric(plusMatch[1]);
          if (lo !== null && num >= lo - 1e-6) return v;
        }
        const leMatch = k.trim().match(/^<=\s*(\d+(?:\/\d+)?)$/);
        if (leMatch) {
          const hi = parseCrNumeric(leMatch[1]);
          if (hi !== null && num <= hi + 1e-6) return v;
        }
      }
    }
  }
  return tiers[Object.keys(tiers)[0]];
}

export async function resolveStatFeatures(
  refs: StatFeatureEntry[],
  sourcePath: string,
  selfPropsOrName?: Record<string, unknown> | string
): Promise<ResolvedStatFeature[]> {
  const baseSelfProps: Record<string, unknown> =
    typeof selfPropsOrName === "string"
      ? { name: selfPropsOrName.toLowerCase() }
      : selfPropsOrName && typeof selfPropsOrName === "object"
        ? { ...selfPropsOrName }
        : {};
  const crNum = parseCrNumeric(baseSelfProps.cr_num ?? baseSelfProps.cr);
  if (crNum !== null) {
    if (baseSelfProps.cr_num === undefined) baseSelfProps.cr_num = crNum;
    if (baseSelfProps.pb === undefined) baseSelfProps.pb = pbForCrNumeric(crNum);
  }
  const keepGated = baseSelfProps._keepGated === true;
  const selfProps = baseSelfProps;
  const entries = refs
    .map((raw) => normalizeFeatureEntry(raw))
    .filter((entry): entry is StatFeatureEntry => entry === null || keepGated || isFeatureActiveAtCr(entry, crNum));
  const app = (
    globalThis as unknown as {
      app?: {
        metadataCache?: { getFirstLinkpathDest?: (path: string, source: string) => unknown };
        vault?: { cachedRead?: (file: unknown) => Promise<string> };
      };
    }
  ).app;
  const hasApp = Boolean(app?.metadataCache?.getFirstLinkpathDest && app?.vault?.cachedRead);
  const needsApp = entries.some((entry) => entry !== null && isStatFeatureRef(entry));
  if (needsApp && !hasApp) return [];

  const contentCache = new Map<string, string>();

  const results: ResolvedStatFeature[] = [];
  for (const entry of entries) {
    if (!entry) {
      results.push({ text: "" });
      continue;
    }
    if (!isStatFeatureRef(entry)) {
      const inlineParams = entry as unknown as Record<string, unknown>;
      const name =
        entry.name && entry.name.includes("{{") ? substituteText(entry.name, inlineParams, selfProps) : entry.name;
      const text = entry.text.includes("{{") ? substituteText(entry.text, inlineParams, selfProps) : entry.text;
      results.push({
        ...(name !== undefined ? { name } : {}),
        ...(entry.type !== undefined ? { type: entry.type } : {}),
        ...(entry.min_cr !== undefined ? { min_cr: entry.min_cr } : {}),
        ...(entry.max_cr !== undefined ? { max_cr: entry.max_cr } : {}),
        text,
      });
      continue;
    }

    const ref = entry;
    const { file: fileStem, blockName } = parseRef(ref.ref);
    const vaultFile = app!.metadataCache!.getFirstLinkpathDest!(fileStem, sourcePath);
    if (!vaultFile) {
      results.push({ name: blockName ?? fileStem, text: "" });
      continue;
    }

    let content = contentCache.get(fileStem);
    if (content === undefined) {
      content = await app!.vault!.cachedRead!(vaultFile);
      contentCache.set(fileStem, content);
    }

    const feature = blockName ? extractFeatureByName(content, blockName) : extractFirstFeatureDetails(content);

    if (!feature) {
      results.push({ name: blockName ?? fileStem, text: "" });
      continue;
    }

    // Select the tier: an explicit `ref.tier` wins; otherwise the feature's
    // `auto` path read from the calling statblock (selfProps) picks it; if
    // neither yields a known tier, fall back to the first tier.
    let mergedParams: Record<string, unknown> = { ...ref };
    if (feature.tiers && Object.keys(feature.tiers).length > 0) {
      let tierKey = ref.tier != null ? String(ref.tier) : undefined;
      if (tierKey == null && feature.auto) {
        const autoVal = resolvePath(selfProps, feature.auto);
        if (autoVal != null) tierKey = String(autoVal);
      }
      const tierValues = matchTierValues(feature.tiers, tierKey);
      if (tierValues && typeof tierValues === "object") {
        mergedParams = { ...tierValues, ...ref };
      }
    }

    const text = substituteText(feature.text ?? "", mergedParams, selfProps);

    results.push({
      // A name may carry a number too ("Overdrive ({{f1}} HP or Fewer)").
      name:
        feature.name && feature.name.includes("{{")
          ? substituteText(feature.name, mergedParams, selfProps)
          : feature.name,
      type: feature.type,
      ...(ref.min_cr !== undefined ? { min_cr: ref.min_cr } : {}),
      ...(ref.max_cr !== undefined ? { max_cr: ref.max_cr } : {}),
      text,
      params: mergedParams,
      source: blockName ? `${fileStem}#${blockName}` : fileStem,
    });
  }
  return results;
}
