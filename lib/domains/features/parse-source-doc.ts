/**
 * Parse a single compendium document (Cleric.md, Human.md, …) into a SourceDoc.
 *
 * Boundary between vault I/O and the pure resolver. The input is a
 * `WikiFileDescriptor` as produced by `wiki.folder()`/`wiki.file()` — body text
 * lives in `$contents`, frontmatter keys are spread on top.
 *
 * We walk `rpg feature.{details,choice,unlock,level}` code blocks in document
 * order so `feature.level` blocks can attach to the most recent
 * `feature.details` without requiring an explicit parent field.
 */

import { parse as parseYaml } from "yaml";
import { stripCalloutMarkers } from "../../utils/callout";
import { parseTableBlock } from "../tables/parse-table-block";
import type { TableDef } from "../tables/types";
import type {
  FeatureChoiceOption,
  FeatureDetails,
  FeatureLevelAddition,
  GMFeature,
  SourceDoc,
  SourceDocKind,
  UnlockBlock,
} from "./types";

/** Minimal shape we consume — matches `WikiFileDescriptor` without importing it. */
export interface SourceDocInput {
  $name: string;
  $path?: string;
  $contents?: string;
  [key: string]: unknown;
}

/** Per-kind frontmatter key conventions used by compendium docs. */
const META_KEYS: Record<SourceDocKind, string> = {
  class: ".CLASS",
  subclass: ".SUBCLASS",
  lineage: ".LINEAGE",
  heritage: ".HERITAGE",
  background: ".BACKGROUND",
  talent: ".TALENT",
  // Item sources are synthetic — emitted by the character entity from
  // equipped personal-item resolution rather than parsed from a
  // frontmatter-keyed compendium doc. The key stays declared here so
  // the SourceDocKind union remains exhaustive; the value is unused.
  item: ".ITEM",
};

/** Parse a YAML payload safely; returns `null` on failure (with a console warn). */
function safeParse<T>(yaml: string, ctx: string): T | null {
  try {
    const parsed = parseYaml(yaml);
    return parsed && typeof parsed === "object" ? (parsed as T) : null;
  } catch (err) {
    console.warn(`[parseSourceDoc] failed to parse ${ctx}:`, err);
    return null;
  }
}

type FeatureBlockKind = "details" | "choice" | "unlock" | "level" | "gm";

interface OrderedBlock {
  kind: FeatureBlockKind;
  yaml: string;
}

/**
 * Fold a feature fence body into a YAML string. In "fence mode" a `\n---\n`
 * separator splits a YAML head from a trailing markdown body; the body is
 * folded under `key` (default `text:`, unless the head already declares one).
 * `feature.gm` folds under `body:` (the worked-example log). Bodies with no
 * separator pass through unchanged.
 */
function foldFenceText(rawBody: string, key = "text"): string {
  const raw = rawBody.replace(/\n+$/, "");
  const sepIdx = raw.indexOf("\n---\n");
  const sepEnd = raw.indexOf("\n---");
  const effectiveSep = sepIdx >= 0 ? sepIdx : sepEnd >= 0 && sepEnd + 4 >= raw.length ? sepEnd : -1;
  if (effectiveSep < 0) return raw;
  const yaml = raw.slice(0, effectiveSep);
  const fenceText =
    raw
      .slice(effectiveSep + 4)
      .replace(/^\n+/, "")
      .replace(/\n+$/, "") || undefined;
  if (!fenceText || new RegExp(`^${key}\\s*:`, "m").test(yaml)) return yaml;
  return (
    yaml +
    `\n${key}: |\n` +
    fenceText
      .split("\n")
      .map((l) => "  " + l)
      .join("\n")
  );
}

/**
 * Scan a document body for every `rpg feature.{details,choice,unlock,level,gm}`
 * fence and return them in document order. Callout markers are stripped first
 * so fences inside callouts are still picked up.
 */
