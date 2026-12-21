/**
 * Standalone, self-contained interactive HTML battle-map artifact generator.
 *
 * Produces one offline HTML page embedding the battle-map artwork, Universal
 * VTT walls/doors/lights, interactive token movement with wall-respecting BFS
 * pathfinding, live 2D raycast Fog of War with explored memory, Player/GM view
 * modes, clickable doors, multi-level switching, and Lonelog `[Mv:]` copyable
 * move history. Zero external dependencies — works in any browser or phone.
 */

import type { VttMapData } from "./vtt-data";

export interface VttArtifactToken {
  name: string;
  col: number;
  row: number;
  side: "pc" | "foe";
  speed?: number;
  /** Squares a side: 1 (Medium or smaller, the default), 2 Large, 3 Huge, 4 Gargantuan. col/row is its top-left square. */
  size?: number;
}

export interface VttArtifactLevel {
  id: string;
  name: string;
  cols: number;
  rows: number;
  scale?: number;
  imageDataUrl?: string;
  vtt: VttMapData | null;
  tokens?: VttArtifactToken[];
}

export interface VttArtifactOptions {
  title: string;
  levels: VttArtifactLevel[];
  initialView?: "player" | "gm";
  initialVisionFeet?: number;
  /** Another page around the map (the fight picks page): its own parts, and hooks into the map's script. */
  embed?: VttArtifactEmbed;
}

/**
 * A page that holds the map as one of its parts. The map's script calls these
 * globals when they are set: `window.__pickTap(col, row)` on a tap (return true
 * to take the tap), `window.__drawExtra(ctx, state, CELL)` at the end of each
 * frame, `window.__onHud()` when the token strip changes, `window.__hoverFrom()` for the
 * token whose path a hover shows (null for none; else the selected token); it sets
 * `window.__vtt` to { cur, sqName, parseSq, draw, refreshHud, zoomBy, showToast,
 * fit, stamp } once it runs. A second finger pinches to zoom in every page.
 */
export interface VttArtifactEmbed {
  /** The page's <title> (else "<title> — Interactive VTT Map"). */
  pageTitle?: string;
  /** The page's one claude:search description. */
  search?: string;
  /** CSS added after the map's own. */
  css?: string;
  /** HTML put after the map (the cards). */
  bodyHtml?: string;
  /** A script run after the map's own. */
  script?: string;
  /** The line under the map before anything is hovered. */
  hint?: string;
  /** The squares Fit shows (0-based, inclusive), else the whole map. */
  fitRegion?: { c0: number; r0: number; c1: number; r1: number };
  /** Off: no +PC, +Foe and Remove buttons. */
  editing?: boolean;
}

function escapeHtml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function safeJsonForScript(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}

