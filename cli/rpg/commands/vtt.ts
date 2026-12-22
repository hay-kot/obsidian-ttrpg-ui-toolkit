/**
 * `rpg vtt mount|unmount|split <file-or-folder>` — manage lightweight split
 * Universal VTT metadata (`*.vtt.json`) and on-demand `.dd2vtt` bundles.
 */

import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, extname, isAbsolute, join, relative, resolve } from "node:path";
import { applyVttToMap, parseSquare, parseSquareMap, type SquareMap } from "lib/domains/battlemap/square-map";
import {
  assembleVttBundle,
  bytesToBase64,
  detectImageExtension,
  imageMimeType,
  isVttBundlePath,
  isVttMetaPath,
  resolveVttImageCandidates,
  splitVttBundle,
  VTT_IMAGE_EXTENSIONS,
  type VttSplitDocument,
  vttMountedPath,
  vttSplitPath,
  vttStem,
} from "lib/domains/battlemap/vtt-bundle";
import { buildVttArtifactHtml, type VttArtifactLevel, type VttArtifactToken } from "lib/domains/battlemap/vtt-artifact";
import { parseVttMapData } from "lib/domains/battlemap/vtt-data";
import { isHexMapSource } from "lib/domains/hexmap/parse-hex-map";
import type { Ctx } from "../app";
import { fencesOf } from "../fences";

export interface VttMountEntry {
  metadata: string;
  image: string;
  output: string;
  format: string;
  outputBytes: number;
}

export interface VttUnmountEntry {
  path: string;
  removed: boolean;
  skipped: boolean;
  freedBytes?: number;
  reason?: string;
}

export interface VttSplitEntry {
  source: string;
  metadata: string;
  imageFile: string | null;
  extractedImage: string | null;
  metadataBytes: number;
  removedSource: boolean;
}

function resolveTarget(vaultRoot: string, target: string): string {
  if (isAbsolute(target)) return target;
  const inVault = resolve(vaultRoot, target);
  if (existsSync(inVault)) return inVault;
  const fromCwd = resolve(target);
  if (existsSync(fromCwd)) return fromCwd;
  throw new Error(`Path not found: ${target}`);
}

function collectFiles(targetPath: string, predicate: (name: string) => boolean, recursive: boolean): string[] {
  const st = statSync(targetPath);
  if (st.isFile()) return [targetPath];
  if (!st.isDirectory()) return [];

  const found: string[] = [];
  const walk = (dir: string) => {
    const entries = readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      if (entry.name.startsWith(".")) continue;
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        if (recursive) walk(full);
      } else if (entry.isFile() && predicate(entry.name)) {
        found.push(full);
      }
    }
  };
  walk(targetPath);
  return found;
}

