#!/usr/bin/env node
/**
 * D&D Beyond book extractor: crawls a D&D Beyond source book with Playwright
 * (using a persistent signed-in Chrome profile or an existing browser over CDP),
 * caches raw HTML and full-resolution artwork locally, and writes the book into
 * a vault with the same emitter, entity recogniser and review checklist as
 * `scripts/pdf-import.mjs`.
 *
 *   node scripts/ddb-import.mjs help
 */
import crypto from "node:crypto";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import readline from "node:readline";
import { fileURLToPath, pathToFileURL } from "node:url";
import esbuild from "esbuild";

const HELP = `D&D Beyond import: extract a D&D Beyond book into a vault as a compendium book.

COMMANDS
  login [book-url-or-slug] [--browser auto|dia|chrome|chromium] [--profile <dir>]
      Opens Dia or Chrome with a persistent profile (pre-seeded with Dia's SSO cookies
      when Dia is installed) so you can sign in to D&D Beyond once. Automatically
      detects once your D&D Beyond session token becomes active, or press Enter to save.

  status [--browser auto|dia|chrome|chromium] [--profile <dir>] [--json]
      Checks whether the current browser profile (or Dia's synced cookies) has an
      active D&D Beyond session token.

  toc <book-url-or-slug> [--json] [--browser ...] [--cdp <url>] [--cache <dir>] [--refresh]
      Lists the book's chapters, slugs, URLs, and subheadings from its contents page.

  import <book-url-or-slug> <out folder> [options]   (default when given <book> <out>)
      Crawls the book (or reads from cache), downloads full-res artwork as WebP, and
      writes compendium notes, entity notes, an "Import review" note, and a JSON report.
      Options:
        --title "Name"          override book title (defaults to D&D Beyond's book title)
        --chapters a,b,...      import only these chapters (numbers like 1,2 or slugs like key,sage)
        --include-credits       keep unnumbered Credits / Front Matter chapters
        --system <folder>       vault mode: file book into <folder>/compendium and entities
                                into <folder>/worldbuilding; existing notes are never overwritten
        --shelf <name>          with --system: compendium shelf (rules, tables, builders, settings)
        --game "Line" --publisher "Name" --marker ᴰ --source '...'
        --banners <folder> --pictures <folder> --portraits <folder> --views spell
        --links vault|all|none  tooltip/chapter [[wikilinks]] mode (default: vault with --system, else all)
        --max-lines 300 --catalog-min 8
        --no-images --no-entities
        --browser <name>        auto (default: Dia on macOS if present, else Chrome), dia, chrome, chromium
        --cdp <http://...>      attach to an already-open Chrome/Dia (--remote-debugging-port=9222)
        --profile <dir>         Playwright persistent profile (default ~/.cache/rpg-ddb/profile)
        --headed                show the browser window during crawling
        --cache <dir>           local HTML + image cache root (default ~/.cache/rpg-ddb)
        --offline               use only cached HTML/images; never open a browser or network
        --refresh               re-fetch HTML even when cached
        --delay 600             base delay in ms between live chapter page loads
        --dry-run               parse and check everything, write nothing but the report
        --report <file.json>    where the report goes (default <out>/.ddb-import/<book>.json)
        --json                  stream one JSON event per line on stdout
        --fail-on fix|check     exit 3 when the review has items of that severity (or worse)

  review <report.json> [--severity fix|check|note] [--kind <kind>] [--limit 50] [--json]
      Inspect items from an import report, worst first.

  help
      This text.

EXAMPLES
  # 1. Sign in once in a persistent Chrome profile:
  node scripts/ddb-import.mjs login https://www.dndbeyond.com/sources/dnd/tbomt

  # 2. Inspect chapters of The Book of Many Things:
  node scripts/ddb-import.mjs toc tbomt

  # 3. Import into testing-vault (re-runs use ~/.cache/rpg-ddb offline):
  node scripts/ddb-import.mjs import tbomt ../testing-vault \\
    --system tales-of-the-valiant --shelf rules \\
    --game "D&D 5e" --publisher "Wizards of the Coast" --marker ᴰ \\
    --banners "banners/D&D 5e" --pictures "pictures/Compendium/D&D 5e/The Book of Many Things"
`;

const here = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const argv = process.argv.slice(2);
const COMMANDS = new Set(["login", "status", "toc", "import", "review", "help"]);
const command = COMMANDS.has(argv[0]) ? argv.shift() : argv.length ? "import" : "help";
const args = argv;

const flag = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  if (i < 0) return fallback;
  const value = args[i + 1];
  args.splice(i, 2);
  return value;
};
const has = (name) => {
  const i = args.indexOf(`--${name}`);
  if (i < 0) return false;
  args.splice(i, 1);
  return true;
};
const usage = (message) => {
  console.error(`${message}\n\nnode scripts/ddb-import.mjs help   for commands and options.`);
  process.exit(2);
};

