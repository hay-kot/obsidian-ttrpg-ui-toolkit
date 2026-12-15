/**
 * `rpg map <note> --render <file>` — a hex map drawn as the plugin draws it:
 * the note's map (a level, with what it imports) laid out by the plugin's own
 * layout from the vault's hex packs and rendered by `HexMapStatic`, the map
 * view's drawing without its frame. Written as one self-contained HTML page
 * (each tile and pack font embedded once), a standalone SVG, or a PNG (drawn
 * by Playwright's Chromium, when it is installed).
 *
 * Options: the part shown (`--around q,r --radius N`), marks (`--mark
 * "q,r=Text@colour"`), a route (`--route "q,r q,r …"`), a party's trail read
 * from a session log's `[Mv: (q,r)]` tags (`--trail <session>`), a title.
 */

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, extname, join, resolve } from "node:path";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { HexMapStatic } from "lib/components/hexmap/hex-map-view";
import { hexCenter, hexKey } from "lib/domains/hexmap/axial";
import { loadImports } from "lib/domains/hexmap/imports";
import {
  type HexLayout,
  type ImageSize,
  layoutHexMap,
  type MeasureEm,
  resolveHexMap,
  roughEm,
} from "lib/domains/hexmap/layout";
import { importsAtLevel, levelScale, levelView } from "lib/domains/hexmap/levels";
import { mergeImports } from "lib/domains/hexmap/imports";
import { buildPack, fontFaceOf, type HexPack, parsePackConfig } from "lib/domains/hexmap/packs";
import { isHexMapSource, parseHexMap, type ParsedHexMap } from "lib/domains/hexmap/parse-hex-map";
import type { Ctx } from "../app";
import type { TFile } from "../obsidian-node";
import { fencesOf } from "../fences";
import { logBody } from "./blocks";

export interface MapMark {
  q: number;
  r: number;
  text: string;
  colour: string;
}

export interface RenderOptions {
  level?: number;
  around?: [number, number];
  radius?: number;
  marks?: MapMark[];
  route?: Array<[number, number]>;
  /** A session note whose `[Mv: (q,r)]` tags draw the party's trail, its last one marked. */
  trail?: string;
  /** Which log of the trail's note (from 1); the last one by default. */
  trailLog?: number;
  title?: string;
  /** The packs folder, when the plugin's settings do not name one. */
  packs?: string;
}

export interface RenderedMap {
  note: string;
  level: number;
  svg: string;
  html: string;
  tiles: number;
  hexes: number;
  view: { x: number; y: number; w: number; h: number };
  problems: string[];
}

const COLOURS: Record<string, string> = {
  red: "#d9482b",
  blue: "#2f6fd0",
  green: "#2f8a4c",
  purple: "#6b3fa0",
  gold: "#d9a520",
  black: "#1d1d1d",
  white: "#ffffff",
  orange: "#e07b1f",
};

