/**
 * Map a `rpg stat.monster` fence body into structured {@link StatMonsterData}.
 *
 * Like `stat.vehicle`, the statblock data lives in the fence YAML: nested
 * `stats:` / `abilities:` objects plus top-level `name` / `type` / `cr` /
 * `habitat` / `features`. A flat-key fallback is kept so a note authored the
 * legacy (flat frontmatter) way still resolves.
 */

import {
  isUnknownScore,
  type AbilityScores,
  type StatFeatureEntry,
  type StatFeatureRef,
  type StatCategoryData,
  type StatMonsterData,
} from "./types";

/** YAML parses bare `[[Name]]` as `[["Name"]]`; collapse it back to text. */
function stringifyValue(value: unknown): string {
  if (value == null) return "";
  if (typeof value === "string") return value.trim();
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  if (Array.isArray(value)) {
    if (value.length === 1 && Array.isArray(value[0]) && value[0].length === 1 && typeof value[0][0] === "string") {
      return `[[${value[0][0]}]]`;
    }
    return value.map(stringifyValue).filter(Boolean).join(", ");
  }
  return String(value);
}

/** `__` is the vault's "fill in later" placeholder — treat as empty. */
function isBlank(s: string): boolean {
  const t = s.trim();
  return t === "" || t === "__" || t === "_";
}

function parseMod(value: unknown): number {
  if (typeof value === "number") return value;
  if (typeof value === "string") {
    const n = parseInt(value, 10);
    if (Number.isFinite(n)) return n;
  }
  return 0;
}

/** Heading level (1–6) for a category title; undefined when absent/invalid. */
function parseLevel(value: unknown): number | undefined {
  const n = typeof value === "number" ? value : typeof value === "string" ? parseInt(value, 10) : NaN;
  if (!Number.isFinite(n)) return undefined;
  return Math.min(6, Math.max(1, Math.trunc(n)));
}

