/**
 * Vocabulary terms (`lib/domains/vocabulary/entry.ts`): a link to a vocabulary note reads
 * as plain text. The reader who rests the pointer on it for a while (`hoverDelay`), clicks
 * it, or taps it on a touch screen gets a card with the picture, the word in their own
 * language and what it is; Ctrl/Cmd-click, or the card's button, opens the note.
 *
 * The post-processor swaps each such `<a class="internal-link">` for a
 * `<span class="rpg-vocab-term">`, so neither Obsidian's link colour nor its own hover
 * preview (which listens for `.internal-link`) reaches it. One controller per plugin
 * handles the pointer for every term, in every view, through listeners on the document.
 */

import { MarkdownRenderChild, TFile, type App, type MarkdownPostProcessorContext } from "obsidian";
import { vocabularyEntryOf, type VocabularyEntry } from "lib/domains/vocabulary/entry";

const TERM = "rpg-vocab-term";
const CARD = "rpg-vocab-card";

export interface VocabularyOptions {
  app: App;
  enabled: () => boolean;
  /** How long the pointer rests on a term before its card shows, in ms. */
  hoverDelay: () => number;
}

/** The vocabulary note a link path leads to, with its entry, or null. */
function vocabularyTarget(
  app: App,
  linktext: string,
  sourcePath: string
): { file: TFile; entry: VocabularyEntry } | null {
  const linkpath = linktext.split("#")[0];
  if (!linkpath) return null;
  const file = app.metadataCache.getFirstLinkpathDest(linkpath, sourcePath);
  if (!(file instanceof TFile)) return null;
  const entry = vocabularyEntryOf(app.metadataCache.getFileCache(file)?.frontmatter, file.basename);
  return entry ? { file, entry } : null;
}

function tagAnchor(app: App, anchor: HTMLAnchorElement, sourcePath: string): void {
  const href = anchor.getAttribute("data-href");
  if (!href || !anchor.parentNode) return;
  const target = vocabularyTarget(app, href, sourcePath);
  if (!target) return;
  const span = document.createElement("span");
  span.className = TERM;
  span.textContent = anchor.textContent;
  span.dataset.vocabPath = target.file.path;
  span.dataset.vocabSource = sourcePath;
  anchor.replaceWith(span);
}

function tagAll(app: App, root: HTMLElement, sourcePath: string): void {
  if (root.matches?.("a.internal-link[data-href]")) {
    tagAnchor(app, root as HTMLAnchorElement, sourcePath);
    return;
  }
  for (const a of Array.from(root.querySelectorAll<HTMLAnchorElement>("a.internal-link[data-href]"))) {
    tagAnchor(app, a, sourcePath);
  }
}

/** Reading view, previews, embeds and the plugin's own rendered markdown (the log's prose). */
export function buildVocabularyProcessor({ app, enabled }: VocabularyOptions) {
  return (el: HTMLElement, ctx: MarkdownPostProcessorContext): void => {
    if (!enabled()) return;
    tagAll(app, el, ctx.sourcePath);
    // Blocks that mount React inside the section paint later: tag their links as they come.
    const observer = new MutationObserver((mutations) => {
      if (!enabled()) return;
      for (const m of mutations) {
        for (const node of Array.from(m.addedNodes)) {
          if (node instanceof HTMLElement) tagAll(app, node, ctx.sourcePath);
        }
      }
    });
    observer.observe(el, { childList: true, subtree: true });
    ctx.addChild(
      new (class extends MarkdownRenderChild {
        onunload(): void {
          observer.disconnect();
        }
      })(el)
    );
  };
}

/** Builds the card's contents for one term. */
function fillCard(app: App, card: HTMLElement, file: TFile, entry: VocabularyEntry, open: (e: MouseEvent) => void) {
  card.replaceChildren();
  if (entry.image) {
    const img = app.metadataCache.getFirstLinkpathDest(entry.image, file.path);
    if (img instanceof TFile) {
      const figure = card.appendChild(document.createElement("div"));
      figure.className = `${CARD}-picture`;
      const el = figure.appendChild(document.createElement("img"));
      el.src = app.vault.getResourcePath(img);
      el.alt = entry.term;
      el.loading = "eager";
    }
  }
  const body = card.appendChild(document.createElement("div"));
  body.className = `${CARD}-body`;
  const head = body.appendChild(document.createElement("div"));
  head.className = `${CARD}-head`;
  const term = head.appendChild(document.createElement("span"));
  term.className = `${CARD}-term`;
  term.textContent = entry.term;
  if (entry.translation) {
    const tr = head.appendChild(document.createElement("span"));
    tr.className = `${CARD}-translation`;
    tr.textContent = entry.translation;
  }
  if (entry.summary) {
    const p = body.appendChild(document.createElement("p"));
    p.className = `${CARD}-summary`;
    p.textContent = entry.summary;
  }
  const foot = body.appendChild(document.createElement("div"));
  foot.className = `${CARD}-foot`;
  const credit = foot.appendChild(document.createElement("span"));
  credit.className = `${CARD}-credit`;
  credit.textContent = entry.credit ?? "";
  const button = foot.appendChild(document.createElement("button"));
  button.className = `${CARD}-open`;
  button.type = "button";
  button.textContent = "Open note";
  button.addEventListener("click", open);
}

