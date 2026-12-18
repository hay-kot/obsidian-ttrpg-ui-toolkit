/**
 * Universal VTT (`.dd2vtt`) split and assembly helpers.
 *
 * A Universal VTT file embeds the full battle-map artwork as a base64 string
 * (`"image"`), duplicating the sibling map image and inflating git vaults.
 * Keeping metadata in `<stem>.vtt.json` (`"imageFile": "<stem>.webp"`) cuts a
 * multi-level map from tens of megabytes to a few kilobytes while preserving
 * walls (`line_of_sight`), doors (`portals`), lights, environment, and grid
 * resolution. `.dd2vtt` bundles are assembled ("mounted") on demand and removed
 * ("unmounted") afterward.
 */

export const VTT_META_SUFFIX = ".vtt.json";
export const VTT_BUNDLE_SUFFIX = ".dd2vtt";
export const VTT_IMAGE_EXTENSIONS = [".webp", ".png", ".jpg", ".jpeg"] as const;

export type VttImageExtension = ".png" | ".webp" | ".jpg";

export interface VttSplitDocument {
  format?: number;
  resolution?: {
    map_origin?: { x: number; y: number };
    map_size?: { x: number; y: number };
    pixels_per_grid?: number;
  };
  line_of_sight?: unknown[];
  portals?: unknown[];
  lights?: unknown[];
  environment?: Record<string, unknown>;
  /** Relative filename of the sibling map artwork (e.g. `oakkeep-L1-grounds.webp`). */
  imageFile?: string;
  [key: string]: unknown;
}

export interface VttBundleDocument extends Omit<VttSplitDocument, "imageFile"> {
  image: string;
}

export interface SplitVttResult {
  metadata: VttSplitDocument;
  imageBytes: Uint8Array | null;
  detectedExt: VttImageExtension | null;
}

/** Detect PNG, WebP, or JPEG from file magic bytes; defaults to `.png`. */
export function detectImageExtension(bytes: Uint8Array): VttImageExtension {
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return ".png";
  }
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return ".webp";
  }
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return ".jpg";
  }
  return ".png";
}

/** MIME type matching a detected image extension. */
export function imageMimeType(ext: string): string {
  switch (ext.toLowerCase()) {
    case ".webp":
      return "image/webp";
    case ".jpg":
    case ".jpeg":
      return "image/jpeg";
    default:
      return "image/png";
  }
}

/** Encode bytes to standard base64 (works in both Node and browser/Obsidian). */
export function bytesToBase64(bytes: Uint8Array): string {
  const maybeBuffer = (globalThis as { Buffer?: typeof Buffer }).Buffer;
  if (typeof maybeBuffer !== "undefined") {
    return maybeBuffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString("base64");
  }
  const CHUNK = 0x8000;
  let binary = "";
  for (let i = 0; i < bytes.length; i += CHUNK) {
    const slice = bytes.subarray(i, Math.min(i + CHUNK, bytes.length));
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

/** Decode standard base64 to bytes (works in both Node and browser/Obsidian). */
export function base64ToBytes(base64: string): Uint8Array {
  const clean = base64.replace(/\s+/g, "");
  const maybeBuffer = (globalThis as { Buffer?: typeof Buffer }).Buffer;
  if (typeof maybeBuffer !== "undefined") {
    const buf = maybeBuffer.from(clean, "base64");
    return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
  }
  const binary = atob(clean);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}

export function isVttMetaPath(filePath: string): boolean {
  return filePath.toLowerCase().endsWith(VTT_META_SUFFIX);
}

export function isVttBundlePath(filePath: string): boolean {
  return filePath.toLowerCase().endsWith(VTT_BUNDLE_SUFFIX);
}

/** Split a slash-normalized vault path into `[dir, base]`. */
function splitDirBase(filePath: string): [string, string] {
  const normalized = filePath.replace(/\\/g, "/");
  const idx = normalized.lastIndexOf("/");
  if (idx < 0) return ["", normalized];
  return [normalized.slice(0, idx), normalized.slice(idx + 1)];
}

function joinVaultPath(dir: string, rel: string): string {
  const cleanRel = rel.replace(/\\/g, "/").replace(/^\.\//, "");
  if (!dir) return cleanRel;
  const parts = [...dir.split("/").filter(Boolean), ...cleanRel.split("/").filter(Boolean)];
  const resolved: string[] = [];
  for (const part of parts) {
    if (part === ".") continue;
    if (part === "..") resolved.pop();
    else resolved.push(part);
  }
  return resolved.join("/");
}

/** Strip `.vtt.json` or `.dd2vtt` from a filename or path. */
export function vttStem(filePath: string): string {
  if (isVttMetaPath(filePath)) return filePath.slice(0, -VTT_META_SUFFIX.length);
  if (isVttBundlePath(filePath)) return filePath.slice(0, -VTT_BUNDLE_SUFFIX.length);
  return filePath;
}

/** `folder/map.vtt.json` -> `folder/map.dd2vtt`. */
export function vttMountedPath(vttJsonPath: string): string {
  return `${vttStem(vttJsonPath)}${VTT_BUNDLE_SUFFIX}`;
}

/** `folder/map.dd2vtt` -> `folder/map.vtt.json`. */
export function vttSplitPath(dd2vttPath: string): string {
  return `${vttStem(dd2vttPath)}${VTT_META_SUFFIX}`;
}

/**
 * Candidate vault-relative image paths for a `.vtt.json` file, ordered by
 * priority: explicit `imageFile` first, then sibling `.webp`, `.png`, `.jpg`, `.jpeg`.
 */
export function resolveVttImageCandidates(vttJsonPath: string, data: VttSplitDocument): string[] {
  const [dir, base] = splitDirBase(vttJsonPath);
  const candidates: string[] = [];
  if (typeof data.imageFile === "string" && data.imageFile.trim()) {
    candidates.push(joinVaultPath(dir, data.imageFile.trim()));
  }
  const stem = vttStem(base);
  for (const ext of VTT_IMAGE_EXTENSIONS) {
    const cand = joinVaultPath(dir, `${stem}${ext}`);
    if (!candidates.includes(cand)) candidates.push(cand);
  }
  return candidates;
}

/** Assemble a `.dd2vtt` JSON object from split metadata and image bytes. */
export function assembleVttBundle(metadata: VttSplitDocument, imageBytes: Uint8Array): VttBundleDocument {
  const rest: Record<string, unknown> = { ...metadata };
  delete rest.imageFile;
  return {
    ...rest,
    image: bytesToBase64(imageBytes),
  };
}

/** Split a `.dd2vtt` JSON object into lightweight metadata + decoded image bytes. */
export function splitVttBundle(bundle: Record<string, unknown>, preferredImageFile?: string): SplitVttResult {
  const { image, ...rest } = bundle;
  let imageBytes: Uint8Array | null = null;
  let detectedExt: VttImageExtension | null = null;
  if (typeof image === "string" && image.length > 0) {
    imageBytes = base64ToBytes(image);
    detectedExt = detectImageExtension(imageBytes);
  }
  const metadata: VttSplitDocument = { ...rest };
  if (preferredImageFile) {
    metadata.imageFile = preferredImageFile;
  }
  return { metadata, imageBytes, detectedExt };
}