if (command === "help" || has("help") || has("h")) {
  process.stdout.write(HELP);
  process.exit(0);
}

const json = has("json");
const emit = (type, data = {}) => {
  if (json) process.stdout.write(JSON.stringify({ type, ...data }) + "\n");
};

// ── Review subcommand (no bundle needed) ──────────────────────────────────

if (command === "review") {
  const [file] = args.filter((a) => !a.startsWith("--"));
  const severity = flag("severity");
  const kind = flag("kind");
  const limit = Number(flag("limit", 50));
  if (!file || !fs.existsSync(file)) usage(`review: no report at ${file ?? "(none given)"}`);
  const report = JSON.parse(fs.readFileSync(file, "utf8"));
  const order = { fix: 0, check: 1, note: 2 };
  const items = report.result.review.items.filter(
    (i) => (!severity || order[i.severity] <= order[severity]) && (!kind || i.kind === kind)
  );
  if (json) {
    for (const item of items.slice(0, limit)) emit("item", item);
    emit("summary", {
      shown: Math.min(limit, items.length),
      matching: items.length,
      counts: report.result.review.counts,
    });
  } else {
    const c = report.result.review.counts;
    console.log(
      `${report.title}: ${c.fix} to fix, ${c.check} to check, ${c.note} for the record (${report.result.review.note}).`
    );
    for (const i of items.slice(0, limit)) {
      console.log(
        `[${i.severity}] ${i.kind}${i.page ? ` ch.${i.page}` : ""}${i.note ? ` ${i.note}` : ""}${i.table ? ` #${i.table}` : ""}\n    ${i.message}`
      );
    }
    if (items.length > limit) console.log(`…${items.length - limit} more (--limit).`);
  }
  process.exit(0);
}

// ── Parse CLI flags ───────────────────────────────────────────────────────

const defaultCacheRoot = path.join(os.homedir(), ".cache", "rpg-ddb");
const titleFlag = flag("title");
const chaptersFlag = flag("chapters");
const includeCredits = has("include-credits");
const maxLines = Number(flag("max-lines", 300));
const catalogMin = Number(flag("catalog-min", 8));
const noImages = has("no-images");
const noEntities = has("no-entities");
const system = flag("system");
const shelf = flag("shelf");
const marker = flag("marker");
const source = flag("source");
const bannerFolder = flag("banners");
const pictureFolder = flag("pictures");
const views = flag("views");
const game = flag("game");
const publisher = flag("publisher");
const portraits = flag("portraits");
const linksMode = flag("links");
const browserFlag = flag("browser", "auto");
const cdpUrl = flag("cdp");
const customProfileFlag = flag("profile");
const cacheRoot = path.resolve(flag("cache", defaultCacheRoot));
const profileDir = path.resolve(customProfileFlag ?? path.join(cacheRoot, "profile"));
const diaBridgeDir = path.join(cacheRoot, "dia-profile");
const headed = has("headed");
const offline = has("offline");
const refresh = has("refresh");
const delayMs = Number(flag("delay", 600));
const dryRun = has("dry-run");
const reportFlag = flag("report");
const failOn = flag("fail-on");

if (failOn && !["fix", "check"].includes(failOn)) usage("--fail-on takes fix or check");
if (linksMode && !["vault", "all", "none"].includes(linksMode)) usage("--links takes vault, all, or none");
if (!["auto", "dia", "chrome", "chromium"].includes(browserFlag)) {
  usage("--browser takes auto, dia, chrome, or chromium");
}

const unknown = args.filter((a) => a.startsWith("--"));
if (unknown.length) usage(`unknown option ${unknown[0]}`);
const positional = args.filter((a) => !a.startsWith("--"));

// ── Bundle TypeScript pipeline on the fly (same pattern as pdf-import.mjs) ──

const bundle = path.join(os.tmpdir(), `rpg-ddb-import-${process.pid}.mjs`);
await esbuild.build({
  entryPoints: [path.join(here, "../lib/domains/ddb-import/pipeline.ts")],
  bundle: true,
  platform: "node",
  format: "esm",
  outfile: bundle,
  logLevel: "warning",
});
const { detectPageGate, importDdbBook, normalizeBookUrl, parseToc } = await import(pathToFileURL(bundle).href);
fs.rmSync(bundle, { force: true });

// ── Playwright & Canvas loaders ───────────────────────────────────────────

