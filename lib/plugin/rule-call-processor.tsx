/**
 * Markdown post-processor that turns `@[[file]].fn(args)` inline calls
 * into rendered React output via the per-system `RuleViewMap`.
 *
 *   Original text → `…some prose `@[[rules/luck]].view()` more prose…`
 *   Rendered HTML → `…some prose <span class="rpg-call">…rendered view…</span> more prose…`
 *
 * Architecture mirrors `reference-processor.ts`:
 *   1. Unwrap inline `<code>` spans whose content is a single call
 *      token (authors backtick-wrap to dodge Obsidian's wikilink parser).
 *   2. Walk text nodes (skipping `<pre>`, `<a>`, and our own
 *      `.rpg-call` spans), find call tokens via `matchAllCalls`.
 *   3. Splice each match out of its host text node, replace with a
 *      placeholder span, and asynchronously resolve.
 *
 * Resolution per call:
 *   a. Resolve target wikilink → file path
 *   b. Read file via `FileRefCache`
 *   c. Strip `rule.related` fences from source (Phase 2 deferred this)
 *   d. Extract `rule.content` fences via `extractAllRpgFences`
 *   e. If `args[0]` matches a content block's `id`, filter to that block
 *      and shift the args array (rest are passed to render)
 *   f. Look up `system.ruleViews[fn]` for the active system at
 *      `ctx.sourcePath`
 *   g. Invoke `entry.render(ctx, args)` per the entry's mode
 *      (join | each | args)
 *   h. Mount returned ReactNode(s) into the placeholder span
 *
 * Render is sync — view functions return ReactNode, not Promise.
 */

import { omitFences, omittedIds } from "../domains/references/omit-fences";
import {
  App,
  Component,
  MarkdownPostProcessorContext,
  MarkdownRenderChild,
  MarkdownRenderer,
  parseYaml,
  Platform,
  TFile,
  TFolder,
} from "obsidian";
import * as React from "react";
import * as ReactDOM from "react-dom/client";
import { matchAllCalls, type ParsedCall, type ChainSegment, ARGS_INNER } from "lib/domains/references/parse-call";
import { interpolateParams } from "lib/domains/references/interpolate-params";
import { extractAllRpgFences } from "lib/domains/references/fence-scan";
import { attachFileNamespaces, mergeFileData, pickStringSource } from "lib/domains/references/file-data";
import { evaluateFilter, filterExprError, parseFilterExpr } from "lib/domains/references/filter-expr";
import { pagerFields, pagerOptions } from "lib/domains/references/folder-pager";
import { FolderPager } from "lib/components/folder-pager";
import { homebrewBySetting } from "lib/domains/lists/official-sources";
import { findAllFences } from "lib/domains/lists/resolve-entries";
import type { FileRefCache } from "lib/domains/references";
import { parseRuleContent } from "lib/domains/rules/parse-rule-block";
import { selectFenceBodyByIndex, sliceFenceInner } from "lib/domains/rules/select-fence";
import { wrapBareTables } from "lib/utils/wrap-tables";
import { inlineContentFences } from "lib/domains/rules/import-fences";
import { TabGroupView } from "lib/domains/rules/render-tab-group";
import {
  findRuleContentBlock,
  findGMFeatureById,
  findRuleFenceBodyById,
  resolveTabBlockFields,
} from "lib/domains/rules/resolve-tab";
import type { RuleTabBlock } from "lib/domains/rules/types";
import { Markdown } from "lib/components/markdown";
import { GMFeatureCard } from "lib/components/session-log/gm-feature-card";
import { StatblockVehicle } from "lib/components/statblock-vehicle";
import { StatblockMonster } from "lib/components/statblock-monster";
import { StatblockCompanion } from "lib/components/statblock-companion";
import { StatblockCategory } from "lib/components/statblock-group";
import { parseCompanionBlock } from "lib/domains/statblocks/companion";
import { mapMonster, mapCategory, normalizeFeatures } from "lib/domains/statblocks/monster-fields";
import {
  injectMonsterFenceCallOverrides,
  monsterVariantsOfYaml,
  shouldExpandFolderMonsterVariants,
} from "lib/domains/statblocks/variable-cr";
import { isUnknownScore } from "lib/domains/statblocks/types";
import { resolveStatFeatures } from "lib/domains/statblocks/resolve-features";
import type { ResolvedStatFeature } from "lib/domains/statblocks/types";
import type { SystemRegistry } from "lib/systems/registry";
import type { RuleViewCtx, RuleViewEntry, RuleViewMode } from "lib/systems/rule-views";

export interface RuleCallProcessorDeps {
  app: App;
  cache: FileRefCache;
  registry: SystemRegistry;
}

const SKIP_TAGS = new Set(["A", "PRE"]);
const CALL_CLASS = "rpg-call";

/** Normalize a source string for comparison (strip YAML escape artifacts). */
function normalizeSource(s: string): string {
  return s.replace(/\\"/g, '"').replace(/\\'/g, "'");
}

/**
 * Is an imported file's content homebrew? When the imported file's system
 * declares official sources, that setting decides (a source matching none of
 * the official patterns is homebrew) — the same global signal list & rule
 * blocks use. Otherwise it falls back to the legacy comparison against the
 * importing note's source (same book/source = canonical).
 */
function isImportHomebrew(fileSource: unknown, filePath: string, callerSource: string): boolean {
  const bySetting = homebrewBySetting(fileSource, filePath);
  if (bySetting !== null) return bySetting;
  return normalizeSource(String(fileSource ?? "")) !== callerSource;
}

/** Extract the `.highlight()` chain segment (if present) and return its args. */
function extractHighlight(chain: ChainSegment[]): { active: boolean; label?: string; color?: string } {
  const seg = chain.find((s) => s.fn === "highlight");
  if (!seg) return { active: false };
  const label = typeof seg.args[0] === "string" ? seg.args[0] : undefined;
  const color = typeof seg.args[1] === "string" ? seg.args[1] : undefined;
  return { active: true, label, color };
}

/** Apply highlight decoration (corners + badge) to a call span. */
function applyHighlight(
  span: HTMLElement,
  highlight: { active: boolean; label?: string; color?: string },
  source: string
): void {
  if (!highlight.active) return;
  span.classList.add("rpg-call-highlight");
  span.removeAttribute("aria-label");
  if (highlight.color) {
    span.style.setProperty("--text-accent", `var(--color-${highlight.color})`);
  }
  const tooltip = source || (highlight.label ?? "Homebrew");
  const badge = span.createEl("span", {
    cls: "rpg-call-highlight__badge",
    attr: {
      "aria-label": tooltip,
    },
  });
  try {
    const { setIcon } = require("obsidian") as { setIcon?: (el: HTMLElement, icon: string) => void };
    setIcon?.(badge, "pen-line");
  } catch {
    badge.textContent = "✦";
  }
}

/** Inject a highlight badge into a magic card's header after React renders. */
function injectMagicHighlightBadge(container: HTMLElement, source: string): void {
  const header = container.querySelector(".rpg-item-magic-card__header");
  if (!header || header.querySelector(".rpg-call-highlight__badge")) return;
  const badge = document.createElement("span");
  badge.className = "rpg-call-highlight__badge";
  badge.setAttribute("aria-label", source || "Homebrew");
  try {
    const { setIcon } = require("obsidian") as { setIcon?: (el: HTMLElement, icon: string) => void };
    setIcon?.(badge, "pen-line");
  } catch {
    badge.textContent = "✦";
  }
  header.appendChild(badge);
}

/** React component for the highlight badge icon. */
function HighlightBadge({ source }: { source: string }) {
  const ref = React.useRef<HTMLSpanElement>(null);
  React.useEffect(() => {
    const el = ref.current;
    if (!el) return;
    try {
      const { setIcon } = require("obsidian") as { setIcon?: (el: HTMLElement, icon: string) => void };
      setIcon?.(el, "pen-line");
    } catch {
      el.textContent = "✦";
    }
    // For box views (callout/float): move badge inside the aside so
    // it positions relative to the box and gets tooltip support.
    const aside = el.parentElement?.querySelector(".rpg-rule-side");
    if (aside) {
      aside.appendChild(el);
    }
  }, []);
  return React.createElement("span", {
    ref,
    className: "rpg-call-highlight__badge",
    "aria-label": source || "Homebrew",
  });
}

/** Matches an inline-code element whose entire text content is exactly
 *  one `@[[file]].fn(args)` token. Authors wrap calls in backticks so
 *  the markdown parser doesn't mangle the `[[…]]` as a wikilink. */
const WHOLE_CALL_PATTERN = new RegExp(String.raw`^\s*@\[\[[^\]\n]+\]\](?:\.[A-Za-z_][\w-]*\(${ARGS_INNER}\))+\s*$`);

export function buildRuleCallProcessor(deps: RuleCallProcessorDeps) {
  storeDeps(deps);
  return (el: HTMLElement, ctx: MarkdownPostProcessorContext) => {
    // ── Strategy 1: scan <code> elements directly ──────────────────
    // Authors wrap calls in backticks so Obsidian's parser leaves [[…]]
    // alone. Instead of unwrapping the <code> into a text node (fragile —
    // the text can be re-consumed by wikilink processing before our walker
    // reaches it), we detect call patterns INSIDE the <code> element and
    // replace the <code> itself with a call span. Robust regardless of
    // post-processor ordering.
    const codeHits: Array<{ code: HTMLElement; call: ParsedCall }> = [];
    const codes = Array.from(el.querySelectorAll("code"));
    for (const code of codes) {
      if (code.parentElement?.tagName === "PRE") continue;
      const text = code.textContent ?? "";
      if (!WHOLE_CALL_PATTERN.test(text)) continue;
      const parsed = matchAllCalls(text)[0];
      if (!parsed) continue;
      // Verify target resolves to a real file or folder — skip
      // documentation placeholders like `@[[file]].fn()`.
      const isFolder = parsed.target.endsWith("/");
      if (!isFolder) {
        const targetPath = resolveLinkToPath(deps.app, parsed.target, ctx.sourcePath);
        if (!targetPath) continue;
      } else {
        const folder = resolveFolderPath(deps.app, parsed.target);
        if (!folder) continue;
      }
      codeHits.push({ code, call: parsed });
    }

    // ── Strategy 2: scan bare text nodes (YAML content fields, etc.) ──
    const found: Array<{ node: Text; match: ParsedCall & { start: number; end: number } }> = [];
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, {
      acceptNode(node) {
        let p: HTMLElement | null = (node as Text).parentElement;
        while (p) {
          if (SKIP_TAGS.has(p.tagName)) return NodeFilter.FILTER_REJECT;
          if (p.classList?.contains(CALL_CLASS)) return NodeFilter.FILTER_REJECT;
          p = p.parentElement;
        }
        return NodeFilter.FILTER_ACCEPT;
      },
    });

    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const text = node as Text;
      for (const m of matchAllCalls(text.data)) found.push({ node: text, match: m });
    }

    if (codeHits.length === 0 && found.length === 0) return;

    const child = new MarkdownRenderChild(el);
    ctx.addChild(child);
    let childUnloaded = false;
    child.register(() => {
      childUnloaded = true;
    });

    // Track pending calls. When all resolve, merge adjacent <ul> item
    // lists into a single <ul> for proper DOM structure.
    const totalCalls = codeHits.length + found.reduce((n, f) => n + 1, 0);
    let resolved = 0;
    const onCallResolved = () => {
      resolved++;
      if (resolved >= totalCalls && !childUnloaded) {
        // React 18's createRoot.render() is async (concurrent mode).
        // The DOM isn't updated until React's internal scheduler flushes.
        // setTimeout(100) gives React ample time to commit — more reliable
        // than requestAnimationFrame which can fire before React's commit.
        setTimeout(() => {
          if (!childUnloaded) {
            markHighlightedItems(el);
            mergeAdjacentCallTabs(el);
            mergeAdjacentCallSpreads(el);
            mergeAdjacentItemLists(el);
            mergeTableRows(el);
            removeBrBetweenSiblingCalls(el);
          }
        }, 100);
      }
    };

    // Process <code> hits — replace the <code> element directly.
    for (const { code, call } of codeHits) {
      const span = document.createElement("span");
      span.classList.add(CALL_CLASS);
      span.classList.add("rpg-call--pending");
      span.setAttribute("data-call", call.source);
      span.textContent = call.source;
      code.parentNode?.replaceChild(span, code);
      resolveCall(span, call, deps, ctx, child, () => childUnloaded, onCallResolved);
    }

    // Process bare text hits (strategy 2).
    const byNode = new Map<Text, (typeof found)[number][]>();
    for (const f of found) {
      const arr = byNode.get(f.node) ?? [];
      arr.push(f);
      byNode.set(f.node, arr);
    }

    for (const [node, matches] of byNode) {
      matches.sort((a, b) => b.match.start - a.match.start);
      for (const m of matches) {
        replaceCall(node, m.match, deps, ctx, child, () => childUnloaded, onCallResolved);
      }
    }
  };
}

/**
 * Shared async resolver for a call span — reads the target file, awaits
 * system load, harvests blocks, invokes the view, mounts React.
 */
