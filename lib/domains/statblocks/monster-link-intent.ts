/**
 * Tracks recent `[[Alias]]` / `[[Note|Variant]]` link hovers and clicks in Obsidian,
 * and inspects `.internal-embed` transclusion attributes (`src` / `alt`), so consolidated
 * multi-rank / multi-theme `rpg stat.monster` cards open directly on the referenced rank or theme
 * in hover previews, link navigation, and native `![[...]]` embeds.
 */

import type { StatMonsterRank, StatMonsterTheme } from "./types";

export interface MonsterLinkHint {
  href: string;
  label: string;
  resolvedPath?: string;
  at: number;
}

const HOVER_TTL_MS = 4000;
const CLICK_TTL_MS = 2500;

let lastHoverHint: MonsterLinkHint | null = null;
let lastClickHint: MonsterLinkHint | null = null;

export function recordMonsterHoverHint(hint: MonsterLinkHint): void {
  lastHoverHint = hint;
}

export function recordMonsterClickHint(hint: MonsterLinkHint): void {
  lastClickHint = hint;
}

export function clearMonsterLinkHints(): void {
  lastHoverHint = null;
  lastClickHint = null;
}

export function peekMonsterHoverHint(sourcePath?: string, now = Date.now()): MonsterLinkHint | null {
  if (!lastHoverHint) return null;
  if (now - lastHoverHint.at > HOVER_TTL_MS) return null;
  if (sourcePath && lastHoverHint.resolvedPath && lastHoverHint.resolvedPath !== sourcePath) return null;
  return lastHoverHint;
}

export function consumeMonsterClickHint(sourcePath?: string, now = Date.now()): MonsterLinkHint | null {
  if (!lastClickHint) return null;
  if (now - lastClickHint.at > CLICK_TTL_MS) {
    lastClickHint = null;
    return null;
  }
  if (sourcePath && lastClickHint.resolvedPath && lastClickHint.resolvedPath !== sourcePath) return null;
  const hit = lastClickHint;
  lastClickHint = null;
  return hit;
}

function normToken(s: string): string {
  return s
    .replace(/\.md$/i, "")
    .split("/")
    .pop()!
    .split("#")[0]
    .replace(/\s*[ºᴷᴰᴴ]$/u, "")
    .trim()
    .toLowerCase();
}

/**
 * Matches a link/embed hint token (`"Archmage"`, `"Bandit Captain"`, `"Frost Mage ᴷ"`) against
 * a monster's parsed `themes` and `ranks`. Returns `{ themeKey?, cr? }` when a specific variant
 * matches, or `null` when nothing matches.
 */
export function matchVariantFromProps(
  candidates: Array<string | null | undefined>,
  options: {
    baseName: string;
    mainCr?: string;
    ranks?: StatMonsterRank[];
    themes?: StatMonsterTheme[];
  }
): { themeKey?: string; cr?: string } | null {
  const { baseName, mainCr, ranks, themes } = options;

  for (const raw of candidates) {
    if (!raw || !raw.trim()) continue;
    const token = normToken(raw);
    if (!token) continue;

    if (themes && themes.length > 0) {
      // Exact rank name/label match across themes (non-default themes checked too)
      for (const t of themes) {
        for (const r of t.ranks ?? []) {
          const rName = r.name ? normToken(r.name) : "";
          const rLabel = normToken(r.label);
          if ((rName && rName === token) || (rLabel && rLabel === token)) {
            return { themeKey: t.key, cr: r.cr };
          }
        }
      }
      // Theme name or key match (`"Frost Mage"` or `"Frost"`)
      for (const t of themes) {
        if (normToken(t.name) === token || normToken(t.key) === token) {
          return { themeKey: t.key, cr: t.cr };
        }
      }
    }

    if (ranks && ranks.length > 0) {
      for (const r of ranks) {
        const rName = r.name ? normToken(r.name) : "";
        const rLabel = normToken(r.label);
        if ((rName && rName === token) || (rLabel && rLabel === token)) {
          return { cr: r.cr };
        }
      }
    }

    if (normToken(baseName) === token && mainCr) {
      return { cr: mainCr };
    }
  }

  return null;
}