function extractOrderedFeatureBlocks(body: string): OrderedBlock[] {
  const cleaned = stripCalloutMarkers(body);
  const re = /```rpg feature\.(details|choice|unlock|level|gm)\s*\n([\s\S]*?)```/g;
  const blocks: OrderedBlock[] = [];
  for (const m of cleaned.matchAll(re)) {
    blocks.push({
      kind: m[1] as FeatureBlockKind,
      yaml: foldFenceText(m[2], m[1] === "gm" ? "body" : "text"),
    });
  }
  return blocks;
}

/**
 * Parse a single `rpg feature.gm` fence body (as handed to the markdown
 * post-processor) into a `GMFeature`. Returns null on a malformed block.
 */
export function parseGMFeatureBlock(source: string): GMFeature | null {
  return safeParse<GMFeature>(foldFenceText(source, "body"), "feature.gm block");
}

/**
 * Scan a document body for every `rpg table.<name>` fence and parse each into
 * a `TableDef`. `<name>` is captured from the fence info string and becomes
 * the table's local name inside its source doc.
 */
function extractTableBlocks(body: string): TableDef[] {
  const cleaned = stripCalloutMarkers(body);
  const re = /```rpg table\.([A-Za-z0-9_-]+)\s*\n([\s\S]*?)```/g;
  const out: TableDef[] = [];
  for (const m of cleaned.matchAll(re)) {
    out.push(parseTableBlock(m[1], m[2]));
  }
  return out;
}

/**
 * Parsed docs by their text. A session log resolves the same few compendium
 * notes (steps, tables, called generators) on every open, and one note several
 * times within an open; parsing their YAML is most of that cost.
 */
const PARSED_LIMIT = 512;
const parsedDocs = new Map<string, SourceDoc>();

/**
 * `parseSourceDoc` for a doc given by name and text alone, the parse kept for
 * the next ask. What it returns is shared: read it, don't change it.
 */
export function parseSourceDocShared(raw: SourceDocInput, kind: SourceDocKind): SourceDoc {
  const plain = Object.keys(raw).every((k) => k === "$name" || k === "$contents");
  if (!plain || typeof raw.$contents !== "string") return parseSourceDoc(raw, kind);
  const key = `${kind}\u0000${raw.$name}\u0000${raw.$contents}`;
  const hit = parsedDocs.get(key);
  if (hit) {
    parsedDocs.delete(key);
    parsedDocs.set(key, hit);
    return hit;
  }
  const doc = parseSourceDoc(raw, kind);
  parsedDocs.set(key, doc);
  if (parsedDocs.size > PARSED_LIMIT) parsedDocs.delete(parsedDocs.keys().next().value as string);
  return doc;
}

