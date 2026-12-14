/**
 * "Import D&D Beyond compendium book": imports a D&D Beyond sourcebook into
 * the vault as chapter notes, tabs, `rpg` tables/sidebars, WebP artwork, and
 * filed `ᴰ` worldbuilding entities (`lib/domains/ddb-import`).
 *
 * Supports three input paths without top-level Node builtins (mobile-safe):
 *   1. Desktop local cache (`~/.cache/rpg-ddb/books/<slug>`) populated by `scripts/ddb-import.mjs`
 *   2. Saved `.html` chapter files chosen from any device
 *   3. Live fetch via Obsidian's `requestUrl` (with optional in-memory `CobaltSession` cookie)
 */

import { App, Modal, Notice, Platform, Setting, TFile, TFolder, normalizePath, requestUrl } from "obsidian";
import {
  detectPageGate,
  importDdbBook,
  normalizeBookUrl,
  parseToc,
  type DdbImportHost,
  type DdbLinkMode,
  type DdbPageInput,
  type DdbToc,
  type DecodedRaster,
} from "lib/domains/ddb-import/pipeline";
import { fileName } from "lib/domains/pdf-import/structure";
import { DEFAULT_OPTIONS } from "lib/domains/pdf-import/types";
import { SystemRegistry } from "lib/systems/registry";

interface NodeDesktopFs {
  fs: {
    existsSync(p: string): boolean;
    readdirSync(p: string): string[];
    readFileSync(p: string, enc?: string): string | Uint8Array;
    statSync(p: string): { isDirectory(): boolean };
  };
  path: { join(...parts: string[]): string };
  homedir: string;
}

function getDesktopFs(): NodeDesktopFs | null {
  if (!Platform.isDesktopApp) return null;
  try {
    const req = (globalThis as { require?: (id: string) => any }).require;
    if (!req) return null;
    const fs = req("fs");
    const path = req("path");
    const os = req("os");
    return { fs, path, homedir: os.homedir() };
  } catch {
    return null;
  }
}