/** `#CR-1` / `CR 1` / `1` → `1`. Returns undefined when blank. */
function crDisplay(value: unknown): string | undefined {
  const s = stringifyValue(value);
  if (isBlank(s)) return undefined;
  const cleaned = s.replace(/^#?\s*cr[\s-]*/i, "").trim();
  return cleaned || undefined;
}

/** Parse a ToV CR string or number (`"1/8"`, `"1/4"`, `"1/2"`, `5`) into a number, or null if non-numeric (`"—"`). */
export function parseCrNumeric(value: unknown): number | null {
  if (typeof value === "number") return Number.isFinite(value) && value >= 0 ? value : null;
  if (typeof value !== "string") return null;
  const s = value.replace(/^#?\s*cr[\s-]*/i, "").trim();
  if (!s) return null;
  if (s === "1/8") return 0.125;
  if (s === "1/4") return 0.25;
  if (s === "1/2") return 0.5;
  if (/^\d+(\.\d+)?$/.test(s)) return Number(s);
  return null;
}

/** Tales of the Valiant Proficiency Bonus by CR (`+2` for CR 0–4 up to `+9` for CR 29–30). */
export function pbForCrNumeric(cr: number): number {
  if (cr <= 4) return 2;
  if (cr <= 8) return 3;
  if (cr <= 12) return 4;
  if (cr <= 16) return 5;
  if (cr <= 20) return 6;
  if (cr <= 24) return 7;
  if (cr <= 28) return 8;
  return 9;
}

/** True when a fluid statblock feature is active at `crNum` given optional `min_cr` / `max_cr` bounds. */
export function isFeatureActiveAtCr(entry: { min_cr?: unknown; max_cr?: unknown }, crNum: number | null): boolean {
  if (crNum === null) return true;
  const minCr = entry.min_cr !== undefined ? parseCrNumeric(entry.min_cr) : null;
  if (minCr !== null && crNum < minCr - 1e-6) return false;
  const maxCr = entry.max_cr !== undefined ? parseCrNumeric(entry.max_cr) : null;
  if (maxCr !== null && crNum > maxCr + 1e-6) return false;
  return true;
}

/** Canonicalize a feature `type` so section grouping and consumers agree. */
export function normalizeFeatureType(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  const t = raw.trim().toLowerCase();
  if (!t) return undefined;
  if (t === "action" || t === "actions") return "action";
  if (t === "bonus" || t === "bonus action" || t === "bonus actions" || t === "bonus_action" || t === "bonus-action") {
    return "bonus";
  }
  if (t === "reaction" || t === "reactions") return "reaction";
  if (
    t === "legendary" ||
    t === "legendary action" ||
    t === "legendary actions" ||
    t === "legendary_action" ||
    t === "legendary-action"
  ) {
    return "legendary";
  }
  if (t === "trait" || t === "traits") return "trait";
  return t;
}

/** Normalize one raw YAML `features:` entry into a ref or an inline feature. */
export function normalizeFeatureEntry(entry: unknown): StatFeatureEntry | null {
  if (typeof entry === "string") {
    return isBlank(entry) ? null : { ref: entry.trim() };
  }
  if (Array.isArray(entry) && entry.length === 1 && Array.isArray(entry[0]) && typeof entry[0][0] === "string") {
    return { ref: `[[${entry[0][0]}]]` };
  }
  if (entry && typeof entry === "object" && !Array.isArray(entry)) {
    const obj = entry as Record<string, unknown>;
    if ("ref" in obj) {
      if (typeof obj.ref === "string") {
        return isBlank(obj.ref) ? null : (obj as StatFeatureRef);
      }
      if (Array.isArray(obj.ref)) {
        const ref = stringifyValue(obj.ref);
        return isBlank(ref) ? null : ({ ...obj, ref } as StatFeatureRef);
      }
      return null;
    }
    const name = typeof obj.name === "string" ? obj.name.trim() : "";
    const text = typeof obj.text === "string" ? obj.text.replace(/^\n+|\n+$/g, "") : "";
    const type = normalizeFeatureType(obj.type);
    const minCr = typeof obj.min_cr === "string" || typeof obj.min_cr === "number" ? obj.min_cr : undefined;
    const maxCr = typeof obj.max_cr === "string" || typeof obj.max_cr === "number" ? obj.max_cr : undefined;
    if (name || text.trim()) {
      return {
        ...obj,
        ...(name ? { name } : {}),
        ...(type ? { type } : {}),
        ...(minCr !== undefined ? { min_cr: minCr } : {}),
        ...(maxCr !== undefined ? { max_cr: maxCr } : {}),
        text,
      };
    }
  }
  return null;
}

export function normalizeFeatures(raw: unknown, activeCrNum: number | null = null): StatFeatureEntry[] {
  if (!Array.isArray(raw)) return [];
  const out: StatFeatureEntry[] = [];
  for (const entry of raw) {
    const normalized = normalizeFeatureEntry(entry);
    if (normalized && isFeatureActiveAtCr(normalized, activeCrNum)) out.push(normalized);
  }
  return out;
}

function normalizeAbilities(self: Record<string, unknown>): AbilityScores {
  const keys = ["str", "dex", "con", "int", "wis", "cha"] as const;
  const out = { str: 0, dex: 0, con: 0, int: 0, wis: 0, cha: 0 };
  for (const k of keys) {
    // Prefer the `*_mod` form creature notes use; fall back to a bare score key.
    const v = self[`${k}_mod`] ?? self[k];
    out[k] = parseMod(v);
  }
  return out;
}

/** The scores written as unknown (`"—"`), when there are any. */
function unknownOf(self: Record<string, unknown>): { unknownAbilities?: Array<keyof AbilityScores> } {
  const keys = ["str", "dex", "con", "int", "wis", "cha"] as const;
  const unknown = keys.filter((k) => isUnknownScore(self[`${k}_mod`] ?? self[k]));
  return unknown.length ? { unknownAbilities: [...unknown] } : {};
}

/** Stat rows in display order. Keys map to labels in `StatblockMonster`. */
const STAT_FIELDS = [
  "ac",
  "hp",
  "speed",
  "pas_perception",
  "pas_stealth",
  "vulnerable",
  "resistant",
  "immune",
  "senses",
  "languages",
] as const;

export function mapMonster(self: Record<string, unknown>): StatMonsterData {
  // Statblock data lives in the fence body (like `stat.vehicle`): nested
  // `stats:` / `abilities:` objects plus top-level type/cr/habitat/features.
  // Fall back to flat top-level keys so a creature note authored the legacy
  // (flat) way still resolves.
  const statsSrc =
    self.stats && typeof self.stats === "object" && !Array.isArray(self.stats)
      ? (self.stats as Record<string, unknown>)
      : self;
  const abilSrc =
    self.abilities && typeof self.abilities === "object" && !Array.isArray(self.abilities)
      ? (self.abilities as Record<string, unknown>)
      : self;

  const stats: Record<string, string> = {};
  for (const key of STAT_FIELDS) {
    const s = stringifyValue(statsSrc[key]);
    if (!isBlank(s)) stats[key] = s;
  }

  const habitat = stringifyValue(self.habitat);
  const treasure = stringifyValue(self.treasure);
  const category = stringifyValue(self.category) || stringifyValue(self.group);
  const role = stringifyValue(self.role);
  const subrole = stringifyValue(self.subrole);
  const source = stringifyValue(self.source);
  const hasBalance =
    self.balance !== undefined && self.balance !== null && !(typeof self.balance === "string" && isBlank(self.balance));

  const cr = crDisplay(self.cr);
  const crNum = parseCrNumeric(cr);

  return {
    name: typeof self.name === "string" ? self.name : "",
    type: stringifyValue(self.type),
    cr,
    habitat: isBlank(habitat) ? undefined : habitat,
    treasure: isBlank(treasure) ? undefined : treasure,
    ...(isBlank(role) ? {} : { role }),
    ...(isBlank(subrole) ? {} : { subrole }),
    ...(hasBalance ? { balance: self.balance } : {}),
    ...(isBlank(source) ? {} : { source }),
    category: isBlank(category) ? undefined : category,
    stats,
    abilities: normalizeAbilities(abilSrc),
    ...unknownOf(abilSrc),
    features: normalizeFeatures(self.features, crNum),
    text: typeof self.text === "string" && self.text.trim() ? self.text : undefined,
    image: typeof self.image === "string" && self.image.trim() ? self.image : undefined,
  };
}

/** Map a `rpg stat.category` fence body into structured {@link StatCategoryData}. */
export function mapCategory(self: Record<string, unknown>): StatCategoryData {
  const subtitle = stringifyValue(self.subtitle);
  const habitat = stringifyValue(self.habitat);
  const treasure = stringifyValue(self.treasure);
  return {
    name: typeof self.name === "string" ? self.name : "",
    level: parseLevel(self.level),
    subtitle: isBlank(subtitle) ? undefined : subtitle,
    habitat: isBlank(habitat) ? undefined : habitat,
    treasure: isBlank(treasure) ? undefined : treasure,
    text: typeof self.text === "string" && self.text.trim() ? self.text : undefined,
  };
}

/** @deprecated Use mapCategory */
export const mapGroup = mapCategory;
