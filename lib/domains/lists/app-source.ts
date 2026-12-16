/**
 * Production {@link ListSource} adapter backed by the Obsidian vault.
 *
 * Folder resolution mirrors `render-tab-group.tsx::expandFolderHeading`
 * (exact path or path-suffix match against loaded folders); files are read
 * through `cachedRead`; fallback fields come from the metadata cache.
 *
 * Kept separate from `resolve-entries.ts` so the resolver core stays
 * Obsidian-free and unit-testable.
 */

import { App, TAbstractFile, TFile, TFolder } from "obsidian";
import { findAllFences, type FenceInfo, type ListFile, type ListSource } from "./resolve-entries";

interface AppListCache {
  folders: Map<string, ListFile[]>;
  fences: Map<string, { mtime: number; promise: Promise<FenceInfo[] | null> }>;
  source: ListSource;
}

const APP_LIST_CACHE = new WeakMap<App, AppListCache>();

function isFolder(f: unknown): f is TFolder {
  return f instanceof TFolder || (!!f && typeof f === "object" && Array.isArray((f as TFolder).children));
}

function isMdFile(f: unknown): f is TFile {
  return (
    (f instanceof TFile ||
      (!!f &&
        typeof f === "object" &&
        typeof (f as TFile).extension === "string" &&
        typeof (f as TFile).basename === "string")) &&
    (f as TFile).extension === "md"
  );
}

function scanFolderFiles(app: App, folderTarget: string): ListFile[] {
  const clean = folderTarget.replace(/^\/+/, "").replace(/\/+$/, "");
  let folder: TFolder | null = null;
  const exact = app.vault.getAbstractFileByPath(clean);
  if (isFolder(exact)) {
    folder = exact;
  } else {
    const suffix = "/" + clean;
    for (const f of app.vault.getAllLoadedFiles()) {
      if (isFolder(f) && (f.path === clean || f.path.endsWith(suffix))) {
        folder = f;
        break;
      }
    }
  }
  if (!folder) return [];
  const out: ListFile[] = [];
  const walk = (dir: TFolder): void => {
    for (const child of dir.children) {
      if (isMdFile(child)) {
        out.push({ path: child.path, basename: child.basename });
      } else if (isFolder(child)) {
        walk(child);
      }
    }
  };
  walk(folder);
  return out.sort((a, b) => a.basename.localeCompare(b.basename));
}

export function appListSource(app: App): ListSource {
  const existing = APP_LIST_CACHE.get(app);
  if (existing) return existing.source;

  const folders = new Map<string, ListFile[]>();
  const fences = new Map<string, { mtime: number; promise: Promise<FenceInfo[] | null> }>();

  // Subscribe once per App to keep cached folder walks & parsed fence heads fresh.
  const vaultAny = app.vault as unknown as { on?: (evt: string, cb: (...args: unknown[]) => void) => unknown };
  if (typeof vaultAny.on === "function") {
    vaultAny.on("create", (f: unknown) => {
      folders.clear();
      if (f && typeof (f as TAbstractFile).path === "string") fences.delete((f as TAbstractFile).path);
    });
    vaultAny.on("delete", (f: unknown) => {
      folders.clear();
      if (f && typeof (f as TAbstractFile).path === "string") fences.delete((f as TAbstractFile).path);
    });
    vaultAny.on("rename", (f: unknown, oldPath: unknown) => {
      folders.clear();
      if (typeof oldPath === "string") fences.delete(oldPath);
      if (f && typeof (f as TAbstractFile).path === "string") fences.delete((f as TAbstractFile).path);
    });
    vaultAny.on("modify", (f: unknown) => {
      if (f && typeof (f as TAbstractFile).path === "string") fences.delete((f as TAbstractFile).path);
    });
  }

  const source: ListSource = {
    listFolderFiles(folderTarget: string): ListFile[] {
      const hit = folders.get(folderTarget);
      if (hit) return hit;
      const scanned = scanFolderFiles(app, folderTarget);
      folders.set(folderTarget, scanned);
      return scanned;
    },

    resolveFile(target: string, sourcePath: string): ListFile | null {
      const file = app.metadataCache.getFirstLinkpathDest(target, sourcePath);
      return isMdFile(file) ? { path: file.path, basename: file.basename } : null;
    },

    async read(path: string): Promise<string | null> {
      const file = app.vault.getAbstractFileByPath(path);
      if (!isMdFile(file)) return null;
      try {
        return await app.vault.cachedRead(file);
      } catch {
        return null;
      }
    },

    frontmatter(path: string): Record<string, unknown> | undefined {
      return app.metadataCache.getCache(path)?.frontmatter as Record<string, unknown> | undefined;
    },

    fences(path: string): Promise<FenceInfo[] | null> {
      const file = app.vault.getAbstractFileByPath(path);
      if (!isMdFile(file)) return Promise.resolve(null);
      const mtime = file.stat?.mtime ?? 0;
      const hit = fences.get(path);
      if (hit && hit.mtime === mtime) return hit.promise;
      const promise = app.vault
        .cachedRead(file)
        .then((content) => findAllFences(content))
        .catch(() => null);
      fences.set(path, { mtime, promise });
      return promise;
    },
  };

  APP_LIST_CACHE.set(app, { folders, fences, source });
  return source;
}