function which(binary: string): string | null {
  try {
    const out = execFileSync("which", [binary], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
    return out || null;
  } catch {
    return null;
  }
}

function transcodeToPng(imagePath: string): Uint8Array {
  const raw = new Uint8Array(readFileSync(imagePath));
  if (detectImageExtension(raw) === ".png") return raw;

  const tmpOut = join(tmpdir(), `rpg-vtt-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}.png`);
  try {
    const dwebp = which("dwebp");
    const sips = which("sips");
    if (extname(imagePath).toLowerCase() === ".webp" && dwebp) {
      execFileSync(dwebp, ["-quiet", imagePath, "-o", tmpOut], { stdio: "ignore" });
    } else if (sips) {
      execFileSync(sips, ["-s", "format", "png", imagePath, "--out", tmpOut], { stdio: "ignore" });
    } else {
      throw new Error(
        `Cannot transcode ${basename(imagePath)} to PNG: install \`dwebp\` (libwebp) or run without \`--png\`.`
      );
    }
    return new Uint8Array(readFileSync(tmpOut));
  } finally {
    if (existsSync(tmpOut)) unlinkSync(tmpOut);
  }
}

function displayPath(vaultRoot: string, absPath: string): string {
  const rel = relative(vaultRoot, absPath);
  return rel && !rel.startsWith("..") && !isAbsolute(rel) ? rel : absPath;
}

export function mountVttCommand(
  vaultRoot: string,
  target: string,
  opts: { out?: string; png?: boolean; recursive?: boolean } = {}
): VttMountEntry[] {
  const absTarget = resolveTarget(vaultRoot, target);
  const files = collectFiles(absTarget, isVttMetaPath, Boolean(opts.recursive));
  if (opts.out && files.length > 1) {
    throw new Error("--out can only be used when mounting a single .vtt.json file.");
  }

  const results: VttMountEntry[] = [];
  for (const metaPath of files) {
    if (!isVttMetaPath(metaPath)) {
      throw new Error(`Expected a .vtt.json file: ${metaPath}`);
    }
    const parsed = JSON.parse(readFileSync(metaPath, "utf8")) as VttSplitDocument;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new Error(`Invalid .vtt.json object: ${metaPath}`);
    }
    const relFromRoot = relative(vaultRoot, metaPath);
    const inVault = !relFromRoot.startsWith("..") && !isAbsolute(relFromRoot);
    const baseDir = inVault ? vaultRoot : dirname(metaPath);
    const lookupPath = inVault ? relFromRoot : basename(metaPath);
    const candidates = resolveVttImageCandidates(lookupPath, parsed);
    const imagePath = candidates.map((c) => resolve(baseDir, c)).find((p) => existsSync(p));
    if (!imagePath) {
      throw new Error(
        `No map image found for ${basename(metaPath)} (looked for ${candidates.map((c) => basename(c)).join(", ")})`
      );
    }

    const bytes = opts.png ? transcodeToPng(imagePath) : new Uint8Array(readFileSync(imagePath));
    const bundle = assembleVttBundle(parsed, bytes);
    const destPath = opts.out ? resolve(opts.out) : vttMountedPath(metaPath);
    mkdirSync(dirname(destPath), { recursive: true });
    const serialized = JSON.stringify(bundle);
    writeFileSync(destPath, serialized, "utf8");

    results.push({
      metadata: displayPath(vaultRoot, metaPath),
      image: displayPath(vaultRoot, imagePath),
      output: displayPath(vaultRoot, destPath),
      format: detectImageExtension(bytes).slice(1),
      outputBytes: Buffer.byteLength(serialized, "utf8"),
    });
  }
  return results;
}

export function unmountVttCommand(
  vaultRoot: string,
  target: string,
  opts: { force?: boolean; recursive?: boolean } = {}
): VttUnmountEntry[] {
  const absTarget = resolveTarget(vaultRoot, target);
  const files = collectFiles(absTarget, isVttBundlePath, Boolean(opts.recursive));
  const results: VttUnmountEntry[] = [];

  for (const bundlePath of files) {
    if (!isVttBundlePath(bundlePath)) {
      throw new Error(`Expected a .dd2vtt file: ${bundlePath}`);
    }
    const siblingMeta = vttSplitPath(bundlePath);
    if (!existsSync(siblingMeta) && !opts.force) {
      results.push({
        path: displayPath(vaultRoot, bundlePath),
        removed: false,
        skipped: true,
        reason: `No sibling ${basename(siblingMeta)}; run \`rpg map vtt split\` first or pass --force.`,
      });
      continue;
    }
    const freedBytes = statSync(bundlePath).size;
    unlinkSync(bundlePath);
    results.push({
      path: displayPath(vaultRoot, bundlePath),
      removed: true,
      skipped: false,
      freedBytes,
    });
  }
  return results;
}