function resolveCall(
  span: HTMLElement,
  call: ParsedCall,
  deps: RuleCallProcessorDeps,
  ctx: MarkdownPostProcessorContext,
  child: MarkdownRenderChild,
  isUnloaded: () => boolean,
  onResolved?: () => void
): void {
  const filterErr = chainFilterError(call.chain);
  if (filterErr) {
    renderError(span, filterErr);
    onResolved?.();
    return;
  }

  // ── Folder target: trailing `/` iterates every .md in the folder ───
  if (call.target.endsWith("/")) {
    resolveFolderCall(span, call, deps, ctx, child, isUnloaded, onResolved);
    return;
  }

  const targetPath = resolveLinkToPath(deps.app, call.target, ctx.sourcePath);
  if (!targetPath) {
    renderError(span, `Cannot resolve wikilink [[${call.target}]]`);
    return;
  }

  // ── Special case: image file targets (banner view) ─────────────────
  // When the target is a binary image file, skip reading it as text.
  // Pass the resolved vault resource URL through ctx.file so the view
  // can render it directly.
  const IMAGE_EXTS = /\.(png|jpe?g|gif|webp|svg|avif|bmp)$/i;
  if (IMAGE_EXTS.test(targetPath)) {
    const mappedSystemPath = deps.registry.findSystemFolderForFile(ctx.sourcePath);
    void (mappedSystemPath ? deps.registry.loadSystemAsync(mappedSystemPath) : Promise.resolve(null))
      .then(() => {
        if (isUnloaded()) return;
        const system = deps.registry.getSystemForFile(ctx.sourcePath);
        const view = system?.ruleViews?.[call.fn];
        if (!view) {
          renderError(span, `View "${call.fn}" not registered`);
          return;
        }
        const root = ReactDOM.createRoot(span);
        child.register(() => {
          try {
            root.unmount();
          } catch {
            /* ignore */
          }
        });
        span.classList.remove("rpg-call--pending");
        span.textContent = "";
        const fileName =
          targetPath
            .split("/")
            .pop()
            ?.replace(/\.[^.]+$/, "") ?? targetPath;
        const imgCtx: RuleViewCtx = {
          name: fileName,
          content: "",
          frontmatter: {},
          file: targetPath,
        };
        try {
          const node = view.render(imgCtx, call.args);
          root.render(<>{node}</>);
        } catch (err) {
          renderError(span, `View "${call.fn}" threw: ${(err as Error)?.message ?? err}`);
        }
      })
      .finally(() => onResolved?.());
    return;
  }

  const mappedSystemPath = deps.registry.findSystemFolderForFile(ctx.sourcePath);
  void Promise.all([
    deps.app.vault.adapter.read(targetPath),
    mappedSystemPath ? deps.registry.loadSystemAsync(mappedSystemPath) : Promise.resolve(null),
  ])
    .then(([raw, _]) => {
      if (isUnloaded()) return;

      let cleaned = stripLocalFences(raw, call);
      if (call.section) {
        cleaned = sliceToSection(cleaned, call.section);
      }

      // ── Special case: `table` view extracts rpg table.* fences ──────
      // `@[[file]].table(name)` renders a specific table block.
      // `@[[file]].table()` renders all table blocks from the file.
      if (call.fn === "table") {
        const tables = extractTableBlocks(cleaned);
        const tableName = typeof call.args[0] === "string" ? call.args[0] : null;
        const matched = tableName ? tables.filter((t) => t.name === tableName) : tables;
        if (matched.length === 0) {
          renderError(span, `No table "${tableName ?? "*"}" found in [[${call.target}]]`);
          return;
        }
        const root = ReactDOM.createRoot(span);
        child.register(() => {
          try {
            root.unmount();
          } catch {
            /* ignore */
          }
        });
        span.classList.remove("rpg-call--pending");
        span.removeAttribute("aria-label");
        span.textContent = "";
        const source = matched.map((t) => t.fenceMarkdown).join("\n\n");
        root.render(React.createElement(Markdown, { source, sourcePath: targetPath }));
        return;
      }

      // ── Special case: `bare` renders the note body as Markdown ─────────
      // `@[[file]].bare()` renders the whole note — every block (stat.*, table,
      // prose) and inline call resolves — minus the local-only rule.related /
      // rule.notes blocks (already dropped from `cleaned`), the YAML frontmatter,
      // AND the file's first heading (bare = no title heading; provide your own).
      // `@[[file]].bare(id)` renders just the `rule.content` block with that id
      // (or `.bare(0)` the Nth rpg fence) — body only, no heading.
      if (call.fn === "bare") {
        const bareArg = call.args[0];
        let bareBody: string | null = null;
        if (typeof bareArg === "string") {
          bareBody = findContentBlockById(cleaned, bareArg);
          // No rule.content match → a feature.gm id renders the GM card (React),
          // honoring its `heading` (a chained `.hN()` overrides the attr).
          if (bareBody === null) {
            const gmFileName = call.section ?? targetPath.split("/").pop()?.replace(/\.md$/, "") ?? targetPath;
            const gm = findGMFeatureById(cleaned, gmFileName, bareArg);
            if (gm) {
              const chainH = call.chain.find((s) => /^h[1-6]$/.test(s.fn));
              const feature = chainH ? { ...gm, heading: parseInt(chainH.fn.slice(1), 10) } : gm;
              const root = ReactDOM.createRoot(span);
              child.register(() => {
                try {
                  root.unmount();
                } catch {
                  /* ignore */
                }
              });
              span.classList.remove("rpg-call--pending");
              span.removeAttribute("aria-label");
              span.textContent = "";
              root.render(React.createElement(GMFeatureCard, { feature, sourcePath: targetPath }));
              return;
            }
          }
          // Nor a GM card: another rule block with that id — a `rule.tab`'s body.
          if (bareBody === null) bareBody = findRuleFenceBodyById(cleaned, bareArg);
        } else if (typeof bareArg === "number" && Number.isInteger(bareArg) && bareArg >= 0) {
          bareBody = selectFenceBodyByIndex(cleaned, bareArg);
        }
        if (bareBody === null) {
          bareBody = stripFirstHeading(stripFileFrontmatter(cleaned));
        }
        const root = ReactDOM.createRoot(span);
        child.register(() => {
          try {
            root.unmount();
          } catch {
            /* ignore */
          }
        });
        span.classList.remove("rpg-call--pending");
        span.removeAttribute("aria-label");
        span.textContent = "";
        root.render(
          React.createElement(Markdown, {
            source: bareBody,
            sourcePath: targetPath,
          })
        );
        return;
      }

      // ── Special case: `stat` / `companion` view extracts rpg stat.* fences ─
      // `@[[file]].stat()` renders the stat block from the target file.
      // `@[[file]].companion()` renders a creature or companion note as a Companion sheet.
      if (call.fn === "stat" || call.fn === "companion") {
        const statSystem = deps.registry.getSystemForFile(ctx.sourcePath);
        const statView = statSystem?.ruleViews?.[call.fn];
        if (!statView) {
          renderError(span, `View "${call.fn}" not registered`);
          return;
        }
        const chainHeading = call.chain.find((s) => /^h\d$/.test(s.fn));
        const root = ReactDOM.createRoot(span);
        child.register(() => {
          try {
            root.unmount();
          } catch {
            /* ignore */
          }
        });
        span.classList.remove("rpg-call--pending");
        span.removeAttribute("aria-label");
        span.textContent = "";
        const fileName = call.section
          ? call.section
          : (targetPath.split("/").pop()?.replace(/\.md$/, "") ?? targetPath);
        const fileFm =
          (deps.app.metadataCache.getCache(targetPath)?.frontmatter as Record<string, unknown> | undefined) ?? {};
        const hasStatParams = Object.keys(call.params).length > 0;
        const statCtx: RuleViewCtx = {
          name: fileName,
          content: cleaned,
          frontmatter: { ...fileFm, _targetHint: call.target },
          file: targetPath,
          params: hasStatParams ? interpolateParams(call.params, fileFm) : undefined,
        };
        try {
          const node = statView.render(statCtx, call.args);
          if (chainHeading) {
            const HeadingTag = chainHeading.fn as keyof React.JSX.IntrinsicElements;
            root.render(
              <>
                {React.createElement(HeadingTag, null, fileName)}
                {node}
              </>
            );
          } else {
            root.render(<>{node}</>);
          }
        } catch (err) {
          renderError(span, `View "stat" threw: ${(err as Error)?.message ?? err}`);
        }
        return;
      }

      // ── Special case: `magic` view extracts rpg item.magic fences ─────
      if (call.fn === "magic") {
        const magicSystem = deps.registry.getSystemForFile(ctx.sourcePath);
        const magicView = magicSystem?.ruleViews?.["magic"];
        if (!magicView) {
          renderError(span, `View "magic" not registered`);
          return;
        }
        const root = ReactDOM.createRoot(span);
        child.register(() => {
          try {
            root.unmount();
          } catch {
            /* ignore */
          }
        });
        span.classList.remove("rpg-call--pending");
        span.removeAttribute("aria-label");
        span.textContent = "";
        const fileName = call.section
          ? call.section
          : (targetPath.split("/").pop()?.replace(/\.md$/, "") ?? targetPath);
        const fileFm =
          (deps.app.metadataCache.getCache(targetPath)?.frontmatter as Record<string, unknown> | undefined) ?? {};
        const magicCtx: RuleViewCtx = {
          name: fileName,
          content: cleaned,
          frontmatter: fileFm,
          file: targetPath,
        };
        try {
          const node = magicView.render(magicCtx, call.args);
          const magicHighlight = extractHighlight(call.chain);
          if (magicHighlight.active) {
            const sourceStr = normalizeSource(String(fileFm.source ?? ""));
            const callerFm =
              (deps.app.metadataCache.getCache(ctx.sourcePath)?.frontmatter as Record<string, unknown> | undefined) ??
              {};
            const callerSource = normalizeSource(callerFm.source ? String(callerFm.source) : "");
            if (isImportHomebrew(fileFm.source, targetPath, callerSource)) {
              span.classList.add("rpg-call--magic-highlight");
              if (magicHighlight.color) {
                span.style.setProperty("--text-accent", `var(--color-${magicHighlight.color})`);
              }
              span.setAttribute("data-rpg-highlight-source", sourceStr);
              setTimeout(() => injectMagicHighlightBadge(span, sourceStr), 50);
            }
          }
          root.render(<>{node}</>);
        } catch (err) {
          renderError(span, `View "magic" threw: ${(err as Error)?.message ?? err}`);
        }
        return;
      }

      // ── Special case: `danger` view extracts rpg feature.danger fences ──
      // Mirrors the magic/stat special cases: the view needs the raw file
      // body (fences intact) so it can pull the YAML head + description out of
      // the `rpg feature.danger` block, so we hand it `cleaned` directly.
      if (call.fn === "danger") {
        const dangerSystem = deps.registry.getSystemForFile(ctx.sourcePath);
        const dangerView = dangerSystem?.ruleViews?.["danger"];
        if (!dangerView) {
          renderError(span, `View "danger" not registered`);
          return;
        }
        const root = ReactDOM.createRoot(span);
        child.register(() => {
          try {
            root.unmount();
          } catch {
            /* ignore */
          }
        });
        span.classList.remove("rpg-call--pending");
        span.removeAttribute("aria-label");
        span.textContent = "";
        const fileName = call.section
          ? call.section
          : (targetPath.split("/").pop()?.replace(/\.md$/, "") ?? targetPath);
        const fileFm =
          (deps.app.metadataCache.getCache(targetPath)?.frontmatter as Record<string, unknown> | undefined) ?? {};
        const dangerCtx: RuleViewCtx = {
          name: fileName,
          content: cleaned,
          frontmatter: fileFm,
          file: targetPath,
        };
        try {
          const node = dangerView.render(dangerCtx, call.args);
          const highlight = extractHighlight(call.chain);
          const sourceStr = normalizeSource(String(fileFm.source ?? ""));
          const callerFm =
            (deps.app.metadataCache.getCache(ctx.sourcePath)?.frontmatter as Record<string, unknown> | undefined) ?? {};
          const callerSource = normalizeSource(callerFm.source ? String(callerFm.source) : "");
          if (highlight.active && isImportHomebrew(fileFm.source, targetPath, callerSource)) {
            if (highlight.color) {
              span.style.setProperty("--text-accent", `var(--color-${highlight.color})`);
            }
            span.classList.add("rpg-call-highlight");
            root.render(
              <div className="rpg-call-highlight__inner">
                {node}
                <HighlightBadge source={sourceStr} />
              </div>
            );
          } else {
            root.render(<>{node}</>);
          }
        } catch (err) {
          renderError(span, `View "danger" threw: ${(err as Error)?.message ?? err}`);
        }
        return;
      }

      // ── Terminal heading: `.h3()` renders section content with heading ──
      const hTerminal = call.fn.match(/^h([1-6])$/);
      if (hTerminal) {
        const hLevel = parseInt(hTerminal[1], 10);
        const sectionName = call.section ?? targetPath.split("/").pop()?.replace(/\.md$/, "") ?? call.target;
        // Optional block selector: `.h4(id)` picks a rule.content block by
        // id/name, `.h4(0)` picks the Nth rpg fence; no arg renders the
        // whole file body. Unmatched selectors fall back to the whole body.
        const hArg = call.args[0];
        let body: string | null = null;
        if (typeof hArg === "string") {
          body = findContentBlockById(cleaned, hArg);
        } else if (typeof hArg === "number" && Number.isInteger(hArg) && hArg >= 0) {
          body = selectFenceBodyByIndex(cleaned, hArg);
        }
        if (body === null) {
          body = stripFirstHeading(inlineContentFences(stripFileFrontmatter(cleaned)));
        }
        const source = "#".repeat(hLevel) + " " + sectionName + "\n" + body;
        span.classList.remove("rpg-call--pending");
        span.removeAttribute("aria-label");
        span.textContent = "";
        const comp = new Component();
        comp.load();
        child.register(() => comp.unload());
        const renderer = MarkdownRenderer as any;
        if (typeof renderer.render === "function") {
          void Promise.resolve(renderer.render(deps.app, source, span, targetPath, comp)).then(() =>
            wrapBareTables(span)
          );
        } else if (typeof renderer.renderMarkdown === "function") {
          void Promise.resolve(renderer.renderMarkdown(source, span, targetPath, comp)).then(() =>
            wrapBareTables(span)
          );
        }
        const hlFm =
          (deps.app.metadataCache.getCache(targetPath)?.frontmatter as Record<string, unknown> | undefined) ?? {};
        // Only highlight when the imported file's source differs from the
        // caller's (homebrew). Same-source content renders unadorned.
        const hlSource = normalizeSource(String(hlFm.source ?? ""));
        const hlCallerFm =
          (deps.app.metadataCache.getCache(ctx.sourcePath)?.frontmatter as Record<string, unknown> | undefined) ?? {};
        const hlCallerSource = normalizeSource(hlCallerFm.source ? String(hlCallerFm.source) : "");
        if (hlSource !== hlCallerSource) {
          applyHighlight(span, extractHighlight(call.chain), hlSource);
        }
        return;
      }

      const system = deps.registry.getSystemForFile(ctx.sourcePath);
      const view = system?.ruleViews?.[call.fn];
      if (!view) {
        const sysName = system?.name ?? "(unmapped)";
        const available = system?.ruleViews ? Object.keys(system.ruleViews).join(", ") : "(none)";
        renderError(
          span,
          `View "${call.fn}" not registered for system "${sysName}". ` + `Available views: ${available}.`
        );
        return;
      }

      const fenced = extractContentBlocks(cleaned);
      const fileName = call.section ? call.section : (targetPath.split("/").pop()?.replace(/\.md$/, "") ?? targetPath);
      const fileFm =
        (deps.app.metadataCache.getCache(targetPath)?.frontmatter as Record<string, unknown> | undefined) ?? {};

      // Fallback: files whose data lives in an `rpg <entity>.<block>` fence
      // (e.g. creature notes with `stat.monster`) have no `rule.content`
      // blocks, so frontmatter-reading views like `.row()` / `.p()` would
      // render nothing. Mirror the folder-call behavior: synthesize one block
      // from the first rpg fence's YAML (merged over frontmatter) plus any
      // post-`---` body text. Special-cased views (stat/magic/spell/danger)
      // return earlier and never reach here.
      if (fenced.length === 0) {
        const anyFenceRe = /(`{3,})\s*rpg\s+\w+(?:\.\w+)?\s*\n([\s\S]*?)\n\1/;
        const fenceMatch = anyFenceRe.exec(cleaned);
        if (fenceMatch) {
          const fenceRaw = fenceMatch[2];
          const sepIdx = fenceRaw.indexOf("\n---\n");
          const yamlPart = sepIdx >= 0 ? fenceRaw.slice(0, sepIdx) : fenceRaw;
          const bodyText =
            sepIdx >= 0
              ? fenceRaw
                  .slice(sepIdx + 4)
                  .replace(/^\n+/, "")
                  .replace(/\n+$/, "")
              : "";
          let fenceFm: Record<string, unknown> = {};
          try {
            const parsed = parseYaml(yamlPart);
            if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
              fenceFm = parsed as Record<string, unknown>;
            }
          } catch {
            /* ignore */
          }
          if (Object.keys(fenceFm).length > 0 || bodyText) {
            fenced.push({ body: bodyText, frontmatter: { ...fileFm, ...fenceFm } });
          }
        }
      }

      let viewArgs = call.args;
      let matching: HarvestedBlock[] = fenced;
      let wholeFile = false;
      const firstArg = call.args[0];
      if (typeof firstArg === "number" && Number.isInteger(firstArg) && firstArg >= 0 && firstArg < fenced.length) {
        matching = [fenced[firstArg]];
        viewArgs = call.args.slice(1);
      } else if (typeof firstArg === "string") {
        const filtered = fenced.filter((b) => b.frontmatter.id === firstArg || b.frontmatter.name === firstArg);
        if (filtered.length > 0) {
          matching = filtered;
          viewArgs = call.args.slice(1);
        }
      } else {
        wholeFile = true;
      }

      // Table-row injection: instead of injecting here (span may be
      // detached due to Obsidian's virtualization), we let the React
      // fallback render a standalone <table>. The post-render merge pass
      // (setTimeout(100) in onCallResolved) will move its rows into the
      // preceding markdown table if one exists.

      if (view.wrapper === "tab-group") {
        // `.tab(id)` targets a single `rule.content` block (rendering only its
        // body, with label/icon/color pulled from the block's frontmatter);
        // `.tab()` renders the whole file.
        const blockId = typeof firstArg === "string" ? firstArg : undefined;
        const resolved = blockId ? resolveTabBlockFields(cleaned, fileFm, fileName, blockId) : null;
        const body = resolved ? resolved.body : stripFileFrontmatter(cleaned);
        const highlight = extractHighlight(call.chain);
        let homebrew = false;
        if (highlight.active) {
          const callerFm =
            (deps.app.metadataCache.getCache(ctx.sourcePath)?.frontmatter as Record<string, unknown> | undefined) ?? {};
          const callerSource = normalizeSource(callerFm.source ? String(callerFm.source) : "");
          homebrew = isImportHomebrew(fileFm.source, targetPath, callerSource);
        }
        const tab: RuleTabBlock = {
          kind: "tab",
          name: resolved ? resolved.name : (fileFm["tab-name"] as string) || fileName,
          icon: resolved ? resolved.icon : (fileFm["tab-icon"] as string | undefined),
          color: resolved ? resolved.color : (fileFm["tab-color"] as string | undefined),
          body,
          frontmatter: fileFm,
          ...(homebrew && { homebrew: true }),
        };
        span.classList.remove("rpg-call--pending");
        span.classList.add("rpg-call--tab");
        span.removeAttribute("aria-label");
        span.textContent = "";
        span.setAttribute("data-rpg-call-tab-json", JSON.stringify(tab));
        span.setAttribute("data-rpg-call-tab-source", ctx.sourcePath);
        onResolved?.();
        return;
      }

      const highlight = extractHighlight(call.chain);
      const root = ReactDOM.createRoot(span);
      child.register(() => {
        try {
          root.unmount();
        } catch {
          /* ignore */
        }
      });
      span.classList.remove("rpg-call--pending");
      span.removeAttribute("aria-label");
      span.textContent = "";

      try {
        let wholeFileBody: string | null = null;
        if (wholeFile) {
          if (view.raw) {
            wholeFileBody = stripFileFrontmatter(cleaned);
          } else {
            wholeFileBody = inlineContentFences(stripFileFrontmatter(cleaned));
          }
          wholeFileBody = stripFirstHeading(wholeFileBody);
        }
        const node = renderByMode(view, matching, viewArgs, fileName, targetPath, wholeFileBody, fileFm, call.params);
        const sourceStr = normalizeSource(String(fileFm.source ?? ""));
        if (highlight.active) {
          // Compare sources: only apply highlight if file source differs from caller
          const callerFm =
            (deps.app.metadataCache.getCache(ctx.sourcePath)?.frontmatter as Record<string, unknown> | undefined) ?? {};
          const callerSource = normalizeSource(callerFm.source ? String(callerFm.source) : "");
          const isHomebrew = isImportHomebrew(fileFm.source, targetPath, callerSource);

          if (!isHomebrew) {
            // Sources match — render without highlight
            root.render(<>{node}</>);
          } else if (view.wrapper === "ul") {
            // Items: render plain, markHighlightedItems adds per-li styling
            root.render(<>{node}</>);
            span.classList.add("rpg-call-highlight");
            span.setAttribute("data-rpg-highlight-source", sourceStr);
          } else if (view.wrapper === "table") {
            root.render(<>{node}</>);
            span.classList.add("rpg-call-highlight");
            span.setAttribute("data-rpg-highlight-source", sourceStr);
          } else {
            root.render(
              <div className="rpg-call-highlight__inner">
                {node}
                <HighlightBadge source={sourceStr} />
              </div>
            );
            span.classList.add("rpg-call-highlight");
          }
          if (isHomebrew) {
            span.removeAttribute("aria-label");
            if (highlight.color) {
              span.style.setProperty("--text-accent", `var(--color-${highlight.color})`);
            }
          }
        } else {
          root.render(<>{node}</>);
        }
      } catch (err) {
        console.error(`rpg-call ${call.source} render threw`, err);
        renderError(span, `View "${call.fn}" threw: ${(err as Error)?.message ?? err}`);
      }
    })
    .catch((err) => {
      console.error(`rpg-call ${call.source} setup failed`, err);
      renderError(span, `Failed: ${(err as Error)?.message ?? err}`);
    })
    .finally(() => onResolved?.());
}

/** Splice a call token out of a text node (strategy 2 — bare text). */
function replaceCall(
  node: Text,
  call: ParsedCall & { start: number; end: number },
  deps: RuleCallProcessorDeps,
  ctx: MarkdownPostProcessorContext,
  child: MarkdownRenderChild,
  isUnloaded: () => boolean,
  onResolved?: () => void
): void {
  const after = node.splitText(call.end);
  const middle = node.splitText(call.start);
  void after;

  const span = document.createElement("span");
  span.classList.add(CALL_CLASS);
  span.classList.add("rpg-call--pending");
  span.setAttribute("data-call", call.source);
  span.textContent = call.source;
  middle.parentNode?.replaceChild(span, middle);

  resolveCall(span, call, deps, ctx, child, isUnloaded, onResolved);
}

interface HarvestedBlock {
  body: string;
  frontmatter: Record<string, unknown>;
}

function extractContentBlocks(text: string): HarvestedBlock[] {
  const out: HarvestedBlock[] = [];
  const fences = extractAllRpgFences(text);
  for (const f of fences) {
    // Skip fences nested inside another fence — e.g. a `rule.side` embedded in
    // a `stat.category` body belongs to that card, not the top-level content
    // harvest. extractAllRpgFences is backtick-count aware, so an outer fence's
    // [start, end) fully contains any fence nested in its body.
    if (fences.some((g) => g !== f && g.start < f.start && g.end > f.end)) continue;
    if (f.entity === "rule" && f.block === "content") {
      const inner = sliceFenceBody(text, f.start, f.end);
      const parsed = parseRuleContent(inner);
      out.push({ body: parsed.body, frontmatter: parsed.frontmatter });
    } else if (f.entity === "rule" && f.block === "side") {
      if (f.body) {
        const fm: Record<string, unknown> = { ...f.body };
        const bodyText = (fm.text as string) ?? "";
        delete fm.text;
        if (typeof fm.title === "string" && !fm.name) fm.name = fm.title;
        out.push({ body: bodyText, frontmatter: fm });
      }
    } else if (f.entity === "item" && f.block === "element") {
      if (f.body) {
        const fm: Record<string, unknown> = { ...f.body };
        const bodyText = (fm.text as string) ?? (fm.desc as string) ?? "";
        delete fm.text;
        if (f.name && !fm.id) fm.id = f.name;
        out.push({ body: bodyText, frontmatter: fm });
      }
    }
  }
  return out;
}

/**
 * Extract `rpg table.<name>` fences from the source text. Returns each
 * as a complete fenced code block string so it can be passed to
 * `<Markdown>` and processed by the registered table code block processor.
 */
function extractTableBlocks(text: string): Array<{ name: string; fenceMarkdown: string }> {
  const out: Array<{ name: string; fenceMarkdown: string }> = [];
  const fences = extractAllRpgFences(text);
  for (const f of fences) {
    if (f.entity !== "table") continue;
    const body = sliceFenceBody(text, f.start, f.end);
    out.push({
      name: f.block,
      fenceMarkdown: "```rpg table." + f.block + "\n" + body + "\n```",
    });
  }
  return out;
}

/**
 * Strip every `rpg rule.related` and `rpg rule.notes` fence from the
 * source text. Used before harvesting so those "local-only" blocks
 * (see-also pointers + author prose) don't follow the file into an
 * import.
 */
function stripLocalFences(text: string, call?: { chain: ChainSegment[] }): string {
  const local = text.replace(/```rpg\s+rule\.(related|notes)\s*\n[\s\S]*?```\s*\n?/g, "");
  return call ? omitFences(local, omittedIds(call.chain)) : local;
}

function findContentBlockById(text: string, id: string): string | null {
  return findRuleContentBlock(text, id)?.body ?? null;
}

/**
 * Slice file text to just the content under a given heading (up to the
 * next heading of same or higher level). Heading match is case-insensitive.
 */
function sliceToSection(text: string, section: string): string {
  const lines = text.split("\n");
  let startIdx = -1;
  let startLevel = 0;
  const sectionLower = section.toLowerCase();

  for (let i = 0; i < lines.length; i++) {
    const hMatch = lines[i].match(/^(#{1,6})\s+(.+)/);
    if (!hMatch) continue;
    if (startIdx < 0) {
      if (hMatch[2].trim().toLowerCase() === sectionLower) {
        startLevel = hMatch[1].length;
        startIdx = i + 1;
      }
    } else {
      if (hMatch[1].length <= startLevel) {
        return lines.slice(startIdx, i).join("\n");
      }
    }
  }
  if (startIdx >= 0) return lines.slice(startIdx).join("\n");
  return text;
}

/**
 * Strip the leading YAML frontmatter (between the first two `---` lines)
 * so it doesn't render as a code block when the body is passed back into
 * Obsidian's markdown renderer for whole-file imports.
 */
function stripFileFrontmatter(text: string): string {
  const m = text.match(/^---\n[\s\S]*?\n---\n?/);
  return m ? text.slice(m[0].length) : text;
}

/** Pluck the inner body of a fence given its [start, end) offsets. */
function sliceFenceBody(text: string, start: number, end: number): string {
  return sliceFenceInner(text, start, end);
}

function normalizeStatValueInline(raw: unknown): string {
  if (typeof raw === "string") return raw;
  if (raw == null) return "";
  if (typeof raw === "number" || typeof raw === "boolean") return String(raw);
  if (
    Array.isArray(raw) &&
    raw.length === 1 &&
    Array.isArray(raw[0]) &&
    raw[0].length === 1 &&
    typeof raw[0][0] === "string"
  ) {
    return `[[${raw[0][0]}]]`;
  }
  return String(raw);
}

function normalizeStatsInline(raw: unknown): Record<string, string> {
  if (!raw || typeof raw !== "object") return {};
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    out[key] = normalizeStatValueInline(value);
  }
  return out;
}

function normalizeAbilitiesInline(raw: unknown) {
  const defaults = { str: 0, dex: 0, con: 0, int: 0, wis: 0, cha: 0 };
  if (!raw || typeof raw !== "object") return defaults;
  const obj = raw as Record<string, unknown>;
  for (const key of Object.keys(defaults) as (keyof typeof defaults)[]) {
    const v = obj[key];
    if (typeof v === "number") defaults[key] = v;
    else if (typeof v === "string") {
      const n = parseInt(v, 10);
      if (Number.isFinite(n)) defaults[key] = n;
    }
  }
  return defaults;
}

function StatblockCallInline({
  parsed,
  body,
  sourcePath,
  hideTitle,
}: {
  parsed: Record<string, unknown>;
  body?: string;
  sourcePath: string;
  hideTitle?: boolean;
}) {
  const [resolved, setResolved] = React.useState<ResolvedStatFeature[]>([]);
  const features = React.useMemo(() => normalizeFeatures(parsed.features), [parsed.features]);
  const name = typeof parsed.name === "string" ? parsed.name : "";

  React.useEffect(() => {
    if (features.length === 0) {
      setResolved([]);
      return;
    }
    let cancelled = false;
    const selfProps = {
      name: name.toLowerCase(),
      size: parsed.size,
      type: parsed.type,
      dimensions: parsed.dimensions,
      stats: normalizeStatsInline(parsed.stats),
      abilities: normalizeAbilitiesInline(parsed.abilities),
    };
    resolveStatFeatures(features, sourcePath, selfProps).then((r) => {
      if (!cancelled) setResolved(r as ResolvedStatFeature[]);
    });
    return () => {
      cancelled = true;
    };
  }, [features, name, sourcePath]);

  return React.createElement(StatblockVehicle, {
    name,
    size: typeof parsed.size === "string" ? parsed.size : "",
    type: typeof parsed.type === "string" ? parsed.type : "",
    dimensions: typeof parsed.dimensions === "string" ? parsed.dimensions : undefined,
    stats: normalizeStatsInline(parsed.stats),
    abilities: normalizeAbilitiesInline(parsed.abilities),
    unknownAbilities: (["str", "dex", "con", "int", "wis", "cha"] as const).filter((k) =>
      isUnknownScore((parsed.abilities as Record<string, unknown> | undefined)?.[k])
    ),
    features: resolved,
    body,
    hideTitle,
    sourcePath,
  });
}

/** Inline renderer for `@[[creatures/]].stat()` over `rpg stat.monster`
 *  notes — maps the (flat) frontmatter via `mapMonster` and resolves
 *  feature refs the same way the vehicle inline path does. */
function StatblockMonsterCallInline({
  self,
  sourcePath,
  name,
  callArgs,
  callParams,
}: {
  self: Record<string, unknown>;
  sourcePath: string;
  name: string;
  callArgs?: unknown[];
  callParams?: Record<string, unknown>;
}) {
  const data = React.useMemo(
    () =>
      mapMonster({
        ...self,
        ...(callArgs?.length ? { _callArgs: callArgs } : {}),
        ...(callParams && Object.keys(callParams).length ? { _callParams: callParams } : {}),
      }),
    [self, callArgs, callParams]
  );
  const [resolved, setResolved] = React.useState<ResolvedStatFeature[]>([]);
  const displayName = data.name || name;

  React.useEffect(() => {
    if (data.features.length === 0) {
      setResolved([]);
      return;
    }
    let cancelled = false;
    const selfProps = {
      name: displayName.toLowerCase(),
      type: data.type,
      cr: data.cr,
      abilities: data.abilities,
      stats: data.stats,
    };
    resolveStatFeatures(data.features, sourcePath, selfProps).then((r) => {
      if (!cancelled) setResolved(r as ResolvedStatFeature[]);
    });
    return () => {
      cancelled = true;
    };
  }, [data, displayName, sourcePath]);

  const hideLore = Boolean(callArgs?.some((a) => String(a).trim().toLowerCase() === "no-lore"));

  return React.createElement(StatblockMonster, {
    name: displayName,
    type: data.type,
    cr: data.cr,
    mainCr: data.mainCr,
    habitat: data.habitat,
    treasure: data.treasure,
    category: data.category,
    image: data.image,
    stats: data.stats,
    abilities: data.abilities,
    unknownAbilities: data.unknownAbilities,
    features: resolved,
    allFeatures: data.allFeatures,
    ranks: data.ranks,
    crRange: data.crRange,
    themes: data.themes,
    activeTheme: data.activeTheme,
    body: hideLore ? undefined : data.text,
    sourcePath,
    role: data.role,
    subrole: data.subrole,
    balance: data.balance,
    source: data.source,
    hostSource: data.hostSource,
  });
}

/** Inline renderer for a `rpg stat.category` note pulled in by `.stat()`. */
function StatblockCategoryCallInline({
  self,
  body,
  sourcePath,
  name,
}: {
  self: Record<string, unknown>;
  body?: string;
  sourcePath: string;
  name: string;
}) {
  const data = React.useMemo(() => mapCategory(self), [self]);
  return React.createElement(StatblockCategory, {
    name: data.name || name,
    subtitle: data.subtitle,
    habitat: data.habitat,
    treasure: data.treasure,
    body: body ?? data.text,
    sourcePath,
  });
}

/**
 * Apply chain operations to determine if a file should be included
 * and which fence block to use.
 *
 * `.block(specifier)` — selects which fence to read:
 *   - `item.magic` / `stat.vehicle` — entity.block type
 *   - `my-id` — matches fence by name/id
 *   - `0`, `1` — numeric index
 *
 * `.filter(expression)` — evaluates against the selected block's YAML:
 *   - `rarity == Rare`
 *   - `name like /bow/`
 *   - `N prefix name`
 */
interface ChainResult {
  pass: boolean;
  blockSpec?: string;
  headingLevel?: number;
}

function chainFilterError(chain: ChainSegment[]): string | null {
  for (const seg of chain) {
    if (seg.fn !== "filter") continue;
    const exprStr = seg.args.map(String).join(", ");
    const err = filterExprError(exprStr);
    if (err) return err;
  }
  return null;
}

function applyChain(chain: ChainSegment[], fileData: Record<string, unknown>): ChainResult {
  let pass = true;
  let blockSpec: string | undefined;
  let headingLevel: number | undefined;

  for (const seg of chain) {
    if (seg.fn === "block") {
      blockSpec =
        typeof seg.args[0] === "string"
          ? seg.args[0]
          : typeof seg.args[0] === "number"
            ? String(seg.args[0])
            : undefined;
    } else if (seg.fn === "filter") {
      const exprStr = seg.args.map(String).join(", ");
      const expr = parseFilterExpr(exprStr);
      if (!expr || !evaluateFilter(expr, fileData)) {
        pass = false;
        break;
      }
    } else {
      const hMatch = seg.fn.match(/^h(\d)$/);
      if (hMatch) headingLevel = parseInt(hMatch[1], 10);
    }
  }

  return { pass, blockSpec, headingLevel };
}

interface CachedFolderEntry {
  mtime: number | undefined;
  promise: Promise<{
    raw: string;
    fences: ReturnType<typeof extractAllRpgFences>;
    dotless: ReturnType<typeof findAllFences>;
  }>;
}

const FOLDER_CALL_FILE_CACHE = new WeakMap<App, Map<string, CachedFolderEntry>>();

function readFolderFileCached(
  app: App,
  file: TFile
): Promise<{
  file: TFile;
  raw: string;
  fences: ReturnType<typeof extractAllRpgFences>;
  dotless: ReturnType<typeof findAllFences>;
}> {
  let map = FOLDER_CALL_FILE_CACHE.get(app);
  if (!map) {
    map = new Map<string, CachedFolderEntry>();
    FOLDER_CALL_FILE_CACHE.set(app, map);
    const vaultAny = app.vault as unknown as { on?: (evt: string, cb: (...args: unknown[]) => void) => unknown };
    if (typeof vaultAny.on === "function") {
      const drop = (f: unknown, oldPath?: unknown) => {
        if (typeof oldPath === "string") map!.delete(oldPath);
        if (f && typeof (f as { path?: unknown }).path === "string") map!.delete((f as { path: string }).path);
      };
      vaultAny.on("modify", drop);
      vaultAny.on("delete", drop);
      vaultAny.on("rename", drop);
    }
  }
  const mtime = file.stat?.mtime;
  // Only reuse cached entries when `stat.mtime` is present (real Obsidian vault files);
  // unit-test mocks without `stat.mtime` read fresh each time so mutated mock strings take effect.
  const hit = mtime !== undefined ? map.get(file.path) : undefined;
  if (hit && hit.mtime === mtime) {
    return hit.promise.then((res) => ({ file, ...res }));
  }
  const readRaw =
    typeof app.vault.cachedRead === "function" ? app.vault.cachedRead(file) : app.vault.adapter.read(file.path);
  const promise = readRaw.then((raw) => {
    const fences = extractAllRpgFences(raw);
    const dotless = fences.length === 0 ? findAllFences(raw) : [];
    return { raw, fences, dotless };
  });
  if (mtime !== undefined) map.set(file.path, { mtime, promise });
  return promise.then((res) => ({ file, ...res }));
}

/**
 * Extract the YAML data from a file for chain filtering. Tries the
 * specified block type first, falls back to file frontmatter + first
 * stat/item fence found.
 */
function extractFileData(
  cleaned: string,
  fileFm: Record<string, unknown>,
  blockSpec?: string,
  basename?: string,
  preparsed?: {
    fences: ReturnType<typeof extractAllRpgFences>;
    dotless: ReturnType<typeof findAllFences>;
  },
  extra?: Record<string, unknown>
): Record<string, unknown> {
  const fences = preparsed ? preparsed.fences : extractAllRpgFences(cleaned);

  if (blockSpec) {
    // Numeric index
    const idx = Number(blockSpec);
    if (Number.isFinite(idx) && idx >= 0 && idx < fences.length) {
      return mergeFileData(fileFm, fences[idx].body ?? {}, { basename, extra });
    }
    // entity.block type match
    if (blockSpec.includes(".")) {
      const [entity, block] = blockSpec.split(".", 2);
      const match = fences.find((f) => f.entity === entity && f.block === block);
      if (match?.body) return mergeFileData(fileFm, match.body, { basename, extra });
    }
    // id/name match
    const byId = fences.find((f) => f.body?.id === blockSpec || f.body?.name === blockSpec);
    if (byId?.body) return mergeFileData(fileFm, byId.body, { basename, extra });
  }

  // Default: merge first fence body into frontmatter
  if (fences.length > 0 && fences[0].body) {
    return mergeFileData(fileFm, fences[0].body, { basename, extra });
  }
  // Dotless `rpg <entity>` fences (e.g. `rpg spell`) aren't caught by the
  // dotted scanner above — fall back to the dotless-tolerant scan so filters
  // can read their head fields (school, circle, …) without letting spell
  // tradition arrays clobber string book `source`.
  const dotless = preparsed ? preparsed.dotless : findAllFences(cleaned);
  if (dotless.length > 0 && dotless[0].head) {
    return mergeFileData(fileFm, dotless[0].head, { basename, extra });
  }
  return mergeFileData(fileFm, null, { basename, extra });
}

function renderByMode(
  view: RuleViewEntry,
  blocks: HarvestedBlock[],
  args: unknown[],
  fileName: string,
  filePath: string,
  /** When non-null, the join mode renders THIS body (the whole-file content
   *  minus related fences and minus YAML frontmatter) instead of joining
   *  fenced block bodies. Lets `view()` calls without an id filter pull in
   *  the headings + prose alongside fenced blocks. */
  wholeFileBody: string | null,
  /** File's frontmatter, used for join mode in whole-file form. */
  fileFrontmatter: Record<string, unknown>,
  /** Named parameters from the call site (raw — interpolated per-block). */
  callParams: Record<string, unknown> = {}
): React.ReactNode {
  const hasParams = Object.keys(callParams).length > 0;

  function resolveParams(fm: Record<string, unknown>): Record<string, unknown> | undefined {
    if (!hasParams) return undefined;
    return interpolateParams(callParams, fm);
  }

  const mode: RuleViewMode = view.mode;
  if (mode === "join") {
    if (wholeFileBody !== null) {
      const blockFm = blocks[0]?.frontmatter ?? {};
      const mergedFm = { ...fileFrontmatter, ...blockFm };
      const ctx: RuleViewCtx = {
        name: fileName,
        content: wholeFileBody,
        frontmatter: fileFrontmatter,
        file: filePath,
        params: resolveParams(mergedFm),
      };
      return view.render(ctx);
    }
    const fm = blocks[0]?.frontmatter ?? {};
    const ctx: RuleViewCtx = {
      name: fileName,
      content: blocks.map((b) => b.body).join("\n\n"),
      frontmatter: fm,
      file: filePath,
      params: resolveParams(fm),
    };
    return view.render(ctx);
  }
  if (mode === "each") {
    if (wholeFileBody !== null) {
      const mergedFm = { ...fileFrontmatter, ...(blocks[0]?.frontmatter ?? {}) };
      return view.render({
        name: fileName,
        content: wholeFileBody,
        frontmatter: mergedFm,
        file: filePath,
        params: resolveParams(mergedFm),
      });
    }
    const items = blocks.map((b, i) =>
      React.createElement(
        React.Fragment,
        { key: i },
        view.render({
          name: fileName,
          content: b.body,
          frontmatter: b.frontmatter,
          file: filePath,
          params: resolveParams(b.frontmatter),
        })
      )
    );
    if (view.wrapper) return React.createElement(view.wrapper, null, ...items);
    return items;
  }
  // mode: "args"
  if (wholeFileBody !== null) {
    const mergedFm = { ...fileFrontmatter, ...(blocks[0]?.frontmatter ?? {}) };
    return view.render(
      {
        name: fileName,
        content: wholeFileBody,
        frontmatter: mergedFm,
        file: filePath,
        params: resolveParams(mergedFm),
      },
      args
    );
  }
  const items = blocks.map((b, i) =>
    React.createElement(
      React.Fragment,
      { key: i },
      view.render(
        {
          name: fileName,
          content: b.body,
          frontmatter: b.frontmatter,
          file: filePath,
          params: resolveParams(b.frontmatter),
        },
        args
      )
    )
  );
  if (view.wrapper === "table") {
    const thead = React.createElement(
      "thead",
      null,
      React.createElement(
        "tr",
        null,
        args.map((a, i) =>
          React.createElement("th", { key: i }, String(a).charAt(0).toUpperCase() + String(a).slice(1))
        )
      )
    );
    const tbody = React.createElement("tbody", null, ...items);
    return React.createElement("table", { className: "rpg-view--table" }, thead, tbody);
  }
  if (view.wrapper) return React.createElement(view.wrapper, null, ...items);
  return items;
}

function resolveLinkToPath(app: App, link: string, sourcePath: string): string | null {
  const clean = link.split("|")[0].trim();
  const file = app.metadataCache.getFirstLinkpathDest(clean, sourcePath);
  return file instanceof TFile ? file.path : null;
}

function resolveFolderPath(app: App, link: string): TFolder | null {
  const clean = link.replace(/\/+$/, "").split("|")[0].trim();
  const exact = app.vault.getAbstractFileByPath(clean);
  if (exact instanceof TFolder) return exact;
  const suffix = "/" + clean;
  for (const f of app.vault.getAllLoadedFiles()) {
    if (f instanceof TFolder && (f.path === clean || f.path.endsWith(suffix))) {
      return f;
    }
  }
  return null;
}

/** Collect every `.md` file under a folder, recursing into subfolders. */
function collectMarkdownFiles(folder: TFolder): TFile[] {
  const out: TFile[] = [];
  const walk = (dir: TFolder) => {
    for (const child of dir.children) {
      if (child instanceof TFile) {
        if (child.extension === "md") out.push(child);
      } else if (child instanceof TFolder) {
        walk(child);
      }
    }
  };
  walk(folder);
  return out;
}

function resolveFolderCall(
  span: HTMLElement,
  call: ParsedCall,
  deps: RuleCallProcessorDeps,
  ctx: MarkdownPostProcessorContext,
  child: MarkdownRenderChild,
  isUnloaded: () => boolean,
  onResolved?: () => void
): void {
  const folder = resolveFolderPath(deps.app, call.target);
  if (!folder) {
    renderError(span, `Cannot resolve folder [[${call.target}]]`);
    onResolved?.();
    return;
  }

  // Gather `.md` files recursively so a parent folder import (e.g.
  // `@[[bestiary/creatures/]]`) sweeps every subfolder (druid-forms, …).
  // All existing folder-call targets are leaf folders, so this is a no-op
  // for them and only broadens parents-with-subfolders.
  // `.shallow()` keeps to the folder's own notes: a book's chapter folder holds its tab notes and,
  // in subfolders, what those tabs are split into.
  const shallow = call.chain.some((seg) => seg.fn === "shallow");
  const files = (
    shallow
      ? folder.children.filter((c): c is TFile => c instanceof TFile && c.extension === "md")
      : collectMarkdownFiles(folder)
  ).sort((a, b) => a.basename.localeCompare(b.basename));

  if (files.length === 0) {
    renderError(span, `No .md files in [[${call.target}]]`);
    onResolved?.();
    return;
  }

  const mappedSystemPath = deps.registry.findSystemFolderForFile(ctx.sourcePath);
  const hasOmit = call.chain.some((seg) => seg.fn === "omit");
  void Promise.all([
    Promise.all(files.map((f) => readFolderFileCached(deps.app, f))),
    mappedSystemPath ? deps.registry.loadSystemAsync(mappedSystemPath) : Promise.resolve(null),
  ])
    .then(([entries]) => {
      if (isUnloaded()) return;

      const system = deps.registry.getSystemForFile(ctx.sourcePath);
      const view = system?.ruleViews?.[call.fn];

      interface FolderWorkEntry {
        file: TFile;
        raw: string;
        fences: ReturnType<typeof extractAllRpgFences>;
        dotless: ReturnType<typeof findAllFences>;
        virtualKey?: string;
        virtualName?: string;
        virtualTheme?: string;
        virtualCr?: string;
        virtualIsNonDefault?: boolean;
        virtualData?: Record<string, unknown>;
      }

      const chainFns = call.chain.map((s) => s.fn);
      const expandVariants = shouldExpandFolderMonsterVariants(call.fn, chainFns, view?.wrapper);
      const workEntries: FolderWorkEntry[] = [];
      let hadVirtualExpansion = false;
      for (const e of entries) {
        if (!expandVariants) {
          workEntries.push(e);
          continue;
        }
        const monsterFence = e.fences.find((fn) => fn.entity === "stat" && fn.block === "monster" && fn.body);
        const bodyObj = monsterFence?.body;
        const hasMonsterVariants =
          bodyObj &&
          ((bodyObj.ranks && typeof bodyObj.ranks === "object" && !Array.isArray(bodyObj.ranks)) ||
            (bodyObj.themes && typeof bodyObj.themes === "object" && !Array.isArray(bodyObj.themes)));
        if (!bodyObj || !hasMonsterVariants) {
          workEntries.push(e);
          continue;
        }
        const variants = monsterVariantsOfYaml(bodyObj, e.file.basename);
        if (variants.length <= 1 && (!variants[0] || variants[0].isDefaultMain)) {
          workEntries.push(e);
          continue;
        }
        hadVirtualExpansion = true;
        for (const v of variants) {
          const mapped = mapMonster({
            ...bodyObj,
            ...(v.theme ? { _theme: v.theme } : {}),
            _cr: v.cr,
          });
          workEntries.push({
            ...e,
            virtualKey: `${e.file.path}#${v.theme ?? ""}@${v.cr}`,
            virtualName: v.name,
            ...(v.theme ? { virtualTheme: v.theme } : {}),
            virtualCr: v.cr,
            virtualIsNonDefault: !v.isDefaultMain,
            virtualData: {
              ...bodyObj,
              name: v.name,
              basename: v.name,
              type: mapped.type,
              cr: v.cr,
              role: mapped.role ?? "",
              subrole: mapped.subrole ?? "",
              habitat: mapped.habitat ?? "",
              treasure: mapped.treasure ?? "",
              category: mapped.category ?? "",
              ...(mapped.source ? { source: mapped.source } : {}),
              ...(v.theme ? { _theme: v.theme } : {}),
              _cr: v.cr,
            },
          });
        }
      }
      if (hadVirtualExpansion) {
        workEntries.sort((a, b) => (a.virtualName ?? a.file.basename).localeCompare(b.virtualName ?? b.file.basename));
      }

      // ── Terminal heading for folder: `.h4()` renders each file with heading ──
      const folderHTerminal = call.fn.match(/^h([1-6])$/);
      if (folderHTerminal) {
        const hLevel = parseInt(folderHTerminal[1], 10);
        // `.h4(id)` selects a `rule.content` block by id/name; `.h4(0)`
        // selects the Nth rpg fence in document order (any entity — so the
        // first block is a `feature.details` intro, an `item.element`, etc.);
        // `.h4()` renders the whole file body.
        const blockId = typeof call.args[0] === "string" ? call.args[0] : undefined;
        const blockIndex =
          typeof call.args[0] === "number" && Number.isInteger(call.args[0]) && call.args[0] >= 0
            ? call.args[0]
            : undefined;
        span.classList.remove("rpg-call--pending");
        span.removeAttribute("aria-label");
        span.textContent = "";
        const wrapper = document.createElement("div");
        wrapper.classList.add("rpg-call-folder-headings");
        span.appendChild(wrapper);
        const comp = new Component();
        comp.load();
        child.register(() => comp.unload());
        const highlight = extractHighlight(call.chain);
        const callerFm =
          (deps.app.metadataCache.getCache(ctx.sourcePath)?.frontmatter as Record<string, unknown> | undefined) ?? {};
        const callerSource = normalizeSource(callerFm.source ? String(callerFm.source) : "");
        for (const {
          file: f,
          raw,
          fences,
          dotless,
          virtualName,
          virtualTheme,
          virtualCr,
          virtualIsNonDefault,
          virtualData,
        } of workEntries) {
          const cleaned = stripLocalFences(raw, call);
          if (call.chain.length > 0) {
            const chainFm =
              (deps.app.metadataCache.getCache(f.path)?.frontmatter as Record<string, unknown> | undefined) ?? {};
            const blockSpec = call.chain.find((s) => s.fn === "block");
            const fileData = extractFileData(
              cleaned,
              chainFm,
              blockSpec ? String(blockSpec.args[0] ?? "") : undefined,
              virtualName ?? f.basename,
              hasOmit ? undefined : { fences, dotless },
              virtualData
            );
            const { pass } = applyChain(call.chain, fileData);
            if (!pass) continue;
          }
          let body: string;
          if (blockId) {
            const match = findContentBlockById(cleaned, blockId);
            if (!match) continue;
            body = match;
          } else if (blockIndex !== undefined) {
            const match = selectFenceBodyByIndex(cleaned, blockIndex);
            if (match === null) continue;
            body = match;
          } else {
            body = stripFirstHeading(inlineContentFences(stripFileFrontmatter(cleaned)));
            if (virtualIsNonDefault && (virtualTheme || virtualCr)) {
              body = injectMonsterFenceCallOverrides(body, {
                theme: virtualTheme,
                cr: virtualCr,
                stripOuterProse: Boolean(virtualTheme),
              });
            }
          }
          const headingTitle = virtualName ?? f.basename;
          const section = document.createElement("div");
          section.classList.add("rpg-call-folder-section");
          wrapper.appendChild(section);
          const source = "#".repeat(hLevel) + " " + headingTitle + "\n" + body;
          const renderer = MarkdownRenderer as any;
          if (typeof renderer.render === "function") {
            void Promise.resolve(renderer.render(deps.app, source, section, f.path, comp)).then(() =>
              wrapBareTables(section)
            );
          } else if (typeof renderer.renderMarkdown === "function") {
            void Promise.resolve(renderer.renderMarkdown(source, section, f.path, comp)).then(() =>
              wrapBareTables(section)
            );
          }
          if (highlight.active) {
            const entryFm =
              (deps.app.metadataCache.getCache(f.path)?.frontmatter as Record<string, unknown> | undefined) ?? {};
            const effectiveRawSource = pickStringSource(virtualData?.source, entryFm.source);
            const entrySource = normalizeSource(typeof effectiveRawSource === "string" ? effectiveRawSource : "");
            if (isImportHomebrew(effectiveRawSource, f.path, callerSource)) {
              applyHighlight(section, highlight, entrySource);
            }
          }
        }
        if (wrapper.children.length === 0) {
          renderError(span, `No files rendered from [[${call.target}]] with .${call.fn}()`);
        }
        return;
      }

      // ── Terminal `bare` for folder: render each matching file's whole body ──
      if (call.fn === "bare") {
        span.classList.remove("rpg-call--pending");
        span.removeAttribute("aria-label");
        span.textContent = "";
        const bareNodes: React.ReactNode[] = [];
        for (const { file: f, raw, fences, dotless } of entries) {
          const cleaned = stripLocalFences(raw, call);
          if (call.chain.length > 0) {
            const chainFm =
              (deps.app.metadataCache.getCache(f.path)?.frontmatter as Record<string, unknown> | undefined) ?? {};
            const blockSpec = call.chain.find((s) => s.fn === "block");
            const fileData = extractFileData(
              cleaned,
              chainFm,
              blockSpec ? String(blockSpec.args[0] ?? "") : undefined,
              f.basename,
              hasOmit ? undefined : { fences, dotless }
            );
            if (!applyChain(call.chain, fileData).pass) continue;
          }
          bareNodes.push(
            React.createElement(Markdown, {
              key: f.path,
              source: stripFileFrontmatter(cleaned),
              sourcePath: f.path,
            })
          );
        }
        if (bareNodes.length === 0) {
          renderError(span, `No files matched in [[${call.target}]] with .bare()`);
          return;
        }
        const root = ReactDOM.createRoot(span);
        child.register(() => {
          try {
            root.unmount();
          } catch {
            /* ignore */
          }
        });
        root.render(React.createElement(React.Fragment, null, ...bareNodes));
        return;
      }

      if (!view) {
        renderError(span, `View "${call.fn}" not registered`);
        return;
      }

      if (view.wrapper === "tab-group") {
        // `.tab(id)` makes each file's tab render only its matching
        // `rule.content` block (label/icon/color/order from the block's
        // frontmatter, falling back to the file's `tab-*` keys); files lacking
        // the block fall back to their whole body. `.tab()` renders each whole
        // file as before.
        const built: { tab: RuleTabBlock; order: number }[] = [];
        const highlight = extractHighlight(call.chain);
        const callerFm =
          (deps.app.metadataCache.getCache(ctx.sourcePath)?.frontmatter as Record<string, unknown> | undefined) ?? {};
        const callerSource = normalizeSource(callerFm.source ? String(callerFm.source) : "");
        const blockId = typeof call.args[0] === "string" ? call.args[0] : undefined;
        for (const { file: f, raw, fences, dotless } of entries) {
          const cleaned = stripLocalFences(raw, call);
          const fileFm =
            (deps.app.metadataCache.getCache(f.path)?.frontmatter as Record<string, unknown> | undefined) ?? {};
          if (call.chain.length > 0) {
            const blockSpec = call.chain.find((s) => s.fn === "block");
            const fileData = extractFileData(
              cleaned,
              fileFm,
              blockSpec ? String(blockSpec.args[0] ?? "") : undefined,
              f.basename,
              hasOmit ? undefined : { fences, dotless }
            );
            if (!applyChain(call.chain, fileData).pass) continue;
          }
          const resolved = blockId ? resolveTabBlockFields(cleaned, fileFm, f.basename, blockId) : null;
          const body = resolved ? resolved.body : stripFileFrontmatter(cleaned);
          const order = resolved
            ? resolved.order
            : typeof fileFm["tab-order"] === "number"
              ? (fileFm["tab-order"] as number)
              : Infinity;
          let homebrew = false;
          if (highlight.active) {
            homebrew = isImportHomebrew(fileFm.source, f.path, callerSource);
          }
          built.push({
            order,
            tab: {
              kind: "tab",
              name: resolved ? resolved.name : (fileFm["tab-name"] as string) || f.basename,
              icon: resolved ? resolved.icon : (fileFm["tab-icon"] as string | undefined),
              color: resolved ? resolved.color : (fileFm["tab-color"] as string | undefined),
              body,
              frontmatter: fileFm,
              ...(homebrew && { homebrew: true }),
            },
          });
        }
        if (built.length === 0) {
          renderError(span, `No files matched in [[${call.target}]] with .${call.fn}()`);
          return;
        }
        built.sort((a, b) => a.order - b.order);
        const tabs = built.map((b) => b.tab);
        span.classList.remove("rpg-call--pending");
        span.removeAttribute("aria-label");
        span.textContent = "";
        const root = ReactDOM.createRoot(span);
        child.register(() => {
          try {
            root.unmount();
          } catch {
            /* ignore */
          }
        });
        root.render(<TabGroupView tabs={tabs} sourcePath={ctx.sourcePath} />);
        return;
      }

      const nodes: React.ReactNode[] = [];
      const folderHighlight = extractHighlight(call.chain);
      const folderCallerFm =
        (deps.app.metadataCache.getCache(ctx.sourcePath)?.frontmatter as Record<string, unknown> | undefined) ?? {};
      const folderCallerSource = normalizeSource(folderCallerFm.source ? String(folderCallerFm.source) : "");
      // What each note is told apart by in the pager: its name and its fields.
      const itemData = new Map<string, { name: string; data: Record<string, unknown> }>();
      for (const {
        file: f,
        raw,
        fences,
        dotless,
        virtualKey,
        virtualName,
        virtualTheme,
        virtualCr,
        virtualData,
      } of workEntries) {
        const entryKey = virtualKey ?? f.path;
        const cleaned = stripLocalFences(raw, call);

        // Apply chain operations (filter, block)
        let chainHeadingLevel: number | undefined;
        if (call.chain.length > 0) {
          const chainFm =
            (deps.app.metadataCache.getCache(f.path)?.frontmatter as Record<string, unknown> | undefined) ?? {};
          const blockSpec = call.chain.find((s) => s.fn === "block");
          const fileData = extractFileData(
            cleaned,
            chainFm,
            blockSpec ? String(blockSpec.args[0] ?? "") : undefined,
            virtualName ?? f.basename,
            hasOmit ? undefined : { fences, dotless },
            virtualData
          );
          const { pass, headingLevel } = applyChain(call.chain, fileData);
          if (!pass) continue;
          chainHeadingLevel = headingLevel;
        }

        const fenced = extractContentBlocks(cleaned);

        // When no rule.content blocks exist, try any rpg entity.block fence
        // so views like .magic(), .stat(), .row() can read their YAML.
        if (fenced.length === 0) {
          const anyFenceRe = /(`{3,})\s*rpg\s+\w+(?:\.\w+)?\s*\n([\s\S]*?)\n\1/;
          const fenceMatch = anyFenceRe.exec(cleaned);
          if (fenceMatch) {
            const fenceRaw = fenceMatch[2];
            const sepIdx = fenceRaw.indexOf("\n---\n");
            const yamlPart = sepIdx >= 0 ? fenceRaw.slice(0, sepIdx) : fenceRaw;
            const bodyText =
              sepIdx >= 0
                ? fenceRaw
                    .slice(sepIdx + 4)
                    .replace(/^\n+/, "")
                    .replace(/\n+$/, "")
                : undefined;
            let fenceFm: Record<string, unknown> = {};
            try {
              const parsed = parseYaml(yamlPart);
              if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
                fenceFm = parsed as Record<string, unknown>;
              }
            } catch {
              /* ignore */
            }
            const fileFm =
              (deps.app.metadataCache.getCache(f.path)?.frontmatter as Record<string, unknown> | undefined) ?? {};
            const extraOverrides: Record<string, unknown> | undefined =
              virtualData || virtualTheme || virtualCr
                ? {
                    ...(virtualData ? virtualData : {}),
                    ...(virtualTheme ? { _theme: virtualTheme } : {}),
                    ...(virtualCr ? { _cr: virtualCr } : {}),
                  }
                : undefined;
            const mergedFm = mergeFileData(fileFm, fenceFm, { extra: extraOverrides });
            const fileName = virtualName ?? f.basename;
            itemData.set(entryKey, { name: fileName, data: mergedFm });
            if (view.wrapper === "table") {
              try {
                const row = view.render(
                  { name: fileName, content: bodyText ?? cleaned, frontmatter: mergedFm, file: f.path },
                  call.args
                );
                nodes.push(React.createElement(React.Fragment, { key: entryKey }, row));
              } catch (err) {
                console.error(`rpg-call folder ${f.path} render threw`, err);
              }
            } else {
              const statMatch = /```+\s*rpg\s+stat\.(\w+)/.exec(cleaned);
              const isStatFence = !!statMatch;
              const isMonsterStat = statMatch?.[1] === "monster";
              const isCompanionStat = statMatch?.[1] === "companion";
              const isGroupStat = statMatch?.[1] === "category" || statMatch?.[1] === "group";
              const hLevel =
                chainHeadingLevel ??
                (call.fn.match(/^h(\d)$/)?.[1] ? parseInt(call.fn.match(/^h(\d)$/)![1], 10) : undefined);
              if (isStatFence) {
                try {
                  const headingEl = hLevel
                    ? React.createElement(`h${hLevel}` as keyof React.JSX.IntrinsicElements, null, fileName)
                    : null;
                  const resolvedCallParams = Object.keys(call.params).length
                    ? interpolateParams(call.params, mergedFm)
                    : undefined;
                  const statNode = isGroupStat
                    ? React.createElement(StatblockCategoryCallInline, {
                        self: mergedFm,
                        body: bodyText,
                        sourcePath: f.path,
                        name: fileName,
                      })
                    : isCompanionStat
                      ? React.createElement(StatblockCompanion, {
                          block: parseCompanionBlock({
                            ...mergedFm,
                            ...(bodyText && !mergedFm.lore && !mergedFm.text ? { text: bodyText } : {}),
                            ...(call.args.length ? { _callArgs: call.args } : {}),
                            ...(resolvedCallParams ? { _callParams: resolvedCallParams } : {}),
                          }),
                          sourcePath: f.path,
                        })
                      : isMonsterStat
                        ? React.createElement(StatblockMonsterCallInline, {
                            self: mergedFm,
                            sourcePath: f.path,
                            name: fileName,
                            callArgs: call.args,
                            callParams: resolvedCallParams,
                          })
                        : React.createElement(StatblockCallInline, {
                            parsed: mergedFm,
                            body: bodyText,
                            sourcePath: f.path,
                          });
                  const node = React.createElement(React.Fragment, null, headingEl, statNode);
                  nodes.push(React.createElement(React.Fragment, { key: entryKey }, node));
                } catch (err) {
                  console.error(`rpg-call folder ${f.path} render threw`, err);
                }
              } else {
                try {
                  const hasParams = Object.keys(call.params).length > 0;
                  // `magic` / `danger` / `spell` re-extract their fence from
                  // content, so they need the full file body — not just the
                  // post-`---` prose that `bodyText` carries.
                  const viewContent =
                    call.fn === "magic" || call.fn === "danger" || call.fn === "spell"
                      ? cleaned
                      : (bodyText ?? cleaned);
                  const viewCtx: RuleViewCtx = {
                    name: fileName,
                    content: viewContent,
                    frontmatter: mergedFm,
                    file: f.path,
                    params: hasParams ? interpolateParams(call.params, mergedFm) : undefined,
                  };
                  const terminalNode = view.render(viewCtx, call.args);
                  const resolvedSource = pickStringSource(mergedFm.source, fileFm.source);
                  const entrySource = normalizeSource(typeof resolvedSource === "string" ? resolvedSource : "");
                  const shouldHighlight =
                    folderHighlight.active && isImportHomebrew(resolvedSource, f.path, folderCallerSource);
                  if (hLevel && call.fn !== `h${hLevel}`) {
                    const headingEl = React.createElement(
                      `h${hLevel}` as keyof React.JSX.IntrinsicElements,
                      null,
                      fileName
                    );
                    if (shouldHighlight) {
                      nodes.push(
                        React.createElement(
                          "div",
                          {
                            key: entryKey,
                            className: "rpg-call-highlight",
                            style: folderHighlight.color
                              ? ({ "--text-accent": `var(--color-${folderHighlight.color})` } as React.CSSProperties)
                              : undefined,
                          },
                          React.createElement(HighlightBadge, { source: entrySource }),
                          headingEl,
                          terminalNode
                        )
                      );
                    } else {
                      nodes.push(React.createElement(React.Fragment, { key: entryKey }, headingEl, terminalNode));
                    }
                  } else if (shouldHighlight && call.fn === "magic") {
                    nodes.push(
                      React.createElement(
                        "div",
                        {
                          key: entryKey,
                          className: "rpg-call--magic-highlight",
                          style: folderHighlight.color
                            ? ({ "--text-accent": `var(--color-${folderHighlight.color})` } as React.CSSProperties)
                            : undefined,
                          "data-rpg-highlight-source": entrySource,
                        } as React.HTMLAttributes<HTMLDivElement>,
                        terminalNode
                      )
                    );
                  } else if (shouldHighlight) {
                    nodes.push(
                      React.createElement(
                        "div",
                        {
                          key: entryKey,
                          className: "rpg-call-highlight",
                          style: folderHighlight.color
                            ? ({ "--text-accent": `var(--color-${folderHighlight.color})` } as React.CSSProperties)
                            : undefined,
                        },
                        React.createElement(HighlightBadge, { source: entrySource }),
                        terminalNode
                      )
                    );
                  } else {
                    nodes.push(React.createElement(React.Fragment, { key: entryKey }, terminalNode));
                  }
                } catch (err) {
                  console.error(`rpg-call folder ${f.path} render threw`, err);
                }
              }
            }
          }
          continue;
        }

        const fileName = f.basename;
        const fileFm =
          (deps.app.metadataCache.getCache(f.path)?.frontmatter as Record<string, unknown> | undefined) ?? {};
        itemData.set(f.path, {
          name: fileName,
          data: pagerFields(extractAllRpgFences(cleaned), fileFm, fenced[0]?.frontmatter),
        });

        let viewArgs = call.args;
        let matching: HarvestedBlock[] = fenced;
        const firstArg = call.args[0];
        if (typeof firstArg === "number" && Number.isInteger(firstArg) && firstArg >= 0 && firstArg < fenced.length) {
          matching = [fenced[firstArg]];
          viewArgs = call.args.slice(1);
        } else if (typeof firstArg === "string") {
          const filtered = fenced.filter((b) => b.frontmatter.id === firstArg || b.frontmatter.name === firstArg);
          if (filtered.length > 0) {
            matching = filtered;
            viewArgs = call.args.slice(1);
          }
        }

        if (view.wrapper === "table") {
          const hasParams = Object.keys(call.params).length > 0;
          for (const b of matching) {
            try {
              const row = view.render(
                {
                  name: fileName,
                  content: b.body,
                  frontmatter: b.frontmatter,
                  file: f.path,
                  params: hasParams ? interpolateParams(call.params, b.frontmatter) : undefined,
                },
                viewArgs
              );
              nodes.push(React.createElement(React.Fragment, { key: f.path }, row));
            } catch (err) {
              console.error(`rpg-call folder ${f.path} render threw`, err);
            }
          }
        } else {
          try {
            const entrySource = normalizeSource(fileFm.source ? String(fileFm.source) : "");
            const shouldHighlight =
              folderHighlight.active && isImportHomebrew(fileFm.source, f.path, folderCallerSource);
            const node = renderByMode(view, matching, viewArgs, fileName, f.path, null, fileFm, call.params);

            if (shouldHighlight && view.wrapper === "ul") {
              // Track which files need highlighting for post-render marking
              if (!(span as any).__rpgHighlightFiles) (span as any).__rpgHighlightFiles = [];
              (span as any).__rpgHighlightFiles.push(entrySource);
              nodes.push(React.createElement(React.Fragment, { key: f.path }, node));
            } else if (shouldHighlight) {
              nodes.push(
                React.createElement(
                  "div",
                  {
                    key: f.path,
                    className: "rpg-call-highlight",
                    style: folderHighlight.color
                      ? ({ "--text-accent": `var(--color-${folderHighlight.color})` } as React.CSSProperties)
                      : undefined,
                  },
                  React.createElement(HighlightBadge, { source: entrySource }),
                  node
                )
              );
            } else {
              nodes.push(React.createElement(React.Fragment, { key: f.path }, node));
            }
          } catch (err) {
            console.error(`rpg-call folder ${f.path} render threw`, err);
          }
        }
      }

      span.classList.remove("rpg-call--pending");
      span.removeAttribute("aria-label");
      span.textContent = "";

      if (view.wrapper === "table") {
        const hostTd = span.closest("td");
        const hostTr = hostTd?.closest("tr");
        if (hostTr && hostTr.parentElement) {
          const doc = span.ownerDocument;
          const hostIndent = hostTd?.getAttribute("data-indent");
          const viewArgs2 = typeof call.args[0] === "number" ? call.args.slice(1) : call.args;
          const fields = viewArgs2.map((a) => String(a));
          const tableHighlight = extractHighlight(call.chain);
          const tableCallerFm =
            (deps.app.metadataCache.getCache(ctx.sourcePath)?.frontmatter as Record<string, unknown> | undefined) ?? {};
          const tableCallerSource = normalizeSource(tableCallerFm.source ? String(tableCallerFm.source) : "");
          for (const { file: f, raw } of entries) {
            const cleaned = stripLocalFences(raw, call);

            // Apply chain filter
            if (call.chain.length > 0) {
              const fileFm2 =
                (deps.app.metadataCache.getCache(f.path)?.frontmatter as Record<string, unknown> | undefined) ?? {};
              const blockSpec2 = call.chain.find((s) => s.fn === "block");
              const fileData2 = extractFileData(
                cleaned,
                fileFm2,
                blockSpec2 ? String(blockSpec2.args[0] ?? "") : undefined,
                f.basename
              );
              const { pass: pass2 } = applyChain(call.chain, fileData2);
              if (!pass2) continue;
            }

            const fenced = extractContentBlocks(cleaned);
            let matching: HarvestedBlock[];
            if (fenced.length === 0) {
              const anyFenceRe = /(`{3,})\s*rpg\s+\w+(?:\.\w+)?\s*\n([\s\S]*?)\n\1/;
              const fenceMatch = anyFenceRe.exec(cleaned);
              if (!fenceMatch) continue;
              const fenceRaw = fenceMatch[2];
              const sepIdx = fenceRaw.indexOf("\n---\n");
              const yamlPart = sepIdx >= 0 ? fenceRaw.slice(0, sepIdx) : fenceRaw;
              let fenceFm: Record<string, unknown> = {};
              try {
                const parsed = parseYaml(yamlPart);
                if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
                  fenceFm = parsed as Record<string, unknown>;
                }
              } catch {
                /* ignore */
              }
              const fileFm =
                (deps.app.metadataCache.getCache(f.path)?.frontmatter as Record<string, unknown> | undefined) ?? {};
              matching = [
                { body: "", frontmatter: attachFileNamespaces(mergeFileData(fileFm, fenceFm), fileFm, fenceFm) },
              ];
            } else {
              matching = fenced;
              const firstArg = call.args[0];
              if (typeof firstArg === "number" && firstArg >= 0 && firstArg < fenced.length) {
                matching = [fenced[firstArg]];
              } else if (typeof firstArg === "string") {
                const filtered = fenced.filter((b) => b.frontmatter.id === firstArg || b.frontmatter.name === firstArg);
                if (filtered.length > 0) matching = filtered;
              }
            }
            const fileName = f.basename;
            for (const b of matching) {
              const tr = doc.createElement("tr");
              tr.className = "rpg-view rpg-view--row";
              let isFirst = true;
              for (const field of fields) {
                const td = doc.createElement("td");
                if (isFirst && hostIndent) {
                  td.setAttribute("data-indent", hostIndent);
                  isFirst = false;
                } else {
                  isFirst = false;
                }
                if (field === "link") {
                  const label = (b.frontmatter.name as string) || fileName;
                  const a = doc.createElement("a");
                  a.className = "internal-link";
                  a.href = f.path;
                  a.setAttribute("data-href", f.path);
                  a.textContent = label;
                  td.appendChild(a);
                } else if (field === "name") {
                  td.textContent = (b.frontmatter.name as string) || fileName;
                } else {
                  const v = resolveDotPath(b.frontmatter, field);
                  const text = Array.isArray(v) ? v.join(", ") : v == null ? "" : String(v);
                  renderCellInline(doc, td, text);
                }
                tr.appendChild(td);
              }
              hostTr.parentElement!.insertBefore(tr, hostTr);
              // Apply highlight if source differs
              if (tableHighlight.active) {
                const entryFm =
                  (deps.app.metadataCache.getCache(f.path)?.frontmatter as Record<string, unknown> | undefined) ?? {};
                const entrySource = normalizeSource(entryFm.source ? String(entryFm.source) : "");
                if (isImportHomebrew(entryFm.source, f.path, tableCallerSource)) {
                  tr.classList.add("rpg-row-highlight");
                  const lastTd = tr.querySelector("td:last-child");
                  if (lastTd) {
                    const badge = doc.createElement("span");
                    badge.className = "rpg-call-highlight__badge";
                    badge.setAttribute("aria-label", entrySource || "Homebrew");
                    try {
                      const { setIcon } = require("obsidian") as { setIcon?: (el: HTMLElement, icon: string) => void };
                      setIcon?.(badge, "pen-line");
                    } catch {
                      badge.textContent = "✦";
                    }
                    lastTd.appendChild(badge);
                  }
                }
              }
            }
          }
          hostTr.remove();
          return;
        }

        const root = ReactDOM.createRoot(span);
        child.register(() => {
          try {
            root.unmount();
          } catch {
            /* ignore */
          }
        });
        const viewArgs2 = typeof call.args[0] === "number" ? call.args.slice(1) : call.args;
        const fields = viewArgs2.map((a) => String(a));
        const thead = React.createElement(
          "thead",
          null,
          React.createElement(
            "tr",
            null,
            fields.map((a, i) => React.createElement("th", { key: i }, a.charAt(0).toUpperCase() + a.slice(1)))
          )
        );
        const tbody = React.createElement("tbody", null, ...nodes);
        root.render(React.createElement("table", { className: "rpg-view--table" }, thead, tbody));
      } else {
        const highlight2 = extractHighlight(call.chain);
        const root = ReactDOM.createRoot(span);
        child.register(() => {
          try {
            root.unmount();
          } catch {
            /* ignore */
          }
        });
        // Post-render: inject badges into magic card headers for highlighted items (on each page shown)
        const markMagic = () => {
          if (!(highlight2.active && call.fn === "magic")) return;
          setTimeout(() => {
            const cards = span.querySelectorAll(".rpg-call--magic-highlight");
            for (const card of Array.from(cards)) {
              const source = card.getAttribute("data-rpg-highlight-source") || "";
              injectMagicHighlightBadge(card as HTMLElement, source);
            }
          }, 80);
        };
        // A folder of many notes is shown a page at a time, with a search and a select per field.
        // (Lists page only when the call asks: their highlight marks follow the notes' order.)
        const pager = pagerOptions(call.chain, call.fn, Platform.isMobile);
        if (view.wrapper !== "ul" || pager.explicit) {
          const items = nodes.map((node, i) => {
            const key = String((node as React.ReactElement)?.key ?? i);
            const meta = itemData.get(key);
            return { key, name: meta?.name ?? key, data: meta?.data ?? {}, node };
          });
          root.render(<FolderPager items={items} options={pager} onRendered={markMagic} />);
        } else {
          root.render(<>{nodes}</>);
          markMagic();
        }
        // Post-render: mark folder item <li> elements that have different source
        if (highlight2.active && view.wrapper === "ul") {
          const highlightFiles: string[] = (span as any).__rpgHighlightFiles || [];
          if (highlightFiles.length > 0) {
            setTimeout(() => {
              const allLis = span.querySelectorAll("li.rpg-view--item");
              // Items are in order — highlighted files were tracked sequentially
              // Mark items by counting: each highlighted file produced one <li>
              let liIdx = 0;
              for (const { file: ef } of entries) {
                if (liIdx >= allLis.length) break;
                const efFm =
                  (deps.app.metadataCache.getCache(ef.path)?.frontmatter as Record<string, unknown> | undefined) ?? {};
                const efSource = normalizeSource(efFm.source ? String(efFm.source) : "");
                const isHl = folderHighlight.active && isImportHomebrew(efFm.source, ef.path, folderCallerSource);
                if (isHl && allLis[liIdx]) {
                  const li = allLis[liIdx];
                  li.classList.add("rpg-item-highlight");
                  if (!li.querySelector(".rpg-call-highlight__badge")) {
                    const badge = document.createElement("span");
                    badge.className = "rpg-call-highlight__badge";
                    badge.setAttribute("aria-label", efSource || "Homebrew");
                    try {
                      const { setIcon } = require("obsidian") as { setIcon?: (el: HTMLElement, icon: string) => void };
                      setIcon?.(badge, "pen-line");
                    } catch {
                      badge.textContent = "✦";
                    }
                    li.appendChild(badge);
                  }
                }
                liIdx++;
              }
            }, 80);
          }
        }
      }
    })
    .catch((err) => {
      renderError(span, `Folder call failed: ${(err as Error)?.message ?? err}`);
    })
    .finally(() => onResolved?.());
}

function renderError(span: HTMLElement, message: string): void {
  span.classList.remove("rpg-call--pending");
  span.classList.add("rpg-call--error");
  span.textContent = `[call error: ${message}]`;
  span.setAttribute("title", message);
}

function resolveDotPath(obj: Record<string, unknown>, path: string): unknown {
  let cur: unknown = obj;
  for (const key of path.split(".")) {
    if (cur == null || typeof cur !== "object") return undefined;
    cur = (cur as Record<string, unknown>)[key];
  }
  return cur;
}

function renderCellInline(doc: Document, td: HTMLElement, text: string): void {
  const re = /\[\[([^\]\n]+)\]\]/g;
  let cursor = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    if (m.index > 0 && text[m.index - 1] === "@") continue;
    if (m.index > cursor) {
      td.appendChild(doc.createTextNode(text.slice(cursor, m.index)));
    }
    const inner = m[1];
    const pipe = inner.indexOf("|");
    const target = (pipe >= 0 ? inner.slice(0, pipe) : inner).trim();
    const label = (pipe >= 0 ? inner.slice(pipe + 1) : inner).split("/").pop()!.trim();
    const a = doc.createElement("a");
    a.className = "internal-link";
    a.href = target;
    a.setAttribute("data-href", target);
    a.textContent = label;
    td.appendChild(a);
    cursor = m.index + m[0].length;
  }
  if (cursor < text.length) {
    td.appendChild(doc.createTextNode(text.slice(cursor)));
  }
  if (td.childNodes.length === 0) {
    td.textContent = text;
  }
}

/** Remove the first heading (any level) from a markdown body. */
function stripFirstHeading(body: string): string {
  return body.replace(/^\s*#{1,6}\s+[^\n]*\n?/, "");
}

/**
 * Before item lists merge, mark <li> elements inside highlighted call
 * spans with a class + badge so they retain styling after the merge
 * moves them into a shared <ul>.
 */
function markHighlightedItems(root: HTMLElement): void {
  const spans = root.querySelectorAll(`.${CALL_CLASS}[data-rpg-highlight-source]`);
  for (const span of Array.from(spans)) {
    const items = span.querySelectorAll("li.rpg-view--item");
    if (items.length === 0) continue;
    const source = span.getAttribute("data-rpg-highlight-source") || "";
    for (const li of Array.from(items)) {
      li.classList.add("rpg-item-highlight");
      if (!li.querySelector(".rpg-call-highlight__badge")) {
        const badge = document.createElement("span");
        badge.className = "rpg-call-highlight__badge";
        badge.setAttribute("aria-label", source || "Homebrew");
        try {
          const { setIcon } = require("obsidian") as { setIcon?: (el: HTMLElement, icon: string) => void };
          setIcon?.(badge, "pen-line");
        } catch {
          badge.textContent = "✦";
        }
        li.appendChild(badge);
      }
    }
  }
}

/**
 * After all calls resolve, merge multiple `<ul>` elements that contain
 * `.rpg-view--item` children AND share the same parent into ONE `<ul>`.
 * Also removes the `<br>` nodes Obsidian inserts between inline elements
 * and the now-empty `.rpg-call` wrapper spans.
 */
function mergeAdjacentItemLists(root: HTMLElement): void {
  const allUls = Array.from(root.querySelectorAll("ul")) as HTMLUListElement[];
  const itemUls = allUls.filter((ul) => ul.querySelector(":scope > .rpg-view--item"));
  if (itemUls.length < 2) return;

  // Group item <ul>s by their .rpg-call span's parent element.
  const byParent = new Map<Element, HTMLUListElement[]>();
  for (const ul of itemUls) {
    const callSpan = ul.closest(`.${CALL_CLASS}`);
    const parent = callSpan?.parentElement;
    if (!parent) continue;
    const group = byParent.get(parent) ?? [];
    group.push(ul);
    byParent.set(parent, group);
  }

  // For each group with multiple <ul>s, merge all into the first.
  for (const [, group] of byParent) {
    if (group.length < 2) continue;
    const target = group[0];
    for (let i = 1; i < group.length; i++) {
      const donor = group[i];
      // Move all <li> from donor into target.
      while (donor.firstChild) target.appendChild(donor.firstChild);
      // Remove the now-empty <ul> and its wrapper span (if it's a
      // DIFFERENT span from the target's — folder calls put multiple
      // <ul>s inside one span, so we must not remove it).
      const donorWrapper = donor.closest(`.${CALL_CLASS}`);
      const targetWrapper = target.closest(`.${CALL_CLASS}`);
      if (donorWrapper && donorWrapper !== targetWrapper) {
        let prev: Node | null = donorWrapper.previousSibling;
        while (
          prev &&
          ((prev.nodeType === Node.ELEMENT_NODE && (prev as Element).tagName === "BR") ||
            (prev.nodeType === Node.TEXT_NODE && !prev.textContent?.trim()))
        ) {
          const toRemove = prev;
          prev = prev.previousSibling;
          toRemove.parentNode?.removeChild(toRemove);
        }
        donorWrapper.remove();
      } else {
        donor.remove();
      }
    }
  }
}

/**
 * Remove `<br>` elements and whitespace text nodes between adjacent
 * `.rpg-call` spans that share the same parent. Obsidian inserts `<br>`
 * when call tokens appear on consecutive lines in source markdown.
 */
function removeBrBetweenSiblingCalls(root: HTMLElement): void {
  const allCalls = Array.from(root.querySelectorAll(`.${CALL_CLASS}`)) as HTMLElement[];
  if (allCalls.length < 2) return;

  for (let i = 0; i < allCalls.length - 1; i++) {
    const a = allCalls[i];
    const b = allCalls[i + 1];
    if (a.parentElement !== b.parentElement) continue;

    let node: Node | null = a.nextSibling;
    while (node && node !== b) {
      const next: Node | null = node.nextSibling;
      if (
        (node.nodeType === Node.ELEMENT_NODE && (node as Element).tagName === "BR") ||
        (node.nodeType === Node.TEXT_NODE && !node.textContent?.trim())
      ) {
        node.parentNode?.removeChild(node);
      } else {
        break;
      }
      node = next;
    }
  }
}

/**
 * After all calls resolve, group adjacent `.rpg-call--tab` spans into
 * a single TabGroupView. Each span stores its tab data as JSON in a
 * data attribute; this pass collects groups, renders one tab view per
 * group, and removes the extra spans.
 */
function mergeAdjacentCallTabs(root: HTMLElement): void {
  const allTabs = Array.from(root.querySelectorAll(".rpg-call--tab")) as HTMLElement[];
  if (allTabs.length === 0) return;

  const groups: HTMLElement[][] = [];
  let current: HTMLElement[] = [allTabs[0]];

  for (let i = 1; i < allTabs.length; i++) {
    if (isCallTabAdjacent(allTabs[i - 1], allTabs[i])) {
      current.push(allTabs[i]);
    } else {
      groups.push(current);
      current = [allTabs[i]];
    }
  }
  groups.push(current);

  for (const group of groups) {
    const tabs: RuleTabBlock[] = [];
    let sourcePath = "";
    for (const el of group) {
      const json = el.getAttribute("data-rpg-call-tab-json");
      if (!json) continue;
      try {
        tabs.push(JSON.parse(json) as RuleTabBlock);
      } catch {
        continue;
      }
      if (!sourcePath) sourcePath = el.getAttribute("data-rpg-call-tab-source") ?? "";
    }
    if (tabs.length === 0) continue;
    const leader = group[0];
    leader.classList.remove("rpg-call--tab");
    leader.removeAttribute("data-rpg-call-tab-json");
    leader.removeAttribute("data-rpg-call-tab-source");
    const tabRoot = ReactDOM.createRoot(leader);
    tabRoot.render(<TabGroupView tabs={tabs} sourcePath={sourcePath} />);
    for (let i = 1; i < group.length; i++) {
      let prev: Node | null = group[i].previousSibling;
      while (
        prev &&
        ((prev.nodeType === Node.ELEMENT_NODE && (prev as Element).tagName === "BR") ||
          (prev.nodeType === Node.TEXT_NODE && !prev.textContent?.trim()))
      ) {
        const toRemove = prev;
        prev = prev.previousSibling;
        toRemove.parentNode?.removeChild(toRemove);
      }
      group[i].remove();
    }
  }
}

function isCallTabAdjacent(a: HTMLElement, b: HTMLElement): boolean {
  if (a.parentElement !== b.parentElement) return false;
  let node: Node | null = a.nextSibling;
  while (node) {
    if (node === b) return true;
    if (node.nodeType === Node.ELEMENT_NODE && (node as Element).tagName === "BR") {
      node = node.nextSibling;
      continue;
    }
    if (node.nodeType === Node.TEXT_NODE && !node.textContent?.trim()) {
      node = node.nextSibling;
      continue;
    }
    return false;
  }
  return false;
}

/**
 * Count the spread items a `.rpg-call` span renders at its own top level —
 * i.e. spread blocks NOT nested inside another rule.side box. A `.callout()`
 * import whose content embeds `kind: spread` fences legitimately contains
 * spread items (see `.rpg-rule-side--callout:has(.rpg-rule-side--spread)` in
 * rule-block.css); those belong to the callout's own layout and must not be
 * pulled into a spread group. Search is bounded to within `span`.
 */
function topLevelSpreadCount(span: HTMLElement): number {
  const items = Array.from(span.querySelectorAll(".rpg-rule-side--spread")) as HTMLElement[];
  let count = 0;
  for (const item of items) {
    let nested = false;
    let p: HTMLElement | null = item.parentElement;
    while (p && p !== span) {
      if (
        p.classList.contains("rpg-rule-side--callout") ||
        p.classList.contains("rpg-rule-side--float") ||
        p.classList.contains("rpg-rule-side--commentary")
      ) {
        nested = true;
        break;
      }
      p = p.parentElement;
    }
    if (!nested) count++;
  }
  return count;
}

/**
 * After all calls resolve, lay spread side blocks (`kind: spread`) out in
 * the same two-column grid the `rpg rule.side` fence processor applies
 * (see render-spread-group.tsx). Two shapes are handled:
 *
 *   - Folder import (`@[[folder/]].spread()`): one `.rpg-call` span holds
 *     several spread items — the span itself becomes the flex group.
 *   - Consecutive single calls (`@[[a]].spread()` `@[[b]].spread()`): each
 *     span holds one item — adjacent spans are wrapped in a flex group,
 *     matching how `.tab()` merges. A lone spread stays single-column.
 *
 * Adjacency follows the `.tab()` rule: same parent, skipping the `<br>` /
 * whitespace Obsidian inserts between calls on consecutive source lines.
 * Calls separated by a blank line or a heading land in different parent
 * blocks and are intentionally NOT merged here (cross-block DOM moves are
 * fragile under Obsidian's virtualization) — the folder form handles those
 * bulk layouts instead.
 */
function mergeAdjacentCallSpreads(root: HTMLElement): void {
  const SPREAD_GROUP_CLASS = "rpg-rule-side-spread-group";
  const spreadCalls = (Array.from(root.querySelectorAll(`.${CALL_CLASS}`)) as HTMLElement[])
    .map((span) => ({ span, count: topLevelSpreadCount(span) }))
    .filter((c) => c.count > 0);
  if (spreadCalls.length === 0) return;

  // Folder imports mount every spread item into one span — promote that span
  // to the flex group directly so its items flow into columns.
  for (const { span, count } of spreadCalls) {
    if (span.classList.contains(SPREAD_GROUP_CLASS)) continue;
    if (count >= 2) span.classList.add(SPREAD_GROUP_CLASS);
  }

  // Single-item spans (one spread each) merge with adjacent siblings.
  const singles = spreadCalls
    .filter(({ span }) => !span.classList.contains(SPREAD_GROUP_CLASS))
    .map(({ span }) => span);
  if (singles.length < 2) return;

  const groups: HTMLElement[][] = [];
  let current: HTMLElement[] = [singles[0]];
  for (let i = 1; i < singles.length; i++) {
    if (isCallTabAdjacent(singles[i - 1], singles[i])) {
      current.push(singles[i]);
    } else {
      groups.push(current);
      current = [singles[i]];
    }
  }
  groups.push(current);

  for (const group of groups) {
    if (group.length < 2) continue;
    const parent = group[0].parentElement;
    if (!parent || parent.classList.contains(SPREAD_GROUP_CLASS)) continue;

    const container = document.createElement("div");
    container.className = SPREAD_GROUP_CLASS;
    parent.insertBefore(container, group[0]);

    for (let i = 0; i < group.length; i++) {
      // Drop the <br> / whitespace nodes between this span and the previous
      // one (they'd otherwise be swept into the flex container as stray items).
      if (i > 0) {
        let node: Node | null = group[i - 1].nextSibling;
        while (node && node !== group[i]) {
          const next: Node | null = node.nextSibling;
          if (
            (node.nodeType === Node.ELEMENT_NODE && (node as Element).tagName === "BR") ||
            (node.nodeType === Node.TEXT_NODE && !node.textContent?.trim())
          ) {
            node.parentNode?.removeChild(node);
          }
          node = next;
        }
      }
      container.appendChild(group[i]);
    }
  }
}

/**
 * Walk backwards from a call span to find the nearest preceding `<table>`
 * element. Looks up through parent containers (`.rpg-call` → `<p>` →
 * `.el-p` → then checks previous siblings for `.el-table > table`).
 */
function findPrecedingTable(span: HTMLElement): HTMLTableElement | null {
  let section: HTMLElement | null = span;
  while (section && !section.classList?.contains("el-p") && section.parentElement) {
    section = section.parentElement;
  }
  if (!section) return null;

  let prev: Element | null = section.previousElementSibling;
  while (prev) {
    if (prev.classList?.contains("el-table")) {
      const table = prev.querySelector("table");
      if (table) return table as HTMLTableElement;
    }
    if (prev.tagName === "TABLE") return prev as HTMLTableElement;
    prev = prev.previousElementSibling;
  }
  return null;
}

/**
 * Post-render pass: find `.rpg-call` spans containing a standalone
 * `<table class="rpg-view--table">` (the React fallback for row() views).
 * If a preceding markdown table exists in the DOM, move the `<tr>` rows
 * from the React table into that markdown table's `<tbody>` and remove
 * the standalone table + call span. Runs after React has committed (in
 * the setTimeout(100) callback alongside item merging).
 */
function mergeTableRows(root: HTMLElement): void {
  const reactTables = root.querySelectorAll("table.rpg-view--table");
  for (const reactTable of Array.from(reactTables)) {
    const callSpan = reactTable.closest(`.${CALL_CLASS}`) as HTMLElement | null;
    if (!callSpan || !callSpan.isConnected) continue;

    const highlightSource = callSpan.getAttribute("data-rpg-highlight-source");

    const hostTd = callSpan.closest("td");
    if (hostTd) {
      const hostTr = hostTd.closest("tr");
      if (hostTr && hostTr.parentElement) {
        const hostIndent = hostTd.getAttribute("data-indent");
        const sourceBody = reactTable.querySelector("tbody") ?? reactTable;
        const rows = Array.from(sourceBody.querySelectorAll("tr"));
        for (const row of rows) {
          if (hostIndent) {
            const firstTd = row.querySelector("td");
            if (firstTd) firstTd.setAttribute("data-indent", hostIndent);
          }
          if (highlightSource !== null) {
            row.classList.add("rpg-row-highlight");
            const lastTd = row.querySelector("td:last-child");
            if (lastTd && !lastTd.querySelector(".rpg-call-highlight__badge")) {
              const badge = document.createElement("span");
              badge.className = "rpg-call-highlight__badge";
              badge.setAttribute("aria-label", highlightSource || "Homebrew");
              try {
                const { setIcon } = require("obsidian") as { setIcon?: (el: HTMLElement, icon: string) => void };
                setIcon?.(badge, "pen-line");
              } catch {
                badge.textContent = "✦";
              }
              lastTd.appendChild(badge);
            }
          }
          hostTr.parentElement.insertBefore(row, hostTr);
        }
        hostTr.remove();
        continue;
      }
    }

    const precedingTable = findPrecedingTable(callSpan);
    if (!precedingTable) continue;
    let targetBody = precedingTable.querySelector("tbody");
    if (!targetBody) {
      targetBody = document.createElement("tbody");
      precedingTable.appendChild(targetBody);
    }
    const sourceBody = reactTable.querySelector("tbody") ?? reactTable;
    const rows = Array.from(sourceBody.querySelectorAll("tr"));
    for (const row of rows) {
      if (highlightSource !== null) {
        row.classList.add("rpg-row-highlight");
        const lastTd = row.querySelector("td:last-child");
        if (lastTd && !lastTd.querySelector(".rpg-call-highlight__badge")) {
          const badge = document.createElement("span");
          badge.className = "rpg-call-highlight__badge";
          badge.setAttribute("aria-label", highlightSource || "Homebrew");
          try {
            const { setIcon } = require("obsidian") as { setIcon?: (el: HTMLElement, icon: string) => void };
            setIcon?.(badge, "pen-line");
          } catch {
            badge.textContent = "✦";
          }
          lastTd.appendChild(badge);
        }
      }
      targetBody.appendChild(row);
    }
    const parent = callSpan.parentElement;
    callSpan.remove();
    if (parent && !parent.textContent?.trim() && parent.tagName !== "DIV") {
      parent.remove();
    }
  }
}

/**
 * Global observer that watches for `.rpg-view--table` elements appearing
 * anywhere in reading views. When one appears AND is connected, finds
 * the preceding markdown table and merges rows into it.
 *
 * Call once at plugin load from main.ts.
 */
export function setupGlobalTableMerger(): void {
  const observer = new MutationObserver((mutations) => {
    for (const mutation of mutations) {
      for (const node of Array.from(mutation.addedNodes)) {
        if (!(node instanceof HTMLElement)) continue;
        // Check if this added subtree contains a .rpg-view--table
        const tables = node.querySelectorAll ? Array.from(node.querySelectorAll("table.rpg-view--table")) : [];
        if (node instanceof HTMLTableElement && node.classList.contains("rpg-view--table")) {
          tables.push(node);
        }
        for (const reactTable of tables) {
          const callSpan = reactTable.closest(`.${CALL_CLASS}`) as HTMLElement | null;
          if (!callSpan || !callSpan.isConnected) continue;

          const highlightSource = callSpan.getAttribute("data-rpg-highlight-source");

          // Case 1: call is INSIDE a table cell (inline row syntax).
          // Replace the host <tr> with the rendered rows.
          const hostTd = callSpan.closest("td");
          if (hostTd) {
            const hostTr = hostTd.closest("tr");
            if (hostTr) {
              const hostIndent = hostTd.getAttribute("data-indent");
              const sourceBody = reactTable.querySelector("tbody") ?? reactTable;
              const rows = Array.from(sourceBody.querySelectorAll("tr"));
              for (const row of rows) {
                if (hostIndent) {
                  const firstTd = row.querySelector("td");
                  if (firstTd) firstTd.setAttribute("data-indent", hostIndent);
                }
                if (highlightSource !== null) {
                  row.classList.add("rpg-row-highlight");
                  const lastTd = row.querySelector("td:last-child");
                  if (lastTd && !lastTd.querySelector(".rpg-call-highlight__badge")) {
                    const badge = document.createElement("span");
                    badge.className = "rpg-call-highlight__badge";
                    badge.setAttribute("aria-label", highlightSource || "Homebrew");
                    try {
                      const { setIcon } = require("obsidian") as { setIcon?: (el: HTMLElement, icon: string) => void };
                      setIcon?.(badge, "pen-line");
                    } catch {
                      badge.textContent = "✦";
                    }
                    lastTd.appendChild(badge);
                  }
                }
                hostTr.parentElement?.insertBefore(row, hostTr);
              }
              hostTr.remove();
              continue;
            }
          }

          // Case 2: call is BELOW a table (preceding sibling).
          const precedingTable = findPrecedingTable(callSpan);
          if (!precedingTable) continue;
          // Ensure a <tbody> exists; markdown tables with no data rows
          // render only <thead> without a <tbody>.
          let targetBody = precedingTable.querySelector("tbody");
          if (!targetBody) {
            targetBody = document.createElement("tbody");
            precedingTable.appendChild(targetBody);
          }
          const sourceBody = reactTable.querySelector("tbody") ?? reactTable;
          const rows = Array.from(sourceBody.querySelectorAll("tr"));
          for (const row of rows) {
            if (highlightSource !== null) {
              row.classList.add("rpg-row-highlight");
              const lastTd = row.querySelector("td:last-child");
              if (lastTd && !lastTd.querySelector(".rpg-call-highlight__badge")) {
                const badge = document.createElement("span");
                badge.className = "rpg-call-highlight__badge";
                badge.setAttribute("aria-label", highlightSource || "Homebrew");
                try {
                  const { setIcon } = require("obsidian") as { setIcon?: (el: HTMLElement, icon: string) => void };
                  setIcon?.(badge, "pen-line");
                } catch {
                  badge.textContent = "✦";
                }
                lastTd.appendChild(badge);
              }
            }
            targetBody.appendChild(row);
          }
          // Remove the call span
          const parent = callSpan.parentElement;
          callSpan.remove();
          if (parent && !parent.textContent?.trim() && parent.tagName !== "DIV") {
            parent.remove();
          }
        }
      }
    }
  });

  // Observe all preview sizers in the workspace
  const attach = () => {
    const sizers = document.querySelectorAll(".markdown-preview-sizer");
    for (const sizer of Array.from(sizers)) {
      if ((sizer as any).__rpgTableObserved) continue;
      (sizer as any).__rpgTableObserved = true;
      observer.observe(sizer, { childList: true, subtree: true });
    }
  };

  // Attach now + re-attach when layout changes (new tabs, split panes)
  attach();
  const interval = setInterval(attach, 2000);
  // Clean up on plugin unload — caller registers the dispose.
  (setupGlobalTableMerger as any).dispose = () => {
    clearInterval(interval);
    observer.disconnect();
  };
}

/**
 * Stored deps for `processCallsInContainer`. Set once when
 * `buildRuleCallProcessor` is called from main.ts plugin init.
 */
let _storedDeps: RuleCallProcessorDeps | null = null;

/** Called by `buildRuleCallProcessor` to stash deps for later use. */
function storeDeps(deps: RuleCallProcessorDeps): void {
  _storedDeps = deps;
}

/**
 * Process `@[[file]].fn(args)` call tokens inside an already-rendered
 * container (e.g., the `<Markdown>` component's output). Mirrors the
 * code-element scan from the main post-processor so call tokens inside
 * rule.related, tab bodies, and other React-rendered markdown resolve.
 */
export function processCallsInContainer(
  container: HTMLElement,
  sourcePath: string,
  parent: { register: (cb: () => void) => void }
): void {
  if (!_storedDeps) return;
  const deps = _storedDeps;

  const codeHits: Array<{ code: HTMLElement; call: ParsedCall }> = [];
  const codes = Array.from(container.querySelectorAll("code"));
  for (const code of codes) {
    if (code.parentElement?.tagName === "PRE") continue;
    const text = code.textContent ?? "";
    if (!WHOLE_CALL_PATTERN.test(text)) continue;
    const parsed = matchAllCalls(text)[0];
    if (!parsed) continue;
    const isFolder = parsed.target.endsWith("/");
    if (!isFolder) {
      const targetPath = resolveLinkToPath(deps.app, parsed.target, sourcePath);
      if (!targetPath) continue;
    } else {
      const folder = resolveFolderPath(deps.app, parsed.target);
      if (!folder) continue;
    }
    codeHits.push({ code, call: parsed });
  }

  if (codeHits.length === 0) return;

  const child = new MarkdownRenderChild(container);
  parent.register(() => child.unload());
  child.load();
  let childUnloaded = false;
  child.register(() => {
    childUnloaded = true;
  });

  for (const { code, call } of codeHits) {
    const span = document.createElement("span");
    span.classList.add(CALL_CLASS);
    span.classList.add("rpg-call--pending");
    span.setAttribute("data-call", call.source);
    span.textContent = call.source;
    code.parentNode?.replaceChild(span, code);
    resolveCall(
      span,
      call,
      deps,
      { sourcePath, addChild: (c: MarkdownRenderChild) => child.addChild(c) } as any,
      child,
      () => childUnloaded
    );
  }
}