/** `49,-101=The party@red`: a hex, its text and a colour (a name above, or any CSS colour). */
export function parseMark(spec: string): MapMark {
  const m = spec.match(/^\s*(-?\d+)\s*,\s*(-?\d+)\s*(?:=(.*?))?(?:@([#\w-]+))?\s*$/);
  if (!m) throw new Error(`A mark is "q,r=Text@colour" (got "${spec}").`);
  return { q: Number(m[1]), r: Number(m[2]), text: (m[3] ?? "").trim(), colour: COLOURS[m[4] ?? "red"] ?? m[4] };
}

/** `48,-106 48,-105 49,-104`: hexes in order (spaces, `;` or `>` between them). */
export function parseRoute(spec: string): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  for (const m of spec.matchAll(/(-?\d+)\s*,\s*(-?\d+)/g)) out.push([Number(m[1]), Number(m[2])]);
  if (out.length < 2) throw new Error(`A route is two hexes or more, "q,r q,r …" (got "${spec}").`);
  return out;
}

/** The `[Mv: (q,r)]` moves of a log body, in order. */
export function movesOf(body: string): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  for (const m of body.matchAll(/\[Mv:\s*\((-?\d+)\s*,\s*(-?\d+)\)\]/g)) out.push([Number(m[1]), Number(m[2])]);
  return out;
}

/** An image's natural size, read from its header (PNG, WebP, JPEG, GIF, SVG). */
export function imageSize(buf: Buffer, ext: string): ImageSize | null {
  const e = ext.toLowerCase();
  if (e === ".png" && buf.length > 24) return { w: buf.readUInt32BE(16), h: buf.readUInt32BE(20) };
  if (e === ".gif" && buf.length > 10) return { w: buf.readUInt16LE(6), h: buf.readUInt16LE(8) };
  if (e === ".webp" && buf.length > 30) {
    const kind = buf.toString("ascii", 12, 16);
    if (kind === "VP8X") return { w: 1 + buf.readUIntLE(24, 3), h: 1 + buf.readUIntLE(27, 3) };
    if (kind === "VP8L") {
      const b = buf.readUInt32LE(21);
      return { w: (b & 0x3fff) + 1, h: ((b >> 14) & 0x3fff) + 1 };
    }
    if (kind === "VP8 ") return { w: buf.readUInt16LE(26) & 0x3fff, h: buf.readUInt16LE(28) & 0x3fff };
    return null;
  }
  if (e === ".jpg" || e === ".jpeg") {
    let i = 2;
    while (i + 9 < buf.length) {
      if (buf[i] !== 0xff) return null;
      const marker = buf[i + 1];
      const len = buf.readUInt16BE(i + 2);
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker))
        return { w: buf.readUInt16BE(i + 7), h: buf.readUInt16BE(i + 5) };
      i += 2 + len;
    }
    return null;
  }
  if (e === ".svg") {
    const t = buf.toString("utf8", 0, Math.min(buf.length, 4000));
    const head = t.match(/<svg\b[^>]*>/)?.[0] ?? "";
    const num = (a: string) => Number(head.match(new RegExp(`\\b${a}="([\\d.]+)`))?.[1]);
    const w = num("width");
    const h = num("height");
    if (w && h) return { w, h };
    const vb = head.match(/viewBox="[\d.-]+[ ,]+[\d.-]+[ ,]+([\d.]+)[ ,]+([\d.]+)"/);
    if (vb) return { w: Number(vb[1]), h: Number(vb[2]) };
    return { w: 100, h: 100 };
  }
  return null;
}

const MIME: Record<string, string> = {
  ".png": "image/png",
  ".webp": "image/webp",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".svg": "image/svg+xml",
  ".ttf": "font/ttf",
  ".otf": "font/otf",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
};

/** The packs folder: the plugin's setting, `--packs`, else the folder whose subfolders hold `pack.yml`. */
function packsFolder(ctx: Ctx, flag?: string): string {
  const set = flag ?? (ctx.settings.hexPacksFolder as string | undefined);
  if (set) return set.replace(/^\/+|\/+$/g, "");
  const counts = new Map<string, number>();
  for (const f of ctx.vault.getFiles()) {
    if (!f.path.endsWith("/pack.yml")) continue;
    const parent = dirname(dirname(f.path));
    counts.set(parent, (counts.get(parent) ?? 0) + 1);
  }
  const best = [...counts].sort((a, b) => b[1] - a[1])[0];
  return best?.[0] ?? "";
}

interface PackFiles {
  packs: Map<string, HexPack>;
  fonts: Array<{ path: string; family: string; weight: number; italic: boolean }>;
}

/** The vault's hex packs, as the plugin's pack index builds them; tile URLs are the files' paths. */
async function loadPacks(ctx: Ctx, folder: string): Promise<PackFiles> {
  const packs = new Map<string, HexPack>();
  const fonts: PackFiles["fonts"] = [];
  if (!folder) return { packs, fonts };
  const prefix = folder + "/";
  const byPack = new Map<string, { files: Array<{ path: string; url: string }>; yml: string | null }>();
  for (const file of ctx.vault.getFiles()) {
    if (!file.path.startsWith(prefix)) continue;
    const rest = file.path.slice(prefix.length);
    const slash = rest.indexOf("/");
    if (slash < 0) continue;
    const pack = rest.slice(0, slash);
    const inner = rest.slice(slash + 1);
    let entry = byPack.get(pack);
    if (!entry) byPack.set(pack, (entry = { files: [], yml: null }));
    if (inner === "pack.yml") entry.yml = file.path;
    else {
      const abs = join(ctx.root, file.path);
      entry.files.push({ path: inner, url: abs });
      const face = fontFaceOf(inner);
      if (face) fonts.push({ path: abs, ...face });
    }
  }
  for (const [name, { files, yml }] of byPack) {
    const text = yml ? readFileSync(join(ctx.root, yml), "utf8") : null;
    packs.set(name, buildPack(name, files, parsePackConfig(text, name)));
  }
  return { packs, fonts };
}

