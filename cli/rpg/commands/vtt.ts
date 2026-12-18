/**
 * `rpg vtt mount|unmount|split <file-or-folder>` — manage lightweight split
 * Universal VTT metadata (`*.vtt.json`) and on-demand `.dd2vtt` bundles.
 */

import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, extname, isAbsolute, join, relative, resolve } from "node:path";
import { applyVttToMap, type SquareMap } from "lib/domains/battlemap/square-map";
import {
  assembleVttBundle,
  detectImageExtension,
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
import { parseVttMapData } from "lib/domains/battlemap/vtt-data";
import type { Ctx } from "../app";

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
        reason: `No sibling ${basename(siblingMeta)}; run \`rpg vtt split\` first or pass --force.`,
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