function loadPlaywright() {
  const candidates = [
    "playwright",
    "playwright-core",
    "/opt/node-tools/node_modules/playwright",
    "/opt/node22/lib/node_modules/playwright",
  ];
  // Discover local Playwright installs registered in ms-playwright/.links
  for (const cacheBase of [
    path.join(os.homedir(), "Library", "Caches", "ms-playwright", ".links"),
    path.join(os.homedir(), ".cache", "ms-playwright", ".links"),
  ]) {
    if (!fs.existsSync(cacheBase)) continue;
    for (const entry of fs.readdirSync(cacheBase)) {
      try {
        const target = fs.readFileSync(path.join(cacheBase, entry), "utf8").trim();
        if (target && !target.includes("python") && fs.existsSync(target)) candidates.push(target);
      } catch {
        /* ignore */
      }
    }
  }
  for (const p of candidates) {
    try {
      const pw = require(p);
      if (pw?.chromium) return pw;
    } catch {
      /* try next */
    }
  }
  throw new Error(
    "Playwright is not installed. Install `playwright` or `playwright-core` (e.g. `pnpm add -D playwright`)."
  );
}

const DIA_BINARY = "/Applications/Dia.app/Contents/MacOS/Dia";
const DIA_USER_DATA = path.join(os.homedir(), "Library", "Application Support", "Dia", "User Data");

function hasDia() {
  return process.platform === "darwin" && fs.existsSync(DIA_BINARY);
}

function hasSystemChrome() {
  return (
    (process.platform === "darwin" && fs.existsSync("/Applications/Google Chrome.app")) ||
    (process.platform === "linux" &&
      (fs.existsSync("/usr/bin/google-chrome") || fs.existsSync("/usr/bin/google-chrome-stable")))
  );
}

function resolveBrowserKind() {
  if (browserFlag !== "auto") return browserFlag;
  if (hasDia()) return "dia";
  if (hasSystemChrome()) return "chrome";
  return "chromium";
}

const DDB_COOKIE_URLS = [
  "https://www.dndbeyond.com",
  "https://dndbeyond.com",
  "https://auth-service.dndbeyond.com",
  "https://marketplace.dndbeyond.com",
];

/**
 * Safely copies `Local State` and `Cookies` from Dia's real profile into an
 * isolated decryption profile (`~/.cache/rpg-ddb/dia-profile`), launches Dia
 * headlessly with Keychain access to decrypt D&D Beyond cookies in memory, and
 * injects them into the target Playwright browser context.
 *
 * Dia (Browser Company fork) isolates `Page` tabs in a Space partition separate
 * from `Default/Cookies`, so running navigation in Chrome/Chromium after
 * bridging cookies from `diaCtx.cookies()` preserves full session auth without
 * touching or locking Dia's live profile.
 */
async function syncCookiesFromDia(pw, targetContext) {
  const srcCookies = path.join(DIA_USER_DATA, "Default", "Cookies");
  const srcLocalState = path.join(DIA_USER_DATA, "Local State");
  if (!hasDia() || !fs.existsSync(srcCookies) || !fs.existsSync(srcLocalState)) return false;

  const markerFile = path.join(profileDir, ".dia-cookie-mtime");
  const srcMtime = Math.floor(fs.statSync(srcCookies).mtimeMs);
  const syncedMtime = fs.existsSync(markerFile) ? Number(fs.readFileSync(markerFile, "utf8").trim()) : 0;
  const existingCookies = await targetContext.cookies("https://www.dndbeyond.com");
  const hasCobalt = existingCookies.some((c) => c.name === "CobaltSession");
  if (hasCobalt && syncedMtime >= srcMtime && !refresh) return false;

  const userDataDir = path.join(diaBridgeDir, "User Data");
  const defaultSub = path.join(userDataDir, "Default");
  fs.mkdirSync(defaultSub, { recursive: true });
  for (const stale of ["Cookies-journal", "Cookies-wal", "Cookies-shm"]) {
    fs.rmSync(path.join(defaultSub, stale), { force: true });
  }
  fs.copyFileSync(srcCookies, path.join(defaultSub, "Cookies"));
  fs.copyFileSync(srcLocalState, path.join(userDataDir, "Local State"));

  const diaCtx = await pw.chromium.launchPersistentContext(diaBridgeDir, {
    executablePath: DIA_BINARY,
    headless: true,
    ignoreDefaultArgs: ["--use-mock-keychain"],
    args: ["--disable-blink-features=AutomationControlled", "--profile-directory=Default"],
  });
  let ddbCookies = [];
  try {
    ddbCookies = await diaCtx.cookies(DDB_COOKIE_URLS);
  } finally {
    await diaCtx.close().catch(() => {});
  }
  if (ddbCookies.length === 0) return false;

  await targetContext.addCookies(ddbCookies);
  fs.writeFileSync(markerFile, String(srcMtime));
  return true;
}

function launchHostBrowserOptions(kind, isHeadless) {
  // When kind === "dia", prefer Chrome/Chromium as the navigation host so tabs
  // share the default cookie partition; fall back to Dia only if Chrome is absent.
  const hostKind = kind === "dia" ? (hasSystemChrome() ? "chrome" : "chromium") : kind;
  if (hostKind === "chrome") {
    return {
      channel: "chrome",
      headless: isHeadless,
      args: ["--disable-blink-features=AutomationControlled"],
    };
  }
  if (hostKind === "dia") {
    return {
      executablePath: DIA_BINARY,
      headless: isHeadless,
      ignoreDefaultArgs: ["--use-mock-keychain"],
      args: ["--disable-blink-features=AutomationControlled", "--profile-directory=Default"],
    };
  }
  return {
    headless: isHeadless,
    args: ["--disable-blink-features=AutomationControlled"],
  };
}