/** Text widths measured in the packs' own fonts when @napi-rs/canvas is there; an average letter otherwise. */
function measurer(fonts: PackFiles["fonts"]): MeasureEm {
  try {
    // Loaded at run time: the bundle keeps it external, and a vault's plugin folder may not have it.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const canvas = require("@napi-rs/canvas") as {
      createCanvas(w: number, h: number): { getContext(k: "2d"): CanvasRenderingContext2D };
      GlobalFonts: { registerFromPath(path: string, family?: string): unknown };
    };
    for (const f of fonts) canvas.GlobalFonts.registerFromPath(f.path, f.family);
    const c = canvas.createCanvas(10, 10).getContext("2d");
    return (text, font, weight = 600, italic = false) => {
      const family = /[,"']/.test(font) ? font : `"${font}"`;
      c.font = `${italic ? "italic " : ""}${weight} 100px ${family}`;
      return c.measureText(text).width / 100;
    };
  } catch {
    return roughEm;
  }
}

const esc = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] ?? c);
const unesc = (s: string) =>
  s
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");

/** Where a hex's face stands on the drawn map (lifted by its height), or where it would. */
function centre(layout: HexLayout, q: number, r: number): { x: number; y: number } {
  const info = layout.hexes.get(hexKey(q, r));
  return info ? { x: info.cx, y: info.cy } : hexCenter(q, r, layout.R);
}