export function splitVttCommand(
  vaultRoot: string,
  target: string,
  opts: { image?: string; noExtractImage?: boolean; remove?: boolean; recursive?: boolean } = {}
): VttSplitEntry[] {
  const absTarget = resolveTarget(vaultRoot, target);
  const files = collectFiles(absTarget, isVttBundlePath, Boolean(opts.recursive));
  if (opts.image && files.length > 1) {
    throw new Error("--image can only be used when splitting a single .dd2vtt file.");
  }

  const results: VttSplitEntry[] = [];
  for (const bundlePath of files) {
    if (!isVttBundlePath(bundlePath)) {
      throw new Error(`Expected a .dd2vtt file: ${bundlePath}`);
    }
    const parsed = JSON.parse(readFileSync(bundlePath, "utf8")) as Record<string, unknown>;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new Error(`Invalid .dd2vtt JSON object: ${bundlePath}`);
    }

    const dir = dirname(bundlePath);
    const stem = vttStem(basename(bundlePath));
    let chosenImage: string | undefined = opts.image;
    if (!chosenImage) {
      for (const ext of VTT_IMAGE_EXTENSIONS) {
        const cand = join(dir, `${stem}${ext}`);
        if (existsSync(cand)) {
          chosenImage = basename(cand);
          break;
        }
      }
    }

    const { metadata, imageBytes, detectedExt } = splitVttBundle(parsed, chosenImage);
    let extractedImage: string | null = null;
    if (!chosenImage && imageBytes && detectedExt) {
      const imgFileName = `${stem}${detectedExt}`;
      const imgDest = join(dir, imgFileName);
      if (!opts.noExtractImage) {
        writeFileSync(imgDest, imageBytes);
        extractedImage = displayPath(vaultRoot, imgDest);
      }
      metadata.imageFile = imgFileName;
      chosenImage = imgFileName;
    }

    const metaPath = vttSplitPath(bundlePath);
    const serialized = JSON.stringify(metadata);
    writeFileSync(metaPath, serialized, "utf8");

    let removedSource = false;
    if (opts.remove && existsSync(bundlePath)) {
      unlinkSync(bundlePath);
      removedSource = true;
    }

    results.push({
      source: displayPath(vaultRoot, bundlePath),
      metadata: displayPath(vaultRoot, metaPath),
      imageFile: chosenImage ?? null,
      extractedImage,
      metadataBytes: Buffer.byteLength(serialized, "utf8"),
      removedSource,
    });
  }
  return results;
}

export function renderVttMount(entries: VttMountEntry[], target: string): string {
  if (entries.length === 0) return `No .vtt.json files found in ${target}.`;
  return entries
    .map(
      (e) =>
        `Mounted ${e.output} (${(e.outputBytes / 1e6).toFixed(2)} MB, ${e.format}) <- ${basename(e.metadata)} + ${basename(e.image)}`
    )
    .join("\n");
}

export function renderVttUnmount(entries: VttUnmountEntry[], target: string): string {
  if (entries.length === 0) return `No .dd2vtt files found in ${target}.`;
  return entries
    .map((e) =>
      e.removed
        ? `Unmounted ${e.path} (freed ${((e.freedBytes ?? 0) / 1e6).toFixed(2)} MB)`
        : `Skipped ${e.path}: ${e.reason}`
    )
    .join("\n");
}

export function renderVttSplit(entries: VttSplitEntry[], target: string): string {
  if (entries.length === 0) return `No .dd2vtt files found in ${target}.`;
  return entries
    .map((e) => {
      const extra = e.removedSource ? " (removed .dd2vtt)" : "";
      return `Split ${e.source} -> ${e.metadata} (${(e.metadataBytes / 1e3).toFixed(1)} KB) + ${e.imageFile ?? "(no image)"}${extra}`;
    })
    .join("\n");
}

function cleanWikiLink(raw: string): string {
  return raw
    .replace(/^!?\[\[/, "")
    .replace(/\]\]$/, "")
    .split("|")[0]
    .trim();
}

/**
 * Resolve and attach Universal VTT metadata (`vtt:` link or sibling
 * `<image-stem>.vtt.json`) to a parsed `SquareMap` on disk for the headless CLI.
 */
export function loadNodeMapVtt(ctx: Ctx, map: SquareMap, notePath: string): SquareMap {
  let absPath: string | null = null;
  if (map.vttLink) {
    const link = cleanWikiLink(map.vttLink);
    const linked = ctx.vault.resolveLink(link, notePath);
    if (linked) {
      absPath = resolve(ctx.root, linked.path);
    } else {
      const direct = resolve(ctx.root, link);
      if (existsSync(direct)) absPath = direct;
    }
  } else if (map.image) {
    const imgLink = cleanWikiLink(map.image.link);
    const imgFile = ctx.vault.resolveLink(imgLink, notePath);
    const imgAbs = imgFile ? resolve(ctx.root, imgFile.path) : resolve(ctx.root, imgLink);
    if (existsSync(imgAbs)) {
      const ext = extname(imgAbs);
      const sibling = `${ext ? imgAbs.slice(0, -ext.length) : imgAbs}.vtt.json`;
      if (existsSync(sibling)) absPath = sibling;
    }
  }
  if (!absPath || !existsSync(absPath)) return map;
  try {
    const vtt = parseVttMapData(JSON.parse(readFileSync(absPath, "utf8")) as unknown);
    return vtt ? applyVttToMap(map, vtt) : map;
  } catch {
    return map;
  }
}

