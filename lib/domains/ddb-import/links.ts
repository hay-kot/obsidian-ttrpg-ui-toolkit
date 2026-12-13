/**
 * Resolves D&D Beyond tooltip links (`/spells/…`, `/monsters/…`, `/magic-items/…`,
 * `/equipment/…`, `/sources/…/rules-glossary#…`) and intra-book chapter/section
 * links into Obsidian `[[wikilinks]]`.
 */

import { fileName, titleCase } from "../pdf-import/structure";
import type { OutFile } from "../pdf-import/types";
import { classList, type HtmlElement } from "./html";
import { parseSourceHref } from "./toc";
import type { DdbLinkMode } from "./types";

/** Source markers used at the end of entity filenames in the vault (`ᴰ`, `ᴷ`, `º`). */
const MARKER_SUFFIX = /\s+[ᴰᴷº]$/u;

function normKey(name: string): string {
  return name
    .replace(MARKER_SUFFIX, "")
    .normalize("NFKD")
    .replace(/['’]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function singularize(word: string): string {
  if (/ies$/i.test(word)) return word.replace(/ies$/i, "y");
  if (/(?:ches|shes|xes|zes|ses)$/i.test(word)) return word.replace(/es$/i, "");
  if (/ves$/i.test(word)) return word.replace(/ves$/i, "f");
  if (/s$/i.test(word) && !/ss$/i.test(word)) return word.slice(0, -1);
  return word;
}

export interface VaultNoteEntry {
  /** Vault-relative path without `.md` (`tales-of-the-valiant/concepts/conditions/Restrained`). */
  path: string;
  /** Basename without `.md` (`Restrained`, `Greater Restoration ᴷ`). */
  base: string;
}

export interface VaultLinkIndex {
  /** Normalized clean name → matching vault notes (unmarked core notes sorted first). */
  byKey: Map<string, VaultNoteEntry[]>;
  /** Count of notes sharing a given exact basename (case-insensitive) to detect ambiguity. */
  baseCounts: Map<string, number>;
}

export function buildVaultLinkIndex(notePaths: string[]): VaultLinkIndex {
  const byKey = new Map<string, VaultNoteEntry[]>();
  const baseCounts = new Map<string, number>();

  for (const raw of notePaths) {
    const noExt = raw.replace(/\.md$/i, "");
    const slash = noExt.lastIndexOf("/");
    const base = slash >= 0 ? noExt.slice(slash + 1) : noExt;
    const baseLower = base.toLowerCase();
    baseCounts.set(baseLower, (baseCounts.get(baseLower) ?? 0) + 1);

    const key = normKey(base);
    if (!key) continue;
    const list = byKey.get(key) ?? [];
    list.push({ path: noExt, base });
    byKey.set(key, list);
  }

  // Prefer core unmarked notes (`Greater Restoration`) before marked variants (`Greater Restoration ᴷ`),
  // and concepts/worldbuilding before compendium chapters.
  const rank = (e: VaultNoteEntry): number => {
    const unmarked = MARKER_SUFFIX.test(e.base) ? 1 : 0;
    const tier = /\/concepts\//.test(e.path) ? 0 : /\/worldbuilding\//.test(e.path) ? 1 : 2;
    return tier * 2 + unmarked;
  };
  for (const list of byKey.values()) {
    list.sort((a, b) => rank(a) - rank(b) || a.path.localeCompare(b.path));
  }

  return { byKey, baseCounts };
}

export function formatWikilink(targetPathOrBase: string, display: string, useFullPath = false): string {
  const cleanDisplay = display.replace(/[[\]|]/g, "").trim();
  const slash = targetPathOrBase.lastIndexOf("/");
  const base = slash >= 0 ? targetPathOrBase.slice(slash + 1) : targetPathOrBase;
  const target = useFullPath ? targetPathOrBase : base;
  if (!cleanDisplay || target === cleanDisplay) return `[[${target}]]`;
  return `[[${target}|${cleanDisplay}]]`;
}

/** Extracts candidate canonical names from a D&D Beyond tooltip `<a>` element. */
function tooltipCandidates(a: HtmlElement, display: string): { candidates: string[]; isTooltip: boolean } {
  const classes = classList(a);
  const href = a.attrs.href ?? "";
  const isTooltip =
    classes.includes("tooltip-hover") ||
    classes.some((c) => /-tooltip$/.test(c)) ||
    /^\/(?:spells|monsters|magic-items|equipment|weapons|armor|conditions|senses|skills|actions)\//i.test(href) ||
    /\/rules-glossary#/i.test(href);

  if (!isTooltip) return { candidates: [], isTooltip: false };

  const out: string[] = [];
  const push = (s: string) => {
    const clean = s.replace(/\s+/g, " ").trim();
    if (clean && !out.includes(clean)) out.push(clean);
  };

  push(display);

  // Rules glossary anchors: `#RestrainedCondition` → `Restrained`, `#DodgeAction` → `Dodge`, `#SphereAreaofEffect` → `Sphere`
  const hashIdx = href.indexOf("#");
  if (hashIdx >= 0) {
    const rawHash = decodeURIComponent(href.slice(hashIdx + 1));
    const spaced = rawHash
      .replace(/(Condition|Action|AreaofEffect|Hazard)$/i, "")
      .replace(/([a-z])([A-Z])/g, "$1 $2")
      .trim();
    if (spaced) push(spaced);
  }

  // Entity path slugs: `/monsters/3960630-riffler` → `Riffler`, `/magic-items/5245-longsword-1` → `Longsword +1` / `+1 Longsword`
  const slugMatch = href.match(
    /(?:^|\/)(?:spells|monsters|magic-items|equipment|weapons|armor|adventuring-gear)\/\d+-([a-z0-9-]+)(?:$|#|\?)/i
  );
  if (slugMatch) {
    const words = slugMatch[1].replace(/-/g, " ").trim();
    if (words) push(titleCase(words.toUpperCase()));
  }

  // Singular form for plural monster/item mentions (`Rifflers` → `Riffler`, `Javelins` → `Javelin`)
  const words = display.trim().split(/\s+/);
  if (words.length >= 1) {
    const sing = [...words.slice(0, -1), singularize(words[words.length - 1])].join(" ");
    push(sing);
  }

  return { candidates: out, isTooltip: true };
}

export interface BookLinkContext {
  bookSlug: string;
  /** Vault-relative book folder (`tales-of-the-valiant/compendium/rules/the-book-of-many-things`), or book folder name. */
  bookRoot: string;
  /** Current chapter slug being parsed (`key`, `fool`). */
  currentChapterSlug: string;
  /** Map from chapterSlug (`key`) to chapter note stem (`02. Key`). */
  chapterNoteBySlug: Map<string, string>;
  /** Map from `chapterSlug#anchorLower` (or `#anchorLower`) to heading text as parsed. */
  anchorHeadings: Map<string, string>;
  /** Known entity titles in the book being imported (`normKey(title)` → display title with marker if any). */
  bookEntities: Map<string, string>;
  vaultIndex: VaultLinkIndex;
  mode: DdbLinkMode;
}

export function resolveAnchorElement(a: HtmlElement, display: string, ctx: BookLinkContext): string | null {
  if (ctx.mode === "none" || !display.trim()) return null;
  const href = (a.attrs.href ?? "").trim();
  if (!href) return null;

  // 1. Intra-book chapter / anchor links
  const sourceRef = parseSourceHref(href, ctx.bookSlug);
  if (sourceRef && sourceRef.bookSlug === ctx.bookSlug) {
    const targetSlug = sourceRef.chapterSlug || ctx.currentChapterSlug;
    const chapterNote = ctx.chapterNoteBySlug.get(targetSlug);
    const heading = sourceRef.anchor
      ? (ctx.anchorHeadings.get(`${targetSlug}#${sourceRef.anchor.toLowerCase()}`) ??
        ctx.anchorHeadings.get(`#${sourceRef.anchor.toLowerCase()}`))
      : undefined;

    if (targetSlug === ctx.currentChapterSlug && heading) {
      return heading === display.trim() ? `[[#${heading}]]` : `[[#${heading}|${display.trim()}]]`;
    }
    if (chapterNote) {
      const notePath = ctx.bookRoot ? `${ctx.bookRoot}/${chapterNote}` : chapterNote;
      const saysChapter = /^(?:ch(?:apter)?\.?\s*\d+|appendix\b)/i.test(display.trim());
      if (heading && !saysChapter) {
        return `[[${notePath}#${heading}|${display.trim()}]]`;
      }
      if (heading && saysChapter) {
        return `[[${notePath}#${heading}|${display.trim()}]]`;
      }
      return `[[${notePath}|${display.trim()}]]`;
    }
  }

  // 2. D&D Beyond entity / glossary tooltips
  const { candidates, isTooltip } = tooltipCandidates(a, display);
  if (!isTooltip) return null;

  for (const cand of candidates) {
    const key = normKey(cand);
    if (!key) continue;

    // Vault match first
    const hits = ctx.vaultIndex.byKey.get(key);
    if (hits && hits.length > 0) {
      const best = hits[0];
      const ambiguous = (ctx.vaultIndex.baseCounts.get(best.base.toLowerCase()) ?? 0) > 1;
      return formatWikilink(ambiguous ? best.path : best.base, display, ambiguous);
    }

    // Entity defined in this very book
    const inBook = ctx.bookEntities.get(key);
    if (inBook) {
      return formatWikilink(inBook, display, false);
    }
  }

  if (ctx.mode === "all" && candidates.length > 0) {
    const canonical = fileName(candidates[0].length >= display.length ? candidates[0] : display);
    if (canonical) return formatWikilink(canonical, display, false);
  }

  return null;
}

/**
 * Reconciles intra-book `[[<bookRoot>/<chapter>#<Heading>|label]]` links after
 * `emitBook` has split long chapters into sub-notes or moved entities to
 * `worldbuilding/`, so every link points to the note that actually holds it.
 */
export function reconcileEmittedLinks(
  files: OutFile[],
  bookRoot: string,
  placedEntities: Array<{ title: string; path: string }>
): void {
  // Map `chapterStem` → list of `{ filePath, headings }` across emitted book files,
  // and `headingLower` → exact vault-relative note path where that heading or placed entity lives.
  const headingOwner = new Map<string, { notePath: string; heading?: string }>();

  for (const ent of placedEntities) {
    headingOwner.set(normKey(ent.title), { notePath: ent.path });
  }

  for (const file of files) {
    const fullNoExt = (file.outside ? file.path : `${bookRoot}/${file.path}`).replace(/\.md$/i, "");
    const relNoExt = file.outside ? "" : file.path.replace(/\.md$/i, "");
    const chapterStem = relNoExt.split("/")[0];

    for (const line of file.text.split("\n")) {
      const m = line.match(/^#{1,6}\s+(.+?)\s*$/);
      if (!m) continue;
      const h = m[1].replace(/\\([*<>#+-])/g, "$1").trim();
      const k = normKey(h);
      if (!k) continue;
      if (chapterStem && !headingOwner.has(`${chapterStem.toLowerCase()}::${k}`)) {
        headingOwner.set(`${chapterStem.toLowerCase()}::${k}`, { notePath: fullNoExt, heading: h });
      }
      if (!headingOwner.has(k)) {
        headingOwner.set(k, { notePath: fullNoExt, heading: h });
      }
    }

    // Fallback: register the sub-note's own title (without leading `02. ` numbering) when no
    // markdown `#` heading claimed that key (e.g., `heading: none` or tab-only sub-notes).
    if (!file.outside) {
      const leaf = relNoExt.split("/").pop() ?? "";
      const cleanLeaf = leaf.replace(/^\d+[.,]\s*/, "");
      for (const cand of [leaf, cleanLeaf]) {
        const lk = normKey(cand);
        if (!lk) continue;
        if (chapterStem && !headingOwner.has(`${chapterStem.toLowerCase()}::${lk}`)) {
          headingOwner.set(`${chapterStem.toLowerCase()}::${lk}`, { notePath: fullNoExt });
        }
        if (!headingOwner.has(lk)) {
          headingOwner.set(lk, { notePath: fullNoExt });
        }
      }
    }
  }

  const prefix = bookRoot ? `${bookRoot}/` : "";
  const linkRe = /\[\[([^[\]|#\\]*)#([^[\]|\\]+?)(?:(\\)?\|([^[\]]+))?\]\]/g;

  for (const file of files) {
    const selfNoExt = (file.outside ? file.path : `${bookRoot}/${file.path}`).replace(/\.md$/i, "");
    const ownRel = file.outside ? "" : file.path.replace(/\.md$/i, "");
    const ownChapterStem = ownRel.split("/")[0];
    file.text = file.text.replace(
      linkRe,
      (full, rawNote: string, rawHeading: string, escSlash: string | undefined, alias?: string) => {
        if (rawHeading.startsWith("^")) return full;
        const pipe = escSlash ? "\\|" : "|";
        const label = alias ?? rawHeading;
        if (rawNote && prefix && !rawNote.startsWith(prefix)) return full;
        const chapterStem = rawNote ? (prefix ? rawNote.slice(prefix.length) : rawNote).split("/")[0] : ownChapterStem;
        const hKey = normKey(rawHeading);
        const hit =
          (chapterStem ? headingOwner.get(`${chapterStem.toLowerCase()}::${hKey}`) : undefined) ??
          headingOwner.get(hKey);
        if (!hit) {
          if (!rawNote) return label;
          return `[[${rawNote}${pipe}${label}]]`;
        }
        if (hit.notePath === selfNoExt) {
          return hit.heading
            ? hit.heading === label && !escSlash
              ? `[[#${hit.heading}]]`
              : `[[#${hit.heading}${pipe}${label}]]`
            : `[[${hit.notePath}${pipe}${label}]]`;
        }
        return hit.heading ? `[[${hit.notePath}#${hit.heading}${pipe}${label}]]` : `[[${hit.notePath}${pipe}${label}]]`;
      }
    );
  }
}