function Overlay({
  layout,
  marks,
  routes,
}: {
  layout: HexLayout;
  marks: MapMark[];
  routes: Array<{ hexes: Array<[number, number]>; colour: string; dash?: boolean }>;
}) {
  const R = layout.R;
  return (
    <g className="rpg-hexmap-cli-overlay">
      {routes.map((route, i) => (
        <polyline
          key={`route-${i}`}
          points={route.hexes
            .map(([q, r]) => centre(layout, q, r))
            .map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`)
            .join(" ")}
          fill="none"
          stroke={route.colour}
          strokeWidth={R * 0.16}
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeDasharray={route.dash ? `${R * 0.3} ${R * 0.22}` : undefined}
          opacity={0.9}
        />
      ))}
      {marks.map((m, i) => {
        const p = centre(layout, m.q, m.r);
        return (
          <g key={`mark-${i}`}>
            <circle cx={p.x} cy={p.y} r={R * 0.34} fill={m.colour} stroke="#fff" strokeWidth={R * 0.09} />
            {m.text && (
              <text
                x={p.x + R * 0.5}
                y={p.y + R * 0.17}
                fontSize={R * 0.5}
                fontWeight={700}
                fontFamily="Bookmania, Georgia, serif"
                fill="#1d1d1d"
                stroke="#fff"
                strokeWidth={R * 0.14}
                paintOrder="stroke"
                strokeLinejoin="round"
              >
                {m.text}
              </text>
            )}
          </g>
        );
      })}
    </g>
  );
}

/** The plugin's hex map rules, cut from its built stylesheet (next to the CLI, or at the plugin's root). */
function hexmapCss(): string {
  const candidates = [
    resolve(__dirname, "..", "..", "styles.css"),
    resolve(__dirname, "..", "..", "..", "styles.css"),
    resolve(process.cwd(), "styles.css"),
  ];
  const path = candidates.find((p) => existsSync(p));
  if (!path) return "";
  const css = readFileSync(path, "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  const out: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < css.length; i++) {
    const c = css[i];
    if (c === "{") depth++;
    else if (c === "}") {
      depth--;
      if (depth === 0) {
        const rule = css.slice(start, i + 1).trim();
        if (/rpg-hexmap/.test(rule.slice(0, rule.indexOf("{")))) out.push(rule);
        start = i + 1;
      }
    }
  }
  return out.join("\n");
}

/** Every `file` image of the markup drawn once: a symbol per tile, each use of it a `<use>`. */
function embedImages(markup: string): { svg: string; defs: string; count: number } {
  const ids = new Map<string, string>();
  const symbols: string[] = [];
  const idOf = (path: string): string | null => {
    let id = ids.get(path);
    if (id) return id;
    if (!existsSync(path)) return null;
    const buf = readFileSync(path);
    const ext = extname(path);
    const size = imageSize(buf, ext) ?? { w: 100, h: 100 };
    id = `rpg-tile-${ids.size}`;
    ids.set(path, id);
    symbols.push(
      `<symbol id="${id}" viewBox="0 0 ${size.w} ${size.h}" preserveAspectRatio="none"><image href="data:${MIME[ext.toLowerCase()] ?? "application/octet-stream"};base64,${buf.toString("base64")}" width="${size.w}" height="${size.h}"/></symbol>`
    );
    return id;
  };
  const svg = markup.replace(
    /<image\b([^>]*?)\shref="([^"]+)"([^>]*?)(?:\/>|><\/image>)/g,
    (whole, before: string, href: string, after: string) => {
      const id = idOf(unesc(href));
      if (!id) return whole;
      // A clip or filter goes on a group around the <use>: on the <use> itself Chromium does not apply it
      // as it does on the image (a raised hex's slab, clipped to below its face, vanished).
      const wrap: string[] = [];
      const attrs = `${before}${after}`
        .replace(/\spreserveAspectRatio="[^"]*"/, "")
        .replace(/\s(clip-path|filter)="([^"]*)"/g, (_m, k: string, v: string) => {
          wrap.push(`${k}="${v}"`);
          return "";
        });
      const use = `<use href="#${id}"${attrs}/>`;
      return wrap.length ? `<g ${wrap.join(" ")}>${use}</g>` : use;
    }
  );
  return { svg, defs: symbols.join(""), count: ids.size };
}

/** The pack fonts the drawing uses: for each family and weight it names, the nearest face (italic only if asked). */
function fontFaces(fonts: PackFiles["fonts"], used: string): string {
  const weights = new Set([...used.matchAll(/font-weight[=:]"?\s*(\d{3})/g)].map((m) => Number(m[1])));
  if (weights.size === 0) weights.add(400);
  const italic = /font-style[=:]"?\s*italic/.test(used);
  const chosen = new Set<(typeof fonts)[number]>();
  for (const family of new Set(fonts.map((f) => f.family))) {
    if (!used.includes(family)) continue;
    for (const slant of italic ? [false, true] : [false]) {
      const faces = fonts.filter((f) => f.family === family && f.italic === slant);
      for (const w of weights) {
        const best = faces.sort((a, b) => Math.abs(a.weight - w) - Math.abs(b.weight - w))[0];
        if (best) chosen.add(best);
      }
    }
  }
  return [...chosen]
    .map((f) => {
      const ext = extname(f.path).toLowerCase();
      const data = readFileSync(f.path).toString("base64");
      return `@font-face{font-family:"${f.family}";font-weight:${f.weight};font-style:${f.italic ? "italic" : "normal"};src:url(data:${MIME[ext]};base64,${data})}`;
    })
    .join("\n");
}

interface DrawnMap {
  file: TFile;
  level: number;
  parsed: ParsedHexMap;
  layout: HexLayout;
  /** One hex's size at this level (`1 mi`). */
  scale?: string;
  roads: Set<string>;
  fonts: PackFiles["fonts"];
  problems: string[];
}

/** A note's hex map at a level, with its imports, laid out from the vault's packs as the plugin lays it out. */
async function drawMap(ctx: Ctx, ref: string, opts: { level?: number; packs?: string }): Promise<DrawnMap> {
  const file = ctx.note(ref);
  const body = fencesOf(ctx.vault.readSync(file), "map").find(isHexMapSource);
  if (!body) throw new Error(`${file.path} has no hex map (an rpg map block with grid: hex).`);
  const level = opts.level ?? 0;
  const top = parseHexMap(body);
  const read = async (link: string, from: string) => {
    const f = ctx.vault.resolveLink(link, from);
    if (!f) return null;
    const b = fencesOf(ctx.vault.readSync(f), "map").find(isHexMapSource);
    return b ? { path: f.path, body: b } : null;
  };
  const { imports, problems } = await loadImports(top, file.path, read);
  const parsed = mergeImports(parseHexMap(levelView(body, level)), importsAtLevel(imports, level));

  const folder = packsFolder(ctx, opts.packs);
  const { packs, fonts } = await loadPacks(ctx, folder);
  const defaultPack = (ctx.settings.hexDefaultPack as string | undefined) || "basic";
  const resolved = resolveHexMap(parsed, packs, defaultPack);
  const sizes = new Map<string, ImageSize>();
  for (const url of resolved.urls) {
    if (!existsSync(url)) continue;
    const size = imageSize(readFileSync(url), extname(url));
    if (size) sizes.set(url, size);
  }
  const layout = layoutHexMap(resolved, sizes, undefined, measurer(fonts));
  const allProblems = [
    ...problems,
    ...resolved.errors.filter((e) => e.line > 0).map((e) => `line ${e.line}: ${e.message}`),
  ];
  if (!folder) allProblems.push("No hex packs folder found: tiles are not drawn. Name one with --packs.");
  return {
    file,
    level,
    parsed,
    layout,
    scale: levelScale(top.scale, level),
    roads: resolved.grid.roads,
    fonts,
    problems: allProblems,
  };
}

const AXIAL_DIRS: Array<[number, number, string]> = [
  [0, -1, "N"],
  [1, -1, "NE"],
  [1, 0, "SE"],
  [0, 1, "S"],
  [-1, 1, "SW"],
  [-1, 0, "NW"],
];

const distance = (a: [number, number], b: [number, number]) =>
  (Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[0] + a[1] - b[0] - b[1])) / 2;

/** The hexes on a straight line between two hexes, both ends included. */
export function hexLine(a: [number, number], b: [number, number]): Array<[number, number]> {
  const n = distance(a, b);
  const out: Array<[number, number]> = [];
  for (let i = 0; i <= n; i++) {
    const t = n === 0 ? 0 : i / n;
    // Cube rounding of the point a share of the way along (nudged off ties).
    const x = a[0] + (b[0] - a[0]) * t + 1e-6;
    const z = a[1] + (b[1] - a[1]) * t + 1e-6;
    const y = -x - z;
    let rx = Math.round(x);
    let rz = Math.round(z);
    const ry = Math.round(y);
    const dx = Math.abs(rx - x);
    const dy = Math.abs(ry - y);
    const dz = Math.abs(rz - z);
    if (dx > dy && dx > dz) rx = -ry - rz;
    else if (dz > dy) rz = -rx - ry;
    const last = out[out.length - 1];
    if (!last || last[0] !== rx || last[1] !== rz) out.push([rx, rz]);
  }
  return out;
}

/** The shortest way between two hexes along road hexes (the ends may be just off the road), or null. */
export function roadPath(a: [number, number], b: [number, number], roads: Set<string>): Array<[number, number]> | null {
  const key = (h: [number, number]) => `${h[0]},${h[1]}`;
  const goal = key(b);
  const passable = (h: [number, number]) => roads.has(key(h)) || key(h) === goal;
  const from = new Map<string, string | null>([[key(a), null]]);
  const queue: Array<[number, number]> = [a];
  const limit = distance(a, b) * 4 + 12;
  while (queue.length) {
    const h = queue.shift()!;
    if (key(h) === goal) {
      const path: Array<[number, number]> = [];
      for (let k: string | null = goal; k; k = from.get(k) ?? null) {
        const [q, r] = k.split(",").map(Number);
        path.unshift([q, r]);
      }
      return path;
    }
    if (distance(h, a) > limit) continue;
    for (const [dq, dr] of AXIAL_DIRS) {
      const n: [number, number] = [h[0] + dq, h[1] + dr];
      if (from.has(key(n)) || !passable(n)) continue;
      from.set(key(n), key(h));
      queue.push(n);
    }
  }
  return null;
}

/** Each step of a route filled in hex by hex: along the roads where one joins the two hexes, else straight. */
export function expandRoute(points: Array<[number, number]>, roads: Set<string>): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  for (let i = 0; i < points.length; i++) {
    if (i === 0) {
      out.push(points[0]);
      continue;
    }
    const a = points[i - 1];
    const b = points[i];
    const leg = distance(a, b) <= 1 ? [a, b] : (roadPath(a, b, roads) ?? hexLine(a, b));
    out.push(...leg.slice(1));
  }
  return out;
}

export interface RouteStep {
  /** Hexes from the route's start. */
  step: number;
  q: number;
  r: number;
  /** The move this hex is, when the route was given as moves (a log's [Mv:] tags, or --route's hexes). */
  move?: number;
  terrain?: string;
  height?: number;
  road: boolean;
  river: boolean;
  /** What stands on it (buildings, markers), and its name if it has one. */
  features: string[];
  /** The places and labels on it or next to it. */
  near: string[];
  /** Its six neighbours, by side: terrain and height. */
  around: Array<{ side: string; terrain?: string; height?: number; features?: string[] }>;
}

export interface RouteReport {
  note: string;
  level: number;
  scale?: string;
  steps: RouteStep[];
  problems: string[];
}

/** The terrain spec of a drawn hex (`forest[lush][conifer-0]`), its stacks, and its name. */
function hexFacts(layout: HexLayout, q: number, r: number) {
  const info = layout.hexes.get(hexKey(q, r));
  if (!info) return null;
  const terrain = info.specs.find((s) => s.layer === "terrain")?.spec;
  const features = info.specs
    .filter((s) => s.layer === "stack" && s.spec)
    .map((s) => s.spec!.replace(/^buildings\[Buildings - (.*)\].*$/, "$1"));
  if (info.label) features.push(`named ${info.label}`);
  if (info.link) features.push(`[[${info.link}]]`);
  return { info, terrain, features };
}

/** A route over a hex map, hex by hex: what each step stands on and what lies around it, to tell it truly. */
export async function routeReport(
  ctx: Ctx,
  ref: string,
  opts: { level?: number; route?: Array<[number, number]>; trail?: string; trailLog?: number; packs?: string }
): Promise<RouteReport> {
  const map = await drawMap(ctx, ref, opts);
  const problems = [...map.problems];
  const points = opts.route ?? (opts.trail ? movesOf(logBody(ctx, opts.trail, opts.trailLog).body) : []);
  if (points.length === 0)
    throw new Error('A route needs --route "q,r q,r …" or --trail <session> with [Mv: (q,r)] moves.');
  const hexes = expandRoute(points, map.roads);
  const moveAt = new Map<string, number>();
  points.forEach(([q, r], i) => moveAt.set(`${q},${r}`, moveAt.get(`${q},${r}`) ?? i + 1));
  const places = [
    ...map.parsed.markers.map((m) => ({ q: m.q, r: m.r, text: m.text ?? m.link ?? m.spec ?? "" })),
    ...map.parsed.labels.map((l) => ({ q: l.q, r: l.r, text: l.text ?? l.link ?? "" })),
  ].filter((p) => p.text);
  const steps = hexes.map(([q, r], step): RouteStep => {
    const facts = hexFacts(map.layout, q, r);
    if (!facts) problems.push(`(${q},${r}) is not on the map at level ${map.level}.`);
    const near = places
      .filter((p) => distance([Math.round(p.q), Math.round(p.r)], [q, r]) <= 1)
      .map((p) => {
        const d = distance([Math.round(p.q), Math.round(p.r)], [q, r]);
        return d === 0 ? p.text : `${p.text} (next hex)`;
      });
    const around = AXIAL_DIRS.map(([dq, dr, side]) => {
      const f = hexFacts(map.layout, q + dq, r + dr);
      return {
        side,
        terrain: f?.terrain,
        height: f?.info.height,
        features: f?.features.length ? f.features : undefined,
      };
    });
    return {
      step,
      q,
      r,
      move: moveAt.get(`${q},${r}`),
      terrain: facts?.terrain,
      height: facts?.info.height,
      road: !!facts?.info.road,
      river: !!facts?.info.river,
      features: facts?.features ?? [],
      near,
      around,
    };
  });
  return { note: map.file.path, level: map.level, scale: map.scale, steps, problems };
}

/** A route report as text: a line a hex, then its neighbours. */
export function renderRoute(rep: RouteReport): string {
  const lines = [
    `# Route on ${rep.note}${rep.level ? ` (level ${rep.level})` : ""}${rep.scale ? ` · 1 hex = ${rep.scale}` : ""}`,
    "",
  ];
  for (const s of rep.steps) {
    const what = [
      s.terrain ?? "off the map",
      s.height !== undefined ? `${s.height} m up` : "",
      s.road ? "road" : "",
      s.river ? "river" : "",
      ...s.features,
    ].filter(Boolean);
    lines.push(
      `${String(s.step).padStart(3)}  (${s.q},${s.r})${s.move ? ` · move ${s.move}` : ""} · ${what.join(" · ")}`
    );
    if (s.near.length) lines.push(`       near: ${s.near.join("; ")}`);
    const sides = s.around
      .filter((a) => a.terrain)
      .map(
        (a) =>
          `${a.side} ${a.terrain!.replace(/\[.*$/, "")} ${a.height ?? "?"} m${a.features ? ` (${a.features.join(", ")})` : ""}`
      );
    if (sides.length) lines.push(`       around: ${sides.join(", ")}`);
  }
  if (rep.problems.length) lines.push("", ...rep.problems.map((p) => `- ${p}`));
  return lines.join("\n");
}

export async function renderMapPage(ctx: Ctx, ref: string, opts: RenderOptions = {}): Promise<RenderedMap> {
  const { file, level, layout, roads, fonts, problems: allProblems } = await drawMap(ctx, ref, opts);

  // The trail and its last move; marks and routes as written.
  const marks = [...(opts.marks ?? [])];
  const routes: Array<{ hexes: Array<[number, number]>; colour: string; dash?: boolean }> = [];
  if (opts.route) routes.push({ hexes: expandRoute(opts.route, roads), colour: "#f4d27a" });
  if (opts.trail) {
    const moves = movesOf(logBody(ctx, opts.trail, opts.trailLog).body);
    if (moves.length === 0) allProblems.push(`No [Mv: (q,r)] moves in the log of ${opts.trail}.`);
    else {
      if (moves.length > 1) routes.push({ hexes: expandRoute(moves, roads), colour: "#d9482b", dash: true });
      const [q, r] = moves[moves.length - 1];
      if (!marks.some((m) => m.q === q && m.r === r)) marks.push({ q, r, text: "The party", colour: COLOURS.red });
    }
  }

  // The part shown: the hexes within the radius of a hex, else the whole map.
  let view = layout.bounds;
  if (opts.around) {
    const [cq, cr] = opts.around;
    const radius = opts.radius ?? 6;
    const R = layout.R;
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (let dq = -radius; dq <= radius; dq++)
      for (let dr = Math.max(-radius, -dq - radius); dr <= Math.min(radius, -dq + radius); dr++) {
        const p = centre(layout, cq + dq, cr + dr);
        minX = Math.min(minX, p.x);
        minY = Math.min(minY, p.y);
        maxX = Math.max(maxX, p.x);
        maxY = Math.max(maxY, p.y);
      }
    view = { x: minX - R, y: minY - R, w: maxX - minX + 2 * R, h: maxY - minY + 2 * R };
  }

  // Only what the view shows is drawn: a crop of a large map carries its own tiles, not the whole map's.
  const pad = layout.R * 3;
  const inView = (x: number, y: number, w = 0, h = 0) =>
    x + w >= view.x - pad && x <= view.x + view.w + pad && y + h >= view.y - pad && y <= view.y + view.h + pad;
  const shown: HexLayout = opts.around
    ? {
        ...layout,
        items: layout.items.filter((it) =>
          it.kind === "tile" ? inView(it.x, it.y, it.w, it.h) : inView(it.cx, it.cy)
        ),
        markers: layout.markers.filter((m) => inView(m.box.x, m.box.y, m.box.w, m.box.h)),
      }
    : layout;
  const markup = renderToStaticMarkup(
    <HexMapStatic
      layout={shown}
      view={opts.around ? view : undefined}
      className="rpg-hexmap-static rpg-hexmap-cli"
      overlay={<Overlay layout={layout} marks={marks} routes={routes} />}
    />
  );
  const embedded = embedImages(markup);
  const svg = embedded.svg
    .replace(/^<svg\b/, `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink"`)
    .replace(/(<svg\b[^>]*>)/, `$1<defs>${embedded.defs}</defs>`);
  const css = hexmapCss();
  const faces = fontFaces(fonts, svg + css);
  const title = opts.title ?? file.basename;
  const standalone = svg.replace(/(<svg\b[^>]*>)/, `$1<style>${faces}\n${css}</style>`);

  const legend = marks
    .filter((m) => m.text)
    .map((m) => `<li><i style="background:${esc(m.colour)}"></i>${esc(m.text)} <small>(${m.q},${m.r})</small></li>`)
    .join("");
  const html = `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<meta name="claude:search" content="${esc(`A hex map drawn by the RPG UI plugin from the note ${file.basename}, with its terrain tiles, roads, rivers, labels and places${marks.length ? ", and marked hexes" : ""}.`)}">
<style>
:root{color-scheme:light dark;--bg:light-dark(#f3f1ea,#15171a);--ink:light-dark(#1d1d1d,#ecebe6);--soft:light-dark(#5d5a52,#a9a69c);
--font-interface:system-ui,sans-serif;--font-text:Georgia,serif;--text-normal:var(--ink);--text-muted:var(--soft);--text-faint:var(--soft);
--background-primary:var(--bg);--background-secondary:var(--bg);--background-modifier-border:light-dark(#d8d4c8,#33363b);
--font-ui-small:13px;--font-ui-smaller:12px;--interactive-accent:#2f6fd0}
:root[data-theme=light]{color-scheme:light}:root[data-theme=dark]{color-scheme:dark}
*{box-sizing:border-box;min-width:0}
body{margin:0;background:var(--bg);color:var(--ink);font:16px/1.5 system-ui,sans-serif}
header{max-width:1240px;margin:0 auto;padding:18px 16px 6px}
h1{font:700 clamp(26px,4.5vw,40px)/1.1 Bookmania,Georgia,serif;margin:0 0 4px}
header p{margin:0;color:var(--soft)}
figure{margin:0 auto;max-width:1240px;padding:8px 16px}
figure svg{display:block;width:100%;height:auto;max-height:86vh;border-radius:10px}
ul{list-style:none;display:flex;flex-wrap:wrap;gap:6px 18px;margin:0 auto;max-width:1240px;padding:4px 16px 24px}
li{display:flex;align-items:center;gap:8px}li i{width:14px;height:14px;border-radius:50%;display:inline-block;border:2px solid #fff;box-shadow:0 0 0 1px #0003}
small{color:var(--soft)}
${faces}
${css}
</style></head><body>
<header><h1>${esc(title)}</h1><p>${esc(file.path)}${level ? ` · level ${level}` : ""}${opts.around ? ` · around (${opts.around.join(",")})` : ""}</p></header>
<figure>${svg}</figure>
${legend ? `<ul>${legend}</ul>` : ""}
</body></html>
`;
  return {
    note: file.path,
    level,
    svg: standalone,
    html,
    tiles: embedded.count,
    hexes: layout.hexes.size,
    view,
    problems: allProblems,
  };
}

/** Writes the map as the file's extension says: .html, .svg, or .png (through Playwright's Chromium). */
export async function writeMapRender(
  ctx: Ctx,
  ref: string,
  out: string,
  opts: RenderOptions & { width?: number }
): Promise<RenderedMap & { file: string }> {
  const map = await renderMapPage(ctx, ref, opts);
  const file = resolve(out);
  const ext = extname(file).toLowerCase();
  if (ext === ".html" || ext === ".htm") writeFileSync(file, map.html);
  else if (ext === ".svg") writeFileSync(file, map.svg);
  else if (ext === ".png") {
    let chromium: {
      launch(o?: unknown): Promise<{
        newPage(o?: unknown): Promise<{
          setContent(html: string, o?: unknown): Promise<void>;
          locator(s: string): { screenshot(o: { path: string }): Promise<unknown> };
        }>;
        close(): Promise<void>;
      }>;
    };
    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      chromium = (require("playwright") as { chromium: typeof chromium }).chromium;
    } catch {
      throw new Error("A PNG needs Playwright (npm i playwright) and its Chromium; write .html or .svg instead.");
    }
    const width = opts.width ?? 1600;
    const height = Math.round((width * map.view.h) / map.view.w);
    const browser = await chromium.launch();
    try {
      const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 });
      const sized = map.svg.replace(/^<svg\b/, `<svg width="${width}" height="${height}"`);
      await page.setContent(`<!DOCTYPE html><html><body style="margin:0">${sized}</body></html>`, {
        waitUntil: "load",
      });
      await page.locator("body > svg").screenshot({ path: file });
    } finally {
      await browser.close();
    }
  } else throw new Error(`--render writes .html, .svg or .png (got "${out}").`);
  return { ...map, file };
}
