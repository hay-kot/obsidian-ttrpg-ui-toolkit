/**
 * Scans a container for unprocessed `rpg` code fences (rendered as
 * `<pre><code class="language-rpg ...">`) and processes them into
 * live plugin components.
 *
 * Used in two places:
 *   1. main.ts multi-backtick post-processor (4+ backtick fences)
 *   2. Markdown component post-render (nested fences inside tab bodies
 *      or other rpg blocks that MarkdownRenderer.render() left as raw
 *      `<pre><code>` blocks)
 */

import { App, Component, MarkdownRenderChild, parseYaml, setIcon } from "obsidian";
import * as React from "react";
import * as ReactDOM from "react-dom/client";
import { SourcePathContext } from "lib/ui/source-file";
import {
  subtypeFromMeta,
  parseRuleContent,
  parseRuleSide,
  parseRuleRelated,
  parseRuleNotes,
  parseRuleTab,
} from "lib/domains/rules/parse-rule-block";
import { RuleContentRenderChild } from "lib/domains/rules/render-rule-block";
import { RuleRelatedRenderChild } from "lib/domains/rules/render-related";
import { RuleNotesRenderChild } from "lib/domains/rules/render-notes";
import { RuleTabRenderChild } from "lib/domains/rules/render-tab-group";
import { parseTableBlock } from "lib/domains/tables/parse-table-block";
import { renderTableBlock } from "lib/domains/tables/render-table-block";
import { resolveTableCalls } from "lib/domains/tables/resolve-table-calls";
import { appListSource } from "lib/domains/lists/app-source";
import { officialSourcesForPath } from "lib/domains/lists/official-sources";
import { parseListBlock } from "lib/domains/lists/parse-list-block";
import { ListRenderChild } from "lib/domains/lists/render-list-group";
import { parseFigureBlock } from "lib/domains/figures/parse-figure-block";
import { FigureRenderChild } from "lib/domains/figures/render-figure-block";
import { HexFlowerRenderChild } from "lib/domains/hexflower/render-hex-flower";
import { MapRenderChild } from "lib/domains/battlemap/render-map-block";
import { hashSource } from "lib/utils/section-fence-name";
import { splitFenceBody } from "lib/utils/fence-split";
import { detectMetaFromSource } from "lib/utils/meta-extractor";
import type { SystemRegistry } from "lib/systems/registry";
import { keepBlockReview, takeBlockReview } from "../domains/review/block-review";

let _registry: SystemRegistry | null = null;

export function setProcessFencesRegistry(registry: SystemRegistry): void {
  _registry = registry;
}