/**
 * Inspects DOM ancestors of a mounted `<StatblockMonster>` (`el`) to resolve any contextual
 * variant selection from:
 * 1. Native Obsidian `![[Alias]]` or `![[Note|Alias]]` embeds (`.internal-embed[src]` / `[alt]`),
 * 2. Hover previews (`.hover-popover`) triggered from an `[[Alias]]` internal link,
 * 3. Newly opened panes navigated via clicking an `[[Alias]]` internal link.
 */
export function resolveContextualMonsterVariant(
  el: HTMLElement | null,
  options: {
    sourcePath?: string;
    baseName: string;
    mainCr?: string;
    ranks?: StatMonsterRank[];
    themes?: StatMonsterTheme[];
  }
): { themeKey?: string; cr?: string } | null {
  if (!el) return null;
  // Rule-call embeds (`@[[...]].stat(...)`) handle their own args/targetHint directly.
  if (el.closest(".rpg-call--stat, [data-rpg-call]")) return null;

  const embed = el.closest(".internal-embed, .markdown-embed");
  if (embed) {
    const src = embed.getAttribute("src");
    const alt = embed.getAttribute("alt");
    // Check `alt` first (`![[Mage|Archmage]]` sets src="Mage", alt="Archmage"), then `src` (`![[Archmage]]`).
    const altClean = alt && src && normToken(alt) !== normToken(src) ? alt : undefined;
    return matchVariantFromProps([altClean, src, alt], options);
  }

  const popover = el.closest(".hover-popover");
  if (popover) {
    const hint = peekMonsterHoverHint(options.sourcePath);
    if (!hint) return null;
    return matchVariantFromProps([hint.label, hint.href], options);
  }

  const clickHint = consumeMonsterClickHint(options.sourcePath);
  if (clickHint) {
    return matchVariantFromProps([clickHint.label, clickHint.href], options);
  }

  return null;
}

/**
 * Installs document-level listeners for Obsidian `a.internal-link` hover and click events.
 * Returns a cleanup callback suitable for `plugin.register(...)`.
 */
export function installMonsterLinkIntentListeners(
  resolveDestPath?: (href: string, sourcePath: string) => string | undefined
): () => void {
  if (typeof document === "undefined") return () => {};

  const extractFromEvent = (evt: Event): MonsterLinkHint | null => {
    const target = evt.target;
    if (!(target instanceof Element)) return null;
    const anchor = target.closest("a.internal-link, .cm-hmd-internal-link");
    if (!anchor) return null;
    const href = anchor.getAttribute("data-href") ?? anchor.getAttribute("href") ?? (anchor.textContent ?? "").trim();
    const label = (anchor.textContent ?? "").trim();
    if (!href && !label) return null;
    const viewEl = anchor.closest("[data-path]");
    const fromPath = viewEl?.getAttribute("data-path") ?? "";
    const resolvedPath = href && resolveDestPath ? resolveDestPath(href.split("#")[0].trim(), fromPath) : undefined;
    return {
      href: href.trim(),
      label,
      ...(resolvedPath ? { resolvedPath } : {}),
      at: Date.now(),
    };
  };

  const onHover = (evt: Event) => {
    const hint = extractFromEvent(evt);
    if (hint) recordMonsterHoverHint(hint);
  };

  const onClick = (evt: Event) => {
    const hint = extractFromEvent(evt);
    if (hint) recordMonsterClickHint(hint);
  };

  document.addEventListener("mouseover", onHover, true);
  document.addEventListener("click", onClick, true);
  document.addEventListener("auxclick", onClick, true);

  return () => {
    document.removeEventListener("mouseover", onHover, true);
    document.removeEventListener("click", onClick, true);
    document.removeEventListener("auxclick", onClick, true);
  };
}