export function parseSourceDoc(raw: SourceDocInput, kind: SourceDocKind): SourceDoc {
  const body = (raw.$contents as string | undefined) ?? "";
  const metaKey = META_KEYS[kind];
  const meta = (raw[metaKey] as Record<string, unknown> | undefined) ?? {};
  const parent_class = (raw[metaKey] as { parent_class?: string } | undefined)?.parent_class;

  const details: FeatureDetails[] = [];
  const options: FeatureChoiceOption[] = [];
  const unlocks: UnlockBlock[] = [];
  const gmFeatures: GMFeature[] = [];

  // Track the most recent details block so feature.level can attach without
  // needing an explicit `parent:` field.
  let currentDetails: FeatureDetails | null = null;

  for (const block of extractOrderedFeatureBlocks(body)) {
    const ctx = `feature.${block.kind} in ${raw.$name}`;
    switch (block.kind) {
      case "details": {
        const parsed = safeParse<FeatureDetails>(block.yaml, ctx);
        if (parsed) {
          // A `name:` is optional in the source. When missing, synthesize a
          // stable positional key so downstream code (pick lookups, React
          // keys, choice tracking) can still identify this block uniquely
          // within its source doc. Picks under the synthetic key persist as
          // long as block order doesn't change.
          if (!parsed.name) parsed.name = `__auto_${details.length}`;
          details.push(parsed);
          currentDetails = parsed;
        }
        break;
      }
      case "choice": {
        const parsed = safeParse<FeatureChoiceOption>(block.yaml, ctx);
        if (parsed && parsed.parent) options.push(parsed);
        break;
      }
      case "unlock": {
        const parsed = safeParse<UnlockBlock>(block.yaml, ctx);
        if (parsed && parsed.kind && typeof parsed.level === "number") {
          unlocks.push(parsed);
        }
        break;
      }
      case "level": {
        const parsed = safeParse<FeatureLevelAddition>(block.yaml, ctx);
        if (!parsed || typeof parsed.level !== "number") break;
        if (!currentDetails) {
          console.warn(`[parseSourceDoc] feature.level in ${raw.$name} has no preceding feature.details — skipping`);
          break;
        }
        if (!currentDetails.levels) currentDetails.levels = [];
        currentDetails.levels.push(parsed);
        break;
      }
      case "gm": {
        const parsed = safeParse<GMFeature>(block.yaml, ctx);
        if (parsed) {
          if (!parsed.name) parsed.name = `__auto_gm_${gmFeatures.length}`;
          gmFeatures.push(parsed);
        }
        break;
      }
    }
  }

  // Frontmatter `.features` — alternate data source for compendium docs that
  // keep their bodies as pure markdown (so they render cleanly in Obsidian).
  // Existing rpg feature.* code blocks above remain supported; both sources
  // contribute to the same lists.
  const fmFeatures =
    (raw[".features"] as
      | {
          details?: FeatureDetails[];
          choices?: FeatureChoiceOption[];
          unlocks?: UnlockBlock[];
        }
      | undefined) ?? {};
  if (Array.isArray(fmFeatures.details)) {
    for (const f of fmFeatures.details) {
      if (!f) continue;
      if (!f.name) f.name = `__auto_${details.length}`;
      details.push(f);
    }
  }
  if (Array.isArray(fmFeatures.choices)) {
    for (const c of fmFeatures.choices) {
      if (c && c.parent) options.push(c);
    }
  }
  if (Array.isArray(fmFeatures.unlocks)) {
    for (const u of fmFeatures.unlocks) {
      if (u && u.kind && typeof u.level === "number") unlocks.push(u);
    }
  }

  const path = typeof raw.$path === "string" && raw.$path ? raw.$path : undefined;

  return {
    name: raw.$name,
    ...(path ? { path } : {}),
    kind,
    meta,
    details,
    options,
    unlocks,
    gmFeatures,
    tables: extractTableBlocks(body).map((t) => ({ ...t, source: raw.$name })),
    parent_class,
  };
}

/**
 * Convenience: parse an array of docs (one folder's worth) into a name-keyed map.
 *
 * Subclasses are organized under per-class folders (`subclasses/barbarian/Chaos.md`
 * vs `subclasses/sorcerer/Chaos.md`), so two classes can share a bare subclass
 * name. For `kind === "subclass"`, each doc with `parent_class` is registered
 * under `"<ParentClass>:<Name>"` and `"<parent_slug>/<Name>"` in addition to its
 * bare `name` (keeping the first bare `name` on collision).
 */
export function parseSourceDocs(raws: SourceDocInput[], kind: SourceDocKind): Record<string, SourceDoc> {
  const out: Record<string, SourceDoc> = {};
  for (const raw of raws) {
    const doc = parseSourceDoc(raw, kind);
    if (kind === "subclass" && doc.parent_class) {
      const parent = doc.parent_class.trim();
      if (parent) {
        out[`${parent}:${doc.name}`] = doc;
        out[`${parent.toLowerCase()}/${doc.name}`] = doc;
      }
    }
    if (kind !== "subclass" || !(doc.name in out)) {
      out[doc.name] = doc;
    }
  }
  return out;
}