export interface VttArtifactResult {
  output: string;
  title: string;
  levels: number;
  bytes: number;
}

const SIZE_SQUARES: Record<string, number> = { T: 1, S: 1, M: 1, L: 2, H: 3, G: 4 };

/**
 * Parse `"Talon@E4"`, `"foe:Goblin@H8"` or `"Kowyn@U22:L"` into a starting artifact token. A size after the
 * square (T, S, M, L, H, G, or squares a side 1-4) makes a token fill that many squares from its top-left one.
 */
export function parseArtifactToken(spec: string): VttArtifactToken {
  const m = spec.trim().match(/^(?:(pc|foe):)?([^@]+)@([A-Za-z]{1,2}\d{1,3})(?::([TSMLHG1-4]))?$/i);
  if (!m) throw new Error(`A token is "[pc:|foe:]Name@C4[:L]" (got "${spec}").`);
  const sq = parseSquare(m[3]);
  if (!sq) throw new Error(`Invalid square "${m[3]}" in token "${spec}".`);
  const side = m[1]?.toLowerCase() === "foe" ? "foe" : "pc";
  const token: VttArtifactToken = { name: m[2].trim(), col: sq.col, row: sq.row, side };
  if (m[4]) {
    const size = /\d/.test(m[4]) ? Number(m[4]) : SIZE_SQUARES[m[4].toUpperCase()];
    if (size > 1) token.size = size;
  }
  return token;
}

function prettyLevelName(stem: string): string {
  return stem
    .replace(/[-_]+/g, " ")
    .replace(/\b\w/g, (c) => c.toUpperCase())
    .trim();
}

function dataUrlFromFile(filePath: string): string {
  const bytes = new Uint8Array(readFileSync(filePath));
  const ext = detectImageExtension(bytes);
  return `data:${imageMimeType(ext)};base64,${bytesToBase64(bytes)}`;
}

/** The levels of a `.vtt.json`, `.dd2vtt` or folder of them, images embedded, the tokens on the first. */
export function vttArtifactLevels(
  vaultRoot: string,
  target: string,
  tokens: VttArtifactToken[] = [],
  recursive = false
): { levels: VttArtifactLevel[]; absTarget: string; isDir: boolean } {
  const absTarget = resolveTarget(vaultRoot, target);
  const st = statSync(absTarget);
  const metaFiles = st.isFile()
    ? [absTarget]
    : collectFiles(absTarget, (name) => isVttMetaPath(name) || isVttBundlePath(name), recursive);

  // Prefer .vtt.json over sibling .dd2vtt when both sit in the same folder
  const byStem = new Map<string, string>();
  for (const f of metaFiles) {
    const key = join(dirname(f), vttStem(basename(f)));
    if (!byStem.has(key) || isVttMetaPath(f)) byStem.set(key, f);
  }
  const chosen = [...byStem.values()].sort((a, b) => a.localeCompare(b));
  if (chosen.length === 0) {
    throw new Error(`No .vtt.json or .dd2vtt files found in ${target}.`);
  }

  const levels: VttArtifactLevel[] = [];

  for (const filePath of chosen) {
    const raw = JSON.parse(readFileSync(filePath, "utf8")) as Record<string, unknown>;
    const vtt = parseVttMapData(raw);
    if (!vtt) throw new Error(`Invalid VTT resolution metadata in ${basename(filePath)}.`);

    let imageDataUrl = "";
    if (isVttBundlePath(filePath) && typeof raw.image === "string" && raw.image.length > 0) {
      const split = splitVttBundle(raw);
      if (split.imageBytes && split.detectedExt) {
        imageDataUrl = `data:${imageMimeType(split.detectedExt)};base64,${bytesToBase64(split.imageBytes)}`;
      }
    } else {
      const candidates = resolveVttImageCandidates(basename(filePath), raw as VttSplitDocument);
      const imgPath = candidates.map((c) => resolve(dirname(filePath), c)).find((p) => existsSync(p));
      if (imgPath) imageDataUrl = dataUrlFromFile(imgPath);
    }

    const stem = vttStem(basename(filePath));
    levels.push({
      id: stem,
      name: prettyLevelName(stem),
      cols: vtt.cols,
      rows: vtt.rows,
      scale: 5,
      imageDataUrl,
      vtt,
      tokens: levels.length === 0 ? tokens : [],
    });
  }
  return { levels, absTarget, isDir: st.isDirectory() };
}

