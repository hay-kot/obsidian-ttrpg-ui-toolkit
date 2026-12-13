/**
 * D&D Beyond book import pipeline: turns a `DdbToc` and its chapter HTML pages
 * into compendium notes, `rpg` entity blocks, WebP artwork, `[[wikilinks]]`,
 * and an `Import review` checklist using the shared `pdf-import` emitter.
 */

import { chapterName, emitBook, mender, wordsOf, type EmitContext } from "../pdf-import/emit";
import { lookFor } from "../pdf-import/looks";
import { placer } from "../pdf-import/organise";
import { repairTables, type RepairReport } from "../pdf-import/repair";
import { buildReview, renderReview, reviewBlocks, reviewCounts, type ReviewItem } from "../pdf-import/review";
import {
  fileName,
  missingFromContents,
  slug,
  takeBanner,
  toSections,
  walkBlocks,
  type ContentsEntry,
} from "../pdf-import/structure";
import type { Block, Chapter, Section } from "../pdf-import/types";
import { parseChapterHtml, preScanChapterHtml } from "./chapter";
import { buildVaultLinkIndex, reconcileEmittedLinks, type BookLinkContext } from "./links";
import type { DdbImageSource, DdbImportHost, DdbImportOptions, DdbPageInput, DdbToc, ImportResult } from "./types";

export { detectPageGate, normalizeBookUrl, parseSourceHref, parseToc, resolveDdbUrl } from "./toc";
export { parseChapterHtml, preScanChapterHtml } from "./chapter";
export { buildVaultLinkIndex, reconcileEmittedLinks, resolveAnchorElement } from "./links";
export type * from "./types";

const ASSETS = "_assets";

function matchesChapterFilter(chapter: { number: string; slug: string; title: string }, filters: string[]): boolean {
  for (const raw of filters) {
    const f = raw.trim().toLowerCase();
    if (!f) continue;
    if (chapter.slug.toLowerCase() === f) return true;
    if (slug(chapter.title) === slug(f)) return true;
    if (/^\d+$/.test(f) && Number(chapter.number) === Number(f) && chapter.number !== "") return true;
  }
  return false;
}

function pruneMissingImages(section: Section, validFiles: Set<string>): void {
  section.blocks = section.blocks.filter((b) => b.type !== "image" || validFiles.has(b.file));
  for (const b of section.blocks) {
    if (b.type === "side") {
      b.blocks = b.blocks.filter((sb) => sb.type !== "image" || validFiles.has(sb.file));
    }
  }
  for (const child of section.children) pruneMissingImages(child, validFiles);
}

interface SavedImageMeta {
  file: string;
  wide: boolean;
  width: number;
  height: number;
}

function remapImageKeys(section: Section, keyToMeta: Map<string, SavedImageMeta>): void {
  const apply = (b: Extract<Block, { type: "image" }>) => {
    const meta = keyToMeta.get(b.file);
    if (!meta) return;
    b.file = meta.file;
    b.pxW = meta.width;
    b.pxH = meta.height;
    if (meta.wide) b.wide = true;
  };
  for (const b of section.blocks) {
    if (b.type === "image") apply(b);
    else if (b.type === "side") {
      for (const sb of b.blocks) if (sb.type === "image") apply(sb);
    }
  }
  for (const child of section.children) remapImageKeys(child, keyToMeta);
}