async function openPersistentSession(pw, kind, isHeadless, viewport = { width: 1440, height: 900 }) {
  fs.mkdirSync(profileDir, { recursive: true });
  const context = await pw.chromium.launchPersistentContext(profileDir, {
    ...launchHostBrowserOptions(kind, isHeadless),
    viewport,
  });
  if (kind === "dia") {
    await syncCookiesFromDia(pw, context).catch(() => {});
  }
  return context;
}

let canvasMod = null;
for (const candidate of [
  "@napi-rs/canvas",
  ...(() => {
    const pnpmDir = path.join(here, "../node_modules/.pnpm");
    if (!fs.existsSync(pnpmDir)) return [];
    return fs
      .readdirSync(pnpmDir)
      .filter((d) => d.startsWith("@napi-rs+canvas@"))
      .map((d) => path.join(pnpmDir, d, "node_modules/@napi-rs/canvas"));
  })(),
]) {
  try {
    canvasMod = require(candidate);
    if (canvasMod?.createCanvas) break;
  } catch {
    /* fallback to pure-JS image dimensions + raw bytes */
  }
}

/** Reads width/height from PNG, JPEG, GIF, or WebP headers when `@napi-rs/canvas` is absent. */
function probeDimensions(buf) {
  if (buf.length < 30) return null;
  // PNG
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
    return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20), ext: "png" };
  }
  // GIF
  if (buf[0] === 0x47 && buf[1] === 0x49 && buf[2] === 0x46) {
    return { width: buf.readUInt16LE(6), height: buf.readUInt16LE(8), ext: "gif" };
  }
  // WebP
  if (buf.toString("ascii", 0, 4) === "RIFF" && buf.toString("ascii", 8, 12) === "WEBP") {
    const chunk = buf.toString("ascii", 12, 16);
    if (chunk === "VP8 " && buf.length >= 30) {
      return { width: buf.readUInt16LE(26) & 0x3fff, height: buf.readUInt16LE(28) & 0x3fff, ext: "webp" };
    }
    if (chunk === "VP8L" && buf.length >= 25) {
      const b0 = buf[21],
        b1 = buf[22],
        b2 = buf[23],
        b3 = buf[24];
      return {
        width: 1 + (((b1 & 0x3f) << 8) | b0),
        height: 1 + (((b3 & 0xf) << 10) | (b2 << 2) | ((b1 & 0xc0) >> 6)),
        ext: "webp",
      };
    }
    if (chunk === "VP8X" && buf.length >= 30) {
      return {
        width: 1 + buf.readUIntLE(24, 3),
        height: 1 + buf.readUIntLE(27, 3),
        ext: "webp",
      };
    }
  }
  // JPEG
  if (buf[0] === 0xff && buf[1] === 0xd8) {
    let i = 2;
    while (i + 9 < buf.length) {
      if (buf[i] !== 0xff) {
        i++;
        continue;
      }
      const markerCode = buf[i + 1];
      if (
        (markerCode >= 0xc0 && markerCode <= 0xc3) ||
        (markerCode >= 0xc5 && markerCode <= 0xc7) ||
        (markerCode >= 0xc9 && markerCode <= 0xcb) ||
        (markerCode >= 0xcd && markerCode <= 0xcf)
      ) {
        return { height: buf.readUInt16BE(i + 5), width: buf.readUInt16BE(i + 7), ext: "jpg" };
      }
      if (markerCode === 0xd8 || markerCode === 0xd9) {
        i += 2;
        continue;
      }
      const segLen = buf.readUInt16BE(i + 2);
      if (segLen < 2) break;
      i += 2 + segLen;
    }
  }
  return null;
}

async function decodeAndConvertToWebp(rawBytes) {
  const buf = Buffer.from(rawBytes);
  if (canvasMod) {
    try {
      const img = await canvasMod.loadImage(buf);
      if (img.width > 0 && img.height > 0) {
        const c = canvasMod.createCanvas(img.width, img.height);
        const ctx = c.getContext("2d");
        ctx.drawImage(img, 0, 0);
        return {
          width: img.width,
          height: img.height,
          bytes: c.toBuffer("image/webp", 82),
          ext: "webp",
        };
      }
    } catch {
      /* fall through to header probe */
    }
  }
  const info = probeDimensions(buf);
  if (!info) return null;
  return { width: info.width, height: info.height, bytes: new Uint8Array(buf), ext: info.ext };
}

// ── Status & Login subcommands ────────────────────────────────────────────