/** Build a standalone interactive HTML battle-map artifact from a `.vtt.json`, `.dd2vtt`, or folder. */
export function buildVttArtifactCommand(
  vaultRoot: string,
  target: string,
  opts: {
    out?: string;
    title?: string;
    tokens?: string[];
    view?: "player" | "gm";
    vision?: number;
    recursive?: boolean;
  } = {}
): VttArtifactResult {
  const { levels, absTarget, isDir } = vttArtifactLevels(
    vaultRoot,
    target,
    (opts.tokens ?? []).map(parseArtifactToken),
    Boolean(opts.recursive)
  );

  const defaultStem = isDir ? basename(absTarget) : vttStem(basename(absTarget));
  const title = opts.title ?? prettyLevelName(defaultStem);
  const outPath = opts.out ? resolve(opts.out) : resolve(dirname(absTarget), `${defaultStem}-vtt.html`);
  mkdirSync(dirname(outPath), { recursive: true });

  const html = buildVttArtifactHtml({
    title,
    levels,
    initialView: opts.view ?? "player",
    initialVisionFeet: opts.vision ?? 60,
  });
  writeFileSync(outPath, html, "utf8");
  return {
    output: displayPath(vaultRoot, outPath),
    title,
    levels: levels.length,
    bytes: Buffer.byteLength(html, "utf8"),
  };
}

/**
 * Render a square battle-map note (`rpg map`) as a standalone interactive HTML
 * artifact, embedding its image, starting tokens, and explicit/sibling VTT data.
 * Returns `null` if the note's map is a hex map (so the caller falls back to hex render).
 */
export function buildBattleMapArtifactFromNote(
  ctx: Ctx,
  ref: string,
  outPath: string,
  opts: { title?: string; view?: "player" | "gm"; vision?: number } = {}
): VttArtifactResult | null {
  const file = ctx.note(ref);
  const bodies = fencesOf(ctx.vault.readSync(file), "map");
  if (bodies.length === 0) return null;
  const body = bodies.find((b) => !isHexMapSource(b));
  if (!body || bodies.some(isHexMapSource)) return null;

  const map = loadNodeMapVtt(ctx, parseSquareMap(body), file.path);
  let imageDataUrl = "";
  if (map.image) {
    const imgLink = cleanWikiLink(map.image.link);
    const imgFile = ctx.vault.resolveLink(imgLink, file.path);
    const imgAbs = imgFile ? resolve(ctx.root, imgFile.path) : resolve(ctx.root, imgLink);
    if (existsSync(imgAbs)) imageDataUrl = dataUrlFromFile(imgAbs);
  }

  const tokens: VttArtifactToken[] = Object.entries(map.tokens).map(([name, sq]) => ({
    name: name.replace(/\[\[([^\]|#]+)(?:#[^\]|]*)?(?:\|([^\]]+))?\]\]/g, (_m, t: string, a?: string) => a ?? t).trim(),
    col: sq.col,
    row: sq.row,
    side: name.includes("[[") ? "foe" : "pc",
  }));

  const cols = map.cols || map.vtt?.cols || 20;
  const rows = map.rows || map.vtt?.rows || 20;
  const title = opts.title ?? map.title ?? file.basename;
  const dest = resolve(outPath);
  mkdirSync(dirname(dest), { recursive: true });
  const html = buildVttArtifactHtml({
    title,
    levels: [
      {
        id: file.basename,
        name: title,
        cols,
        rows,
        scale: map.scale || 5,
        imageDataUrl,
        vtt: map.vtt ?? null,
        tokens,
      },
    ],
    initialView: opts.view ?? "player",
    initialVisionFeet: opts.vision ?? 60,
  });
  writeFileSync(dest, html, "utf8");
  return {
    output: displayPath(ctx.root, dest),
    title,
    levels: 1,
    bytes: Buffer.byteLength(html, "utf8"),
  };
}
