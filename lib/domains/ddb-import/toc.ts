/**
 * D&D Beyond book URL normalization, paywall/challenge detection, and Table of
 * Contents extraction.
 */

import { numberChapters, titleCase, type ChapterPlan } from "../pdf-import/structure";
import { findAll, findFirst, hasClass, parseHtml, textOf } from "./html";
import type { DdbToc, DdbTocChapter, DdbTocHeading } from "./types";

const DDB_ORIGIN = "https://www.dndbeyond.com";

/**
 * Accepts a book slug (`tbomt`, `free-rules`), a `/sources/<slug>` URL, or a
 * `/sources/dnd/<slug>` URL and returns the canonical TOC URL + book slug.
 */
export function normalizeBookUrl(input: string): { bookUrl: string; bookSlug: string } {
  const trimmed = input.trim().replace(/\/+$/, "");
  if (/^[a-z0-9-]+$/i.test(trimmed)) {
    const bookSlug = trimmed.toLowerCase();
    return { bookUrl: `${DDB_ORIGIN}/sources/dnd/${bookSlug}`, bookSlug };
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed, DDB_ORIGIN);
  } catch {
    throw new Error(`Invalid D&D Beyond book URL: ${input}`);
  }
  const parts = parsed.pathname.split("/").filter(Boolean);
  // `/sources/dnd/<bookSlug>[/<chapter>]` or `/sources/<bookSlug>[/<chapter>]`
  if (parts[0] === "sources" && parts[1] === "dnd" && parts[2]) {
    const bookSlug = parts[2].toLowerCase();
    return { bookUrl: `${DDB_ORIGIN}/sources/dnd/${bookSlug}`, bookSlug };
  }
  if (parts[0] === "sources" && parts[1] && parts[1] !== "dnd") {
    const bookSlug = parts[1].toLowerCase();
    return { bookUrl: `${DDB_ORIGIN}/sources/dnd/${bookSlug}`, bookSlug };
  }
  throw new Error(`Expected a D&D Beyond book URL under /sources/<book> or /sources/dnd/<book>, got: ${input}`);
}

export function resolveDdbUrl(href: string, base = DDB_ORIGIN): string {
  try {
    return new URL(href, base).href;
  } catch {
    return href;
  }
}

/**
 * Parses a D&D Beyond source href (`/sources/tbomt/key#CustomizingYourDeck`,
 * `/sources/dnd/tbomt/key`, `/compendium/rules/basic-rules/monsters`) into its
 * book slug, chapter slug, and optional anchor.
 */
export function parseSourceHref(
  href: string,
  currentBookSlug?: string
): { bookSlug: string; chapterSlug: string; anchor?: string } | null {
  if (!href) return null;
  if (href.startsWith("#")) {
    return currentBookSlug ? { bookSlug: currentBookSlug, chapterSlug: "", anchor: href.slice(1) } : null;
  }
  let parsed: URL;
  try {
    parsed = new URL(href, DDB_ORIGIN);
  } catch {
    return null;
  }
  if (!/^(?:www\.)?dndbeyond\.com$/i.test(parsed.hostname)) return null;
  const parts = parsed.pathname.split("/").filter(Boolean);
  const anchor = parsed.hash ? decodeURIComponent(parsed.hash.slice(1)) : undefined;
  if (parts[0] === "sources" && parts[1] === "dnd" && parts[2] && parts[3]) {
    return { bookSlug: parts[2].toLowerCase(), chapterSlug: parts[3].toLowerCase(), anchor };
  }
  if (parts[0] === "sources" && parts[1] && parts[1] !== "dnd" && parts[2]) {
    return { bookSlug: parts[1].toLowerCase(), chapterSlug: parts[2].toLowerCase(), anchor };
  }
  if (parts[0] === "compendium" && parts[1] && parts[2] && parts[3]) {
    return { bookSlug: parts[2].toLowerCase(), chapterSlug: parts[3].toLowerCase(), anchor };
  }
  return null;
}

export type PageGateKind = "marketplace" | "login" | "challenge" | "not-found";

/**
 * Detects when D&D Beyond redirected an unauthenticated/unowned chapter to the
 * Marketplace, a login screen, or a PerimeterX / Cloudflare bot challenge.
 */
export function detectPageGate(html: string, finalUrl?: string): { kind: PageGateKind; message: string } | null {
  if (finalUrl) {
    try {
      const u = new URL(finalUrl);
      if (/^marketplace\.dndbeyond\.com$/i.test(u.hostname) || /^\/marketplace\b/i.test(u.pathname)) {
        return {
          kind: "marketplace",
          message: `Redirected to D&D Beyond Marketplace (${finalUrl}). Sign in with an account that owns or has shared access to this book: node scripts/ddb-import.mjs login`,
        };
      }
      if (/\/(login|sign-in|signin)\b/i.test(u.pathname) || /auth\.wizards\.com/i.test(u.hostname)) {
        return {
          kind: "login",
          message: `Redirected to sign-in (${finalUrl}). Run: node scripts/ddb-import.mjs login`,
        };
      }
    } catch {
      /* ignore invalid URL */
    }
  }
  const hasContent = html.includes("p-article-content") || html.includes("compendium-toc-full");
  if (!hasContent) {
    if (/px-captcha|Access to this page has been denied|cf-challenge|Just a moment\.\.\./i.test(html)) {
      return {
        kind: "challenge",
        message:
          "Blocked by D&D Beyond bot protection (PerimeterX / Cloudflare). Run `node scripts/ddb-import.mjs login` or pass `--cdp http://localhost:9222` with a real Chrome session.",
      };
    }
    if (/Page Not Found|Error 404|<title>\s*Not Found/i.test(html)) {
      return { kind: "not-found", message: `Page not found on D&D Beyond${finalUrl ? ` (${finalUrl})` : ""}.` };
    }
  }
  return null;
}