async function checkCobaltAuth(page) {
  await page.goto("https://www.dndbeyond.com/sources", { waitUntil: "domcontentloaded", timeout: 30000 });
  return page.evaluate(async () => {
    try {
      const r = await fetch("https://auth-service.dndbeyond.com/v1/cobalt-token", {
        method: "POST",
        credentials: "include",
      });
      const j = await r.json();
      return { ok: r.ok && typeof j?.token === "string" && j.token.length > 20, ttl: j?.ttl ?? null };
    } catch {
      return { ok: false, ttl: null };
    }
  });
}

if (command === "status") {
  const kind = resolveBrowserKind();
  const pw = loadPlaywright();
  const context = await openPersistentSession(pw, kind, true, { width: 1280, height: 800 });
  const page = context.pages()[0] ?? (await context.newPage());
  const auth = await checkCobaltAuth(page);
  const cookies = await context.cookies("https://www.dndbeyond.com");
  const hasCobaltCookie = cookies.some((c) => c.name === "CobaltSession");
  await context.close().catch(() => {});
  if (json) {
    emit("status", { browser: kind, profileDir, authenticated: auth.ok, hasCobaltCookie, ttl: auth.ttl });
  } else if (auth.ok) {
    console.log(`Authenticated on D&D Beyond (${kind}, profile: ${profileDir}).`);
  } else {
    console.log(
      `Not authenticated on D&D Beyond (${kind}${hasCobaltCookie ? ": CobaltSession cookie is present in Dia/profile, but expired server-side" : ": no CobaltSession cookie"}).\n` +
        `Sign in inside Dia on https://www.dndbeyond.com, or run: node scripts/ddb-import.mjs login tbomt`
    );
  }
  process.exit(auth.ok ? 0 : 1);
}

if (command === "login") {
  const targetInput = positional[0] ?? "https://www.dndbeyond.com/sources/dnd/tbomt";
  const startUrl = targetInput.startsWith("http") ? targetInput : normalizeBookUrl(targetInput).bookUrl;
  const kind = resolveBrowserKind();
  const pw = loadPlaywright();
  console.error(`Opening browser (${kind}) with persistent profile at ${profileDir}…`);
  const context = await openPersistentSession(pw, kind, false, null);
  const page = context.pages()[0] ?? (await context.newPage());
  await page.goto(startUrl, { waitUntil: "domcontentloaded" }).catch(() => {});
  console.error(
    "\nSign in to D&D Beyond in the opened window.\n" +
      "When ready, press Enter here (or close the browser window) to save your session."
  );
  await new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stderr });
    rl.once("line", () => {
      rl.close();
      resolve();
    });
    context.once("close", () => {
      rl.close();
      resolve();
    });
  });
  await context.close().catch(() => {});
  console.log(`Saved D&D Beyond session in ${profileDir}.`);
  process.exit(0);
}

// ── Browser session & local cache manager ─────────────────────────────────

const bookInput = positional[0];
if (!bookInput) usage(`${command}: give a D&D Beyond book URL or slug (e.g. tbomt)`);
const { bookUrl, bookSlug } = normalizeBookUrl(bookInput);
const outDir = command === "import" ? positional[1] : null;
if (command === "import" && !outDir) usage("import: give the book URL/slug and the out folder");

const bookCacheDir = path.join(cacheRoot, "books", bookSlug);
const chaptersCacheDir = path.join(bookCacheDir, "chapters");
const imagesCacheDir = path.join(cacheRoot, "images");
fs.mkdirSync(chaptersCacheDir, { recursive: true });
fs.mkdirSync(imagesCacheDir, { recursive: true });

let browserHandle = null;
let contextHandle = null;
let sharedPage = null;
let ownsContext = false;

async function ensureBrowserPage() {
  if (sharedPage) return sharedPage;
  if (offline) throw new Error("Offline mode (--offline): page is not in local cache.");
  const pw = loadPlaywright();
  if (cdpUrl) {
    browserHandle = await pw.chromium.connectOverCDP(cdpUrl);
    contextHandle = browserHandle.contexts()[0] ?? (await browserHandle.newContext());
    sharedPage = await contextHandle.newPage();
    ownsContext = false;
    return sharedPage;
  }
  const kind = resolveBrowserKind();
  const hasSavedProfile = fs.existsSync(profileDir) && fs.readdirSync(profileDir).length > 0;
  if (hasSavedProfile || headed || kind === "dia") {
    contextHandle = await openPersistentSession(pw, kind, !headed, { width: 1440, height: 900 });
    sharedPage = contextHandle.pages()[0] ?? (await contextHandle.newPage());
    ownsContext = true;
    return sharedPage;
  }
  browserHandle = await pw.chromium.launch({
    ...launchHostBrowserOptions(kind, true),
  });
  contextHandle = await browserHandle.newContext({
    userAgent:
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
    viewport: { width: 1440, height: 900 },
  });
  sharedPage = await contextHandle.newPage();
  ownsContext = true;
  return sharedPage;
}