export function processUnrenderedRpgFences(
  container: HTMLElement,
  app: App,
  sourcePath: string,
  parent: Component
): void {
  const codeBlocks = container.querySelectorAll("pre > code[class*='language-rpg']");
  for (const code of Array.from(codeBlocks)) {
    const pre = code.parentElement;
    if (!pre) continue;
    if (pre.querySelector("[data-rpg-rule], .rpg-table-wrapper, .notice")) continue;

    // A review written into the block (by the PDF import): taken off its body, and shown at its top.
    const { reviews, source } = takeBlockReview(code.textContent ?? "");

    // Try to get meta from class (e.g. "language-rpg rule.side" → "rule.side")
    // Obsidian adds internal classes like "is-loaded" — validate the captured
    // word looks like a rpg meta identifier before accepting it.
    const classMatch = code.className.match(/language-rpg\s+(\S+)/);
    let meta: string | null = null;
    if (classMatch && /^[a-z][\w]*\.[a-z][\w-]*$/i.test(classMatch[1])) {
      meta = classMatch[1];
    }

    // Fallback: detect meta from source content when class only has "language-rpg"
    if (!meta) {
      meta = detectMetaFromSource(source);
    }
    if (!meta) continue;

    const wrapper = pre.ownerDocument.createElement("div");
    wrapper.classList.add("el-pre");
    const el = pre.ownerDocument.createElement("div");
    el.classList.add("block-language-rpg");
    wrapper.appendChild(el);
    pre.replaceWith(wrapper);
    if (reviews.length) {
      const stop = keepBlockReview(el, reviews, (icon, name) => setIcon(icon, name));
      const watcher = new (class extends MarkdownRenderChild {
        onunload(): void {
          stop();
        }
      })(el);
      parent.addChild(watcher);
    }

    // Handle table blocks
    if (meta === "table" || meta.startsWith("table.")) {
      const blockName = meta.startsWith("table.") ? meta.slice("table.".length) : "unnamed";
      try {
        const def = parseTableBlock(blockName, source);
        // Key the slot by file + source hash so nested/unnamed or duplicate-named
        // tables in the same note never cross-subscribe, while staying stable across
        // scroll virtualization re-renders.
        const filePath = `${sourcePath}#${hashSource(source)}`;
        let disposers = renderTableBlock(el, def, { filePath, reviews });
        let unloaded = false;
        if (def.calls?.length || disposers.length > 0) {
          const child = new (class extends MarkdownRenderChild {
            onunload(): void {
              unloaded = true;
              for (const d of disposers) d();
              disposers = [];
            }
          })(el);
          parent.addChild(child);
        }
        if (def.calls?.length) {
          void resolveTableCalls(def, sourcePath, appListSource(app), officialSourcesForPath(sourcePath)).then(
            (resolved) => {
              if (unloaded) return;
              for (const d of disposers) d();
              el.empty();
              disposers = renderTableBlock(el, resolved, { filePath, reviews });
            }
          );
        }
      } catch {
        el.innerHTML = `<div class="notice">Error rendering rpg ${meta}</div>`;
      }
      continue;
    }

    // List blocks (rpg list.<name>) — newspaper-flow reference lists.
    if (meta === "list" || meta.startsWith("list.")) {
      const listName = meta.startsWith("list.") ? meta.slice("list.".length) : "";
      try {
        const block = parseListBlock(listName, source);
        const child = new ListRenderChild(el, app, block, sourcePath);
        parent.addChild(child);
      } catch {
        el.innerHTML = `<div class="notice">Error rendering rpg ${meta}</div>`;
      }
      continue;
    }

    // Figure blocks (rpg figure.mermaid) — floatable diagram figures. The
    // body is a mermaid diagram (optionally with an align/width/caption head);
    // re-fenced and rendered through Obsidian's own renderer, then floated.
    if (meta === "figure" || meta.startsWith("figure.")) {
      try {
        const block = parseFigureBlock(source);
        const child = new FigureRenderChild(el, block, sourcePath);
        parent.addChild(child);
      } catch {
        el.innerHTML = `<div class="notice">Error rendering rpg ${meta}</div>`;
      }
      continue;
    }

    // Hex flowers (rpg hexflower) — the diagram and its token, inside embeds too.
    if (meta === "hexflower" || meta.startsWith("hexflower.")) {
      try {
        parent.addChild(new HexFlowerRenderChild(el, source, sourcePath, app));
      } catch {
        el.innerHTML = `<div class="notice">Error rendering rpg ${meta}</div>`;
      }
      continue;
    }

    // Battle maps (rpg map) — drawn the same inside an embed as on their page.
    if (meta === "map" || meta.startsWith("map.")) {
      try {
        parent.addChild(new MapRenderChild(el, app, source, sourcePath));
      } catch {
        el.innerHTML = `<div class="notice">Error rendering rpg ${meta}</div>`;
      }
      continue;
    }

    // GM feature blocks (`rpg feature.gm`) — a GM tool page imported into
    // another note (`@[[file]].bare()`) keeps its fence, so the card renders
    // here with its interactive lonelog body (question, `gen:` block, dice,
    // dropdowns) instead of the raw YAML. Not registry-backed, so it must be
    // handled before the generic entity path below.
    if (meta === "feature.gm") {
      try {
        // Required lazily: FeatureGMView → GMFeatureCard → Markdown imports
        // THIS module, so a top-level import would form a cycle and the class
        // can be undefined at init (`Class extends undefined`).
        const { FeatureGMRenderChild } = require("lib/views/FeatureGMView") as {
          FeatureGMRenderChild: new (
            el: HTMLElement,
            app: App,
            source: string,
            sourcePath: string
          ) => MarkdownRenderChild;
        };
        parent.addChild(new FeatureGMRenderChild(el, app, source, sourcePath));
      } catch {
        el.innerHTML = `<div class="notice">Error rendering rpg ${meta}</div>`;
      }
      continue;
    }

    const ruleSubtype = subtypeFromMeta(meta);
    if (ruleSubtype) {
      try {
        if (ruleSubtype === "content" || ruleSubtype === "side") {
          const block = ruleSubtype === "content" ? parseRuleContent(source) : parseRuleSide(source);
          const child = new RuleContentRenderChild(el, app, block, sourcePath);
          parent.addChild(child);
        } else if (ruleSubtype === "related") {
          const block = parseRuleRelated(source);
          const child = new RuleRelatedRenderChild(el, app, block, sourcePath);
          parent.addChild(child);
        } else if (ruleSubtype === "notes") {
          const block = parseRuleNotes(source);
          const child = new RuleNotesRenderChild(el, app, block, sourcePath);
          parent.addChild(child);
        } else if (ruleSubtype === "tab") {
          const block = parseRuleTab(source);
          const child = new RuleTabRenderChild(el, app, block, sourcePath);
          parent.addChild(child);
        }
      } catch {
        el.innerHTML = `<div class="notice">Error rendering rpg ${meta}</div>`;
      }
      continue;
    }

    // Entity blocks (feature.details, feature.level, etc.) — read-only render
    const dotIndex = meta.indexOf(".");
    if (dotIndex > 0 && _registry) {
      const entityType = meta.slice(0, dotIndex);
      const blockName = meta.slice(dotIndex + 1);
      const system = _registry.getSystemForFile(sourcePath);
      const blockDef = system?.entities?.[entityType]?.blocks?.[blockName];
      if (blockDef) {
        try {
          const { yaml, text } = splitFenceBody(source);
          const parsed = parseYaml(yaml);
          const fm = app.metadataCache.getCache(sourcePath)?.frontmatter ?? {};
          const blockParsed: Record<string, unknown> =
            parsed !== null && typeof parsed === "object" && !Array.isArray(parsed)
              ? (parsed as Record<string, unknown>)
              : {};
          const self: Record<string, unknown> = { ...(fm as Record<string, unknown>), ...blockParsed };
          if (text !== undefined && !("text" in blockParsed)) {
            self.text = text;
          }
          const Comp = blockDef as unknown as React.FC<Record<string, unknown>>;
          const systemCtx = {
            skills: system.skills ?? [],
            attributes: system.attributes ?? [],
            conditions: system.conditions ?? [],
            traits: system.traits ?? [],
          };
          const root = ReactDOM.createRoot(el);
          root.render(
            React.createElement(
              SourcePathContext.Provider,
              { value: sourcePath },
              React.createElement(Comp, {
                self,
                sourcePath,
                app,
                system: systemCtx,
                trigger: () => {},
                blocks: { codeBlocks: new Map() },
              })
            )
          );
          const child = new (class extends MarkdownRenderChild {
            onunload(): void {
              try {
                root.unmount();
              } catch {
                /* ignore */
              }
            }
          })(el);
          parent.addChild(child);
        } catch {
          el.innerHTML = `<div class="notice">Error rendering rpg ${meta}</div>`;
        }
        continue;
      }
    }
  }
}