/** Places the card under the term, or over it when there's no room below, inside the window. */
function place(card: HTMLElement, term: HTMLElement): void {
  const r = term.getBoundingClientRect();
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const width = Math.min(320, vw - 16);
  card.style.width = `${width}px`;
  const left = Math.max(8, Math.min(r.left + r.width / 2 - width / 2, vw - width - 8));
  card.style.left = `${left}px`;
  const height = card.offsetHeight;
  const below = r.bottom + 6;
  if (below + height <= vh - 8 || r.top - 6 - height < 8) {
    card.style.top = `${Math.max(8, Math.min(below, vh - height - 8))}px`;
  } else {
    card.style.top = `${r.top - 6 - height}px`;
  }
}

/**
 * Listens on the document for every term: a resting mouse opens the card after the delay,
 * a click or a tap at once; leaving the term and the card, Escape, a scroll or a tap
 * elsewhere closes it. Returns a function that removes the listeners and the card.
 */
export function installVocabularyCards({ app, enabled, hoverDelay }: VocabularyOptions): () => void {
  let card: HTMLElement | null = null;
  let shownFor: HTMLElement | null = null;
  let openTimer: number | undefined;
  let closeTimer: number | undefined;
  let lastPointer = "mouse";

  const termOf = (t: EventTarget | null): HTMLElement | null =>
    t instanceof Element ? (t.closest(`.${TERM}`) as HTMLElement | null) : null;
  const inCard = (t: EventTarget | null): boolean => !!card && t instanceof Node && card.contains(t);

  const clearTimers = () => {
    window.clearTimeout(openTimer);
    window.clearTimeout(closeTimer);
    openTimer = closeTimer = undefined;
  };

  const close = () => {
    clearTimers();
    shownFor?.classList.remove("is-revealed");
    shownFor = null;
    card?.remove();
    card = null;
  };

  const openNote = (term: HTMLElement, newLeaf: boolean) => {
    const path = term.dataset.vocabPath;
    if (!path) return;
    close();
    void app.workspace.openLinkText(path, term.dataset.vocabSource ?? "", newLeaf);
  };

  const show = (term: HTMLElement) => {
    clearTimers();
    if (shownFor === term) return;
    close();
    const file = app.vault.getAbstractFileByPath(term.dataset.vocabPath ?? "");
    if (!(file instanceof TFile)) return;
    const entry = vocabularyEntryOf(app.metadataCache.getFileCache(file)?.frontmatter, file.basename);
    if (!entry) return;
    card = document.body.appendChild(document.createElement("div"));
    card.className = CARD;
    card.setAttribute("role", "tooltip");
    fillCard(app, card, file, entry, (e) => openNote(term, e.metaKey || e.ctrlKey));
    term.classList.add("is-revealed");
    shownFor = term;
    place(card, term);
    // The picture's height is set by the stylesheet, so loading it doesn't move the card,
    // but a theme may not reserve it: place again once it has loaded.
    const placed = card;
    card.querySelector("img")?.addEventListener("load", () => {
      if (card === placed) place(placed, term);
    });
  };

  const scheduleClose = () => {
    window.clearTimeout(closeTimer);
    closeTimer = window.setTimeout(close, 300);
  };

  const onOver = (e: PointerEvent) => {
    if (!enabled()) return;
    if (inCard(e.target)) {
      window.clearTimeout(closeTimer);
      return;
    }
    const term = termOf(e.target);
    if (!term || e.pointerType !== "mouse") return;
    if (term === shownFor) {
      window.clearTimeout(closeTimer);
      return;
    }
    window.clearTimeout(openTimer);
    openTimer = window.setTimeout(() => show(term), Math.max(0, hoverDelay()));
  };

  const onOut = (e: PointerEvent) => {
    const from = termOf(e.target) ?? (inCard(e.target) ? card : null);
    if (!from) return;
    const to = e.relatedTarget;
    if (termOf(to) === from || (from === card && termOf(to) === shownFor) || inCard(to)) return;
    window.clearTimeout(openTimer);
    openTimer = undefined;
    if (card) scheduleClose();
  };

  const onDown = (e: PointerEvent) => {
    lastPointer = e.pointerType || "mouse";
    if (card && !inCard(e.target) && !termOf(e.target)) close();
  };

  const onClick = (e: MouseEvent) => {
    if (!enabled()) return;
    const term = termOf(e.target);
    if (!term) return;
    // The term's click is the card's: a row or block around it doesn't get it too.
    e.preventDefault();
    e.stopPropagation();
    if ((e.metaKey || e.ctrlKey) && lastPointer === "mouse") {
      openNote(term, true);
      return;
    }
    if (shownFor === term && lastPointer !== "mouse") close();
    else show(term);
  };

  const onKey = (e: KeyboardEvent) => {
    if (e.key === "Escape" && card) close();
  };
  const onScroll = (e: Event) => {
    if (card && !inCard(e.target)) close();
  };

  document.addEventListener("pointerover", onOver, true);
  document.addEventListener("pointerout", onOut, true);
  document.addEventListener("pointerdown", onDown, true);
  document.addEventListener("click", onClick, true);
  document.addEventListener("keydown", onKey, true);
  document.addEventListener("scroll", onScroll, true);
  return () => {
    document.removeEventListener("pointerover", onOver, true);
    document.removeEventListener("pointerout", onOut, true);
    document.removeEventListener("pointerdown", onDown, true);
    document.removeEventListener("click", onClick, true);
    document.removeEventListener("keydown", onKey, true);
    document.removeEventListener("scroll", onScroll, true);
    close();
  };
}
