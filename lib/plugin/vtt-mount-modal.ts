/**
 * "Mount / unmount Universal VTT (.dd2vtt)": discover lightweight `*.vtt.json`
 * files and `.dd2vtt` bundles in the vault, assemble `.dd2vtt` on demand from
 * `<stem>.vtt.json` + its sibling map image (optionally transcoding WebP/JPEG
 * to PNG via canvas for legacy VTT importers), and unmount them afterward so
 * the vault stays compact.
 */

import { App, Modal, Notice, Setting, normalizePath } from "obsidian";
import { buildVttArtifactHtml, type VttArtifactLevel } from "lib/domains/battlemap/vtt-artifact";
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
import { parseVttMapData } from "lib/domains/battlemap/vtt-data";

interface VttFolderGroup {
  folder: string;
  metaPaths: string[];
  mountedPaths: string[];
  unsplitBundles: string[];
}

/** Decode any browser-supported image bytes (WebP/JPEG/PNG) and re-encode as PNG via Canvas. */
async function transcodeImageToPng(bytes: Uint8Array): Promise<Uint8Array> {
  const ext = detectImageExtension(bytes);
  if (ext === ".png") return bytes;

  const blob = new Blob([bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer], {
    type: imageMimeType(ext),
  });
  const url = URL.createObjectURL(blob);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("Failed to decode map image for PNG transcoding."));
      el.src = url;
    });
    const canvas = document.createElement("canvas");
    canvas.width = img.naturalWidth;
    canvas.height = img.naturalHeight;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Canvas 2D context unavailable.");
    ctx.drawImage(img, 0, 0);
    const pngBlob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("Failed to encode PNG."))), "image/png");
    });
    return new Uint8Array(await pngBlob.arrayBuffer());
  } finally {
    URL.revokeObjectURL(url);
  }
}

function parentFolder(filePath: string): string {
  const idx = filePath.lastIndexOf("/");
  return idx < 0 ? "" : filePath.slice(0, idx);
}

function fileName(filePath: string): string {
  const idx = filePath.lastIndexOf("/");
  return idx < 0 ? filePath : filePath.slice(idx + 1);
}

/** Assemble `<stem>.dd2vtt` beside `<stem>.vtt.json` using Obsidian's vault adapter. */
export async function mountVttInVault(app: App, vttJsonPath: string, asPng = false): Promise<string> {
  const adapter = app.vault.adapter;
  const rawJson = await adapter.read(vttJsonPath);
  const parsed = JSON.parse(rawJson) as VttSplitDocument;
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error(`Invalid .vtt.json file: ${vttJsonPath}`);
  }

  const candidates = resolveVttImageCandidates(vttJsonPath, parsed).map((c) => normalizePath(c));
  let imagePath: string | null = null;
  for (const cand of candidates) {
    if (await adapter.exists(cand)) {
      imagePath = cand;
      break;
    }
  }
  if (!imagePath) {
    throw new Error(`No sibling map image found for ${vttJsonPath}`);
  }

  const bin = await adapter.readBinary(imagePath);
  let bytes: Uint8Array = new Uint8Array(bin);
  if (asPng) bytes = await transcodeImageToPng(bytes);

  const bundle = assembleVttBundle(parsed, bytes);
  const outPath = normalizePath(vttMountedPath(vttJsonPath));
  await adapter.write(outPath, JSON.stringify(bundle));
  return outPath;
}

/** Remove a mounted `<stem>.dd2vtt` when its sibling `<stem>.vtt.json` exists. */
export async function unmountVttInVault(app: App, dd2vttPath: string): Promise<boolean> {
  const adapter = app.vault.adapter;
  const metaPath = normalizePath(vttSplitPath(dd2vttPath));
  if (!(await adapter.exists(metaPath))) return false;
  if (!(await adapter.exists(dd2vttPath))) return false;
  await adapter.remove(dd2vttPath);
  return true;
}