export async function importDdbBook(
  toc: DdbToc,
  pages: DdbPageInput[],
  options: DdbImportOptions,
  host: DdbImportHost,
  parent = ""
): Promise<ImportResult> {
  const system = options.system?.replace(/\/+$/, "");
  const effectiveTitle = options.title || toc.bookTitle || "Imported Book";
  let book = system ? slug(effectiveTitle) || "imported-book" : fileName(effectiveTitle) || "Imported Book";
  const shelf = options.shelf?.replace(/^\/+|\/+$/g, "");
  const compendium = shelf ? `${system}/compendium/${shelf}` : `${system}/compendium`;
  let root = system ? `${compendium}/${book}` : parent ? `${parent.replace(/\/+$/, "")}/${book}` : book;

  if (host.listNotes) {
    const base = root;
    for (let n = 2; (await host.listNotes(root)).length; n++) root = `${base}-${n}`;
    book = root.slice(root.lastIndexOf("/") + 1);
  }

  const stop = () => {
    if (host.cancelled?.()) throw new Error("Import cancelled.");
  };

  const activePages = pages.filter(({ chapter }) => {
    if (options.chapters?.length) return matchesChapterFilter(chapter, options.chapters);
    if (chapter.skip && !options.includeCredits) return false;
    return true;
  });

  // 1. Index existing vault notes so D&D Beyond tooltips link cleanly to real vault notes.
  const existingVaultNotes: string[] = [];
  const existingWorldbuilding = new Set<string>();
  if (system && host.listNotes) {
    stop();
    const wb = await host.listNotes(`${system}/worldbuilding`);
    for (const p of wb) {
      existingVaultNotes.push(p);
      existingWorldbuilding.add(p.replace(/\.md$/i, "").toLowerCase());
    }
    const concepts = await host.listNotes(`${system}/concepts`);
    existingVaultNotes.push(...concepts);
  }
  const vaultIndex = buildVaultLinkIndex(existingVaultNotes);

  // 2. Pre-scan all chapters so cross-chapter `#anchor` links and book-own entity tooltips resolve.
  const chapterNoteBySlug = new Map<string, string>();
  const anchorHeadings = new Map<string, string>();
  const domAnchorHeadings = new Map<string, string>();
  const bookEntities = new Map<string, string>();
  const mark = options.marker?.trim() ? ` ${options.marker.trim()}` : "";

  for (const { chapter, html } of activePages) {
    const noteStem = chapterName({
      title: chapter.title,
      number: chapter.number,
      firstPage: 0,
      lastPage: 0,
      root: { title: chapter.title, level: 0, style: "", page: 0, blocks: [], children: [] },
    });
    chapterNoteBySlug.set(chapter.slug.toLowerCase(), noteStem);
    for (const h of chapter.headings) {
      if (h.anchor) anchorHeadings.set(`${chapter.slug.toLowerCase()}#${h.anchor.toLowerCase()}`, h.title);
    }
    const scan = preScanChapterHtml(html);
    for (const [id, heading] of scan.anchors) {
      const key = `${chapter.slug.toLowerCase()}#${id}`;
      anchorHeadings.set(key, heading);
      domAnchorHeadings.set(key, heading);
      if (!anchorHeadings.has(`#${id}`)) anchorHeadings.set(`#${id}`, heading);
    }
    for (const ent of scan.entities) {
      const k = ent
        .normalize("NFKD")
        .replace(/['’]/g, "")
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, " ")
        .trim();
      if (k && !bookEntities.has(k)) {
        bookEntities.set(k, system ? `${fileName(ent)}${mark}` : fileName(ent));
      }
    }
  }

  // 3. Parse each chapter's HTML into `Block[]`, mend tables, and build `Section` trees.
  const linkMode = options.linkMode ?? (system ? "vault" : "all");
  const chapters: Chapter[] = [];
  const allImageSources: Array<{ chapterIdx: number; img: DdbImageSource }> = [];
  const chaptersOfUrl = new Map<string, Set<number>>();
  const repaired: RepairReport = { joined: 0, folded: 0, widened: 0, changes: [] };
  const textItems: ReviewItem[] = [];
  const contents: ContentsEntry[] = [];
  let imageCounter = 0;

  activePages.forEach(({ chapter: tocChapter, html, finalUrl }, idx) => {
    stop();
    const chapterNum = Number(tocChapter.number) || idx + 1;
    host.progress?.("Parsing chapters", idx, activePages.length);

    for (const h of tocChapter.headings) {
      const domHeading = h.anchor
        ? domAnchorHeadings.get(`${tocChapter.slug.toLowerCase()}#${h.anchor.toLowerCase()}`)
        : undefined;
      contents.push({ title: domHeading ?? h.title, page: chapterNum });
    }

    const linkCtx: BookLinkContext = {
      bookSlug: toc.bookSlug,
      bookRoot: system ? root : "",
      currentChapterSlug: tocChapter.slug.toLowerCase(),
      chapterNoteBySlug,
      anchorHeadings,
      bookEntities,
      vaultIndex,
      mode: linkMode,
    };

    const parsed = parseChapterHtml(html, {
      chapterNum,
      chapterTitle: tocChapter.title,
      chapterUrl: tocChapter.url,
      finalUrl,
      linkCtx,
      nextImageIndex: () => ++imageCounter,
    });

    const mended = repairTables(parsed.blocks);
    repaired.joined += mended.joined;
    repaired.folded += mended.folded;
    repaired.widened += mended.widened;
    repaired.changes.push(...mended.changes);

    textItems.push(...reviewBlocks(parsed.blocks, tocChapter.title));
    host.debug?.("blocks", { chapter: tocChapter.title, blocks: parsed.blocks });

    if (!parsed.blocks.some((b) => b.type !== "image") && parsed.images.length === 0) return;

    for (const img of parsed.images) {
      allImageSources.push({ chapterIdx: chapters.length, img });
      const seenIn = chaptersOfUrl.get(img.url) ?? new Set<number>();
      seenIn.add(idx);
      chaptersOfUrl.set(img.url, seenIn);
    }

    const chapter: Chapter = {
      title: tocChapter.title,
      number: tocChapter.number,
      firstPage: 0,
      lastPage: 0,
      root: toSections(parsed.blocks, tocChapter.title, chapterNum),
    };
    chapters.push(chapter);
  });

  host.event?.("chapters", {
    from: "toc",
    chapters: chapters.map((c) => ({ title: c.title, number: c.number })),
  });
  host.event?.("tables mended", {
    joined: repaired.joined,
    folded: repaired.folded,
    widened: repaired.widened,
  });

  // 4. Download & encode unique artwork, drop repeating page dressing, and rename into vault folders.
  const validFiles = new Set<string>();
  const keyToMeta = new Map<string, SavedImageMeta>();
  const urlSavedAs = new Map<string, SavedImageMeta | null>();

  // Repeating ornaments appearing across >= 3 chapters are dropped, just like PDF furniture.
  const dressingUrls = new Set<string>();
  if (activePages.length >= 4) {
    for (const [url, set] of chaptersOfUrl) {
      if (set.size >= 3) dressingUrls.add(url);
    }
  }

  if (options.images && host.fetchImage) {
    const uniqueQueue = allImageSources.filter(({ img }) => !dressingUrls.has(img.url));
    let fetchedCount = 0;
    for (const { img } of uniqueQueue) {
      stop();
      host.progress?.("Downloading artwork", fetchedCount++, uniqueQueue.length);
      let cached = urlSavedAs.get(img.url);
      if (cached === undefined) {
        const decoded = await host.fetchImage(img.url, img.fallbackUrl);
        if (decoded && decoded.width >= 80 && decoded.height >= 80) {
          const ratio = decoded.width / decoded.height;
          if (ratio <= 8 && ratio >= 1 / 8) {
            const baseKey = img.key.replace(/\.[^.]+$/, "");
            const actual = `${baseKey}.${decoded.ext}`;
            await host.writeBinary(`${root}/${ASSETS}/${actual}`, decoded.bytes);
            const isWide = img.wide || (decoded.width >= 700 && ratio >= 1.35);
            cached = { file: actual, wide: isWide, width: decoded.width, height: decoded.height };
          } else {
            cached = null;
          }
        } else {
          cached = null;
        }
        urlSavedAs.set(img.url, cached);
      }
      if (cached) {
        keyToMeta.set(img.key, cached);
        validFiles.add(cached.file);
      }
    }
  }

  for (const chapter of chapters) {
    remapImageKeys(chapter.root, keyToMeta);
    pruneMissingImages(chapter.root, validFiles);
    chapter.firstPage = chapter.root.page;
    takeBanner(chapter);
    chapter.firstPage = 0;
  }

  const vocabulary = new Set<string>();
  const used = new Map<string, string>();
  const taken = new Set<string>();
  const bookSlug = slug(book);
  const folderFor = (banner: boolean) => (banner ? options.bannerFolder : options.pictureFolder)?.replace(/\/+$/, "");

  const renameAsset = async (file: string, near: string, banner = false): Promise<string> => {
    const hit = used.get(file);
    if (hit) return hit;
    const ext = file.slice(file.lastIndexOf("."));
    const folder = folderFor(banner);
    const base = (folder ? slug(near) || "art" : `${bookSlug}-${slug(near) || "art"}`).slice(0, 80);
    let name = `${base}${ext}`;
    for (let n = 2; taken.has(name); n++) name = `${base}-${n}${ext}`;
    taken.add(name);
    used.set(file, name);
    await host.rename(`${root}/${ASSETS}/${file}`, folder ? `${folder}/${name}` : `${root}/${ASSETS}/${name}`);
    return name;
  };

  let tables = 0;
  let sidebars = 0;
  for (const chapter of chapters) {
    if (chapter.banner) {
      chapter.banner = await renameAsset(
        chapter.banner,
        folderFor(true) ? chapter.title : `${chapter.title} banner`,
        true
      );
    }
    const todo: Array<{ block: Extract<Block, { type: "image" }>; near: string }> = [];
    walkBlocks(chapter.root, (block, owner) => {
      if (block.type === "image") todo.push({ block, near: owner.level ? owner.title : chapter.title });
      else if (block.type === "para") wordsOf(block.spans.map((s) => s.text).join(""), vocabulary);
      else if (block.type === "list")
        for (const item of block.items) wordsOf(item.map((s) => s.text).join(""), vocabulary);
      else if (block.type === "table") tables++;
      else if (block.type === "side") sidebars++;
    });
    for (const { block, near } of todo) block.file = await renameAsset(block.file, near);
  }

  // Optional book cover art
  if (toc.coverUrl && options.images && host.fetchImage) {
    const coverDecoded = await host.fetchImage(toc.coverUrl);
    if (coverDecoded && coverDecoded.width >= 120 && coverDecoded.height >= 120) {
      const coverFolder = folderFor(true) ?? folderFor(false) ?? `${root}/${ASSETS}`;
      const coverBase = folderFor(true) || folderFor(false) ? `${slug(effectiveTitle)}-cover` : `${bookSlug}-cover`;
      const coverFile = `${coverBase}.${coverDecoded.ext}`;
      await host.writeBinary(`${coverFolder}/${coverFile}`, coverDecoded.bytes);
      used.set("__cover__", coverFile);
    }
  }

  for (const saved of urlSavedAs.values()) {
    if (saved && !used.has(saved.file)) {
      await host.remove(`${root}/${ASSETS}/${saved.file}`);
    }
  }

  // 5. Emit notes, entities, traits, and review checklist.
  const effectiveOptions: DdbImportOptions = { ...options, title: effectiveTitle };
  const ctx: EmitContext = {
    book,
    source: effectiveOptions.source?.trim() || `From **${effectiveTitle}**.`,
    options: effectiveOptions,
    look: (title, index) => lookFor(title, index),
    mend: mender(vocabulary),
    files: [],
    tableIds: new Set(),
    tablePages: new Map(),
    names: new Set(),
    kinds: effectiveOptions.entities ? new Map() : undefined,
    found: [],
    place: system && effectiveOptions.entities ? placer(system, effectiveTitle, effectiveOptions.marker) : undefined,
    existing: system ? existingWorldbuilding : undefined,
    kept: [],
    scanned: new Set(),
  };

  const facts = [
    `*Imported from D&D Beyond (${chapters.length} chapter${chapters.length === 1 ? "" : "s"}): ${tables} tables, ${sidebars} sidebars, ${used.size} pictures.*`,
  ];
  if (repaired.joined || repaired.widened) {
    facts.push(
      "",
      `*Tables mended once the chapters were read: ${repaired.joined} pieces put back${
        repaired.widened ? `, and ${repaired.widened} rows widened over a skipped number` : ""
      }.*`
    );
  }

  const missing = missingFromContents(contents, chapters);
  if (contents.length) {
    facts.push(
      "",
      missing.length
        ? `*The table of contents lists ${contents.length} entries; ${missing.length} were not found as headings: ${missing
            .slice(0, 60)
            .map((m) => `${m.title} (ch. ${m.page})`)
            .join(", ")}${missing.length > 60 ? "…" : ""}.*`
        : `*All ${contents.length} entries of the table of contents were found as headings.*`
    );
  }

  const files = emitBook(chapters, ctx, facts);
  host.debug?.("entities", ctx.found);

  // Reconcile intra-book `#heading` links across split sub-notes and worldbuilding entities.
  const placedEntities: Array<{ title: string; path: string }> = [];
  if (ctx.place && ctx.found) {
    for (const f of ctx.found) {
      const matchFile = files.find(
        (out) => out.outside && out.path.toLowerCase().includes(`/${fileName(f.title).toLowerCase()}`)
      );
      if (matchFile) placedEntities.push({ title: f.title, path: matchFile.path.replace(/\.md$/i, "") });
    }
  }
  reconcileEmittedLinks(files, system ? root : "", placedEntities);

  for (const [file, kind] of ctx.portraits ?? []) {
    const to = effectiveOptions.portraitFolders?.[kind]?.replace(/\/+$/, "");
    const at = folderFor(false) ?? `${root}/${ASSETS}`;
    if (to && to !== at) await host.rename(`${at}/${file}`, `${to}/${file}`);
  }

  const kinds = [...(ctx.kinds ?? new Map<string, number>()).entries()].sort((a, b) => b[1] - a[1]);
  if (ctx.kept?.length) {
    files[files.length - 1].text +=
      `\n*${ctx.kept.length} entities were already in the vault under the same name and were left as they are: ${ctx.kept
        .slice(0, 40)
        .map((p) => p.replace(/^.*\//, "").replace(/\.md$/, ""))
        .join(", ")}${ctx.kept.length > 40 ? "…" : ""}.*\n`;
  }
  if (kinds.length) {
    const index = files[files.length - 1];
    index.text += `\n*Written as game entities: ${kinds.map(([k, n]) => `${n} ${k}${n === 1 ? "" : k.endsWith("s") ? "es" : "s"}`).join(", ")}.*\n`;
  }

  host.progress?.("Checking the result", 0, 1);
  const review = buildReview({
    files,
    root,
    tablePages: ctx.tablePages ?? new Map(),
    textItems,
    contentsMissing: missing,
    ocrPages: [],
    kept: ctx.kept ?? [],
    chapters: { count: chapters.length, from: "bookmarks", pages: Math.max(chapters.length, 1) },
  });
  const counts = reviewCounts(review);
  const reviewNote = "Import review";
  const contentsNote = files[files.length - 1];
  if (review.length) {
    contentsNote.text += `\n*[[${root}/${reviewNote}|${reviewNote}]]: ${counts.fix} to fix, ${counts.check} to check against the book.*\n`;
  }
  files.push({ path: `${reviewNote}.md`, text: renderReview(review, effectiveTitle, ctx.source) });
  host.event?.("review", { reviewNote: `${root}/${reviewNote}`, ...counts });

  let writtenNotes = 0;
  for (const file of files) {
    stop();
    host.progress?.("Writing notes", writtenNotes++, files.length);
    await host.writeText(file.outside ? file.path : `${root}/${file.path}`, file.text);
  }
  host.progress?.("Done", 1, 1);

  return {
    folder: root,
    notes: files.length,
    images: used.size,
    pages: activePages.length,
    ocrPages: 0,
    chapters: chapters.map((c) => ({ name: c.title, pages: c.number ? `ch. ${Number(c.number)}` : c.title })),
    contents: { entries: contents.length, missing: missing.map((m) => `${m.title} (ch. ${m.page})`) },
    kept: ctx.kept ?? [],
    entities: Object.fromEntries(kinds),
    tables,
    sidebars,
    review: { note: `${root}/${reviewNote}`, counts, items: review },
  };
}
