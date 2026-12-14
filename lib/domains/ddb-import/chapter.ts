/**
 * Converts a D&D Beyond chapter's `.p-article-content` HTML into `Block[]`,
 * anchor mappings, and full-resolution image sources for `emitBook`.
 *
 * Handles both 2014/2023 D&D Beyond stylesheets (`Basic-Text-Frame`,
 * `Core-Styles_Core-Metadata`, `Serif-Character-Style_Bold-Serif`, etc.) and
 * 2024 stylesheets (`div.stat-block`, `table.abilities-saves`,
 * `div.spell-components`, `aside.text--rules-sidebar`, etc.).
 */

import { CAPTION } from "../pdf-import/structure";
import type { Block, Span } from "../pdf-import/types";
import {
  classList,
  findAll,
  findFirst,
  hasClass,
  hasClassMatching,
  parseHtml,
  textOf,
  type HtmlElement,
  type HtmlNode,
} from "./html";
import { resolveAnchorElement, type BookLinkContext } from "./links";
import { detectPageGate, resolveDdbUrl } from "./toc";
import type { DdbImageSource } from "./types";

const BOLD_CLASS = /(?:^|_)(?:Bold|Inline-Subhead)/i;
const ITALIC_CLASS = /(?:^|_)(?:Italic|Inline-Subhead|Core-Metadata|Stat-Block-Metadata)/i;

const CONDITION_NAMES = new Set([
  "blinded",
  "charmed",
  "deafened",
  "exhaustion",
  "frightened",
  "grappled",
  "incapacitated",
  "invisible",
  "paralyzed",
  "petrified",
  "poisoned",
  "prone",
  "restrained",
  "stunned",
  "unconscious",
]);

const SPELL_LIST_LINE =
  /^(?:at will|cantrips?\b|\d+\/day(?:\s+each)?|\d+(?:st|nd|rd|th)[- ]level(?:\s*\([^)]*\))?)\s*:/i;