/** Split an existing `.dd2vtt` file into `<stem>.vtt.json` + sibling image and remove the `.dd2vtt`. */
export async function splitVttInVault(app: App, dd2vttPath: string, removeSource = true): Promise<string> {
  const adapter = app.vault.adapter;
  const rawJson = await adapter.read(dd2vttPath);
  const parsed = JSON.parse(rawJson) as Record<string, unknown>;
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error(`Invalid .dd2vtt file: ${dd2vttPath}`);
  }

  const folder = parentFolder(dd2vttPath);
  const stem = vttStem(fileName(dd2vttPath));
  let chosenImage: string | undefined;
  for (const ext of VTT_IMAGE_EXTENSIONS) {
    const cand = normalizePath(folder ? `${folder}/${stem}${ext}` : `${stem}${ext}`);
    if (await adapter.exists(cand)) {
      chosenImage = `${stem}${ext}`;
      break;
    }
  }

  const { metadata, imageBytes, detectedExt } = splitVttBundle(parsed, chosenImage);
  if (!chosenImage && imageBytes && detectedExt) {
    const imgName = `${stem}${detectedExt}`;
    const imgPath = normalizePath(folder ? `${folder}/${imgName}` : imgName);
    await adapter.writeBinary(
      imgPath,
      imageBytes.buffer.slice(imageBytes.byteOffset, imageBytes.byteOffset + imageBytes.byteLength) as ArrayBuffer
    );
    metadata.imageFile = imgName;
  }

  const metaPath = normalizePath(vttSplitPath(dd2vttPath));
  await adapter.write(metaPath, JSON.stringify(metadata));
  if (removeSource && (await adapter.exists(dd2vttPath))) {
    await adapter.remove(dd2vttPath);
  }
  return metaPath;
}

/** Scan the vault for `.vtt.json` metadata files and `.dd2vtt` bundles, grouped by folder. */
async function scanVttGroups(app: App): Promise<VttFolderGroup[]> {
  const adapter = app.vault.adapter;
  const files = app.vault.getFiles();
  const byFolder = new Map<string, VttFolderGroup>();
  const ensure = (folder: string): VttFolderGroup => {
    let g = byFolder.get(folder);
    if (!g) {
      g = { folder, metaPaths: [], mountedPaths: [], unsplitBundles: [] };
      byFolder.set(folder, g);
    }
    return g;
  };

  const metaSet = new Set<string>();
  for (const f of files) {
    if (isVttMetaPath(f.path)) {
      metaSet.add(f.path);
      const g = ensure(parentFolder(f.path));
      g.metaPaths.push(f.path);
      const mounted = normalizePath(vttMountedPath(f.path));
      if (await adapter.exists(mounted)) g.mountedPaths.push(mounted);
    }
  }
  for (const f of files) {
    if (isVttBundlePath(f.path)) {
      const meta = normalizePath(vttSplitPath(f.path));
      if (!metaSet.has(meta)) {
        const g = ensure(parentFolder(f.path));
        g.unsplitBundles.push(f.path);
      }
    }
  }

  return [...byFolder.values()]
    .map((g) => ({
      ...g,
      metaPaths: g.metaPaths.sort(),
      mountedPaths: g.mountedPaths.sort(),
      unsplitBundles: g.unsplitBundles.sort(),
    }))
    .sort((a, b) => a.folder.localeCompare(b.folder));
}

