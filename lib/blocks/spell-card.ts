/**
 * `rpg spell` block — renders the fence-body YAML as a compact
 * compendium card via the shared {@link SpellCard} React component.
 *
 * The card markup itself lives in `lib/components/SpellCard.tsx` so the
 * standalone block and the `@[[…]].spell()` import view stay in sync.
 * This module owns the fence-body parsing + mount, and the index-time
 * `extractSpellBlocks` harvester used by the character spell index.
 */

import { App, MarkdownPostProcessorContext, MarkdownRenderChild } from "obsidian";
import * as React from "react";
import * as ReactDOM from "react-dom/client";
import { SpellCard, type SpellBody } from "lib/components/SpellCard";
import {
  extractPoolMagics,
  parseSpellFenceBody,
  resolveSpellVariantForCaster,
  spellIndexEntriesOf,
  spellMagicSources,
  spellStyleNames,
  spellVariantsOf,
} from "lib/domains/spells/variants";

export { SpellCard } from "lib/components/SpellCard";
export type { SpellBody } from "lib/components/SpellCard";
export {
  extractPoolMagics,
  parseSpellFenceBody,
  resolveSpellVariantForCaster,
  spellIndexEntriesOf,
  spellMagicSources,
  spellStyleNames,
  spellVariantsOf,
};
export type {
  ResolvedSpellMode,
  ResolvedSpellVariant,
  ResolveSpellVariantOpts,
  SpellVariant,
  SpellVariantBody,
  SpellVariantKind,
} from "lib/domains/spells/variants";

/**
 * Public entry point — registered on the plugin side. Parses the fence
 * body (single-spell YAML or multi-variant `=== theme:` / `=== downcast:`)
 * and mounts {@link SpellCard}. The host note's H1 serves as the heading,
 * so no title is passed here.
 */
export function renderSpellBlock(
  _app: App,
  el: HTMLElement,
  source: string,
  _ctx: MarkdownPostProcessorContext
): MarkdownRenderChild {
  el.empty();

  const body = parseSpellFenceBody(source);
  if (body === null) {
    el.createEl("div", {
      cls: "notice",
      text: "rpg spell: unable to parse fence body as YAML",
    });
    return new (class extends MarkdownRenderChild {
      onunload(): void {}
    })(el);
  }

  const root = ReactDOM.createRoot(el);
  root.render(React.createElement(SpellCard, { body, sourcePath: _ctx.sourcePath }));

  return new (class extends MarkdownRenderChild {
    onunload(): void {
      try {
        root.unmount();
      } catch {
        /* ignore */
      }
    }
  })(el);
}

/**
 * Extract every `rpg spell` fence body from a doc and return them as
 * parsed {@link SpellBody} objects (including `variants` when declared).
 * Used by the character entity loader to build the spell index without
 * rendering anything.
 */
export function extractSpellBlocks(contents: string): SpellBody[] {
  const out: SpellBody[] = [];
  if (!contents) return out;
  const re = /```+\s*rpg\s+spell\s*\n([\s\S]*?)```+/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(contents)) !== null) {
    const parsed = parseSpellFenceBody(m[1]);
    if (parsed && Object.keys(parsed).length > 0) {
      out.push(parsed);
    }
  }
  return out;
}
