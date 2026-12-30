/**
 * Shared frontmatter + fence-head field merger for folder queries, tab groups,
 * folder pagers, and list resolvers.
 *
 * Resolves the structural collision where top-level YAML frontmatter stores book
 * provenance (`source: 'From **Tales of the Valiant** "Deep Magic"…'`) as a string
 * while `rpg spell` fences store magical traditions (`source: ["[[Arcane]]"]`) as
 * an array:
 *
 * - Top-level `fm.*` and `block.*` namespaces are attached (non-enumerable so
 *   React prop spreads and shallow object equality stay clean, while dot-path
 *   lookups in `.filter()`, `.facets()`, and `${…}` templates read them directly).
 * - When a fence's `source` is an array (spell traditions), `tradition` is exposed
 *   as an alias and — unless `preferBlockSource` is set (as in `rpg list` `.block(0)`)
 *   — an array `blockFm.source` does not clobber a non-empty string `fileFm.source`.
 * - A non-empty string `blockFm.source` (such as a monster theme's per-variant
 *   source book) still overrides `fileFm.source`.
 */

export interface MergeFileDataOptions {
  /** File or virtual-entry basename injected as default `name` and `basename`. */
  basename?: string;
  /**
   * Keep `blockFm.source` at top-level `source` even when it is an array
   * (preserves `rpg list` `.block(0)` queries like `.filter(source like /Arcane/)`).
   */
  preferBlockSource?: boolean;
  /** Extra top-level overrides applied after `fileFm` + `blockFm` (e.g. virtual monster variant fields). */
  extra?: Record<string, unknown>;
}

/** Return the first candidate that is a non-empty string, else the first defined value. */
export function pickStringSource(...candidates: unknown[]): unknown {
  for (const c of candidates) {
    if (typeof c === "string" && c.trim().length > 0) return c;
  }
  for (const c of candidates) {
    if (c !== undefined) return c;
  }
  return undefined;
}

/** Attach non-enumerable `fm` and `block` namespaces (plus `tradition` if absent) onto `target`. */
export function attachFileNamespaces<T extends Record<string, unknown>>(
  target: T,
  fileFm?: Record<string, unknown>,
  blockFm?: Record<string, unknown> | null
): T {
  const fmObj = fileFm ?? {};
  const blkObj = blockFm ?? {};
  if (Array.isArray(blkObj.source) && target.tradition === undefined) {
    (target as Record<string, unknown>).tradition = blkObj.source;
  }
  Object.defineProperties(target, {
    fm: {
      value: fmObj,
      enumerable: false,
      configurable: true,
      writable: true,
    },
    block: {
      value: blkObj,
      enumerable: false,
      configurable: true,
      writable: true,
    },
  });
  return target;
}

/** Merge file frontmatter and fence head fields with type-aware `source` handling and `fm.*` / `block.*` namespaces. */
export function mergeFileData(
  fileFm?: Record<string, unknown>,
  blockFm?: Record<string, unknown> | null,
  options: MergeFileDataOptions = {}
): Record<string, unknown> {
  const fm = fileFm ?? {};
  const blk = blockFm ?? {};
  const { basename, preferBlockSource = false, extra } = options;

  const out: Record<string, unknown> = {
    ...(basename ? { name: basename, basename } : {}),
    ...fm,
    ...blk,
  };

  if (!preferBlockSource) {
    if (Array.isArray(blk.source) && typeof fm.source === "string" && fm.source.trim().length > 0) {
      out.source = fm.source;
    } else if ((blk.source === undefined || blk.source === null || blk.source === "") && fm.source !== undefined) {
      out.source = fm.source;
    }
  }

  if (Array.isArray(blk.source) && out.tradition === undefined) {
    out.tradition = blk.source;
  }

  if (extra) {
    Object.assign(out, extra);
    if (
      !preferBlockSource &&
      Array.isArray(extra.source) &&
      typeof fm.source === "string" &&
      fm.source.trim().length > 0
    ) {
      out.source = fm.source;
    }
  }

  return attachFileNamespaces(out, fm, blk);
}
