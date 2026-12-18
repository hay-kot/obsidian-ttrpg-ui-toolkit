/**
 * Universal VTT runtime geometry, line of sight, wall-crossing, lighting, and
 * 2D visibility polygon calculations.
 *
 * All coordinates are normalized into battle-map grid units (`0..cols`, `0..rows`)
 * by subtracting `resolution.map_origin`, so `(col + 0.5, row + 0.5)` is the
 * center of square `(col, row)`. Works identically on `.vtt.json` and `.dd2vtt`.
 */

import type { Square } from "./square-map";

export interface VttPoint {
  x: number;
  y: number;
}

export interface VttSegment {
  ax: number;
  ay: number;
  bx: number;
  by: number;
}

export interface VttPortal extends VttSegment {
  id: number;
  x: number;
  y: number;
  closed: boolean;
  freestanding: boolean;
}

export interface VttLight {
  x: number;
  y: number;
  /** Light radius in grid squares. */
  range: number;
  intensity: number;
  /** CSS `#rrggbb` color parsed from Universal VTT AARRGGBB/RRGGBB hex. */
  color: string;
  shadows: boolean;
}

export interface VttEnvironment {
  bakedLighting: boolean;
  ambientLight: string;
  /** True when the ambient color luminance is dim/dark (< 50%). */
  dark: boolean;
}

export interface VttMapData {
  originX: number;
  originY: number;
  cols: number;
  rows: number;
  pixelsPerGrid: number;
  walls: VttSegment[];
  portals: VttPortal[];
  lights: VttLight[];
  environment: VttEnvironment;
  imageFile?: string;
}

const EPS = 1e-6;

function isPoint(v: unknown): v is VttPoint {
  return (
    typeof v === "object" &&
    v !== null &&
    typeof (v as VttPoint).x === "number" &&
    Number.isFinite((v as VttPoint).x) &&
    typeof (v as VttPoint).y === "number" &&
    Number.isFinite((v as VttPoint).y)
  );
}

