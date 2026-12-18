/**
 * `rpg map` — a battle map, drawn from its block: terrain on a square grid,
 * labelled like a chessboard, with any default starting spots its `tokens:`
 * list gives. A combat in a session log binds it with `[COMBAT: [[Map]]]`.
 *
 * Mounted by both the primary `rpg` processor in main.ts and the sub-render
 * dispatcher (process-rpg-fences.ts), so it draws the same inside an embed.
 */

import { type App, MarkdownRenderChild, TFile, normalizePath } from "obsidian";
import * as React from "react";
import * as ReactDOM from "react-dom/client";
import { MapTokenEditor } from "lib/components/battlemap/map-token-editor";
import type { MapToken } from "lib/components/battlemap/square-map-view";
import { isHexMapSource } from "lib/domains/hexmap/parse-hex-map";
import { HexMapBlock } from "lib/domains/hexmap/render-hex-map-block";
import type { DetectedGrid } from "./detect-grid";
import { applyVttToMap, fitToImage, parseSquareMap, type SquareMap } from "./square-map";
import { parseVttMapData, type VttMapData } from "./vtt-data";

function cleanLink(raw: string): string {
  return raw
    .replace(/^!?\[\[/, "")
    .replace(/\]\]$/, "")
    .split("|")[0]
    .trim();
}

/** Point a picture map at its picture: `[[ambush.webp]]` → a URL the page can
 *  load, found from the note the map is written in. A picture not found is
 *  left unresolved (the map draws nothing until it's fixed). */
export function resolveMapImage(map: SquareMap, app: App, sourcePath: string): SquareMap {
  if (!map.image) return map;
  const file = app.metadataCache.getFirstLinkpathDest(cleanLink(map.image.link), sourcePath);
  return file instanceof TFile ? { ...map, image: { ...map.image, url: app.vault.getResourcePath(file) } } : map;
}

/** Find a sibling `<stem>.vtt.json` next to an image file in the vault. */
export function siblingVttPath(imagePath: string): string {
  const dot = imagePath.lastIndexOf(".");
  const stem = dot > imagePath.lastIndexOf("/") ? imagePath.slice(0, dot) : imagePath;
  return normalizePath(`${stem}.vtt.json`);
}

/** Read grid calibration from a sibling `.vtt.json` file if one sits beside `imageFile`. */
export async function readPictureVttGrid(
  app: App,
  imageFile: TFile
): Promise<{ grid: DetectedGrid; vttPath: string; vtt: VttMapData } | null> {
  const vttPath = siblingVttPath(imageFile.path);
  try {
    if (!(await app.vault.adapter.exists(vttPath))) return null;
    const raw = JSON.parse(await app.vault.adapter.read(vttPath)) as unknown;
    const vtt = parseVttMapData(raw);
    if (!vtt) return null;
    return {
      grid: {
        cell: vtt.pixelsPerGrid,
        offsetX: 0,
        offsetY: 0,
      },
      vttPath,
      vtt,
    };
  } catch {
    return null;
  }
}

/**
 * Load Universal VTT metadata (`vtt:` link or sibling `<image-stem>.vtt.json`)
 * and attach exact grid calibration, walls, portals, and lights to the map.
 */
export async function resolveMapVtt(map: SquareMap, app: App, sourcePath: string): Promise<SquareMap> {
  let vttPath: string | null = null;
  if (map.vttLink) {
    const link = cleanLink(map.vttLink);
    const linked = app.metadataCache.getFirstLinkpathDest(link, sourcePath);
    if (linked instanceof TFile) {
      vttPath = linked.path;
    } else if (await app.vault.adapter.exists(normalizePath(link))) {
      vttPath = normalizePath(link);
    }
  } else if (map.image) {
    const imgFile = app.metadataCache.getFirstLinkpathDest(cleanLink(map.image.link), sourcePath);
    if (imgFile instanceof TFile) {
      const sibling = siblingVttPath(imgFile.path);
      if (await app.vault.adapter.exists(sibling)) vttPath = sibling;
    }
  }
  if (!vttPath) return map;

  try {
    const parsed = parseVttMapData(JSON.parse(await app.vault.adapter.read(vttPath)) as unknown);
    if (!parsed) return map;
    const withVtt = applyVttToMap(map, parsed);
    if (withVtt.image && !withVtt.image.url) {
      const vttDir = vttPath.includes("/") ? vttPath.slice(0, vttPath.lastIndexOf("/")) : "";
      const relImg = parsed.imageFile ? normalizePath(vttDir ? `${vttDir}/${parsed.imageFile}` : parsed.imageFile) : "";
      const directFile = relImg ? app.vault.getAbstractFileByPath(relImg) : null;
      if (directFile instanceof TFile) {
        return {
          ...withVtt,
          image: { ...withVtt.image, url: app.vault.getResourcePath(directFile) },
        };
      }
      return resolveMapImage(withVtt, app, vttPath);
    }
    return withVtt;
  } catch {
    return map;
  }
}

/** A picture map, measured: its squares counted from the picture's own size
 *  (loaded once) — for code that needs the board's size before it's drawn. */
export function measureMapImage(map: SquareMap): Promise<SquareMap> {
  const url = map.image?.url;
  if (!url || (map.cols > 0 && map.rows > 0)) return Promise.resolve(map);
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(fitToImage(map, img.naturalWidth, img.naturalHeight));
    img.onerror = () => resolve(map);
    img.src = url;
  });
}

/** A map's default spots as tokens: a linked name is a creature from a
 *  statblock (a foe), a plain one a PC. */
export function defaultTokens(map: SquareMap): MapToken[] {
  return Object.entries(map.tokens).map(([name, at]) => ({
    name,
    at,
    side: name.includes("[[") ? "foe" : "pc",
  }));
}

function MapBlock({ map, source, sourcePath, app }: { map: SquareMap; source: string; sourcePath: string; app: App }) {
  const [resolved, setResolved] = React.useState(map);
  React.useEffect(() => {
    let alive = true;
    setResolved(map);
    void resolveMapVtt(map, app, sourcePath).then((next) => {
      if (alive && next !== map) setResolved(next);
    });
    return () => {
      alive = false;
    };
  }, [map, app, sourcePath]);

  if (resolved.image && !resolved.image.url) {
    return <div className="notice">rpg map: picture not found — {resolved.image.link}</div>;
  }
  if (!resolved.image && (resolved.rows === 0 || resolved.cols === 0)) {
    return <div className="notice">rpg map: draw the grid below the `---`</div>;
  }
  return <MapTokenEditor map={resolved} source={source} sourcePath={sourcePath} app={app} />;
}

export class MapRenderChild extends MarkdownRenderChild {
  private root: ReactDOM.Root | null = null;

  constructor(
    containerEl: HTMLElement,
    private app: App,
    private source: string,
    private sourcePath: string
  ) {
    super(containerEl);
  }

  onload() {
    this.root = ReactDOM.createRoot(this.containerEl);
    // `grid: hex` — an overworld hex map (lib/domains/hexmap).
    if (isHexMapSource(this.source)) {
      this.root.render(
        <HexMapBlock source={this.source} app={this.app} sourcePath={this.sourcePath} component={this} />
      );
      return;
    }
    this.root.render(
      <MapBlock
        map={resolveMapImage(parseSquareMap(this.source), this.app, this.sourcePath)}
        source={this.source}
        sourcePath={this.sourcePath}
        app={this.app}
      />
    );
  }

  onunload() {
    this.root?.unmount();
    this.root = null;
  }
}