function cleanBookTitle(raw: string): string {
  const parts = raw
    .split(/\s+-\s+/)
    .map((p) => p.replace(/\s+/g, " ").trim())
    .filter((p) => p && !/^(dungeons\s*&\s*dragons|sources|d&d beyond|compendium)$/i.test(p));
  if (!parts.length) return raw.trim() || "Imported Book";
  return parts[0];
}

/** Normalizes `Ch. 2: Key` or `Chapter 2 — Key` so `numberChapters` handles it identically to PDFs. */
function normalizeChapterRawTitle(raw: string): string {
  return raw
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^ch(?:apter)?\.?\s*(\d+)\s*[:.–—-]\s*/i, "Chapter $1: ")
    .replace(/^ch(?:apter)?\.?\s*(\d+)$/i, "Chapter $1")
    .replace(/^app(?:endix)?\.?\s*([A-Z0-9]+)\s*[:.–—-]\s*/i, "Appendix $1: ");
}

/**
 * Extracts a book's title, cover image, chapters, and per-chapter TOC entries
 * from a D&D Beyond source contents page.
 */
export function parseToc(html: string, inputUrl: string): DdbToc {
  const { bookUrl, bookSlug } = normalizeBookUrl(inputUrl);
  const gate = detectPageGate(html, bookUrl);
  if (gate) throw new Error(gate.message);

  const root = parseHtml(html);
  const pageTitleEl =
    findFirst(root, (el) => el.tag === "h1" && hasClass(el, "page-title")) ??
    findFirst(root, (el) => el.tag === "title");
  const bookTitle = cleanBookTitle(pageTitleEl ? textOf(pageTitleEl) : bookSlug);

  const coverEl =
    findFirst(root, (el) => el.tag === "a" && hasClass(el, "view-cover-art") && !!el.attrs.href) ??
    findFirst(root, (el) => el.tag === "a" && hasClass(el, "ddb-lightbox-outer") && !!el.attrs.href);
  const coverUrl = coverEl?.attrs.href ? resolveDdbUrl(coverEl.attrs.href, bookUrl) : undefined;

  const tocContainers = findAll(
    root,
    (el) => el.tag === "div" && (hasClass(el, "compendium-toc-full-text") || hasClass(el, "compendium-toc-blockquote"))
  ).filter((el) => hasClass(el, "compendium-toc-full-text"));

  const searchRoot =
    tocContainers.length > 0 ? tocContainers : [findFirst(root, (el) => hasClass(el, "p-article-content")) ?? root];

  interface RawChapter {
    rawTitle: string;
    slug: string;
    url: string;
    headings: DdbTocHeading[];
  }
  const bySlug = new Map<string, RawChapter>();
  const order: RawChapter[] = [];

  const ensureChapter = (chapterSlug: string, titleText: string, href: string): RawChapter => {
    const existing = bySlug.get(chapterSlug);
    if (existing) return existing;
    const cleanUrl = resolveDdbUrl(href.split("#")[0], bookUrl).replace(
      `/sources/${bookSlug}/`,
      `/sources/dnd/${bookSlug}/`
    );
    const created: RawChapter = {
      rawTitle: titleText,
      slug: chapterSlug,
      url: cleanUrl,
      headings: [],
    };
    bySlug.set(chapterSlug, created);
    order.push(created);
    return created;
  };

  const inDedicatedToc = tocContainers.length > 0;
  for (const container of searchRoot) {
    const links = findAll(container, (el) => el.tag === "a" && !!el.attrs.href);
    for (const a of links) {
      const text = textOf(a).replace(/\s+/g, " ").trim();
      if (!text) continue;
      const parsed = parseSourceHref(a.attrs.href, bookSlug);
      if (!parsed || !parsed.chapterSlug) continue;
      if (!inDedicatedToc && parsed.bookSlug !== bookSlug) continue;

      if (!parsed.anchor) {
        ensureChapter(parsed.chapterSlug, text, a.attrs.href);
      } else {
        const ch = ensureChapter(parsed.chapterSlug, titleCase(parsed.chapterSlug.replace(/-/g, " ")), a.attrs.href);
        const cleanHeading = text.replace(/^(?:stat block|table|map)\s*:\s*/i, "").trim();
        if (cleanHeading && !ch.headings.some((h) => h.anchor === parsed.anchor || h.title === cleanHeading)) {
          ch.headings.push({ title: cleanHeading, anchor: parsed.anchor });
        }
      }
    }
  }

  const plans: ChapterPlan[] = order.map((c, idx) => ({
    title: normalizeChapterRawTitle(c.rawTitle),
    number: "",
    firstPage: idx + 1,
    lastPage: idx + 1,
  }));
  numberChapters(plans);

  const chapters: DdbTocChapter[] = order.map((c, idx) => ({
    title: plans[idx].title,
    rawTitle: c.rawTitle,
    number: plans[idx].number,
    url: c.url,
    slug: c.slug,
    headings: c.headings,
    skip: plans[idx].skip,
  }));

  return {
    bookTitle,
    bookSlug,
    bookUrl,
    coverUrl,
    chapters,
  };
}