/** Normalize Universal VTT `AARRGGBB` or `RRGGBB` hex strings into `#rrggbb`. */
export function normalizeVttColor(raw: unknown, fallback = "#fff4d6"): string {
  if (typeof raw !== "string") return fallback;
  const hex = raw.trim().replace(/^#/, "");
  if (/^[0-9a-fA-F]{8}$/.test(hex)) {
    return `#${hex.slice(2).toLowerCase()}`;
  }
  if (/^[0-9a-fA-F]{6}$/.test(hex)) {
    return `#${hex.toLowerCase()}`;
  }
  return fallback;
}

function hexLuminance(hex: string): number {
  const clean = hex.replace(/^#/, "");
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) return 1;
  const r = parseInt(clean.slice(0, 2), 16) / 255;
  const g = parseInt(clean.slice(2, 4), 16) / 255;
  const b = parseInt(clean.slice(4, 6), 16) / 255;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** Parse a `.vtt.json` or `.dd2vtt` JSON object into normalized grid-space VTT data. */
export function parseVttMapData(raw: unknown): VttMapData | null {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  const res = obj.resolution as Record<string, unknown> | undefined;
  if (!res || typeof res !== "object") return null;

  const mapSize = res.map_size;
  const mapOrigin = res.map_origin;
  const ppg = typeof res.pixels_per_grid === "number" && res.pixels_per_grid > 0 ? res.pixels_per_grid : 0;
  if (!isPoint(mapSize) || mapSize.x <= 0 || mapSize.y <= 0 || ppg <= 0) return null;

  const originX = isPoint(mapOrigin) ? mapOrigin.x : 0;
  const originY = isPoint(mapOrigin) ? mapOrigin.y : 0;
  const cols = Math.round(mapSize.x);
  const rows = Math.round(mapSize.y);

  const walls: VttSegment[] = [];
  if (Array.isArray(obj.line_of_sight)) {
    for (const chain of obj.line_of_sight) {
      if (!Array.isArray(chain) || chain.length < 2) continue;
      for (let i = 0; i < chain.length - 1; i++) {
        const a = chain[i];
        const b = chain[i + 1];
        if (!isPoint(a) || !isPoint(b)) continue;
        const ax = a.x - originX;
        const ay = a.y - originY;
        const bx = b.x - originX;
        const by = b.y - originY;
        if (Math.hypot(bx - ax, by - ay) < EPS) continue;
        walls.push({ ax, ay, bx, by });
      }
    }
  }

  const portals: VttPortal[] = [];
  if (Array.isArray(obj.portals)) {
    for (const item of obj.portals) {
      if (typeof item !== "object" || item === null) continue;
      const p = item as Record<string, unknown>;
      const bounds = p.bounds;
      if (!Array.isArray(bounds) || bounds.length < 2 || !isPoint(bounds[0]) || !isPoint(bounds[1])) continue;
      const ax = bounds[0].x - originX;
      const ay = bounds[0].y - originY;
      const bx = bounds[1].x - originX;
      const by = bounds[1].y - originY;
      const pos = isPoint(p.position)
        ? { x: p.position.x - originX, y: p.position.y - originY }
        : { x: (ax + bx) / 2, y: (ay + by) / 2 };
      portals.push({
        id: portals.length,
        x: pos.x,
        y: pos.y,
        ax,
        ay,
        bx,
        by,
        closed: Boolean(p.closed),
        freestanding: Boolean(p.freestanding),
      });
    }
  }

  const lights: VttLight[] = [];
  if (Array.isArray(obj.lights)) {
    for (const item of obj.lights) {
      if (typeof item !== "object" || item === null) continue;
      const l = item as Record<string, unknown>;
      if (!isPoint(l.position)) continue;
      const range = typeof l.range === "number" && l.range > 0 ? l.range : 0;
      if (range <= 0) continue;
      lights.push({
        x: l.position.x - originX,
        y: l.position.y - originY,
        range,
        intensity: typeof l.intensity === "number" && Number.isFinite(l.intensity) ? l.intensity : 1,
        color: normalizeVttColor(l.color, "#fff4d6"),
        shadows: l.shadows !== false,
      });
    }
  }

  const envRaw = (typeof obj.environment === "object" && obj.environment !== null ? obj.environment : {}) as Record<
    string,
    unknown
  >;
  const ambientLight = normalizeVttColor(envRaw.ambient_light, "#ffffff");
  const environment: VttEnvironment = {
    bakedLighting: Boolean(envRaw.baked_lighting),
    ambientLight,
    dark: hexLuminance(ambientLight) < 0.5,
  };

  return {
    originX,
    originY,
    cols,
    rows,
    pixelsPerGrid: ppg,
    walls,
    portals,
    lights,
    environment,
    ...(typeof obj.imageFile === "string" && obj.imageFile.trim() ? { imageFile: obj.imageFile.trim() } : {}),
  };
}

/** Whether portal `p` is currently closed given an optional override set of toggled portal ids. */
export function isPortalClosed(portal: VttPortal, toggledPortals?: ReadonlySet<number>): boolean {
  return toggledPortals?.has(portal.id) ? !portal.closed : portal.closed;
}

/** All segments that currently block movement and sight (walls + currently closed portals). */
export function blockingSegments(vtt: VttMapData, toggledPortals?: ReadonlySet<number>): VttSegment[] {
  const out: VttSegment[] = [...vtt.walls];
  for (const portal of vtt.portals) {
    if (isPortalClosed(portal, toggledPortals)) {
      out.push({ ax: portal.ax, ay: portal.ay, bx: portal.bx, by: portal.by });
    }
  }
  return out;
}

/** Strict 2D segment-segment intersection (ignores touching strictly at segment A's endpoints). */
export function segmentsIntersect(a: VttSegment, b: VttSegment): boolean {
  const rX = a.bx - a.ax;
  const rY = a.by - a.ay;
  const sX = b.bx - b.ax;
  const sY = b.by - b.ay;
  const denom = rX * sY - rY * sX;
  if (Math.abs(denom) < EPS) return false;
  const qpX = b.ax - a.ax;
  const qpY = b.ay - a.ay;
  const t = (qpX * sY - qpY * sX) / denom;
  const u = (qpX * rY - qpY * rX) / denom;
  return t > EPS && t < 1 - EPS && u >= -EPS && u <= 1 + EPS;
}

const squareCenter = (sq: Square): VttPoint => ({ x: sq.col + 0.5, y: sq.row + 0.5 });

/** Whether there is clear line of sight between the centers of two squares. */
export function hasLineOfSight(
  from: Square,
  to: Square,
  vtt: VttMapData,
  toggledPortals?: ReadonlySet<number>
): boolean {
  if (from.col === to.col && from.row === to.row) return true;
  const a = squareCenter(from);
  const b = squareCenter(to);
  const ray: VttSegment = { ax: a.x, ay: a.y, bx: b.x, by: b.y };
  for (const wall of vtt.walls) {
    if (segmentsIntersect(ray, wall)) return false;
  }
  for (const portal of vtt.portals) {
    if (isPortalClosed(portal, toggledPortals) && segmentsIntersect(ray, portal)) return false;
  }
  return true;
}

/** Whether a single step from square `from` to `to` crosses a wall or closed door. */
export function stepBlockedByWall(
  from: Square,
  to: Square,
  vtt: VttMapData,
  toggledPortals?: ReadonlySet<number>
): "wall" | "door" | null {
  if (from.col === to.col && from.row === to.row) return null;
  const a = squareCenter(from);
  const b = squareCenter(to);
  const step: VttSegment = { ax: a.x, ay: a.y, bx: b.x, by: b.y };
  for (const wall of vtt.walls) {
    if (segmentsIntersect(step, wall)) return "wall";
  }
  for (const portal of vtt.portals) {
    if (isPortalClosed(portal, toggledPortals) && segmentsIntersect(step, portal)) return "door";
  }
  return null;
}

/** Check whether any consecutive leg of a movement path crosses a wall or closed portal. */
export function pathCrossesWall(
  path: Square[],
  vtt: VttMapData,
  toggledPortals?: ReadonlySet<number>
): { from: Square; to: Square; kind: "wall" | "door" } | null {
  for (let i = 1; i < path.length; i++) {
    const kind = stepBlockedByWall(path[i - 1], path[i], vtt, toggledPortals);
    if (kind) return { from: path[i - 1], to: path[i], kind };
  }
  return null;
}

/**
 * Shortest 8-way path between two squares that respects VTT walls and closed
 * doors (preventing diagonal corner-clipping past orthogonal walls). Returns
 * the inclusive list of squares from `from` to `to`, or `null` when unreachable.
 */
export function findVttPath(
  from: Square,
  to: Square,
  vtt: VttMapData,
  toggledPortals?: ReadonlySet<number>,
  bounds?: { cols: number; rows: number }
): Square[] | null {
  const cols = bounds?.cols ?? vtt.cols;
  const rows = bounds?.rows ?? vtt.rows;
  if (from.col < 0 || from.row < 0 || from.col >= cols || from.row >= rows) return null;
  if (to.col < 0 || to.row < 0 || to.col >= cols || to.row >= rows) return null;
  if (from.col === to.col && from.row === to.row) return [from];

  const total = cols * rows;
  const idx = (c: number, r: number) => r * cols + c;
  const startIdx = idx(from.col, from.row);
  const goalIdx = idx(to.col, to.row);
  const parent = new Int32Array(total).fill(-1);
  const visited = new Uint8Array(total);
  const queue = new Int32Array(total);
  let head = 0;
  let tail = 0;

  visited[startIdx] = 1;
  queue[tail++] = startIdx;

  const dirs: ReadonlyArray<[number, number]> = [
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1],
    [1, 1],
    [1, -1],
    [-1, 1],
    [-1, -1],
  ];

  while (head < tail) {
    const cur = queue[head++];
    if (cur === goalIdx) break;
    const col = cur % cols;
    const row = Math.floor(cur / cols);
    const curSq: Square = { col, row };

    for (const [dc, dr] of dirs) {
      const nc = col + dc;
      const nr = row + dr;
      if (nc < 0 || nr < 0 || nc >= cols || nr >= rows) continue;
      const nextIdx = idx(nc, nr);
      if (visited[nextIdx]) continue;
      const nextSq: Square = { col: nc, row: nr };
      if (stepBlockedByWall(curSq, nextSq, vtt, toggledPortals)) continue;
      if (dc !== 0 && dr !== 0) {
        const flankA = stepBlockedByWall(curSq, { col: nc, row }, vtt, toggledPortals);
        const flankB = stepBlockedByWall(curSq, { col, row: nr }, vtt, toggledPortals);
        if (flankA && flankB) continue;
      }
      visited[nextIdx] = 1;
      parent[nextIdx] = cur;
      queue[tail++] = nextIdx;
    }
  }

  if (!visited[goalIdx]) return null;
  const rev: Square[] = [];
  let cur = goalIdx;
  while (cur !== -1) {
    rev.push({ col: cur % cols, row: Math.floor(cur / cols) });
    if (cur === startIdx) break;
    cur = parent[cur];
  }
  return rev.reverse();
}

/** Lighting level at a square center from VTT ambient light and light sources. */
export function lightLevelAt(
  sq: Square,
  vtt: VttMapData,
  toggledPortals?: ReadonlySet<number>
): "bright" | "dim" | "dark" {
  if (!vtt.environment.dark) return "bright";
  const c = squareCenter(sq);
  const blockers = blockingSegments(vtt, toggledPortals);
  let level: "bright" | "dim" | "dark" = "dark";
  for (const light of vtt.lights) {
    const dist = Math.hypot(c.x - light.x, c.y - light.y);
    if (dist > light.range * 2) continue;
    if (light.shadows) {
      const ray: VttSegment = { ax: light.x, ay: light.y, bx: c.x, by: c.y };
      if (blockers.some((s) => segmentsIntersect(ray, s))) continue;
    }
    if (dist <= light.range) return "bright";
    level = "dim";
  }
  return level;
}

/** Ray-segment intersection distance `t >= 0` along ray `origin + t * (dx, dy)`. */
function raySegmentHit(ox: number, oy: number, dx: number, dy: number, seg: VttSegment): number | null {
  const sX = seg.bx - seg.ax;
  const sY = seg.by - seg.ay;
  const denom = dx * sY - dy * sX;
  if (Math.abs(denom) < 1e-9) return null;
  const qpX = seg.ax - ox;
  const qpY = seg.ay - oy;
  const t = (qpX * sY - qpY * sX) / denom;
  const u = (qpX * dy - qpY * dx) / denom;
  if (t >= -EPS && u >= -EPS && u <= 1 + EPS) return Math.max(0, t);
  return null;
}

/**
 * Exact 2D visibility polygon from `origin` (in grid coordinates) against
 * `segments` bounded to `[0, cols] × [0, rows]`.
 */
export function computeVisibilityPolygon(
  origin: VttPoint,
  segments: VttSegment[],
  bounds: { cols: number; rows: number },
  maxRange?: number
): VttPoint[] {
  const { cols, rows } = bounds;
  if (cols <= 0 || rows <= 0) return [];
  const ox = Math.max(0.001, Math.min(cols - 0.001, origin.x));
  const oy = Math.max(0.001, Math.min(rows - 0.001, origin.y));

  const border: VttSegment[] = [
    { ax: 0, ay: 0, bx: cols, by: 0 },
    { ax: cols, ay: 0, bx: cols, by: rows },
    { ax: cols, ay: rows, bx: 0, by: rows },
    { ax: 0, ay: rows, bx: 0, by: 0 },
  ];
  const all = [...border, ...segments];

  const angles: number[] = [];
  const pushAngle = (x: number, y: number) => {
    const a = Math.atan2(y - oy, x - ox);
    angles.push(a - 0.00015, a, a + 0.00015);
  };

  for (const s of all) {
    pushAngle(s.ax, s.ay);
    pushAngle(s.bx, s.by);
  }
  if (maxRange && maxRange > 0) {
    const steps = 48;
    for (let i = 0; i < steps; i++) {
      angles.push(-Math.PI + (i * 2 * Math.PI) / steps);
    }
  }

  const hits: Array<{ angle: number; x: number; y: number }> = [];
  for (const angle of angles) {
    const dx = Math.cos(angle);
    const dy = Math.sin(angle);
    let best = maxRange && maxRange > 0 ? maxRange : Infinity;
    for (const s of all) {
      const t = raySegmentHit(ox, oy, dx, dy, s);
      if (t !== null && t < best) best = t;
    }
    if (Number.isFinite(best)) {
      hits.push({ angle, x: ox + dx * best, y: oy + dy * best });
    }
  }

  hits.sort((a, b) => a.angle - b.angle);
  const poly: VttPoint[] = [];
  for (const h of hits) {
    const prev = poly[poly.length - 1];
    if (!prev || Math.hypot(h.x - prev.x, h.y - prev.y) > 0.01) {
      poly.push({ x: h.x, y: h.y });
    }
  }
  return poly;
}
