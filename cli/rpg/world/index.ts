/**
 * `rpg world [audit] <folder-or-note> [--map <note>] [--html <out.html>] [--title "…"] [--json]`
 * Read-only causality-first worldbuilding audit (The Grainbound framework).
 * Never mutates vault notes; `--html` writes a self-contained mobile-friendly
 * feedback page with sibling map visuals.
 */

import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { isHexMapSource, parseHexMap } from "lib/domains/hexmap/parse-hex-map";
import { analyzeWorldAudit } from "lib/domains/world-audit/analyze";
import { renderWorldAuditFeedbackHtml } from "lib/domains/world-audit/render-html";
import { renderWorldAuditMarkdown } from "lib/domains/world-audit/render-md";
import {
  type WorldAuditInputNote,
  type WorldAuditMapSummary,
  type WorldAuditReport,
} from "lib/domains/world-audit/types";
import { boot, type Ctx, findVault } from "../app";
import { mapState } from "../commands/map";
import { parseMark, writeMapRender } from "../commands/map-render";
import { fencesOf } from "../fences";
import { WORLD_HELP } from "../help";
import type { SimIo } from "../sim";

const WORLD_OPTIONS = {
  vault: { type: "string" },
  json: { type: "boolean" },
  map: { type: "string" },
  level: { type: "string" },
  html: { type: "string" },
  out: { type: "string" },
  title: { type: "string" },
  topic: { type: "string" },
  packs: { type: "string" },
  help: { type: "boolean", short: "h" },
} as const;

function companionPrefixesOf(rootPrefix: string): string[] {
  const parentPrefix = rootPrefix.includes("/") ? rootPrefix.split("/").slice(0, -1).join("/") : rootPrefix;
  const prefixes = [`${parentPrefix}/history/`, `${parentPrefix}/people/`];
  const atlasMatch = /^([^/]+)\/atlas\/([^/]+)/.exec(rootPrefix);
  if (atlasMatch) {
    const [, system, setting] = atlasMatch;
    prefixes.push(
      `${system}/atlas/${setting}/history/`,
      `${system}/atlas/${setting}/people/`,
      `${system}/worldbuilding/factions/${setting}/`,
      `${system}/worldbuilding/pantheon/${setting}/`
    );
  }
  return [...new Set(prefixes)];
}

function extractWikiLinkFromMark(text: string): string | undefined {
  const m = /\[\[([^\]]+)\]\]/.exec(text);
  return m ? m[1] : undefined;
}

async function resolveMapForAudit(
  ctx: Ctx,
  rootPrefix: string,
  explicitMap?: string,
  explicitLevel?: number
): Promise<WorldAuditMapSummary | undefined> {
  let mapRef = explicitMap;
  if (!mapRef) {
    const candidates = ctx.vault
      .getFiles()
      .filter(
        (f) =>
          f.extension === "md" &&
          !f.path.startsWith(".") &&
          !f.path.includes("/.") &&
          (f.path === `${rootPrefix}.md` || f.path.startsWith(`${rootPrefix}/`)) &&
          fencesOf(ctx.vault.readSync(f), "map").length > 0
      )
      .sort((a, b) => a.path.split("/").length - b.path.split("/").length || a.path.length - b.path.length);
    if (candidates[0]) mapRef = candidates[0].path;
  }
  if (!mapRef) return undefined;

  let level = explicitLevel;
  if (level === undefined) {
    const file = ctx.note(mapRef);
    const hexBody = fencesOf(ctx.vault.readSync(file), "map").find(isHexMapSource);
    if (hexBody) level = parseHexMap(hexBody).view?.level;
  }

  const state = await mapState(ctx, mapRef, { level });
  if (state.kind !== "hex" || !state.hexes) return undefined;
  const scaleNum = Number.parseFloat(state.scale ?? "30");
  return {
    note: state.note,
    title: state.title,
    level: state.level,
    scaleMiles: Number.isFinite(scaleNum) && scaleNum > 0 ? scaleNum : 30,
    hexes: state.hexes.map((h) => ({
      q: h.q,
      r: h.r,
      terrain: h.terrain,
      height: h.height,
      paths: h.paths,
      regions: h.regions,
    })),
    marks: (state.marks ?? []).map((m) => ({
      at: [m.at[0], m.at[1]] as [number, number],
      text: m.text,
      link: extractWikiLinkFromMark(m.text),
    })),
  };
}