async function closeBrowser() {
  try {
    if (sharedPage && !ownsContext) await sharedPage.close().catch(() => {});
    if (ownsContext && contextHandle) await contextHandle.close().catch(() => {});
    if (browserHandle) await browserHandle.close().catch(() => {});
  } catch {
    /* ignore cleanup errors */
  }
  sharedPage = null;
  contextHandle = null;
  browserHandle = null;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function recycleSharedPage() {
  if (!contextHandle) return null;
  const oldPage = sharedPage;
  sharedPage = await contextHandle.newPage();
  if (oldPage) await oldPage.close().catch(() => {});
  return sharedPage;
}

async function fetchHtmlCached(url, cacheFile, politeDelay = false) {
  if (!refresh && fs.existsSync(cacheFile)) {
    const cached = JSON.parse(fs.readFileSync(cacheFile, "utf8"));
    const gate = detectPageGate(cached.html, cached.finalUrl ?? url);
    if (!gate) return cached;
  }
  let page = await ensureBrowserPage();
  if (politeDelay && delayMs > 0) {
    await sleep(delayMs + Math.floor(Math.random() * 250));
  }

  let lastErr = null;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      await page.goto(url, { waitUntil: "commit", timeout: 45000 });
      await page
        .waitForFunction(
          () =>
            (Boolean(globalThis.document?.querySelector(".p-article-content, .compendium-toc-full, #px-captcha")) &&
              globalThis.document?.readyState !== "loading") ||
            globalThis.location?.hostname === "marketplace.dndbeyond.com",
          { timeout: 45000 }
        )
        .catch(async () => {
          await page
            .waitForSelector(".p-article-content, .compendium-toc-full, #px-captcha", { timeout: 10000 })
            .catch(() => {});
        });
      const finalUrl = page.url();
      const html = await page.content();
      const gate = detectPageGate(html, finalUrl);
      if (gate) throw new Error(gate.message);
      const record = { url, finalUrl, fetchedAt: new Date().toISOString(), html };
      fs.mkdirSync(path.dirname(cacheFile), { recursive: true });
      fs.writeFileSync(cacheFile, JSON.stringify(record));
      return record;
    } catch (err) {
      lastErr = err;
      // Do not retry auth/ownership/captcha gates
      if (/not unlocked|Sign in|Bot challenge/i.test(String(err?.message ?? err))) throw err;
      if (attempt < 3) {
        await sleep(1000 * attempt);
        page = (await recycleSharedPage()) ?? (await ensureBrowserPage());
      }
    }
  }
  throw lastErr;
}

async function fetchImageBytes(url) {
  const hash = crypto.createHash("sha1").update(url).digest("hex");
  const cacheBin = path.join(imagesCacheDir, `${hash}.bin`);
  if (fs.existsSync(cacheBin)) {
    return fs.readFileSync(cacheBin);
  }
  if (offline) return null;

  // Prefer Playwright context request when active (carries session cookies)
  if (contextHandle?.request) {
    try {
      const resp = await contextHandle.request.get(url, {
        headers: { Referer: "https://www.dndbeyond.com/" },
        timeout: 20000,
      });
      if (resp.ok()) {
        const body = await resp.body();
        if (body.length > 100) {
          fs.writeFileSync(cacheBin, body);
          return body;
        }
      }
    } catch {
      /* fall through to global fetch */
    }
  }

  try {
    const resp = await fetch(url, {
      headers: {
        "User-Agent":
          "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
        Referer: "https://www.dndbeyond.com/",
      },
    });
    if (!resp.ok) return null;
    const buf = Buffer.from(await resp.arrayBuffer());
    if (buf.length > 100) {
      fs.writeFileSync(cacheBin, buf);
      return buf;
    }
  } catch {
    return null;
  }
  return null;
}

// ── TOC command & Import execution ────────────────────────────────────────

const started = Date.now();
let stage = "reading table of contents";
let lastProgress = { stage: "", at: 0 };
let cancelled = false;
process.on("SIGINT", () => {
  cancelled = true;
});

let toc;
try {
  const tocCacheFile = path.join(bookCacheDir, "toc.json");
  const tocPage = await fetchHtmlCached(bookUrl, tocCacheFile, false);
  toc = parseToc(tocPage.html, bookUrl);
} catch (e) {
  await closeBrowser();
  if (json) emit("error", { message: String(e?.message ?? e), stage });
  else console.error(`ddb-import failed while ${stage}: ${e?.message ?? e}`);
  process.exit(1);
}

if (command === "toc") {
  await closeBrowser();
  if (json) {
    emit("toc", toc);
  } else {
    console.log(`${toc.bookTitle} (${toc.bookUrl})`);
    if (toc.coverUrl) console.log(`Cover: ${toc.coverUrl}`);
    console.log(`${toc.chapters.length} chapters:`);
    for (const ch of toc.chapters) {
      const prefix = ch.number ? `${ch.number}. ` : "    ";
      const skipTag = ch.skip ? " [skipped by default]" : "";
      console.log(`  ${prefix}${ch.title} (${ch.slug})${skipTag} — ${ch.headings.length} headings`);
    }
  }
  process.exit(0);
}