/** Export an interactive self-contained HTML artifact for all `.vtt.json` levels in a folder. */
export async function exportVttArtifactInVault(app: App, group: VttFolderGroup): Promise<string> {
  const adapter = app.vault.adapter;
  const levels: VttArtifactLevel[] = [];
  for (const metaPath of group.metaPaths) {
    const parsed = JSON.parse(await adapter.read(metaPath)) as VttSplitDocument;
    const vtt = parseVttMapData(parsed);
    if (!vtt) continue;
    const candidates = resolveVttImageCandidates(metaPath, parsed).map((c) => normalizePath(c));
    let imageDataUrl = "";
    for (const cand of candidates) {
      if (await adapter.exists(cand)) {
        const bytes = new Uint8Array(await adapter.readBinary(cand));
        const ext = detectImageExtension(bytes);
        imageDataUrl = `data:${imageMimeType(ext)};base64,${bytesToBase64(bytes)}`;
        break;
      }
    }
    const stem = vttStem(fileName(metaPath));
    levels.push({
      id: stem,
      name: stem.replace(/[-_]+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase()),
      cols: vtt.cols,
      rows: vtt.rows,
      scale: 5,
      imageDataUrl,
      vtt,
    });
  }
  if (levels.length === 0) throw new Error("No valid .vtt.json files found to export.");
  const folderName = group.folder ? (group.folder.split("/").pop() ?? "battlemap") : "battlemap";
  const title = folderName.replace(/[-_]+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
  const outPath = normalizePath(group.folder ? `${group.folder}/${folderName}-vtt.html` : `${folderName}-vtt.html`);
  const html = buildVttArtifactHtml({ title, levels });
  await adapter.write(outPath, html);
  return outPath;
}

/** Unmount every mounted `.dd2vtt` file in the vault that has a sibling `.vtt.json`. */
export async function unmountAllVttInVault(app: App): Promise<number> {
  const groups = await scanVttGroups(app);
  let removed = 0;
  for (const g of groups) {
    for (const p of g.mountedPaths) {
      if (await unmountVttInVault(app, p)) removed++;
    }
  }
  return removed;
}

export class VttMountModal extends Modal {
  private asPng = false;
  private busy = false;

  constructor(app: App) {
    super(app);
  }

  onOpen(): void {
    this.setTitle("Universal VTT (.dd2vtt) bundles");
    void this.render();
  }

  private async render(): Promise<void> {
    const { contentEl } = this;
    contentEl.empty();

    contentEl.createEl("p", {
      text: "Mount lightweight .vtt.json metadata + map artwork into .dd2vtt bundles for VTT import, or unmount them afterward to keep the vault small.",
    });

    new Setting(contentEl)
      .setName("PNG compatibility mode")
      .setDesc(
        "Transcode WebP/JPEG artwork to PNG when mounting (slower and larger; only needed for legacy VTT importers)."
      )
      .addToggle((t) =>
        t.setValue(this.asPng).onChange((v) => {
          this.asPng = v;
        })
      );

    const groups = await scanVttGroups(this.app);
    if (groups.length === 0) {
      contentEl.createEl("p", { text: "No .vtt.json or .dd2vtt files found in this vault." });
      return;
    }

    for (const group of groups) {
      const label = group.folder || "(vault root)";
      const parts: string[] = [];
      if (group.metaPaths.length > 0) {
        parts.push(`${group.metaPaths.length} map${group.metaPaths.length === 1 ? "" : "s"}`);
        parts.push(`${group.mountedPaths.length} mounted`);
      }
      if (group.unsplitBundles.length > 0) {
        parts.push(`${group.unsplitBundles.length} unsplit .dd2vtt`);
      }

      const row = new Setting(contentEl).setName(label).setDesc(parts.join(" · "));

      if (group.metaPaths.length > 0) {
        row.addButton((b) =>
          b
            .setButtonText("Mount")
            .setCta()
            .setDisabled(this.busy)
            .onClick(() => {
              void this.runAction(async () => {
                for (const p of group.metaPaths) {
                  await mountVttInVault(this.app, p, this.asPng);
                }
                new Notice(`Mounted ${group.metaPaths.length} .dd2vtt file(s) in ${label}.`);
              });
            })
        );
        row.addButton((b) =>
          b
            .setButtonText("Export HTML")
            .setDisabled(this.busy)
            .onClick(() => {
              void this.runAction(async () => {
                const out = await exportVttArtifactInVault(this.app, group);
                new Notice(`Exported interactive VTT artifact: ${out}`);
              });
            })
        );
      }

      if (group.mountedPaths.length > 0) {
        row.addButton((b) =>
          b
            .setButtonText("Unmount")
            .setDisabled(this.busy)
            .onClick(() => {
              void this.runAction(async () => {
                let count = 0;
                for (const p of group.mountedPaths) {
                  if (await unmountVttInVault(this.app, p)) count++;
                }
                new Notice(`Unmounted ${count} .dd2vtt file(s) in ${label}.`);
              });
            })
        );
      }

      if (group.unsplitBundles.length > 0) {
        row.addButton((b) =>
          b
            .setButtonText("Split")
            .setDisabled(this.busy)
            .onClick(() => {
              void this.runAction(async () => {
                for (const p of group.unsplitBundles) {
                  await splitVttInVault(this.app, p, true);
                }
                new Notice(`Split ${group.unsplitBundles.length} .dd2vtt file(s) in ${label}.`);
              });
            })
        );
      }
    }
  }

  private async runAction(fn: () => Promise<void>): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    try {
      await fn();
    } catch (err) {
      new Notice(`VTT error: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      this.busy = false;
      await this.render();
    }
  }

  onClose(): void {
    this.contentEl.empty();
  }
}