async function renderVisualsBesideHtml(
  ctx: Ctx,
  report: WorldAuditReport,
  htmlPath: string,
  packs?: string
): Promise<Set<string>> {
  const outDir = dirname(resolve(htmlPath));
  mkdirSync(outDir, { recursive: true });
  const rendered = new Set<string>();
  const seenKeys = new Set<string>();

  for (const finding of report.findings) {
    const vis = finding.visual;
    if (!vis) continue;
    if (seenKeys.has(vis.key)) {
      if (rendered.has(vis.filename)) continue;
    }
    seenKeys.add(vis.key);
    const pngDest = join(outDir, vis.filename);
    const marks = (vis.marks ?? []).map(parseMark);
    try {
      await writeMapRender(ctx, vis.mapNote, pngDest, {
        level: vis.level,
        around: vis.around,
        radius: vis.radius,
        marks,
        title: vis.caption,
        packs,
        width: 1100,
      });
      rendered.add(vis.filename);
    } catch {
      // Fallback: write SVG, rasterize to lightweight WebP on macOS if qlmanage+cwebp exist, else keep SVG
      const svgFilename = vis.filename.replace(/\.(?:png|webp)$/i, ".svg");
      const svgDest = join(outDir, svgFilename);
      try {
        await writeMapRender(ctx, vis.mapNote, svgDest, {
          level: vis.level,
          around: vis.around,
          radius: vis.radius,
          marks,
          title: vis.caption,
          packs,
        });
        const webpFilename = vis.filename.replace(/\.(?:png|svg)$/i, ".webp");
        const webpDest = join(outDir, webpFilename);
        const qlDir = join(tmpdir(), `rpg-wa-ql-${process.pid}`);
        mkdirSync(qlDir, { recursive: true });
        try {
          execFileSync("qlmanage", ["-t", "-s", "1200", "-o", qlDir, svgDest], { stdio: "ignore" });
          const qlPng = join(qlDir, `${svgFilename}.png`);
          if (existsSync(qlPng)) {
            execFileSync("cwebp", ["-q", "84", qlPng, "-o", webpDest], { stdio: "ignore" });
            if (existsSync(webpDest)) {
              rmSync(svgDest, { force: true });
              vis.filename = webpFilename;
              rendered.add(webpFilename);
              continue;
            }
          }
        } catch {
          // Keep standalone SVG if QuickLook/cwebp is unavailable
        } finally {
          rmSync(qlDir, { recursive: true, force: true });
        }
        vis.filename = svgFilename;
        rendered.add(svgFilename);
      } catch {
        // Skip optional visual cleanly if hex packs are absent
      }
    }
  }
  return rendered;
}

export async function worldEntry(tokens: string[], io: SimIo, ctxOverride?: Ctx): Promise<number> {
  if (tokens.includes("-h") || tokens.includes("--help")) {
    io.out(WORLD_HELP);
    return 0;
  }

  let parsed;
  try {
    parsed = parseArgs({
      args: tokens,
      allowPositionals: true,
      strict: true,
      options: WORLD_OPTIONS,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    io.err(`rpg world: ${msg}\n\n${WORLD_HELP}`);
    return 1;
  }

  const values = parsed.values as {
    vault?: string;
    json?: boolean;
    map?: string;
    level?: string;
    html?: string;
    out?: string;
    title?: string;
    topic?: string;
    packs?: string;
  };
  const parsedLevel = values.level !== undefined ? Number.parseInt(values.level, 10) : undefined;
  if (values.level !== undefined && (!Number.isFinite(parsedLevel) || (parsedLevel ?? 0) < 0)) {
    io.err(`rpg world: --level must be a non-negative integer (got "${values.level}").`);
    return 1;
  }
  const pos = [...parsed.positionals];
  if (pos[0] === "help") {
    io.out(WORLD_HELP);
    return 0;
  }
  const sub = pos[0] === "audit" ? (pos.shift(), "audit") : "audit";
  if (sub !== "audit") {
    io.err(`rpg world: Unknown subcommand "${sub}".\n\n${WORLD_HELP}`);
    return 1;
  }

  const ctx = ctxOverride ?? boot(findVault(values.vault));
  let rootPrefix = pos.join(" ").trim().replace(/^\.\//, "").replace(/\/+$/, "");
  if (!rootPrefix) {
    const firstAtlas = ctx.vault.getFiles().find((f) => f.extension === "md" && /(?:^|\/)atlas\//.test(f.path));
    if (!firstAtlas) {
      io.err(`rpg world audit: Give an atlas folder or note path.\n\n${WORLD_HELP}`);
      return 1;
    }
    const parts = firstAtlas.path.split("/");
    const idx = parts.indexOf("atlas");
    rootPrefix = parts.slice(0, idx + 2).join("/");
  }
  if (rootPrefix.endsWith(".md")) {
    rootPrefix = rootPrefix.slice(0, -3);
  }

  const companionPrefixes = companionPrefixesOf(rootPrefix);
  const matchedFiles = ctx.vault
    .getFiles()
    .filter(
      (f) =>
        f.extension === "md" &&
        !f.path.startsWith(".") &&
        !f.path.includes("/.") &&
        (f.path === `${rootPrefix}.md` ||
          f.path.startsWith(`${rootPrefix}/`) ||
          companionPrefixes.some((p) => f.path.startsWith(p)))
    );

  if (matchedFiles.length === 0) {
    io.err(`rpg world audit: No markdown notes found under "${rootPrefix}".`);
    return 1;
  }

  const inputNotes: WorldAuditInputNote[] = matchedFiles.map((f) => ({
    path: f.path,
    name: f.basename,
    content: ctx.vault.readSync(f),
  }));

  const mapSummary = await resolveMapForAudit(ctx, rootPrefix, values.map, parsedLevel);
  const report = analyzeWorldAudit(rootPrefix, inputNotes, mapSummary);

  const htmlDest = values.html ?? values.out;
  if (htmlDest) {
    const renderedImages = await renderVisualsBesideHtml(ctx, report, htmlDest, values.packs);
    const html = renderWorldAuditFeedbackHtml(report, {
      title: values.title,
      topicId: values.topic,
      renderedImages,
    });
    const absHtml = resolve(htmlDest);
    mkdirSync(dirname(absHtml), { recursive: true });
    writeFileSync(absHtml, html, "utf8");
  }

  if (values.json) {
    io.out(JSON.stringify(report, null, 2));
  } else {
    const md = renderWorldAuditMarkdown(report);
    io.out(htmlDest ? `${md}\n\n---\nWrote HTML review form to \`${resolve(htmlDest)}\`.` : md);
  }
  return 0;
}