const chapterFilters = chaptersFlag
  ? chaptersFlag
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean)
  : undefined;

const effectiveTitle = titleFlag ?? toc.bookTitle;
const effectiveGame = game ?? (publisher || system ? "D&D 5e" : undefined);
const effectivePublisher = publisher ?? (effectiveGame === "D&D 5e" ? "Wizards of the Coast" : undefined);
const effectiveMarker = marker ?? (system && effectiveGame === "D&D 5e" ? "ᴰ" : undefined);

const options = {
  title: effectiveTitle,
  maxLines,
  catalogMin,
  images: !noImages,
  ocr: false,
  entities: !noEntities,
  system,
  shelf,
  marker: effectiveMarker,
  chapters: chapterFilters,
  includeCredits,
  linkMode: linksMode,
  source:
    source ??
    (effectiveGame
      ? `From **${effectiveGame}** "${effectiveTitle}"${effectivePublisher ? ` by **${effectivePublisher}**` : ""}.`
      : undefined),
  portraitFolders: portraits
    ? {
        creature: `${portraits}/Bestiary`,
        vehicle: `${portraits}/Bestiary`,
        "magic item": `${portraits}/Items`,
        spell: `${portraits}/Spells`,
      }
    : undefined,
  bannerFolder,
  pictureFolder,
  views: views ? views.split(",") : undefined,
};

emit("start", {
  command,
  bookUrl: toc.bookUrl,
  bookSlug: toc.bookSlug,
  out: path.resolve(outDir),
  dryRun,
  options,
});

const writeOut = (p, body) => {
  if (dryRun) return;
  fs.mkdirSync(path.dirname(path.join(outDir, p)), { recursive: true });
  fs.writeFileSync(path.join(outDir, p), body);
};

const host = {
  async writeText(p, text) {
    writeOut(p, text);
  },
  async writeBinary(p, bytes) {
    writeOut(p, bytes);
  },
  async listNotes(dir) {
    const out = [];
    const walk = (d) => {
      for (const entry of fs.readdirSync(path.join(outDir, d), { withFileTypes: true })) {
        const rel = `${d}/${entry.name}`;
        if (entry.isDirectory()) walk(rel);
        else if (entry.name.endsWith(".md")) out.push(rel);
      }
    };
    if (fs.existsSync(path.join(outDir, dir))) walk(dir);
    return out;
  },
  async remove(p) {
    if (!dryRun) fs.rmSync(path.join(outDir, p), { force: true });
  },
  async rename(a, b) {
    if (dryRun) return;
    fs.mkdirSync(path.dirname(path.join(outDir, b)), { recursive: true });
    if (fs.existsSync(path.join(outDir, b)) && a !== b) return fs.rmSync(path.join(outDir, a), { force: true });
    if (fs.existsSync(path.join(outDir, a))) fs.renameSync(path.join(outDir, a), path.join(outDir, b));
  },
  async fetchImage(url, fallbackUrl) {
    let bytes = await fetchImageBytes(url);
    if (!bytes && fallbackUrl && fallbackUrl !== url) {
      bytes = await fetchImageBytes(fallbackUrl);
    }
    if (!bytes) return null;
    return decodeAndConvertToWebp(bytes);
  },
  cancelled: () => cancelled,
  debug: process.env.DDB_IMPORT_DEBUG
    ? (what, data) => {
        if (what === "entities") {
          for (const e of data) console.error(`[entity] ${e.kind} | ${e.title} | ${e.path}`);
        } else if (data?.blocks) {
          for (const b of data.blocks) {
            console.error(
              `[${data.chapter}] ${b.type}${b.level ? b.level : ""} ` +
                (b.text ??
                  b.caption ??
                  b.title ??
                  b.file ??
                  (b.spans ?? [])
                    .map((s) => s.text)
                    .join("")
                    .slice(0, 70))
            );
          }
        }
      }
    : undefined,
  progress(name, done, total) {
    stage = name;
    const now = Date.now();
    const changed = name !== lastProgress.stage;
    if (!changed && done !== total && now - lastProgress.at < 3000) return;
    lastProgress = { stage: name, at: now };
    if (json) emit("progress", { stage: name, done, total, elapsed: Math.round((now - started) / 1000) });
    else if (process.stderr.isTTY) process.stderr.write(`\r${name} ${done}/${total}        `);
    else console.error(`${name} ${done}/${total}`);
  },
  event(name, data) {
    if (json) emit("stage", { name, ...data });
    else {
      if (process.stderr.isTTY) process.stderr.write("\n");
      const line =
        name === "chapters"
          ? `${data.chapters.length} chapters parsed from D&D Beyond`
          : name === "tables mended"
            ? `tables mended: ${data.joined} pieces put back, ${data.folded} wrapped lines folded, ${data.widened} rows widened`
            : name === "review"
              ? `review: ${data.fix} to fix, ${data.check} to check, ${data.note} for the record`
              : `${name}: ${JSON.stringify(data)}`;
      console.error(`· ${line}`);
    }
  },
};