async function sha1Hex(text: string): Promise<string> {
  const data = new TextEncoder().encode(text);
  const digest = await crypto.subtle.digest("SHA-1", data);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

/** Decode raw image bytes (PNG/JPEG/WebP/AVIF) and re-encode to WebP <= 2400px. */
async function decodeAndEncodeWebp(rawBytes: Uint8Array): Promise<DecodedRaster | null> {
  let bitmap: ImageBitmap | null = null;
  try {
    const blob = new Blob([rawBytes as BlobPart]);
    bitmap = await createImageBitmap(blob);
    const scale = Math.min(1, 2400 / Math.max(bitmap.width, bitmap.height));
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    ctx.drawImage(bitmap, 0, 0, width, height);
    const outBlob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/webp", 0.84));
    if (!outBlob) return null;
    return {
      width,
      height,
      bytes: new Uint8Array(await outBlob.arrayBuffer()),
      ext: outBlob.type === "image/webp" ? "webp" : "png",
    };
  } catch {
    return null;
  } finally {
    bitmap?.close?.();
  }
}

export class DdbImportModal extends Modal {
  private bookInput = "";
  private htmlFiles: File[] = [];
  private title = "";
  private folder = "";
  private chaptersFilter = "";
  private includeCredits = false;
  private images = true;
  private entities = true;
  private system = "";
  private shelf = "rules";
  private game = "D&D 5e";
  private publisher = "Wizards of the Coast";
  private marker = "ᴰ";
  private linkMode: DdbLinkMode = "vault";
  private ownPictureFolders = true;
  private maxLines = DEFAULT_OPTIONS.maxLines;
  /** Optional in-memory cookie header for live `requestUrl` fetches; never persisted. */
  private sessionCookie = "";
  private running = false;
  private cancelled = false;

  constructor(app: App) {
    super(app);
    const active = app.workspace.getActiveFile();
    this.folder = active?.parent?.path && active.parent.path !== "/" ? active.parent.path : "";
    const systems = this.findSystems();
    if (systems.length === 1) this.system = systems[0];
  }

  private findSystems(): string[] {
    return this.app.vault
      .getAllFolders()
      .filter(
        (f) => f.children.some((c) => c.name === "compendium") && f.children.some((c) => c.name === "worldbuilding")
      )
      .map((f) => f.path);
  }

  private cachedBookSlugs(): string[] {
    const d = getDesktopFs();
    if (!d) return [];
    const booksDir = d.path.join(d.homedir, ".cache", "rpg-ddb", "books");
    if (!d.fs.existsSync(booksDir)) return [];
    try {
      return d.fs
        .readdirSync(booksDir)
        .filter((name) => d.fs.existsSync(d.path.join(booksDir, name, "toc.html")))
        .sort();
    } catch {
      return [];
    }
  }

  onOpen(): void {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.addClass("rpg-pdf-import");
    this.setTitle("Import D&D Beyond compendium book");

    const cachedSlugs = this.cachedBookSlugs();
    let titleInput: HTMLInputElement | null = null;

    const bookSetting = new Setting(contentEl)
      .setName("Book slug, URL, or HTML files")
      .setDesc(
        cachedSlugs.length
          ? `Cached locally in ~/.cache/rpg-ddb: ${cachedSlugs.join(", ")}. Give a slug (e.g. tbomt), a D&D Beyond source URL, or saved chapter HTML files.`
          : "Give a D&D Beyond book slug (e.g. tbomt), a full source URL, or choose saved chapter HTML files."
      );
    bookSetting.addText((t) => {
      t.setPlaceholder("tbomt or https://www.dndbeyond.com/sources/dnd/tbomt")
        .setValue(this.bookInput)
        .onChange((v) => {
          this.bookInput = v.trim();
          this.htmlFiles = [];
        });
      if (cachedSlugs.length) {
        const list = contentEl.createEl("datalist", { attr: { id: "rpg-ddb-import-cached" } });
        for (const s of cachedSlugs) list.createEl("option", { value: s });
        t.inputEl.setAttribute("list", "rpg-ddb-import-cached");
      }
      bookSetting.addButton((b) =>
        b.setButtonText("Choose HTML…").onClick(() => {
          const input = document.createElement("input");
          input.type = "file";
          input.multiple = true;
          input.accept = ".html,.htm,text/html";
          input.onchange = () => {
            const files = Array.from(input.files ?? []);
            if (!files.length) return;
            this.htmlFiles = files;
            this.bookInput = "";
            t.setValue(`${files.length} HTML file${files.length === 1 ? "" : "s"}`);
          };
          input.click();
        })
      );
    });

    new Setting(contentEl)
      .setName("Book name")
      .setDesc("Optional override; leave blank to use D&D Beyond's book title.")
      .addText((t) => {
        titleInput = t.inputEl;
        t.setPlaceholder("The Book of Many Things")
          .setValue(this.title)
          .onChange((v) => (this.title = v.trim()));
      });

    new Setting(contentEl)
      .setName("Chapters filter")
      .setDesc("Optional comma-separated chapter numbers or slugs (e.g. 1,2,key). Empty imports the whole book.")
      .addText((t) => {
        t.setPlaceholder("All chapters")
          .setValue(this.chaptersFilter)
          .onChange((v) => (this.chaptersFilter = v.trim()));
      });

    new Setting(contentEl)
      .setName("Folder")
      .setDesc("Used when 'File into a system' is None.")
      .addText((t) => {
        t.setValue(this.folder).onChange((v) => (this.folder = v.trim()));
        const list = contentEl.createEl("datalist", { attr: { id: "rpg-ddb-import-folders" } });
        for (const f of this.app.vault.getAllFolders()) list.createEl("option", { value: f.path });
        t.inputEl.setAttribute("list", "rpg-ddb-import-folders");
      });

    new Setting(contentEl)
      .setName("Pictures")
      .setDesc("Download or read full-resolution book artwork and convert to WebP.")
      .addToggle((t) => t.setValue(this.images).onChange((v) => (this.images = v)));

    new Setting(contentEl)
      .setName("Game entities")
      .setDesc("Extract creatures, magic items, spells, backgrounds, and feats into rpg blocks.")
      .addToggle((t) => t.setValue(this.entities).onChange((v) => (this.entities = v)));

    const systems = this.findSystems();
    if (systems.length) {
      new Setting(contentEl)
        .setName("File into a system")
        .setDesc(
          "Files chapters under compendium and entities under worldbuilding without overwriting existing vault notes."
        )
        .addDropdown((d) => {
          d.addOption("", "None");
          for (const path of systems) d.addOption(path, path);
          d.setValue(this.system).onChange((v) => (this.system = v));
        });

      new Setting(contentEl)
        .setName("Shelf")
        .setDesc("Compendium shelf inside the selected system.")
        .addDropdown((d) => {
          d.addOption("", "None");
          for (const shelf of ["rules", "tables", "builders", "settings"]) d.addOption(shelf, shelf);
          d.setValue(this.shelf).onChange((v) => (this.shelf = v));
        });

      new Setting(contentEl)
        .setName("Name mark")
        .setDesc("Suffix placed on filed entity notes.")
        .addDropdown((d) => {
          d.addOption("", "None");
          d.addOption("ᴰ", "ᴰ  a D&D book");
          d.addOption("ᴷ", "ᴷ  a Kobold Press book outside the core");
          d.addOption("º", "º  another publisher's book");
          d.setValue(this.marker).onChange((v) => (this.marker = v));
        });

      new Setting(contentEl)
        .setName("Pictures in the vault's own folders")
        .setDesc("Places chapter banners, compendium art, and creature/item/spell portraits in the vault's folders.")
        .addToggle((t) => t.setValue(this.ownPictureFolders).onChange((v) => (this.ownPictureFolders = v)));
    }

    new Setting(contentEl)
      .setName("Tooltip links")
      .setDesc("How D&D Beyond entity/rule tooltips become [[wikilinks]].")
      .addDropdown((d) => {
        d.addOption("vault", "Vault + book notes (recommended)");
        d.addOption("all", "All tooltips");
        d.addOption("none", "Plain text");
        d.setValue(this.linkMode).onChange((v) => (this.linkMode = v as DdbLinkMode));
      });

    const lines = this.shelves();
    new Setting(contentEl)
      .setName("Game line and publisher")
      .setDesc('Written as the notes\' source: From **Game line** "Book" by **Publisher**.')
      .addText((t) => {
        t.setValue(this.game).onChange((v) => (this.game = v.trim()));
        const list = contentEl.createEl("datalist", { attr: { id: "rpg-ddb-import-lines" } });
        for (const name of lines) list.createEl("option", { value: name });
        t.inputEl.setAttribute("list", "rpg-ddb-import-lines");
      })
      .addText((t) => t.setValue(this.publisher).onChange((v) => (this.publisher = v.trim())));

    new Setting(contentEl)
      .setName("Note length")
      .setDesc("Maximum lines per note before splitting into a tabbed folder.")
      .addText((t) => {
        t.setValue(String(this.maxLines)).onChange((v) => (this.maxLines = Math.max(80, Number(v) || 300)));
        t.inputEl.style.width = "4em";
      });

    new Setting(contentEl)
      .setName("Session cookie (live fetch only)")
      .setDesc(
        "Optional CobaltSession value when fetching uncached pages directly. Kept in memory for this run only; prefer `node scripts/ddb-import.mjs login` on desktop."
      )
      .addText((t) => {
        t.inputEl.type = "password";
        t.setPlaceholder("Optional CobaltSession…").onChange((v) => (this.sessionCookie = v.trim()));
      });

    const status = contentEl.createDiv({ cls: "rpg-pdf-import-status" });
    const bar = status.createEl("progress", { attr: { max: "1", value: "0" } });
    bar.style.width = "100%";
    bar.style.display = "none";
    const label = status.createDiv({ cls: "setting-item-description" });

    new Setting(contentEl)
      .addButton((b) =>
        b.setButtonText("Cancel").onClick(() => {
          if (this.running) this.cancelled = true;
          else this.close();
        })
      )
      .addButton((b) =>
        b
          .setButtonText("Import")
          .setCta()
          .onClick(async () => {
            if (this.running) return;
            b.setDisabled(true);
            bar.style.display = "";
            try {
              await this.run(
                (stage, done, total) => {
                  bar.max = Math.max(1, total);
                  bar.value = done;
                  label.setText(total > 1 ? `${stage} — ${done} of ${total}` : stage);
                },
                (autoTitle) => {
                  if (!this.title && titleInput) titleInput.value = autoTitle;
                }
              );
            } catch (e) {
              label.setText(String((e as Error).message ?? e));
              new Notice(`D&D Beyond import: ${(e as Error).message ?? e}`);
            } finally {
              b.setDisabled(false);
            }
          })
      );
  }

  private pictureRoots() {
    const top = this.app.vault.getAllFolders().filter((f) => !f.path.includes("/"));
    const banners = top.find((f) => /banners$/i.test(f.name));
    const reference = top.find((f) => /^(?:pictures|reference)$/i.test(f.name));
    const shelf = reference?.children.find((c) => c.name === "Compendium");
    return { banners, reference, shelf };
  }

  private shelves(): string[] {
    const { banners, shelf } = this.pictureRoots();
    const names = [...(banners?.children ?? []), ...((shelf as TFolder | undefined)?.children ?? [])]
      .filter((c) => c instanceof TFolder)
      .map((c) => c.name);
    return [...new Set(names)].sort();
  }

  private pictureFolders(book: string, line: string) {
    const { banners, reference, shelf } = this.pictureRoots();
    const on = (root: string) => (line ? `${root}/${line}` : root);
    const kind = (name: string) => {
      const folder = reference?.children.find((c) => c instanceof TFolder && c.name === name);
      return folder?.path;
    };
    const portraits: Record<string, string> = {};
    for (const [k, name] of [
      ["creature", "Bestiary"],
      ["vehicle", "Bestiary"],
      ["magic item", "Items"],
      ["spell", "Spells"],
    ]) {
      const path = kind(name);
      if (path) portraits[k] = path;
    }
    return {
      banners: banners ? (line ? on(banners.path) : `${banners.path}/${book}`) : undefined,
      pictures: reference ? `${on(shelf ? shelf.path : reference.path)}/${book}` : undefined,
      portraits,
    };
  }

  onClose(): void {
    this.cancelled = true;
    this.sessionCookie = "";
    this.contentEl.empty();
  }

  private buildRequestHeaders(): Record<string, string> {
    if (!this.sessionCookie) return {};
    const cookieHeader = this.sessionCookie.includes("=") ? this.sessionCookie : `CobaltSession=${this.sessionCookie}`;
    return { Cookie: cookieHeader };
  }

  private async loadTocAndPages(
    progress: (stage: string, done: number, total: number) => void
  ): Promise<{ toc: DdbToc; pages: DdbPageInput[]; desktopCacheRoot?: string }> {
    // Path 1: User selected local HTML files
    if (this.htmlFiles.length > 0) {
      progress("Reading selected HTML files", 0, this.htmlFiles.length);
      const texts = await Promise.all(
        this.htmlFiles.map(async (f) => ({ name: f.name.replace(/\.html?$/i, ""), html: await f.text() }))
      );
      const tocEntry =
        texts.find((t) => /^toc$/i.test(t.name)) ??
        texts.find((t) => t.html.includes("compendium-toc-full-text") || t.html.includes("compendium-toc-blockquote"));
      const slugGuess = this.title ? fileName(this.title).toLowerCase().replace(/\s+/g, "-") : "imported-book";
      if (tocEntry) {
        const toc = parseToc(tocEntry.html, `https://www.dndbeyond.com/sources/dnd/${slugGuess}`);
        const bySlug = new Map(texts.filter((t) => t !== tocEntry).map((t) => [t.name.toLowerCase(), t.html]));
        const pages: DdbPageInput[] = [];
        for (const ch of toc.chapters) {
          const html = bySlug.get(ch.slug.toLowerCase());
          if (html) pages.push({ chapter: ch, html });
        }
        if (pages.length) return { toc, pages };
      }
      // Fallback: treat every HTML file as a chapter in filename order
      const chapters = texts.map((t, idx) => ({
        title: t.name.replace(/^\d+[-_.\s]*/, "").replace(/[-_]+/g, " "),
        rawTitle: t.name,
        number: String(idx + 1).padStart(2, "0"),
        url: `https://www.dndbeyond.com/sources/dnd/${slugGuess}/${t.name}`,
        slug: t.name.toLowerCase(),
        headings: [],
      }));
      return {
        toc: {
          bookTitle: this.title || "Imported Book",
          bookSlug: slugGuess,
          bookUrl: `https://www.dndbeyond.com/sources/dnd/${slugGuess}`,
          chapters,
        },
        pages: texts.map((t, idx) => ({ chapter: chapters[idx], html: t.html })),
      };
    }

    if (!this.bookInput) throw new Error("Give a D&D Beyond book slug/URL or choose saved HTML files.");
    const { bookUrl, bookSlug } = normalizeBookUrl(this.bookInput);
    const desktop = getDesktopFs();
    const cacheRoot = desktop ? desktop.path.join(desktop.homedir, ".cache", "rpg-ddb") : undefined;
    const bookCacheDir = desktop && cacheRoot ? desktop.path.join(cacheRoot, "books", bookSlug) : undefined;

    // Path 2: Desktop cache (`~/.cache/rpg-ddb/books/<slug>`) with live `requestUrl` fallback
    let tocHtml: string | undefined;
    if (desktop && bookCacheDir) {
      const tocPath = desktop.path.join(bookCacheDir, "toc.html");
      if (desktop.fs.existsSync(tocPath)) {
        tocHtml = desktop.fs.readFileSync(tocPath, "utf8") as string;
      }
    }
    const headers = this.buildRequestHeaders();
    if (!tocHtml) {
      progress("Fetching table of contents", 0, 1);
      const res = await requestUrl({ url: bookUrl, headers, throw: false });
      if (res.status >= 400) {
        throw new Error(
          `Could not fetch ${bookUrl} (HTTP ${res.status}). Run "node scripts/ddb-import.mjs login ${bookSlug}" first or choose saved HTML files.`
        );
      }
      tocHtml = res.text;
    }

    const gate = detectPageGate(tocHtml, bookUrl);
    if (gate) {
      throw new Error(
        `D&D Beyond gated the contents page (${gate.message}). Sign in with "node scripts/ddb-import.mjs login ${bookSlug}" to cache the book locally.`
      );
    }

    const toc = parseToc(tocHtml, bookUrl);
    if (!toc.chapters.length) {
      throw new Error("No chapters found on the contents page.");
    }

    const filterTokens = this.chaptersFilter
      .split(",")
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean);

    const chaptersToRead = toc.chapters.filter((ch) => {
      if (filterTokens.length) {
        return filterTokens.some(
          (f) => ch.slug.toLowerCase() === f || (/^\d+$/.test(f) && Number(ch.number) === Number(f) && ch.number !== "")
        );
      }
      return !ch.skip || this.includeCredits;
    });

    const pages: DdbPageInput[] = [];
    for (let i = 0; i < chaptersToRead.length; i++) {
      if (this.cancelled) throw new Error("Import cancelled.");
      const ch = chaptersToRead[i];
      progress(`Reading ${ch.rawTitle || ch.title}`, i + 1, chaptersToRead.length);
      let html: string | undefined;
      if (desktop && bookCacheDir) {
        const chPath = desktop.path.join(bookCacheDir, "chapters", `${ch.slug}.html`);
        if (desktop.fs.existsSync(chPath)) {
          html = desktop.fs.readFileSync(chPath, "utf8") as string;
        }
      }
      if (!html) {
        const res = await requestUrl({ url: ch.url, headers, throw: false });
        if (res.status >= 400) {
          throw new Error(
            `Chapter "${ch.title}" returned HTTP ${res.status}. Cache it with "node scripts/ddb-import.mjs import ${bookSlug} …" or check your session.`
          );
        }
        html = res.text;
      }
      const chGate = detectPageGate(html, ch.url);
      if (chGate) {
        throw new Error(
          `Chapter "${ch.title}" is gated (${chGate.message}). Run "node scripts/ddb-import.mjs login ${bookSlug}" to authenticate.`
        );
      }
      pages.push({ chapter: ch, html, finalUrl: ch.url });
    }

    return { toc, pages, desktopCacheRoot: cacheRoot };
  }

  private async run(
    progress: (stage: string, done: number, total: number) => void,
    onAutoTitle: (title: string) => void
  ): Promise<void> {
    this.running = true;
    this.cancelled = false;
    try {
      const { toc, pages, desktopCacheRoot } = await this.loadTocAndPages(progress);
      const effectiveTitle = this.title || toc.bookTitle || "Imported Book";
      onAutoTitle(effectiveTitle);

      const adapter = this.app.vault.adapter;
      const made = new Set<string>();
      const ensureDir = async (p: string) => {
        const dir = p.split("/").slice(0, -1).join("/");
        if (!dir || made.has(dir)) return;
        const parts = dir.split("/");
        for (let i = 1; i <= parts.length; i++) {
          const sub = parts.slice(0, i).join("/");
          if (made.has(sub)) continue;
          if (!(await adapter.exists(sub))) await adapter.mkdir(sub);
          made.add(sub);
        }
      };

      const desktop = getDesktopFs();
      const headers = this.buildRequestHeaders();

      const fetchOneBytes = async (url: string): Promise<Uint8Array | null> => {
        if (!url) return null;
        if (desktop && desktopCacheRoot) {
          const key = await sha1Hex(url);
          const imagesDir = desktop.path.join(desktopCacheRoot, "images");
          if (desktop.fs.existsSync(imagesDir)) {
            for (const ext of ["webp", "png", "jpg", "jpeg", "avif", "bin"]) {
              const p = desktop.path.join(imagesDir, `${key}.${ext}`);
              if (desktop.fs.existsSync(p)) {
                const buf = desktop.fs.readFileSync(p) as Uint8Array;
                return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
              }
            }
          }
        }
        const res = await requestUrl({ url, headers, throw: false });
        if (res.status >= 400) return null;
        return new Uint8Array(res.arrayBuffer);
      };

      const host: DdbImportHost = {
        writeText: async (p, text) => {
          await ensureDir(p);
          await adapter.write(p, text);
        },
        writeBinary: async (p, bytes) => {
          await ensureDir(p);
          await adapter.writeBinary(
            p,
            bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer
          );
        },
        remove: async (p) => {
          if (await adapter.exists(p)) await adapter.remove(p);
        },
        rename: async (from, to) => {
          if (await adapter.exists(to)) {
            await adapter.remove(from);
            return;
          }
          await ensureDir(to);
          await adapter.rename(from, to);
        },
        listNotes: async (dir) => {
          const prefix = `${normalizePath(dir)}/`;
          return this.app.vault
            .getMarkdownFiles()
            .map((f) => f.path)
            .filter((p) => p.startsWith(prefix));
        },
        fetchImage: this.images
          ? async (url, fallbackUrl) => {
              const primary = await fetchOneBytes(url);
              if (primary) {
                const decoded = await decodeAndEncodeWebp(primary);
                if (decoded) return decoded;
              }
              if (fallbackUrl && fallbackUrl !== url) {
                const fb = await fetchOneBytes(fallbackUrl);
                if (fb) return decodeAndEncodeWebp(fb);
              }
              return null;
            }
          : undefined,
        progress,
        cancelled: () => this.cancelled,
      };

      const pictures =
        this.system && this.ownPictureFolders
          ? this.pictureFolders(fileName(effectiveTitle), fileName(this.game))
          : { banners: undefined, pictures: undefined, portraits: undefined };
      const source = this.game
        ? `From **${this.game}** "${effectiveTitle}"${this.publisher ? ` by **${this.publisher}**` : ""}.`
        : undefined;

      const registry = SystemRegistry.getInstance();
      const loaded = this.system
        ? ((await registry.loadSystemAsync(`${this.system}/config`).catch(() => null)) ??
          (await registry.loadSystemAsync(this.system).catch(() => null)))
        : null;
      const views = Object.keys((loaded as { ruleViews?: Record<string, unknown> } | null)?.ruleViews ?? {});
      const chapters = this.chaptersFilter
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
      const parent = normalizePath(this.folder || "/").replace(/^\/$/, "");

      const result = await importDdbBook(
        toc,
        pages,
        {
          ...DEFAULT_OPTIONS,
          title: effectiveTitle,
          chapters: chapters.length ? chapters : undefined,
          includeCredits: this.includeCredits,
          linkMode: this.linkMode,
          images: this.images,
          entities: this.entities,
          system: this.system || undefined,
          shelf: this.system ? this.shelf || undefined : undefined,
          source,
          marker: this.system ? this.marker : undefined,
          bannerFolder: pictures.banners,
          pictureFolder: pictures.pictures,
          portraitFolders: pictures.portraits,
          views,
          maxLines: this.maxLines,
        },
        host,
        parent
      );

      if (this.system) {
        registry.invalidateSystem(this.system);
        registry.invalidateSystem(`${this.system}/config`);
      }

      const entityTotal = Object.values(result.entities).reduce((a, b) => a + b, 0);
      new Notice(
        `Imported "${effectiveTitle}": ${result.notes} notes, ${result.tables} tables, ${result.images} pictures` +
          (entityTotal ? `, ${entityTotal} game entities` : "") +
          "." +
          (result.review.counts.fix || result.review.counts.check
            ? ` See "Import review" (${result.review.counts.fix} fix, ${result.review.counts.check} check).`
            : ""),
        10000
      );

      const index = this.app.vault.getAbstractFileByPath(`${result.folder}/${fileName(effectiveTitle)}.md`);
      this.close();
      if (index instanceof TFile) await this.app.workspace.getLeaf(false).openFile(index);
    } finally {
      this.running = false;
    }
  }
}