const LEGENDARY_BOILERPLATE =
  /^(?:legendary action uses\s*:|the .+ can take \d+ legendary actions\b|immediately after another creature['’]s turn\b)/i;

const DRESSING_URL = /ddb-borders|1180darkbar|ribbon|divider|ornament|watermark|favicon|avatar-default/i;

function headingLevelOfTag(tag: string): number {
  const m = tag.match(/^h([1-6])$/);
  return m ? Number(m[1]) : 0;
}

function cleanHeadingText(raw: string): string {
  const text = raw.replace(/\s+/g, " ").trim();
  // 2014 Monster Manual letter headers: `A | Monsters` → `Monsters (A)`
  const letterBar = text.match(/^([A-Z])\s*\|\s*(.+)$/);
  if (letterBar) return `${letterBar[2].trim()} (${letterBar[1]})`;
  return text;
}

function isStatblockElement(el: HtmlElement): boolean {
  if (el.tag !== "div" && el.tag !== "aside" && el.tag !== "section") return false;
  if (
    hasClass(el, "stat-block") ||
    hasClass(el, "monster--stat-block") ||
    hasClassMatching(el, /^(?:ddb-statblock|mon-stat-block)\b/i)
  ) {
    return true;
  }
  if (hasClassMatching(el, /^Basic-Text-Frame/i)) {
    return (
      !!findFirst(el, (c) => hasClassMatching(c, /^Stat-Block-Styles_Stat-Block-(?:Title|Data)/i)) ||
      !!findFirst(el, (c) => hasClass(c, "stat-block-ability-scores"))
    );
  }
  return false;
}

function isSidebarElement(el: HtmlElement): boolean {
  if (isStatblockElement(el)) return false;
  if (el.tag === "aside") return true;
  if (el.tag === "div" && hasClassMatching(el, /(?:sidebar|Basic-Text-Frame|inset|callout)/i)) return true;
  return false;
}

function findArticleRoot(doc: HtmlElement): HtmlElement {
  return (
    findFirst(doc, (el) => hasClass(el, "p-article-content")) ??
    findFirst(doc, (el) => el.tag === "article") ??
    findFirst(doc, (el) => el.tag === "body") ??
    doc
  );
}

function isIgnoredChrome(el: HtmlElement): boolean {
  if (el.attrs.id === "comp-next-nav") return true;
  if (el.attrs["aria-hidden"] === "true") return true;
  if (el.tag === "script" || el.tag === "style" || el.tag === "nav" || el.tag === "footer") return true;
  return hasClassMatching(
    el,
    /^(?:p-article-meta|p-article-rating|p-article-interact|p-article-social|ad-container|ad-bin|ddb-footer|_sidebar|sidebar-menu)/i
  );
}

export interface PreScanResult {
  /** `anchorLower` → clean heading text */
  anchors: Map<string, string>;
  /** Entity display titles discovered in this chapter (`Acid Splash`, `Aboleth`, `Amulet of Health`). */
  entities: string[];
}

/**
 * Fast first pass over a chapter's HTML to gather `#anchor` → heading mappings
 * and entity names so cross-chapter links and self-book tooltips resolve cleanly.
 */
export function preScanChapterHtml(html: string): PreScanResult {
  const anchors = new Map<string, string>();
  const entities = new Set<string>();
  const root = findArticleRoot(parseHtml(html));

  const recordAnchor = (id: string | undefined, text: string) => {
    const clean = cleanHeadingText(text);
    if (id && clean && !anchors.has(id.toLowerCase())) anchors.set(id.toLowerCase(), clean);
  };

  for (const el of findAll(root, (e) => !isIgnoredChrome(e))) {
    const lvl = headingLevelOfTag(el.tag);
    if (lvl > 0) {
      const txt = cleanHeadingText(textOf(el));
      recordAnchor(el.attrs.id, txt);
      const tip = findFirst(
        el,
        (c) =>
          c.tag === "a" && hasClassMatching(c, /^(?:spell-tooltip|monster-tooltip|magic-item-tooltip|item-tooltip)$/i)
      );
      if (tip && txt) entities.add(txt);
    } else if (isStatblockElement(el)) {
      const h = findFirst(el, (c) => headingLevelOfTag(c.tag) > 0 || hasClass(c, "Stat-Block-Styles_Stat-Block-Title"));
      if (h) {
        const txt = cleanHeadingText(textOf(h));
        if (txt) {
          recordAnchor(el.attrs.id ?? h.attrs.id, txt);
          entities.add(txt);
        }
      }
    } else if (el.tag === "p" && hasClass(el, "Stat-Block-Styles_Stat-Block-Title")) {
      const txt = cleanHeadingText(textOf(el));
      if (txt) {
        recordAnchor(el.attrs.id, txt);
        entities.add(txt);
      }
    } else if (el.tag === "aside" && el.attrs.id) {
      const firstP = findFirst(el, (c) => c.tag === "p" || headingLevelOfTag(c.tag) > 0);
      if (firstP) recordAnchor(el.attrs.id, textOf(firstP));
    }
  }

  return { anchors, entities: [...entities] };
}

interface ParseEnv {
  chapterNum: number;
  chapterTitle: string;
  baseUrl: string;
  linkCtx?: BookLinkContext;
  images: DdbImageSource[];
  imageByUrl: Map<string, DdbImageSource>;
  nextImageIndex: () => number;
}

function registerImage(
  env: ParseEnv,
  fullUrl: string,
  fallbackUrl: string | undefined,
  wide: boolean,
  alt?: string
): Extract<Block, { type: "image" }> | null {
  const cleanFull = resolveDdbUrl(fullUrl, env.baseUrl);
  if (!cleanFull || /^data:/i.test(cleanFull) || DRESSING_URL.test(cleanFull)) return null;
  let rec = env.imageByUrl.get(cleanFull);
  if (!rec) {
    const n = env.nextImageIndex();
    const key = `ch${String(env.chapterNum).padStart(2, "0")}-img${String(n).padStart(4, "0")}.webp`;
    rec = {
      key,
      url: cleanFull,
      fallbackUrl: fallbackUrl ? resolveDdbUrl(fallbackUrl, env.baseUrl) : undefined,
      wide,
      alt: alt?.trim() || undefined,
    };
    env.imageByUrl.set(cleanFull, rec);
    env.images.push(rec);
  } else if (wide && !rec.wide) {
    rec.wide = true;
  }
  return {
    type: "image",
    file: rec.key,
    page: env.chapterNum,
    wide,
    pxW: wide ? 1200 : 400,
    pxH: wide ? 600 : 400,
  };
}

function imageBlockFromElement(el: HtmlElement, env: ParseEnv): Extract<Block, { type: "image" }> | null {
  if (el.tag === "a" && (hasClass(el, "ddb-lightbox-outer") || el.attrs["data-lightbox"])) {
    const img = findFirst(el, (c) => c.tag === "img");
    const href = el.attrs.href ?? img?.attrs.src;
    if (!href) return null;
    if (hasClass(el, "view-cover-art") && !img) return null;
    const wide =
      hasClass(el, "compendium-image-center") ||
      hasClass(el, "compendium-image-full") ||
      (img ? hasClassMatching(img, /banner|center|full/i) : false);
    return registerImage(env, href, img?.attrs.src, wide, img?.attrs.alt || el.attrs["data-title"]);
  }
  if (el.tag === "figure") {
    const link = findFirst(el, (c) => c.tag === "a" && !!c.attrs.href);
    const img = findFirst(el, (c) => c.tag === "img" && !!c.attrs.src);
    const full = link?.attrs.href ?? img?.attrs.src;
    if (!full) return null;
    const wide =
      hasClassMatching(el, /center|full|wide|banner/i) ||
      (link ? hasClassMatching(link, /center|full|banner/i) : false) ||
      (img ? hasClassMatching(img, /center|full|banner/i) : false);
    return registerImage(env, full, img?.attrs.src, wide, img?.attrs.alt);
  }
  if (el.tag === "img" && el.attrs.src) {
    const wide = hasClassMatching(el, /center|full|wide|banner/i);
    return registerImage(env, el.attrs.src, undefined, wide, el.attrs.alt);
  }
  return null;
}

function extractInline(
  nodes: HtmlNode[],
  env: ParseEnv,
  style: { bold: boolean; italic: boolean },
  allowLinks: boolean,
  sideImages?: Block[]
): Span[] {
  const spans: Span[] = [];
  const push = (text: string, bold: boolean, italic: boolean) => {
    if (!text) return;
    const norm = text.replace(/[\r\n\t]+/g, " ");
    const last = spans[spans.length - 1];
    if (last && last.bold === bold && last.italic === italic) last.text += norm;
    else spans.push({ text: norm, bold, italic });
  };

  const walk = (node: HtmlNode, b: boolean, it: boolean) => {
    if (node.kind === "text") {
      push(node.text, b, it);
      return;
    }
    if (isIgnoredChrome(node)) return;
    if (node.tag === "br") {
      push(" ", b, it);
      return;
    }

    const imgBlock = imageBlockFromElement(node, env);
    if (imgBlock) {
      sideImages?.push(imgBlock);
      return;
    }

    const classes = classList(node);
    const nextBold = b || node.tag === "strong" || node.tag === "b" || classes.some((c) => BOLD_CLASS.test(c));
    const nextItalic = it || node.tag === "em" || node.tag === "i" || classes.some((c) => ITALIC_CLASS.test(c));

    if (node.tag === "a") {
      const display = textOf(node).replace(/\s+/g, " ").trim();
      if (!display) return;
      if (allowLinks && env.linkCtx) {
        const wiki = resolveAnchorElement(node, display, env.linkCtx);
        if (wiki) {
          push(wiki, nextBold, nextItalic);
          return;
        }
      }
      for (const child of node.children) walk(child, nextBold, nextItalic);
      return;
    }

    for (const child of node.children) walk(child, nextBold, nextItalic);
  };

  for (const n of nodes) walk(n, style.bold, style.italic);

  // Trim outer whitespace while preserving inner spacing
  if (spans.length > 0) {
    spans[0].text = spans[0].text.replace(/^\s+/, "");
    spans[spans.length - 1].text = spans[spans.length - 1].text.replace(/\s+$/, "");
  }
  return spans.filter((s) => s.text.length > 0);
}

function spansPlain(spans: Span[]): string {
  return spans
    .map((s) => s.text)
    .join("")
    .replace(/\s+/g, " ")
    .trim();
}

/** Normalizes 2024 spell subtitle lines (`Level 2 Abjuration (Bard, Cleric)`) and preserves italic emphasis. */
function paraFromElement(el: HtmlElement, env: ParseEnv, allowLinks = true, sideImages?: Block[]): Block | null {
  const classes = classList(el);
  const forceItalic = classes.some((c) => ITALIC_CLASS.test(c));
  const forceBold = classes.some((c) => BOLD_CLASS.test(c));
  const spans = extractInline(el.children, env, { bold: forceBold, italic: forceItalic }, allowLinks, sideImages);
  const text = spansPlain(spans);
  if (!text) return null;
  return { type: "para", spans, page: env.chapterNum };
}

function parseTableElement(tableEl: HtmlElement, env: ParseEnv): Block[] {
  const out: Block[] = [];
  let caption: string | undefined;
  const captionEl = findFirst(tableEl, (c) => c.tag === "caption");
  if (captionEl) {
    caption = cleanHeadingText(textOf(captionEl));
  }

  const trList: HtmlElement[] = [];
  const collectRows = (container: HtmlElement) => {
    for (const child of container.children) {
      if (child.kind !== "element") continue;
      if (child.tag === "tr") trList.push(child);
      else if (child.tag === "thead" || child.tag === "tbody" || child.tag === "tfoot") collectRows(child);
    }
  };
  collectRows(tableEl);
  if (!trList.length) return out;

  // Expand colspan and rowspan into a rectangular string[][] grid
  const grid: string[][] = [];
  const pendingRowspan: Array<{ remaining: number; text: string } | undefined> = [];

  for (const tr of trList) {
    const row: string[] = [];
    let col = 0;
    const consumePending = () => {
      while (pendingRowspan[col] && (pendingRowspan[col]?.remaining ?? 0) > 0) {
        row[col] = pendingRowspan[col]?.text ?? "";
        pendingRowspan[col]!.remaining--;
        if (pendingRowspan[col]!.remaining <= 0) pendingRowspan[col] = undefined;
        col++;
      }
    };
    consumePending();

    for (const cell of tr.children) {
      if (cell.kind !== "element" || (cell.tag !== "td" && cell.tag !== "th")) continue;
      consumePending();
      const spans = extractInline(cell.children, env, { bold: false, italic: false }, true);
      const cellText = renderSpansInline(spans);
      const colspan = Math.max(1, Math.min(20, parseInt(cell.attrs.colspan ?? "1", 10) || 1));
      const rowspan = Math.max(1, Math.min(50, parseInt(cell.attrs.rowspan ?? "1", 10) || 1));
      for (let k = 0; k < colspan; k++) {
        const val = k === 0 ? cellText : "";
        row[col] = val;
        if (rowspan > 1) pendingRowspan[col] = { remaining: rowspan - 1, text: val };
        col++;
      }
    }
    consumePending();
    if (row.some((c) => c.trim().length > 0)) grid.push(row);
  }

  if (grid.length > 0) {
    out.push({
      type: "table",
      caption: caption || undefined,
      rows: grid,
      page: env.chapterNum,
    });
  }
  return out;
}

/** Renders `Span[]` to lightweight inline markdown for table cells. */
function renderSpansInline(spans: Span[]): string {
  let out = "";
  for (const s of spans) {
    const t = s.text;
    if (!t.trim()) {
      out += t;
      continue;
    }
    const mark = s.bold && s.italic ? "***" : s.bold ? "**" : s.italic ? "*" : "";
    if (!mark) {
      out += t;
      continue;
    }
    const lead = t.match(/^\s*/)?.[0] ?? "";
    const trail = t.match(/\s*$/)?.[0] ?? "";
    out += `${lead}${mark}${t.trim()}${mark}${trail}`;
  }
  return out.replace(/\s+/g, " ").trim();
}

function parseListElement(listEl: HtmlElement, env: ParseEnv): Block[] {
  const ordered = listEl.tag === "ol";
  const items: Span[][] = [];
  const trailing: Block[] = [];

  const addListItems = (ul: HtmlElement) => {
    for (const child of ul.children) {
      if (child.kind !== "element") continue;
      if (child.tag === "ul" || child.tag === "ol") {
        // D&D Beyond occasionally nests `<ul>` directly inside `<ul>`
        addListItems(child);
        continue;
      }
      if (child.tag !== "li") continue;
      const inlineNodes: HtmlNode[] = [];
      for (const liChild of child.children) {
        if (liChild.kind === "element" && (liChild.tag === "ul" || liChild.tag === "ol")) {
          addListItems(liChild);
        } else if (liChild.kind === "element" && liChild.tag === "p") {
          if (inlineNodes.length) inlineNodes.push({ kind: "text", text: " " });
          inlineNodes.push(...liChild.children);
        } else {
          inlineNodes.push(liChild);
        }
      }
      const spans = extractInline(inlineNodes, env, { bold: false, italic: false }, true, trailing);
      if (spansPlain(spans)) items.push(spans);
    }
  };

  addListItems(listEl);
  const out: Block[] = [];
  if (items.length > 0) out.push({ type: "list", ordered, items, page: env.chapterNum });
  out.push(...trailing);
  return out;
}

/** splits 2024 `Immunities` into damage immunities + condition immunities so `entities.ts` maps both. */
function expand2024Immunities(value: string): Array<[string, string]> {
  const semi = value.split(/\s*;\s*/);
  if (semi.length >= 2) {
    const out: Array<[string, string]> = [];
    if (semi[0].trim()) out.push(["Damage Immunities", semi[0].trim()]);
    if (semi.slice(1).join("; ").trim()) out.push(["Condition Immunities", semi.slice(1).join("; ").trim()]);
    return out;
  }
  const tokens = value
    .split(/\s*,\s*/)
    .map((t) => t.trim().toLowerCase())
    .filter(Boolean);
  if (tokens.length > 0 && tokens.every((t) => CONDITION_NAMES.has(t))) {
    return [["Condition Immunities", value]];
  }
  return [["Damage Immunities", value]];
}

function parseStatblockElement(statEl: HtmlElement, env: ParseEnv, parentHeadingLevel: number): Block[] {
  const out: Block[] = [];
  const plainPara = (text: string, italic = false, bold = false): Block => ({
    type: "para",
    spans: [{ text, bold, italic }],
    page: env.chapterNum,
  });

  // 1. Find creature name and heading rank
  let creatureName = "";
  let level = Math.min(5, Math.max(2, parentHeadingLevel + 1));
  let titleEl: HtmlElement | null = null;

  for (const child of statEl.children) {
    if (child.kind !== "element") continue;
    const hLvl = headingLevelOfTag(child.tag);
    if (hLvl > 0) {
      titleEl = child;
      creatureName = cleanHeadingText(textOf(child));
      level = hLvl;
      break;
    }
    if (
      (child.tag === "p" || child.tag === "div") &&
      hasClassMatching(child, /^(?:Stat-Block-Styles_Stat-Block-Title|mon-stat-block__name)/i)
    ) {
      titleEl = child;
      creatureName = cleanHeadingText(textOf(child));
      break;
    }
  }
  if (!creatureName) return out;

  out.push({ type: "heading", level, text: creatureName, style: `h${level}`, page: env.chapterNum });

  // 2. Walk statblock children in order
  let inFeatures = false;
  let pendingSpellList: Span[][] = [];
  const flushSpellList = () => {
    if (pendingSpellList.length > 0) {
      out.push({ type: "list", ordered: false, items: pendingSpellList, page: env.chapterNum });
      pendingSpellList = [];
    }
  };

  for (const child of statEl.children) {
    if (child.kind !== "element" || child === titleEl || isIgnoredChrome(child)) continue;

    const imgBlock = imageBlockFromElement(child, env);
    if (imgBlock) {
      imgBlock.wide = false;
      out.push(imgBlock);
      continue;
    }

    // 2024 ability scores + saves dual tables (`div.stats`)
    if (child.tag === "div" && hasClass(child, "stats")) {
      const abilities: Array<{ name: string; score: string; mod: string; save: string }> = [];
      for (const tr of findAll(child, (e) => e.tag === "tr")) {
        const cells = tr.children
          .filter((c): c is HtmlElement => c.kind === "element" && (c.tag === "th" || c.tag === "td"))
          .map((c) => textOf(c).replace(/\s+/g, " ").trim());
        if (cells.length >= 3 && /^(?:str|dex|con|int|wis|cha)$/i.test(cells[0])) {
          abilities.push({
            name: cells[0].toUpperCase(),
            score: cells[1],
            mod: cells[2],
            save: cells[3] ?? cells[2],
          });
        }
      }
      if (abilities.length === 6) {
        out.push({
          type: "table",
          rows: [abilities.map((a) => a.name), abilities.map((a) => `${a.score} (${a.mod})`)],
          page: env.chapterNum,
        });
        const profSaves = abilities
          .filter((a) => a.save && a.save.replace(/[−–—]/g, "-") !== a.mod.replace(/[−–—]/g, "-"))
          .map((a) => `${a.name.charAt(0)}${a.name.slice(1).toLowerCase()} ${a.save}`);
        if (profSaves.length > 0) {
          out.push(plainPara(`Saving Throws ${profSaves.join(", ")}`));
        }
      }
      continue;
    }

    // 2014 ability scores grid (`div.stat-block-ability-scores`)
    if (child.tag === "div" && hasClass(child, "stat-block-ability-scores")) {
      const abilities: Array<{ name: string; val: string }> = [];
      for (const stat of child.children) {
        if (stat.kind !== "element" || !hasClass(stat, "stat-block-ability-scores-stat")) continue;
        const head = findFirst(stat, (e) => hasClass(e, "stat-block-ability-scores-heading"));
        const score = findFirst(stat, (e) => hasClass(e, "stat-block-ability-scores-score"));
        const mod = findFirst(stat, (e) => hasClass(e, "stat-block-ability-scores-modifier"));
        const name = (head ? textOf(head) : "").trim().toUpperCase();
        const val = score && mod ? `${textOf(score).trim()} ${textOf(mod).trim()}` : textOf(stat).trim();
        if (name) abilities.push({ name, val });
      }
      if (abilities.length === 6) {
        out.push({
          type: "table",
          rows: [abilities.map((a) => a.name), abilities.map((a) => a.val)],
          page: env.chapterNum,
        });
      }
      continue;
    }

    // 2022–2023 ability scores grid (`div.monster--stats` with 12 `<p>` children: STR, 27 (+8), ...)
    if (child.tag === "div" && hasClass(child, "monster--stats")) {
      const ps = child.children
        .filter((c): c is HtmlElement => c.kind === "element" && (c.tag === "p" || c.tag === "div" || c.tag === "span"))
        .map((c) => textOf(c).replace(/\s+/g, " ").trim())
        .filter(Boolean);
      const abilities: Array<{ name: string; val: string }> = [];
      for (let k = 0; k + 1 < ps.length; k += 2) {
        if (/^(?:str|dex|con|int|wis|cha)$/i.test(ps[k])) {
          abilities.push({ name: ps[k].toUpperCase(), val: ps[k + 1] });
        }
      }
      if (abilities.length === 6) {
        out.push({
          type: "table",
          rows: [abilities.map((a) => a.name), abilities.map((a) => a.val)],
          page: env.chapterNum,
        });
      }
      continue;
    }

    // Group headers (`Traits`, `Actions`, `Bonus Actions`, `Reactions`, `Legendary Actions`)
    if (
      hasClass(child, "monster-header") ||
      hasClass(child, "monster--action-header") ||
      hasClass(child, "Stat-Block-Styles_Stat-Block-Heading") ||
      headingLevelOfTag(child.tag) > 0
    ) {
      flushSpellList();
      const hdr = textOf(child).replace(/\s+/g, " ").trim();
      if (hdr) {
        inFeatures = true;
        out.push(plainPara(hdr, false, true));
      }
      continue;
    }

    if (child.tag === "p" || child.tag === "div") {
      const rawText = textOf(child).replace(/\s+/g, " ").trim();
      if (!rawText) continue;

      if (!inFeatures) {
        // Type/alignment metadata line (`Large Aberration, Lawful Evil`)
        if (
          hasClass(child, "Stat-Block-Styles_Stat-Block-Metadata") ||
          /^(?:tiny|small|medium|large|huge|gargantuan)\b/i.test(rawText)
        ) {
          out.push(plainPara(rawText, true));
          continue;
        }

        // 2024 `AC 17 Initiative +7 (17)`
        const acInit = rawText.match(/^(?:AC|Armor Class)\s+(.+?)(?:\s+Initiative\s+(.+))?$/i);
        if (acInit) {
          out.push(plainPara(`Armor Class ${acInit[1].trim()}`));
          if (acInit[2]?.trim()) out.push(plainPara(`Initiative ${acInit[2].trim()}`));
          continue;
        }

        // 2024 `HP 150 (20d10 + 40)`
        const hp = rawText.match(/^(?:HP|Hit Points)\s+(.+)$/i);
        if (hp) {
          out.push(plainPara(`Hit Points ${hp[1].trim()}`));
          continue;
        }

        // 2024 `CR 10 (XP 5,900; PB +4)` or 2014 `Challenge 10 (5,900 XP)`
        const cr = rawText.match(/^(?:CR|Challenge)\s+(.+)$/i);
        if (cr) {
          out.push(plainPara(`Challenge ${cr[1].trim()}`));
          inFeatures = true;
          continue;
        }

        // 2024 `Vulnerabilities` / `Resistances` / `Immunities`
        const vuln = rawText.match(/^Vulnerabilities\s+(.+)$/i);
        if (vuln) {
          out.push(plainPara(`Damage Vulnerabilities ${vuln[1].trim()}`));
          continue;
        }
        const res = rawText.match(/^Resistances\s+(.+)$/i);
        if (res) {
          out.push(plainPara(`Damage Resistances ${res[1].trim()}`));
          continue;
        }
        const imm = rawText.match(/^Immunities\s+(.+)$/i);
        if (imm) {
          for (const [k, v] of expand2024Immunities(imm[1].trim())) out.push(plainPara(`${k} ${v}`));
          continue;
        }

        // Standard stat lines (`Speed`, `Saving Throws`, `Skills`, `Gear`, `Damage ...`, `Condition Immunities`, `Senses`, `Languages`)
        if (
          /^(?:Speed|Saving Throws|Skills|Gear|Damage (?:Vulnerabilities|Resistances|Immunities)|Condition Immunities|Senses|Languages)\s+/i.test(
            rawText
          )
        ) {
          out.push(plainPara(rawText));
          continue;
        }
      }

      // Drop Legendary Actions boilerplate paragraph (rendered automatically by `stat.monster`)
      if (hasClass(child, "legendary-actions") || LEGENDARY_BOILERPLATE.test(rawText)) {
        continue;
      }

      // Spellcasting frequency lines (`At Will: ...`, `1/Day Each: ...`) stay grouped inside Spellcasting as a list
      if (SPELL_LIST_LINE.test(rawText)) {
        const spans = extractInline(child.children, env, { bold: false, italic: false }, true);
        if (spans.length) pendingSpellList.push(spans);
        continue;
      }

      flushSpellList();
      inFeatures = true;
      const sideImgs: Block[] = [];
      const p = paraFromElement(child, env, true, sideImgs);
      if (p) out.push(p);
      out.push(...sideImgs);
      continue;
    }

    if (child.tag === "ul" || child.tag === "ol") {
      flushSpellList();
      out.push(...parseListElement(child, env));
    } else if (child.tag === "table") {
      flushSpellList();
      out.push(...parseTableElement(child, env));
    }
  }

  flushSpellList();
  return out;
}

function parseSidebarElement(el: HtmlElement, env: ParseEnv): Block | null {
  const isQuoteBox = hasClassMatching(el, /^(?:text--quote-box|epigraph|read-aloud)/i);
  const isCharacterNote = hasClassMatching(el, /^text--[a-z0-9-]+-notes/i);
  const isTornPaper = hasClass(el, "block-torn-paper");

  let title: string | undefined;
  const innerBlocks: Block[] = [];

  for (let i = 0; i < el.children.length; i++) {
    const child = el.children[i];
    if (child.kind !== "element" || isIgnoredChrome(child)) continue;
    const hLvl = headingLevelOfTag(child.tag);
    if (
      !isQuoteBox &&
      !isCharacterNote &&
      !title &&
      innerBlocks.length === 0 &&
      (hLvl > 0 || (!isTornPaper && child.tag === "p"))
    ) {
      const candidate = textOf(child).replace(/\s+/g, " ").trim();
      // In `<aside class="text--rules-sidebar">`, the first `<p>` is the sidebar's short title
      if (hLvl > 0 || (candidate.length > 0 && candidate.length <= 80 && !/[.!?]$/.test(candidate))) {
        title = candidate;
        continue;
      }
    }
    innerBlocks.push(...walkContainerChildren([child], env, 3));
  }

  if (!innerBlocks.length) return null;

  // Signed trailing line (`—Asteria`, `−Asteria`, `-- Tasha`) turns into a named `note` callout
  const last = innerBlocks[innerBlocks.length - 1];
  if (last?.type === "para" && innerBlocks.length >= 2) {
    const sig = spansPlain(last.spans).match(/^[—–−-]{1,2}\s*([A-Z][A-Za-z'’ .-]{1,50})$/);
    if (sig) {
      return {
        type: "side",
        preset: "note",
        title: sig[1].trim(),
        blocks: innerBlocks.slice(0, -1),
        page: env.chapterNum,
      };
    }
  }

  if (isCharacterNote) {
    const charMatch = classList(el)
      .map((c) => c.match(/^text--([a-z]+)-notes/i)?.[1])
      .find(Boolean);
    const charTitle = charMatch ? `${charMatch.charAt(0).toUpperCase()}${charMatch.slice(1).toLowerCase()}` : title;
    return {
      type: "side",
      preset: "note",
      title: charTitle,
      blocks: innerBlocks,
      page: env.chapterNum,
    };
  }

  return {
    type: "side",
    preset: isQuoteBox ? "quote" : "rules",
    title: isQuoteBox ? undefined : title,
    blocks: innerBlocks,
    page: env.chapterNum,
  };
}

function parseBlockquoteElement(el: HtmlElement, env: ParseEnv): Block | null {
  if (hasClass(el, "compendium-toc-blockquote")) return null;
  const inner = walkContainerChildren(el.children, env, 3);
  if (!inner.length) return null;

  // Detect signed character commentary notes (e.g., `—Asteria`, `−Asteria`, `-- Tasha` in TBOMT / TCoE / XGtE)
  const last = inner[inner.length - 1];
  if (last?.type === "para") {
    const txt = spansPlain(last.spans);
    const sig = txt.match(/^[—–−-]{1,2}\s*([A-Z][A-Za-z'’ .-]{1,50})$/);
    if (sig && inner.length >= 2) {
      return {
        type: "side",
        preset: "note",
        title: sig[1].trim(),
        blocks: inner.slice(0, -1),
        page: env.chapterNum,
      };
    }
  }

  return {
    type: "side",
    preset: "quote",
    blocks: inner,
    page: env.chapterNum,
  };
}

function walkContainerChildren(nodes: HtmlNode[], env: ParseEnv, currentHeadingLevel: number): Block[] {
  const out: Block[] = [];
  let headingLevel = currentHeadingLevel;

  for (const node of nodes) {
    if (node.kind !== "element" || isIgnoredChrome(node)) continue;

    if (node.tag === "hr") continue;

    const directImg = imageBlockFromElement(node, env);
    if (directImg) {
      out.push(directImg);
      continue;
    }

    if (isStatblockElement(node)) {
      out.push(...parseStatblockElement(node, env, headingLevel));
      continue;
    }

    if (isSidebarElement(node)) {
      const side = parseSidebarElement(node, env);
      if (side) out.push(side);
      continue;
    }

    if (node.tag === "blockquote") {
      const quote = parseBlockquoteElement(node, env);
      if (quote) out.push(quote);
      continue;
    }

    const hLvl = headingLevelOfTag(node.tag);
    if (hLvl > 0) {
      const sideImgs: Block[] = [];
      // Extract any embedded image inside heading, then read clean heading text
      extractInline(node.children, env, { bold: false, italic: false }, false, sideImgs);
      const rawText = cleanHeadingText(textOf(node));
      if (rawText) {
        const isCaption = CAPTION.test(rawText);
        headingLevel = hLvl;
        out.push({
          type: "heading",
          level: hLvl,
          text: rawText,
          page: env.chapterNum,
          style: `h${hLvl}`,
          caption: isCaption || undefined,
        });
      }
      out.push(...sideImgs);
      continue;
    }

    if (node.tag === "table") {
      out.push(...parseTableElement(node, env));
      continue;
    }

    if (node.tag === "ul" || node.tag === "ol") {
      out.push(...parseListElement(node, env));
      continue;
    }

    if (node.tag === "p") {
      const sideImgs: Block[] = [];
      const p = paraFromElement(node, env, true, sideImgs);
      // Put floated/inline images right before or after their paragraph cleanly
      if (sideImgs.length > 0 && sideImgs.every((b) => b.type === "image" && !b.wide)) {
        out.push(...sideImgs);
        if (p) out.push(p);
      } else {
        if (p) out.push(p);
        out.push(...sideImgs);
      }
      continue;
    }

    // Transparent layout wrappers (`div.spell-components`, `div.flexible-quad-column`, `section`, etc.)
    out.push(...walkContainerChildren(node.children, env, headingLevel));
  }

  return out;
}

export interface ParsedDdbChapter {
  blocks: Block[];
  images: DdbImageSource[];
}

export function parseChapterHtml(
  html: string,
  options: {
    chapterNum: number;
    chapterTitle: string;
    chapterUrl: string;
    finalUrl?: string;
    linkCtx?: BookLinkContext;
    nextImageIndex: () => number;
  }
): ParsedDdbChapter {
  const gate = detectPageGate(html, options.finalUrl ?? options.chapterUrl);
  if (gate) throw new Error(gate.message);

  const doc = parseHtml(html);
  const article = findArticleRoot(doc);
  const env: ParseEnv = {
    chapterNum: options.chapterNum,
    chapterTitle: options.chapterTitle,
    baseUrl: options.finalUrl ?? options.chapterUrl,
    linkCtx: options.linkCtx,
    images: [],
    imageByUrl: new Map(),
    nextImageIndex: options.nextImageIndex,
  };

  const rawBlocks = walkContainerChildren(article.children, env, 1);

  // Normalize heading hierarchy so top-level sections inside a chapter start at level 1+
  // and drop a leading h1 that merely repeats the chapter's own title (`Ch. 2: Key` / `Key`).
  const blocks = normalizeChapterBlocks(rawBlocks, options.chapterTitle);
  return { blocks, images: env.images };
}

function bareKey(s: string): string {
  return s
    .toLowerCase()
    .replace(/^ch(?:apter)?\.?\s*\d+\s*[:.–—-]?\s*/i, "")
    .replace(/[^a-z0-9]+/g, "");
}

function normalizeChapterBlocks(blocks: Block[], chapterTitle: string): Block[] {
  const out = [...blocks];
  const targetKey = bareKey(chapterTitle);

  // Drop the opening page-title heading when it duplicates the chapter note's own title
  const firstHeadingIdx = out.findIndex((b) => b.type === "heading" && !b.caption);
  if (firstHeadingIdx >= 0 && firstHeadingIdx <= 2) {
    const first = out[firstHeadingIdx];
    if (first.type === "heading" && bareKey(first.text) === targetKey) {
      out.splice(firstHeadingIdx, 1);
    }
  }

  const levels = out
    .filter((b): b is Extract<Block, { type: "heading" }> => b.type === "heading" && !b.caption)
    .map((b) => b.level);
  if (!levels.length) return out;

  const minLevel = Math.min(...levels);
  const shift = minLevel - 1;
  if (shift !== 0) {
    for (const b of out) {
      if (b.type === "heading" && !b.caption) {
        b.level = Math.max(1, b.level - shift);
        b.style = `h${b.level}`;
      }
    }
  }
  return out;
}