function matchesFilter(ch, filters) {
  if (!filters?.length) return !ch.skip || includeCredits;
  return filters.some((raw) => {
    const f = raw.toLowerCase();
    return (
      ch.slug.toLowerCase() === f ||
      ch.title.toLowerCase().replace(/[^a-z0-9]+/g, "-") === f.replace(/[^a-z0-9]+/g, "-") ||
      (/^\d+$/.test(f) && ch.number !== "" && Number(ch.number) === Number(f))
    );
  });
}

let result;
try {
  stage = "fetching chapters";
  const wantedChapters = toc.chapters.filter((ch) => matchesFilter(ch, chapterFilters));
  if (!wantedChapters.length) {
    throw new Error(`No chapters matched${chapterFilters ? ` --chapters ${chapterFilters.join(",")}` : ""}.`);
  }
  const pageInputs = [];
  for (let i = 0; i < wantedChapters.length; i++) {
    if (cancelled) throw new Error("Import cancelled.");
    const ch = wantedChapters[i];
    host.progress("Fetching chapters", i, wantedChapters.length);
    const cacheFile = path.join(chaptersCacheDir, `${ch.slug}.json`);
    const wasCached = !refresh && fs.existsSync(cacheFile);
    const fetched = await fetchHtmlCached(ch.url, cacheFile, !wasCached && i > 0);
    pageInputs.push({ chapter: ch, html: fetched.html, finalUrl: fetched.finalUrl });
  }
  host.progress("Fetching chapters", wantedChapters.length, wantedChapters.length);
  emit("stage", { name: "pages", pages: pageInputs.length });

  result = await importDdbBook(toc, pageInputs, options, host);
} catch (e) {
  await closeBrowser();
  if (json) emit("error", { message: String(e?.message ?? e), stage });
  else console.error(`\nThe import failed while ${stage.toLowerCase()}: ${e?.message ?? e}`);
  process.exit(1);
}
await closeBrowser();

const seconds = Math.round((Date.now() - started) / 1000);
const slugify = (t) =>
  t
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "") || "book";
const reportPath = reportFlag ?? (dryRun ? null : path.join(outDir, ".ddb-import", `${slugify(effectiveTitle)}.json`));
if (reportPath) {
  fs.mkdirSync(path.dirname(reportPath), { recursive: true });
  fs.writeFileSync(
    reportPath,
    JSON.stringify(
      {
        bookUrl: toc.bookUrl,
        bookSlug: toc.bookSlug,
        title: effectiveTitle,
        options,
        finishedAt: new Date().toISOString(),
        seconds,
        result,
      },
      null,
      1
    )
  );
}

const { counts, note: reviewNote, items } = result.review;
const summary = {
  folder: result.folder,
  notes: result.notes,
  pages: result.pages,
  images: result.images,
  tables: result.tables,
  sidebars: result.sidebars,
  entities: result.entities,
  kept: result.kept.length,
  chapters: result.chapters,
  contents: { entries: result.contents.entries, missing: result.contents.missing.length },
  review: { note: reviewNote, counts, top: items.filter((i) => i.severity === "fix").slice(0, 20) },
  report: reportPath ? path.resolve(reportPath) : null,
  dryRun,
  seconds,
};

if (json) emit("result", summary);
else {
  if (process.stderr.isTTY) process.stderr.write("\n");
  const entities = Object.entries(result.entities)
    .map(([k, n]) => `${n} ${k}`)
    .join(", ");
  console.log(
    `${dryRun ? "Checked (dry run, nothing written)" : `Wrote ${result.notes} notes to ${path.join(outDir, result.folder)}`}: ` +
      `${result.chapters.length} chapters, ${result.tables} tables, ${result.sidebars} sidebars, ${result.images} pictures` +
      `${entities ? `, ${entities}` : ""} (${seconds} s).`
  );
  console.log(
    `Review: ${counts.fix} to fix, ${counts.check} to check against the book, ${counts.note} for the record.`
  );
  if (!dryRun) console.log(`  note:   ${reviewNote}.md`);
  if (reportPath) console.log(`  report: ${reportPath}   (node scripts/ddb-import.mjs review <report> --severity fix)`);
  for (const i of items.filter((x) => x.severity === "fix").slice(0, 10)) {
    console.log(`  [fix] ${i.page ? `ch.${i.page} ` : ""}${i.message}`);
  }
}

const order = { fix: 0, check: 1 };
const failing =
  failOn && items.some((i) => (i.severity === "fix" ? 0 : i.severity === "check" ? 1 : 2) <= order[failOn]);
process.exit(failing ? 3 : 0);