/** Build a single self-contained interactive HTML battle-map artifact. */
export function buildVttArtifactHtml(opts: VttArtifactOptions): string {
  if (opts.levels.length === 0) {
    throw new Error("buildVttArtifactHtml requires at least one map level.");
  }

  const payload = {
    title: opts.title,
    initialView: opts.initialView ?? "player",
    initialVisionFeet: opts.initialVisionFeet ?? 60,
    fitRegion: opts.embed?.fitRegion ?? null,
    editing: opts.embed?.editing ?? true,
    levels: opts.levels.map((lv) => ({
      id: lv.id,
      name: lv.name,
      cols: lv.cols,
      rows: lv.rows,
      scale: lv.scale ?? 5,
      imageDataUrl: lv.imageDataUrl ?? "",
      vtt: lv.vtt,
      tokens: (lv.tokens ?? []).map((t) => ({
        name: t.name,
        col: t.col,
        row: t.row,
        side: t.side,
        speed: t.speed ?? 30,
        size: Math.max(1, Math.min(4, Math.round(t.size ?? 1))),
      })),
    })),
  };

  const embed = opts.embed;
  const viewport = embed
    ? "width=device-width,initial-scale=1"
    : "width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no";
  const pageTitle = embed?.pageTitle ?? `${opts.title} — Interactive VTT Map`;
  const search = embed?.search ? `\n<meta name="claude:search" content="${escapeHtml(embed.search)}">` : "";
  const hint = embed?.hint
    ? escapeHtml(embed.hint)
    : "Click a square to walk &middot; Arrows/WASD step &middot; Click doors to open &middot; Drag to pan";
  // A script's text must not close its own tag.
  const extraScript = embed?.script
    ? `<script>\n${embed.script.replace(/<\/script/gi, "<\\/script")}\n</script>\n`
    : "";

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="${viewport}">
<title>${escapeHtml(pageTitle)}</title>${search}
<style>
  :root {
    --bg: #0e1117;
    --panel: #161b22;
    --panel-alt: #1f2630;
    --border: #2d3643;
    --text: #e6edf3;
    --muted: #8b949e;
    --accent: #3b82f6;
    --accent-soft: rgba(59, 130, 246, 0.22);
    --amber: #f59e0b;
    --green: #34d399;
    --red: #ef4444;
  }
  * { box-sizing: border-box; }
  html, body {
    margin: 0;
    padding: 0;
    width: 100%;
    height: 100%;
    overflow: hidden;
    background: var(--bg);
    color: var(--text);
    font: 13px/1.4 -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
    user-select: none;
  }
  .app {
    display: grid;
    grid-template-rows: auto 1fr auto;
    width: 100%;
    height: 100%;
  }
  header.bar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px 10px;
    padding: 8px 12px;
    background: var(--panel);
    border-bottom: 1px solid var(--border);
    z-index: 10;
  }
  .brand {
    font-weight: 700;
    font-size: 14px;
    letter-spacing: 0.01em;
    margin-right: 4px;
  }
  .sep {
    width: 1px;
    height: 20px;
    background: var(--border);
  }
  .group {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    flex-wrap: wrap;
  }
  button, select, input[type="text"] {
    background: var(--panel-alt);
    color: var(--text);
    border: 1px solid var(--border);
    border-radius: 6px;
    padding: 4px 9px;
    font: inherit;
    cursor: pointer;
    transition: border-color 120ms, background 120ms;
  }
  button:hover, select:hover { border-color: #4b5563; }
  button.on {
    background: var(--accent);
    border-color: var(--accent);
    color: #fff;
  }
  button.warn-on {
    background: var(--amber);
    border-color: var(--amber);
    color: #111;
    font-weight: 600;
  }
  button:disabled { opacity: 0.45; cursor: default; }
  .stage {
    position: relative;
    overflow: hidden;
    background: #090b0f;
    touch-action: none;
  }
  canvas#board {
    display: block;
    width: 100%;
    height: 100%;
    cursor: crosshair;
  }
  .zoom-pad {
    position: absolute;
    right: 12px;
    bottom: 12px;
    display: flex;
    flex-direction: column;
    gap: 4px;
    z-index: 5;
  }
  .zoom-pad button {
    width: 34px;
    height: 34px;
    padding: 0;
    font-weight: 700;
    font-size: 15px;
    background: rgba(22, 27, 34, 0.92);
  }
  .toast {
    position: absolute;
    left: 50%;
    top: 12px;
    transform: translateX(-50%);
    padding: 6px 12px;
    border-radius: 999px;
    background: rgba(22, 27, 34, 0.92);
    border: 1px solid var(--border);
    color: var(--text);
    font-size: 12px;
    pointer-events: none;
    opacity: 0;
    transition: opacity 180ms ease;
    z-index: 6;
    white-space: nowrap;
  }
  .toast.show { opacity: 1; }
  .toast.err { border-color: var(--red); color: #fecaca; }
  footer.hud {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 8px 14px;
    padding: 7px 12px;
    background: var(--panel);
    border-top: 1px solid var(--border);
    font-size: 12px;
  }
  .tokens-strip {
    display: flex;
    align-items: center;
    gap: 5px;
    flex-wrap: wrap;
  }
  .chip {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    padding: 3px 8px;
    border-radius: 999px;
    background: var(--panel-alt);
    border: 1px solid var(--border);
    cursor: pointer;
  }
  .chip.selected {
    border-color: var(--amber);
    box-shadow: 0 0 0 1px var(--amber);
  }
  .dot {
    width: 8px;
    height: 8px;
    border-radius: 50%;
    display: inline-block;
  }
  .dot.pc { background: #3b82f6; }
  .dot.foe { background: #ef4444; }
  .status-right {
    display: flex;
    align-items: center;
    gap: 10px;
    color: var(--muted);
    flex-wrap: wrap;
  }
  .mv-log {
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    color: #93c5fd;
    cursor: pointer;
    padding: 2px 6px;
    border-radius: 4px;
    background: rgba(59, 130, 246, 0.12);
  }
  .mv-log:hover { background: rgba(59, 130, 246, 0.24); }
${embed?.css ?? ""}
</style>
</head>
<body>
<div class="app">
  <header class="bar">
    <span class="brand" id="title-label">${escapeHtml(opts.title)}</span>
    <select id="level-select" style="display:none" aria-label="Map level"></select>
    <span class="sep"></span>
    <div class="group" role="group" aria-label="Perspective">
      <button id="btn-player" type="button">Player View</button>
      <button id="btn-gm" type="button">GM View</button>
    </div>
    <span class="sep"></span>
    <div class="group" role="group" aria-label="Overlays">
      <button id="btn-fog" type="button" title="Toggle 2D raycast Fog of War">Fog</button>
      <select id="vision-select" title="PC vision range" aria-label="Vision range">
        <option value="0">Unlimited sight</option>
        <option value="120">120 ft sight</option>
        <option value="60">60 ft darkvision</option>
        <option value="30">30 ft torch</option>
      </select>
      <button id="btn-reset-fog" type="button" title="Clear explored fog memory">Reset Fog</button>
      <button id="btn-walls" type="button" title="Show VTT wall segments and clickable doors">Walls</button>
      <button id="btn-lights" type="button" title="Show VTT bright and dim light radii">Lights</button>
      <button id="btn-grid" type="button" title="Toggle square grid and coordinates">Grid</button>
    </div>
    <span class="sep"></span>
    <div class="group" role="group" aria-label="Movement">
      <button id="btn-collision" type="button" title="Walk around walls and closed doors (off = free teleport)">Respect Walls</button>
      <button id="btn-new-turn" type="button" title="Reset turn movement spent">New Turn</button>
    </div>
  </header>

  <main class="stage" id="stage">
    <canvas id="board"></canvas>
    <div class="toast" id="toast" role="status"></div>
    <div class="zoom-pad">
      <button id="btn-zoom-in" type="button" aria-label="Zoom in">+</button>
      <button id="btn-zoom-out" type="button" aria-label="Zoom out">&minus;</button>
      <button id="btn-zoom-fit" type="button" aria-label="Fit to screen" title="Fit map">&#8982;</button>
    </div>
  </main>

  <footer class="hud">
    <div class="tokens-strip" id="tokens-strip"></div>
    <div class="status-right">
      <span id="coord-readout">${hint}</span>
      <span id="mv-copy" class="mv-log" style="display:none" title="Click to copy Lonelog move tag"></span>
    </div>
  </footer>
</div>

${embed?.bodyHtml ?? ""}
<script id="vtt-data" type="application/json">${safeJsonForScript(payload)}</script>
<script>
(() => {
  const DATA = JSON.parse(document.getElementById("vtt-data").textContent);
  const EPS = 1e-6;
  const CELL = 48; // virtual pixels per grid square in world coordinates

  function colLetters(index) {
    let n = index + 1, out = "";
    while (n > 0) {
      const r = (n - 1) % 26;
      out = String.fromCharCode(65 + r) + out;
      n = Math.floor((n - 1) / 26);
    }
    return out;
  }
  function sqName(c, r) { return colLetters(c) + (r + 1); }

  function segmentsIntersect(a, b) {
    const rX = a.bx - a.ax, rY = a.by - a.ay;
    const sX = b.bx - b.ax, sY = b.by - b.ay;
    const denom = rX * sY - rY * sX;
    if (Math.abs(denom) < EPS) return false;
    const qpX = b.ax - a.ax, qpY = b.ay - a.ay;
    const t = (qpX * sY - qpY * sX) / denom;
    const u = (qpX * rY - qpY * rX) / denom;
    return t > EPS && t < 1 - EPS && u >= -EPS && u <= 1 + EPS;
  }

  function isPortalClosed(portal, toggled) {
    return toggled.has(portal.id) ? !portal.closed : portal.closed;
  }

  function blockingSegments(vtt, toggled) {
    if (!vtt) return [];
    const out = vtt.walls.slice();
    for (const p of vtt.portals) {
      if (isPortalClosed(p, toggled)) out.push({ ax: p.ax, ay: p.ay, bx: p.bx, by: p.by });
    }
    return out;
  }

  function stepBlocked(c1, r1, c2, r2, vtt, toggled) {
    if (!vtt || (c1 === c2 && r1 === r2)) return null;
    const step = { ax: c1 + 0.5, ay: r1 + 0.5, bx: c2 + 0.5, by: r2 + 0.5 };
    for (const w of vtt.walls) {
      if (segmentsIntersect(step, w)) return { kind: "wall", seg: w };
    }
    for (const p of vtt.portals) {
      if (isPortalClosed(p, toggled) && segmentsIntersect(step, p)) return { kind: "door", seg: p };
    }
    return null;
  }

  function hasLoS(c1, r1, c2, r2, vtt, toggled, maxSquares) {
    if (maxSquares > 0 && Math.hypot(c2 - c1, r2 - r1) > maxSquares) return false;
    return !stepBlocked(c1, r1, c2, r2, vtt, toggled);
  }

  function findPath(from, to, cols, rows, vtt, toggled) {
    if (to.col < 0 || to.row < 0 || to.col >= cols || to.row >= rows) return null;
    if (from.col === to.col && from.row === to.row) return [from];
    const total = cols * rows;
    const idx = (c, r) => r * cols + c;
    const start = idx(from.col, from.row);
    const goal = idx(to.col, to.row);
    const parent = new Int32Array(total).fill(-1);
    const visited = new Uint8Array(total);
    const q = new Int32Array(total);
    let head = 0, tail = 0;
    visited[start] = 1;
    q[tail++] = start;
    const dirs = [[1,0],[-1,0],[0,1],[0,-1],[1,1],[1,-1],[-1,1],[-1,-1]];
    while (head < tail) {
      const cur = q[head++];
      if (cur === goal) break;
      const c = cur % cols, r = Math.floor(cur / cols);
      for (const [dc, dr] of dirs) {
        const nc = c + dc, nr = r + dr;
        if (nc < 0 || nr < 0 || nc >= cols || nr >= rows) continue;
        const ni = idx(nc, nr);
        if (visited[ni]) continue;
        if (stepBlocked(c, r, nc, nr, vtt, toggled)) continue;
        if (dc !== 0 && dr !== 0) {
          if (stepBlocked(c, r, nc, r, vtt, toggled) && stepBlocked(c, r, c, nr, vtt, toggled)) continue;
        }
        visited[ni] = 1;
        parent[ni] = cur;
        q[tail++] = ni;
      }
    }
    if (!visited[goal]) return null;
    const rev = [];
    let cur = goal;
    while (cur !== -1) {
      rev.push({ col: cur % cols, row: Math.floor(cur / cols) });
      if (cur === start) break;
      cur = parent[cur];
    }
    return rev.reverse();
  }

  function raySegHit(ox, oy, dx, dy, s) {
    const sX = s.bx - s.ax, sY = s.by - s.ay;
    const denom = dx * sY - dy * sX;
    if (Math.abs(denom) < 1e-9) return null;
    const qpX = s.ax - ox, qpY = s.ay - oy;
    const t = (qpX * sY - qpY * sX) / denom;
    const u = (qpX * dy - qpY * dx) / denom;
    if (t >= -EPS && u >= -EPS && u <= 1 + EPS) return Math.max(0, t);
    return null;
  }

  function computeVisibility(ox, oy, segments, cols, rows, maxRange) {
    ox = Math.max(0.001, Math.min(cols - 0.001, ox));
    oy = Math.max(0.001, Math.min(rows - 0.001, oy));
    const all = [
      { ax: 0, ay: 0, bx: cols, by: 0 },
      { ax: cols, ay: 0, bx: cols, by: rows },
      { ax: cols, ay: rows, bx: 0, by: rows },
      { ax: 0, ay: rows, bx: 0, by: 0 },
      ...segments,
    ];
    const angles = [];
    for (const s of all) {
      const a1 = Math.atan2(s.ay - oy, s.ax - ox);
      const a2 = Math.atan2(s.by - oy, s.bx - ox);
      angles.push(a1 - 0.00015, a1, a1 + 0.00015, a2 - 0.00015, a2, a2 + 0.00015);
    }
    if (maxRange > 0) {
      for (let i = 0; i < 64; i++) angles.push(-Math.PI + (i * 2 * Math.PI) / 64);
    }
    const hits = [];
    for (const a of angles) {
      const dx = Math.cos(a), dy = Math.sin(a);
      let best = maxRange > 0 ? maxRange : Infinity;
      for (const s of all) {
        const t = raySegHit(ox, oy, dx, dy, s);
        if (t !== null && t < best) best = t;
      }
      if (Number.isFinite(best)) hits.push({ a, x: ox + dx * best, y: oy + dy * best });
    }
    hits.sort((p, q) => p.a - q.a);
    const poly = [];
    for (const h of hits) {
      const prev = poly[poly.length - 1];
      if (!prev || Math.hypot(h.x - prev.x, h.y - prev.y) > 0.01) poly.push(h);
    }
    return poly;
  }

  // Per-level runtime state
  const states = DATA.levels.map((lv) => {
    const tokens = lv.tokens.length
      ? lv.tokens.map((t, i) => ({ ...t, id: i + 1, spent: 0, history: [sqName(t.col, t.row)] }))
      : [{ id: 1, name: "Explorer", col: Math.floor(lv.cols / 2), row: Math.floor(lv.rows / 2), side: "pc", speed: 30, spent: 0, history: [sqName(Math.floor(lv.cols / 2), Math.floor(lv.rows / 2))] }];
    const expCanvas = document.createElement("canvas");
    expCanvas.width = Math.max(1, lv.cols * 16);
    expCanvas.height = Math.max(1, lv.rows * 16);
    const img = new Image();
    if (lv.imageDataUrl) img.src = lv.imageDataUrl;
    return {
      lv,
      img,
      imgReady: false,
      tokens,
      nextTokenId: tokens.length + 1,
      selectedId: tokens[0].id,
      toggledPortals: new Set(),
      expCanvas,
      expCtx: expCanvas.getContext("2d"),
      cam: { x: 0, y: 0, zoom: 1, fitted: false },
    };
  });

  let activeIdx = 0;
  let viewMode = DATA.initialView === "gm" ? "gm" : "player";
  let fogOn = true;
  let wallsOn = viewMode === "gm";
  let lightsOn = false;
  let gridOn = true;
  let collisionOn = true;
  let visionFeet = Number(DATA.initialVisionFeet || 60);
  let hoverSq = null;
  let hoverPath = null;
  let hoverPortal = null;
  let bumpSeg = null;
  let bumpUntil = 0;
  let anim = null; // { tokenId, steps, stepIdx, progress }

  const canvas = document.getElementById("board");
  const ctx = canvas.getContext("2d");
  const fogCanvas = document.createElement("canvas");
  const fogCtx = fogCanvas.getContext("2d");
  const stage = document.getElementById("stage");
  const toastEl = document.getElementById("toast");
  const coordEl = document.getElementById("coord-readout");
  const mvEl = document.getElementById("mv-copy");
  const stripEl = document.getElementById("tokens-strip");
  const levelSel = document.getElementById("level-select");
  const visionSel = document.getElementById("vision-select");

  let toastTimer = null;
  function showToast(msg, isErr) {
    toastEl.textContent = msg;
    toastEl.className = "toast show" + (isErr ? " err" : "");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { toastEl.className = "toast"; }, 2000);
  }

  function cur() { return states[activeIdx]; }
  function selectedToken() {
    const s = cur();
    return s.tokens.find((t) => t.id === s.selectedId) || s.tokens[0] || null;
  }

  function currentVisPolys(s) {
    if (!s.lv.vtt) return [];
    const segs = blockingSegments(s.lv.vtt, s.toggledPortals);
    const maxSq = visionFeet > 0 ? visionFeet / s.lv.scale : 0;
    const pcs = s.tokens.filter((t) => t.side === "pc");
    const viewers = pcs.length ? pcs : s.tokens.slice(0, 1);
    return viewers.map((t) => {
      const px = anim && anim.tokenId === t.id ? anim.x : t.col + half(t);
      const py = anim && anim.tokenId === t.id ? anim.y : t.row + half(t);
      return computeVisibility(px, py, segs, s.lv.cols, s.lv.rows, maxSq);
    });
  }

  function stampExplored(s, polys) {
    const ectx = s.expCtx;
    const sc = s.expCanvas.width / s.lv.cols;
    ectx.fillStyle = "#ffffff";
    for (const poly of polys) {
      if (poly.length < 3) continue;
      ectx.beginPath();
      ectx.moveTo(poly[0].x * sc, poly[0].y * sc);
      for (let i = 1; i < poly.length; i++) ectx.lineTo(poly[i].x * sc, poly[i].y * sc);
      ectx.closePath();
      ectx.fill();
    }
  }

  function clearExplored(s) {
    s.expCtx.clearRect(0, 0, s.expCanvas.width, s.expCanvas.height);
    const polys = currentVisPolys(s);
    stampExplored(s, polys);
  }

  function fitCamera(s) {
    const rect = stage.getBoundingClientRect();
    const F = DATA.fitRegion || { c0: 0, r0: 0, c1: s.lv.cols - 1, r1: s.lv.rows - 1 };
    const bw = (F.c1 - F.c0 + 1) * CELL, bh = (F.r1 - F.r0 + 1) * CELL;
    const pad = DATA.fitRegion ? 12 : 36;
    const z = Math.min((rect.width - pad) / bw, (rect.height - pad) / bh, DATA.fitRegion ? 3 : 2);
    s.cam.zoom = Math.max(0.15, z);
    s.cam.x = (rect.width - bw * s.cam.zoom) / 2 - F.c0 * CELL * s.cam.zoom;
    s.cam.y = (rect.height - bh * s.cam.zoom) / 2 - F.r0 * CELL * s.cam.zoom;
    s.cam.fitted = true;
  }

  function screenToWorld(clientX, clientY) {
    const rect = canvas.getBoundingClientRect();
    const s = cur();
    return {
      x: (clientX - rect.left - s.cam.x) / s.cam.zoom,
      y: (clientY - rect.top - s.cam.y) / s.cam.zoom,
    };
  }

  function findPortalNear(worldPt, s) {
    if (!s.lv.vtt) return null;
    const gx = worldPt.x / CELL, gy = worldPt.y / CELL;
    const tol = Math.max(0.32, 12 / (CELL * s.cam.zoom));
    let best = null, bestD = tol;
    for (const p of s.lv.vtt.portals) {
      const dx = p.bx - p.ax, dy = p.by - p.ay;
      const len2 = dx * dx + dy * dy || 1;
      const t = Math.max(0, Math.min(1, ((gx - p.ax) * dx + (gy - p.ay) * dy) / len2));
      const d = Math.hypot(gx - (p.ax + t * dx), gy - (p.ay + t * dy));
      if (d < bestD) { bestD = d; best = p; }
    }
    return best;
  }

  function refreshHud() {
    if (window.__onHud) setTimeout(window.__onHud);
    const s = cur();
    const sel = selectedToken();
    document.getElementById("btn-player").className = viewMode === "player" ? "on" : "";
    document.getElementById("btn-gm").className = viewMode === "gm" ? "on" : "";
    document.getElementById("btn-fog").className = fogOn ? "on" : "";
    document.getElementById("btn-walls").className = wallsOn ? "on" : "";
    document.getElementById("btn-lights").className = lightsOn ? "on" : "";
    document.getElementById("btn-grid").className = gridOn ? "on" : "";
    const colBtn = document.getElementById("btn-collision");
    colBtn.className = collisionOn ? "on" : "warn-on";
    colBtn.textContent = collisionOn ? "Respect Walls" : "Free Move";
    visionSel.value = String(visionFeet);

    stripEl.innerHTML = "";
    for (const t of s.tokens) {
      if (viewMode === "player" && t.side === "foe" && fogOn) continue;
      const chip = document.createElement("button");
      chip.type = "button";
      chip.className = "chip" + (sel && sel.id === t.id ? " selected" : "");
      chip.innerHTML = '<span class="dot ' + t.side + '"></span>' + t.name + ' <span style="color:var(--muted)">' + sqName(t.col, t.row) + ' &middot; ' + t.spent + '/' + t.speed + 'ft</span>';
      chip.onclick = () => { s.selectedId = t.id; refreshHud(); draw(); };
      stripEl.appendChild(chip);
    }
    const addPc = document.createElement("button");
    addPc.type = "button";
    addPc.textContent = "+ PC";
    addPc.onclick = () => addToken("pc");
    if (DATA.editing) stripEl.appendChild(addPc);

    const addFoe = document.createElement("button");
    addFoe.type = "button";
    addFoe.textContent = "+ Foe";
    addFoe.onclick = () => addToken("foe");
    if (DATA.editing) stripEl.appendChild(addFoe);

    if (DATA.editing && sel && s.tokens.length > 1) {
      const rem = document.createElement("button");
      rem.type = "button";
      rem.textContent = "Remove";
      rem.onclick = () => {
        s.tokens = s.tokens.filter((t) => t.id !== sel.id);
        s.selectedId = s.tokens[0].id;
        refreshHud();
        draw();
      };
      stripEl.appendChild(rem);
    }

    if (sel && sel.history.length > 1) {
      mvEl.style.display = "";
      mvEl.textContent = "[Mv: " + sel.history.join(">") + "]";
    } else {
      mvEl.style.display = "none";
    }
  }

  function addToken(side) {
    const s = cur();
    const sel = selectedToken();
    const col = sel ? Math.min(s.lv.cols - 1, sel.col + 1) : Math.floor(s.lv.cols / 2);
    const row = sel ? sel.row : Math.floor(s.lv.rows / 2);
    const name = prompt((side === "pc" ? "PC" : "Foe") + " name:", side === "pc" ? "Hero " + s.nextTokenId : "Foe " + s.nextTokenId);
    if (!name || !name.trim()) return;
    const tok = { id: s.nextTokenId++, name: name.trim(), col, row, side, speed: 30, spent: 0, history: [sqName(col, row)] };
    s.tokens.push(tok);
    s.selectedId = tok.id;
    stampExplored(s, currentVisPolys(s));
    refreshHud();
    draw();
  }

  // A token's centre offset and the squares it fills (a Large one fills 2x2 from its top-left square).
  function half(t) { return (t.size || 1) / 2; }
  function covers(t, c, r) { const n = t.size || 1; return c >= t.col && c < t.col + n && r >= t.row && r < t.row + n; }
  function tokenAt(s, c, r) { return s.tokens.find((t) => covers(t, c, r)); }

  function walkTokenAlong(token, path) {
    if (!path || path.length < 2) return;
    const s = cur();
    const h = half(token);
    anim = {
      tokenId: token.id,
      steps: path,
      idx: 0,
      t: 0,
      h,
      x: path[0].col + h,
      y: path[0].row + h,
    };
    const tick = () => {
      if (!anim) return;
      anim.t += 0.34;
      if (anim.t >= 1) {
        anim.idx++;
        anim.t = 0;
        const landed = anim.steps[anim.idx];
        token.col = landed.col;
        token.row = landed.row;
        token.spent += s.lv.scale;
        stampExplored(s, currentVisPolys(s));
        if (anim.idx >= anim.steps.length - 1) {
          const endName = sqName(token.col, token.row);
          if (token.history[token.history.length - 1] !== endName) token.history.push(endName);
          anim = null;
          refreshHud();
          draw();
          return;
        }
      }
      const a = anim.steps[anim.idx], b = anim.steps[anim.idx + 1];
      anim.x = a.col + anim.h + (b.col - a.col) * anim.t;
      anim.y = a.row + anim.h + (b.row - a.row) * anim.t;
      draw();
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }

  function stepTokenDelta(dc, dr) {
    if (anim) return;
    const s = cur();
    const tok = selectedToken();
    if (!tok) return;
    const nc = tok.col + dc, nr = tok.row + dr;
    if (nc < 0 || nr < 0 || nc >= s.lv.cols || nr >= s.lv.rows) return;
    if (collisionOn && s.lv.vtt) {
      const hit = stepBlocked(tok.col, tok.row, nc, nr, s.lv.vtt, s.toggledPortals);
      if (hit) {
        bumpSeg = hit.seg;
        bumpUntil = performance.now() + 450;
        showToast(hit.kind === "door" ? "Blocked by closed door — click the door to open it" : "Blocked by wall", true);
        draw();
        setTimeout(draw, 470);
        return;
      }
    }
    tok.col = nc;
    tok.row = nr;
    tok.spent += s.lv.scale;
    tok.history.push(sqName(nc, nr));
    stampExplored(s, currentVisPolys(s));
    refreshHud();
    draw();
  }

  function draw() {
    const s = cur();
    const rect = stage.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    const w = Math.max(1, Math.floor(rect.width * dpr));
    const h = Math.max(1, Math.floor(rect.height * dpr));
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    if (!s.cam.fitted) fitCamera(s);

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = "#090b0f";
    ctx.fillRect(0, 0, rect.width, rect.height);

    ctx.save();
    ctx.translate(s.cam.x, s.cam.y);
    ctx.scale(s.cam.zoom, s.cam.zoom);

    const bw = s.lv.cols * CELL, bh = s.lv.rows * CELL;
    // 1. Artwork
    ctx.fillStyle = "#141820";
    ctx.fillRect(0, 0, bw, bh);
    if (s.imgReady) {
      ctx.drawImage(s.img, 0, 0, bw, bh);
    }

    // 2. Grid
    if (gridOn) {
      ctx.strokeStyle = "rgba(255,255,255,0.13)";
      ctx.lineWidth = 1 / s.cam.zoom;
      ctx.beginPath();
      for (let c = 0; c <= s.lv.cols; c++) { ctx.moveTo(c * CELL, 0); ctx.lineTo(c * CELL, bh); }
      for (let r = 0; r <= s.lv.rows; r++) { ctx.moveTo(0, r * CELL); ctx.lineTo(bw, r * CELL); }
      ctx.stroke();

      ctx.fillStyle = "rgba(226,232,240,0.55)";
      const fs = Math.max(9, Math.min(13, 11 / s.cam.zoom));
      ctx.font = fs + "px ui-monospace, SFMono-Regular, monospace";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      for (let c = 0; c < s.lv.cols; c++) ctx.fillText(colLetters(c), (c + 0.5) * CELL, -fs * 0.85);
      for (let r = 0; r < s.lv.rows; r++) ctx.fillText(String(r + 1), -fs * 1.1, (r + 0.5) * CELL);
    }

    // 3. Lights
    if (lightsOn && s.lv.vtt) {
      for (const l of s.lv.vtt.lights) {
        const lx = l.x * CELL, ly = l.y * CELL;
        ctx.save();
        ctx.fillStyle = l.color;
        ctx.strokeStyle = l.color;
        ctx.lineWidth = 1.2 / s.cam.zoom;
        ctx.globalAlpha = 0.08;
        ctx.beginPath(); ctx.arc(lx, ly, l.range * 2 * CELL, 0, Math.PI * 2); ctx.fill();
        ctx.globalAlpha = 0.35;
        ctx.setLineDash([5 / s.cam.zoom, 4 / s.cam.zoom]);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.globalAlpha = 0.16;
        ctx.beginPath(); ctx.arc(lx, ly, l.range * CELL, 0, Math.PI * 2); ctx.fill();
        ctx.globalAlpha = 0.7;
        ctx.stroke();
        ctx.restore();
      }
    }

    // 4. Fog of War (live 2D raycast + explored memory)
    const visPolys = currentVisPolys(s);
    if (fogOn && s.lv.vtt) {
      const fw = Math.max(1, s.lv.cols * 16), fh = Math.max(1, s.lv.rows * 16);
      if (fogCanvas.width !== fw || fogCanvas.height !== fh) {
        fogCanvas.width = fw;
        fogCanvas.height = fh;
      }
      const sc = fw / s.lv.cols;
      fogCtx.globalCompositeOperation = "source-over";
      fogCtx.clearRect(0, 0, fw, fh);
      fogCtx.fillStyle = viewMode === "player" ? "rgba(6, 8, 14, 0.94)" : "rgba(6, 8, 14, 0.56)";
      fogCtx.fillRect(0, 0, fw, fh);

      // Punch explored memory partially open
      fogCtx.globalCompositeOperation = "destination-out";
      fogCtx.globalAlpha = viewMode === "player" ? 0.45 : 0.55;
      fogCtx.drawImage(s.expCanvas, 0, 0, fw, fh);

      // Punch active live visibility completely clear
      fogCtx.globalAlpha = 1;
      fogCtx.fillStyle = "#ffffff";
      for (const poly of visPolys) {
        if (poly.length < 3) continue;
        fogCtx.beginPath();
        fogCtx.moveTo(poly[0].x * sc, poly[0].y * sc);
        for (let i = 1; i < poly.length; i++) fogCtx.lineTo(poly[i].x * sc, poly[i].y * sc);
        fogCtx.closePath();
        fogCtx.fill();
      }
      fogCtx.globalCompositeOperation = "source-over";
      ctx.drawImage(fogCanvas, 0, 0, bw, bh);
    }

    // 5. Hover path preview
    if (hoverSq) {
      const sel = selectedToken();
      if (sel && !anim) {
        if (!collisionOn) {
          ctx.strokeStyle = "rgba(245, 158, 11, 0.85)";
          ctx.lineWidth = 2.5 / s.cam.zoom;
          ctx.setLineDash([6 / s.cam.zoom, 4 / s.cam.zoom]);
          ctx.beginPath();
          ctx.moveTo((sel.col + 0.5) * CELL, (sel.row + 0.5) * CELL);
          ctx.lineTo((hoverSq.col + 0.5) * CELL, (hoverSq.row + 0.5) * CELL);
          ctx.stroke();
          ctx.setLineDash([]);
        } else if (hoverPath && hoverPath.length > 1) {
          const feet = (hoverPath.length - 1) * s.lv.scale;
          const over = sel.spent + feet > sel.speed;
          ctx.strokeStyle = over ? "rgba(245, 158, 11, 0.9)" : "rgba(96, 165, 250, 0.92)";
          ctx.lineWidth = 3 / s.cam.zoom;
          ctx.setLineDash([6 / s.cam.zoom, 4 / s.cam.zoom]);
          ctx.beginPath();
          ctx.moveTo((hoverPath[0].col + 0.5) * CELL, (hoverPath[0].row + 0.5) * CELL);
          for (let i = 1; i < hoverPath.length; i++) {
            ctx.lineTo((hoverPath[i].col + 0.5) * CELL, (hoverPath[i].row + 0.5) * CELL);
          }
          ctx.stroke();
          ctx.setLineDash([]);
          ctx.fillStyle = "rgba(15, 23, 42, 0.9)";
          const bx = (hoverSq.col + 0.5) * CELL, by = hoverSq.row * CELL - 8 / s.cam.zoom;
          const label = feet + " ft";
          const fs = 11 / s.cam.zoom;
          ctx.font = "600 " + fs + "px sans-serif";
          const tw = ctx.measureText(label).width + 10 / s.cam.zoom;
          ctx.fillRect(bx - tw / 2, by - fs * 0.8, tw, fs * 1.4);
          ctx.fillStyle = over ? "#fcd34d" : "#bfdbfe";
          ctx.textAlign = "center";
          ctx.textBaseline = "middle";
          ctx.fillText(label, bx, by - fs * 0.1);
        } else if (hoverSq.col !== sel.col || hoverSq.row !== sel.row) {
          ctx.fillStyle = "rgba(239, 68, 68, 0.25)";
          ctx.fillRect(hoverSq.col * CELL, hoverSq.row * CELL, CELL, CELL);
        }
      }
    }

    // 6. VTT Walls & Portals
    if (s.lv.vtt) {
      if (wallsOn) {
        ctx.strokeStyle = "rgba(92, 200, 255, 0.72)";
        ctx.lineWidth = 2.2 / s.cam.zoom;
        ctx.lineCap = "round";
        ctx.beginPath();
        for (const w of s.lv.vtt.walls) {
          ctx.moveTo(w.ax * CELL, w.ay * CELL);
          ctx.lineTo(w.bx * CELL, w.by * CELL);
        }
        ctx.stroke();
      }
      // Always render portals in GM view or when Walls is on; in Player view show portals near/visible to PCs
      const pcs = s.tokens.filter((t) => t.side === "pc");
      for (const p of s.lv.vtt.portals) {
        const closed = isPortalClosed(p, s.toggledPortals);
        const visible =
          wallsOn ||
          viewMode === "gm" ||
          !fogOn ||
          pcs.some((t) => {
            const d = Math.hypot(t.col + 0.5 - p.x, t.row + 0.5 - p.y);
            if (visionFeet > 0 && d > visionFeet / s.lv.scale + 1) return false;
            return !s.lv.vtt.walls.some((w) => segmentsIntersect({ ax: t.col + 0.5, ay: t.row + 0.5, bx: p.x, by: p.y }, w));
          });
        if (!visible) continue;
        const isHover = hoverPortal && hoverPortal.id === p.id;
        ctx.save();
        ctx.strokeStyle = closed ? "#f59e0b" : "#34d399";
        ctx.lineWidth = (isHover ? 5.5 : 3.5) / s.cam.zoom;
        ctx.lineCap = "round";
        if (!closed) ctx.setLineDash([5 / s.cam.zoom, 4 / s.cam.zoom]);
        ctx.beginPath();
        ctx.moveTo(p.ax * CELL, p.ay * CELL);
        ctx.lineTo(p.bx * CELL, p.by * CELL);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.fillStyle = closed ? "#fef3c7" : "#d1fae5";
        ctx.beginPath();
        ctx.arc(p.x * CELL, p.y * CELL, (isHover ? 4.5 : 3) / s.cam.zoom, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
      if (bumpSeg && performance.now() < bumpUntil) {
        ctx.save();
        ctx.strokeStyle = "#ef4444";
        ctx.lineWidth = 5 / s.cam.zoom;
        ctx.beginPath();
        ctx.moveTo(bumpSeg.ax * CELL, bumpSeg.ay * CELL);
        ctx.lineTo(bumpSeg.bx * CELL, bumpSeg.by * CELL);
        ctx.stroke();
        ctx.restore();
      }
    }

    // 7. Tokens
    const maxSq = visionFeet > 0 ? visionFeet / s.lv.scale : 0;
    const pcs = s.tokens.filter((t) => t.side === "pc");
    for (const t of s.tokens) {
      if (viewMode === "player" && t.side === "foe" && fogOn && s.lv.vtt) {
        const seen = pcs.some((pc) => hasLoS(pc.col, pc.row, t.col, t.row, s.lv.vtt, s.toggledPortals, maxSq));
        if (!seen) continue;
      }
      const tx = (anim && anim.tokenId === t.id ? anim.x : t.col + half(t)) * CELL;
      const ty = (anim && anim.tokenId === t.id ? anim.y : t.row + half(t)) * CELL;
      const r = CELL * (half(t) - 0.1);
      const isSel = s.selectedId === t.id;
      ctx.save();
      ctx.beginPath();
      ctx.arc(tx, ty, r, 0, Math.PI * 2);
      ctx.fillStyle = t.side === "pc" ? "#2563eb" : "#dc2626";
      ctx.fill();
      ctx.lineWidth = (isSel ? 3.5 : 2) / s.cam.zoom;
      ctx.strokeStyle = isSel ? "#fbbf24" : "#ffffff";
      ctx.stroke();
      const initials = t.name.split(/\\s+/).map((w) => w[0] || "").join("").slice(0, 2).toUpperCase();
      ctx.fillStyle = "#ffffff";
      ctx.font = "700 " + (CELL * 0.34 * Math.sqrt(t.size || 1)) + "px sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(initials, tx, ty + 1);
      ctx.restore();
    }

    if (window.__drawExtra) window.__drawExtra(ctx, s, CELL);
    ctx.restore();
  }

  // Wire image loads
  for (const s of states) {
    s.img.onload = () => { s.imgReady = true; draw(); };
    if (s.img.complete && s.img.naturalWidth > 0) s.imgReady = true;
    clearExplored(s);
  }

  // Level switcher
  if (states.length > 1) {
    levelSel.style.display = "";
    states.forEach((s, i) => {
      const opt = document.createElement("option");
      opt.value = String(i);
      opt.textContent = s.lv.name;
      levelSel.appendChild(opt);
    });
    levelSel.onchange = () => {
      anim = null;
      activeIdx = Number(levelSel.value);
      hoverSq = null;
      hoverPath = null;
      hoverPortal = null;
      refreshHud();
      draw();
    };
  }

  // Toolbar buttons
  document.getElementById("btn-player").onclick = () => { viewMode = "player"; wallsOn = false; refreshHud(); draw(); };
  document.getElementById("btn-gm").onclick = () => { viewMode = "gm"; wallsOn = true; refreshHud(); draw(); };
  document.getElementById("btn-fog").onclick = () => { fogOn = !fogOn; refreshHud(); draw(); };
  document.getElementById("btn-walls").onclick = () => { wallsOn = !wallsOn; refreshHud(); draw(); };
  document.getElementById("btn-lights").onclick = () => { lightsOn = !lightsOn; refreshHud(); draw(); };
  document.getElementById("btn-grid").onclick = () => { gridOn = !gridOn; refreshHud(); draw(); };
  document.getElementById("btn-collision").onclick = () => { collisionOn = !collisionOn; hoverPath = null; refreshHud(); draw(); };
  document.getElementById("btn-reset-fog").onclick = () => { clearExplored(cur()); showToast("Explored fog cleared"); draw(); };
  document.getElementById("btn-new-turn").onclick = () => {
    const s = cur();
    for (const t of s.tokens) { t.spent = 0; t.history = [sqName(t.col, t.row)]; }
    showToast("New turn — movement reset");
    refreshHud();
    draw();
  };
  visionSel.onchange = () => {
    visionFeet = Number(visionSel.value);
    stampExplored(cur(), currentVisPolys(cur()));
    refreshHud();
    draw();
  };
  mvEl.onclick = () => {
    navigator.clipboard?.writeText(mvEl.textContent || "");
    showToast("Copied " + mvEl.textContent);
  };

  function zoomBy(factor, cx, cy) {
    const s = cur();
    const rect = canvas.getBoundingClientRect();
    const px = cx != null ? cx - rect.left : rect.width / 2;
    const py = cy != null ? cy - rect.top : rect.height / 2;
    const next = Math.max(0.15, Math.min(4, s.cam.zoom * factor));
    const ratio = next / s.cam.zoom;
    s.cam.x = px - (px - s.cam.x) * ratio;
    s.cam.y = py - (py - s.cam.y) * ratio;
    s.cam.zoom = next;
    draw();
  }
  document.getElementById("btn-zoom-in").onclick = () => zoomBy(1.25);
  document.getElementById("btn-zoom-out").onclick = () => zoomBy(0.8);
  document.getElementById("btn-zoom-fit").onclick = () => { fitCamera(cur()); draw(); };

  // Pointer pan, click-to-move, door toggle; two fingers pinch to zoom
  let dragging = null;
  const fingers = new Map();
  let pinch = null;
  const endFinger = (e) => {
    fingers.delete(e.pointerId);
    if (fingers.size < 2) pinch = null;
  };
  canvas.addEventListener("pointerup", endFinger, true);
  canvas.addEventListener("pointercancel", endFinger, true);
  canvas.addEventListener("pointerdown", (e) => {
    fingers.set(e.pointerId, e);
    if (fingers.size === 2) {
      const [a, b] = [...fingers.values()];
      pinch = { d: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY) };
      dragging = null;
      return;
    }
    canvas.setPointerCapture(e.pointerId);
    dragging = { id: e.pointerId, x: e.clientX, y: e.clientY, startX: e.clientX, startY: e.clientY, moved: false };
  });
  canvas.addEventListener("pointermove", (e) => {
    if (fingers.has(e.pointerId)) fingers.set(e.pointerId, e);
    if (pinch && fingers.size >= 2) {
      const [a, b] = [...fingers.values()];
      const d = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
      if (pinch.d > 0) zoomBy(d / pinch.d, (a.clientX + b.clientX) / 2, (a.clientY + b.clientY) / 2);
      pinch.d = d;
      return;
    }
    const s = cur();
    if (dragging && dragging.id === e.pointerId) {
      const dx = e.clientX - dragging.x, dy = e.clientY - dragging.y;
      if (!dragging.moved && Math.hypot(e.clientX - dragging.startX, e.clientY - dragging.startY) > 6) {
        dragging.moved = true;
      }
      if (dragging.moved) {
        s.cam.x += dx;
        s.cam.y += dy;
        dragging.x = e.clientX;
        dragging.y = e.clientY;
        draw();
        return;
      }
    }
    const pt = screenToWorld(e.clientX, e.clientY);
    const p = findPortalNear(pt, s);
    hoverPortal = p;
    const c = Math.floor(pt.x / CELL), r = Math.floor(pt.y / CELL);
    if (c >= 0 && r >= 0 && c < s.lv.cols && r < s.lv.rows) {
      const changed = !hoverSq || hoverSq.col !== c || hoverSq.row !== r;
      hoverSq = { col: c, row: r };
      if (changed) {
        const sel = window.__hoverFrom ? window.__hoverFrom() : selectedToken();
        hoverPath = sel && collisionOn && s.lv.vtt ? findPath(sel, hoverSq, s.lv.cols, s.lv.rows, s.lv.vtt, s.toggledPortals) : null;
        const distInfo = hoverPath && hoverPath.length > 1 ? " · " + (hoverPath.length - 1) * s.lv.scale + " ft" : "";
        coordEl.textContent = sqName(c, r) + distInfo + (p ? " · Click door to toggle" : "");
      }
    } else {
      hoverSq = null;
      hoverPath = null;
    }
    canvas.style.cursor = p ? "pointer" : dragging && dragging.moved ? "grabbing" : "crosshair";
    draw();
  });
  canvas.addEventListener("pointerup", (e) => {
    if (!dragging || dragging.id !== e.pointerId) return;
    const wasDrag = dragging.moved;
    dragging = null;
    if (wasDrag || anim) return;

    const s = cur();
    const pt = screenToWorld(e.clientX, e.clientY);

    // 1. Click a door portal?
    const portal = findPortalNear(pt, s);
    if (portal) {
      if (s.toggledPortals.has(portal.id)) s.toggledPortals.delete(portal.id);
      else s.toggledPortals.add(portal.id);
      const closed = isPortalClosed(portal, s.toggledPortals);
      stampExplored(s, currentVisPolys(s));
      showToast(closed ? "Door closed" : "Door opened");
      hoverPath = null;
      draw();
      return;
    }

    const c = Math.floor(pt.x / CELL), r = Math.floor(pt.y / CELL);
    if (c < 0 || r < 0 || c >= s.lv.cols || r >= s.lv.rows) return;
    if (window.__pickTap && window.__pickTap(c, r)) return;

    // 2. Click another token to select it?
    const clickedToken = tokenAt(s, c, r);
    if (clickedToken) {
      s.selectedId = clickedToken.id;
      hoverPath = null;
      refreshHud();
      draw();
      return;
    }

    // 3. Move selected token to clicked square
    const sel = selectedToken();
    if (!sel) return;
    if (!collisionOn || !s.lv.vtt) {
      const steps = Math.max(Math.abs(c - sel.col), Math.abs(r - sel.row));
      sel.col = c;
      sel.row = r;
      sel.spent += steps * s.lv.scale;
      sel.history.push(sqName(c, r));
      stampExplored(s, currentVisPolys(s));
      refreshHud();
      draw();
      return;
    }
    const path = findPath(sel, { col: c, row: r }, s.lv.cols, s.lv.rows, s.lv.vtt, s.toggledPortals);
    if (!path) {
      showToast("No path to " + sqName(c, r) + " — blocked by wall or closed door", true);
      return;
    }
    walkTokenAlong(sel, path);
  });

  canvas.addEventListener("wheel", (e) => {
    e.preventDefault();
    zoomBy(e.deltaY < 0 ? 1.12 : 0.89, e.clientX, e.clientY);
  }, { passive: false });

  window.addEventListener("keydown", (e) => {
    if (["INPUT", "SELECT", "TEXTAREA"].includes(document.activeElement?.tagName)) return;
    const map = {
      ArrowUp: [0, -1], w: [0, -1], W: [0, -1],
      ArrowDown: [0, 1], s: [0, 1], S: [0, 1],
      ArrowLeft: [-1, 0], a: [-1, 0], A: [-1, 0],
      ArrowRight: [1, 0], d: [1, 0], D: [1, 0],
    };
    const delta = map[e.key];
    if (delta) {
      e.preventDefault();
      stepTokenDelta(delta[0], delta[1]);
    }
  });
  window.addEventListener("resize", draw);

  window.__vtt = {
    cur, sqName, draw, refreshHud, zoomBy, showToast, covers, tokenAt: (c, r) => tokenAt(cur(), c, r),
    parseSq: (name) => {
      const m = /^([A-Z]+)(\\d+)$/.exec(String(name || "").toUpperCase());
      if (!m) return null;
      let c = 0;
      for (const ch of m[1]) c = c * 26 + (ch.charCodeAt(0) - 64);
      return { col: c - 1, row: Number(m[2]) - 1 };
    },
    fit: () => { fitCamera(cur()); draw(); },
    stamp: () => stampExplored(cur(), currentVisPolys(cur())),
  };
  refreshHud();
  draw();
})();
</script>
${extraScript}
</body>
</html>
`;
}
