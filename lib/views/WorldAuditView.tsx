/**
 * `rpg world-audit` — non-destructive causality audit board over vault atlas notes
 * and merged `rpg map` hex grids.
 */

import { App, MarkdownPostProcessorContext, TFile } from "obsidian";
import * as React from "react";
import * as ReactDOM from "react-dom/client";
import { parse as parseYaml } from "yaml";
import { WorldAuditBoard } from "lib/components/world-audit/world-audit-board";
import { loadImports, mergeImports } from "lib/domains/hexmap/imports";
import { importsAtLevel, levelScale, levelView } from "lib/domains/hexmap/levels";
import { isHexMapSource, parseHexMap } from "lib/domains/hexmap/parse-hex-map";
import { analyzeWorldAudit } from "lib/domains/world-audit/analyze";
import {
  type WorldAuditHex,
  type WorldAuditInputNote,
  type WorldAuditMapSummary,
  type WorldAuditReport,
} from "lib/domains/world-audit/types";
import { BaseView } from "lib/views/BaseView";
import { ReactMarkdown } from "lib/views/ReactMarkdown";

interface WorldAuditBlockConfig {
  root?: string;
  map?: string;
}

function extractMapBlock(text: string): string | null {
  const m = /^`{3,4}\s*rpg\s+map\b[^\n]*\n([\s\S]*?)^`{3,4}\s*$/m.exec(text);
  return m ? m[1] : null;
}

async function loadVaultMapSummary(
  app: App,
  mapRef: string,
  sourcePath: string
): Promise<WorldAuditMapSummary | undefined> {
  const cleanRef = mapRef.replace(/^\[\[|\]\]$/g, "").trim();
  const dest =
    app.metadataCache.getFirstLinkpathDest(cleanRef, sourcePath) ??
    (app.vault.getAbstractFileByPath(cleanRef) instanceof TFile
      ? (app.vault.getAbstractFileByPath(cleanRef) as TFile)
      : null);
  if (!dest) return undefined;

  const body = extractMapBlock(await app.vault.cachedRead(dest));
  if (!body || !isHexMapSource(body)) return undefined;

  const top = parseHexMap(body);
  const readImport = async (link: string, from: string) => {
    const f = app.metadataCache.getFirstLinkpathDest(link, from);
    if (!f) return null;
    const b = extractMapBlock(await app.vault.cachedRead(f));
    return b && isHexMapSource(b) ? { path: f.path, body: b } : null;
  };

  const { imports } = await loadImports(top, dest.path, readImport);
  const merged = mergeImports(parseHexMap(levelView(body, 0)), importsAtLevel(imports, 0));

  const hexRows = new Map<string, WorldAuditHex>();
  for (const c of merged.cells) {
    if (c.faint) continue;
    const key = `${c.q},${c.r}`;
    let row = hexRows.get(key);
    if (!row) {
      row = { q: c.q, r: c.r, paths: [], regions: [] };
      hexRows.set(key, row);
    }
    if (c.layer === "terrain" && (!row.terrain || c.height >= (row.height ?? 0))) {
      row.terrain = c.spec;
      row.height = c.height;
    } else if (c.layer === "path" && c.spec) {
      row.paths.push(c.spec);
    }
    for (const g of c.regions) {
      if (!row.regions.includes(g)) row.regions.push(g);
    }
  }

  const scaleRaw = levelScale(top.scale, 0) ?? "30 mi";
  const scaleNum = Number.parseFloat(scaleRaw);

  return {
    note: dest.path,
    title: top.title,
    scaleMiles: Number.isFinite(scaleNum) && scaleNum > 0 ? scaleNum : 30,
    hexes: [...hexRows.values()],
    marks: merged.markers.map((m) => ({
      at: [m.q, m.r] as [number, number],
      text: [m.text, m.spec, m.link && `[[${m.link}]]`].filter(Boolean).join(" "),
      link: m.link,
    })),
  };
}

function WorldAuditHost({
  app,
  source,
  sourcePath,
}: {
  app: App;
  source: string;
  sourcePath: string;
}): React.ReactElement {
  const [report, setReport] = React.useState<WorldAuditReport | null>(null);
  const [error, setError] = React.useState<string | null>(null);

  const load = React.useCallback(async () => {
    try {
      const parsed = (parseYaml(source) as WorldAuditBlockConfig | null) ?? {};
      const rootPrefix = (parsed.root ?? "tales-of-the-valiant/atlas").replace(/\/+$/, "");
      const parentPrefix = rootPrefix.includes("/") ? rootPrefix.split("/").slice(0, -1).join("/") : rootPrefix;
      const mdFiles = app.vault
        .getMarkdownFiles()
        .filter(
          (f) =>
            f.path === `${rootPrefix}.md` ||
            f.path.startsWith(`${rootPrefix}/`) ||
            f.path.startsWith(`${parentPrefix}/history/`)
        );
      const notes: WorldAuditInputNote[] = await Promise.all(
        mdFiles.map(async (f) => ({
          path: f.path,
          name: f.basename,
          content: await app.vault.cachedRead(f),
        }))
      );
      const mapSummary = parsed.map ? await loadVaultMapSummary(app, parsed.map, sourcePath) : undefined;
      setReport(analyzeWorldAudit(rootPrefix, notes, mapSummary));
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, [app, source, sourcePath]);

  React.useEffect(() => {
    void load();
  }, [load]);

  if (error) {
    return <div className="rpg-wa-board is-error">World audit error: {error}</div>;
  }
  if (!report) {
    return <div className="rpg-wa-board is-loading">Running causality audit…</div>;
  }
  return (
    <WorldAuditBoard
      report={report}
      onOpenNote={(path) => {
        void app.workspace.openLinkText(path.replace(/\.md$/i, ""), sourcePath, false);
      }}
    />
  );
}

class WorldAuditMarkdown extends ReactMarkdown {
  constructor(
    el: HTMLElement,
    private source: string,
    private app: App,
    private sourcePath: string
  ) {
    super(el);
  }

  onload(): void {
    this.reactRoot = ReactDOM.createRoot(this.containerEl);
    this.reactRoot.render(
      React.createElement(WorldAuditHost, {
        app: this.app,
        source: this.source,
        sourcePath: this.sourcePath,
      })
    );
  }
}

export class WorldAuditView extends BaseView {
  public codeblock = "world-audit";

  public render(source: string, el: HTMLElement, ctx: MarkdownPostProcessorContext): void {
    ctx.addChild(new WorldAuditMarkdown(el, source, this.app, ctx.sourcePath));
  }
}
