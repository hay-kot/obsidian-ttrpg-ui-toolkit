import type { ImportResult } from "../pdf-import/pipeline";
import type { ImportOptions } from "../pdf-import/types";

export type { ImportResult };

export interface DdbTocHeading {
  title: string;
  anchor?: string;
}

export interface DdbTocChapter {
  /** Cleaned chapter title (`Fool`, `Key`, `Appendix A: The Deck of Many Things`). */
  title: string;
  /** Raw title as listed on the contents page (`Ch. 1: Fool`). */
  rawTitle: string;
  /** Two-digit chapter number (`01`, `02`), or empty for appendices and unnumbered sections. */
  number: string;
  /** Canonical chapter URL on D&D Beyond. */
  url: string;
  /** Last path segment of the chapter URL (`fool`, `key`). */
  slug: string;
  /** Subheadings listed under this chapter on the contents page. */
  headings: DdbTocHeading[];
  /** Skipped by default (such as Credits), unless explicitly requested. */
  skip?: boolean;
}

export interface DdbToc {
  bookTitle: string;
  bookSlug: string;
  bookUrl: string;
  coverUrl?: string;
  chapters: DdbTocChapter[];
}

export interface DdbPageInput {
  chapter: DdbTocChapter;
  html: string;
  finalUrl?: string;
}

export interface DdbImageSource {
  /** Temporary asset filename referenced by `Block` (`ch01-img001.img`). */
  key: string;
  /** Full-resolution artwork URL (lightbox target when available). */
  url: string;
  /** Thumbnail fallback URL when the lightbox target fails. */
  fallbackUrl?: string;
  wide: boolean;
  alt?: string;
}

export type DdbLinkMode = "vault" | "all" | "none";

export interface DdbImportOptions extends ImportOptions {
  /** Filter chapters to import by chapter number (`1`, `02`) or slug (`key`, `sage`). */
  chapters?: string[];
  /** Include unnumbered Credits / Front Matter pages normally skipped. */
  includeCredits?: boolean;
  /**
   * How D&D Beyond tooltips and intra-book links become `[[wikilinks]]`:
   * - `vault` (default when `system` is set): intra-book links + entities/concepts found in the vault or this book
   * - `all` (default when `system` is unset): all D&D Beyond entity/rule tooltips become `[[wikilinks]]`
   * - `none`: plain text only
   */
  linkMode?: DdbLinkMode;
}

export interface DecodedRaster {
  width: number;
  height: number;
  bytes: Uint8Array;
  ext: string;
}

export interface DdbImportHost {
  writeText(path: string, text: string): Promise<void>;
  writeBinary(path: string, bytes: Uint8Array): Promise<void>;
  remove(path: string): Promise<void>;
  rename(from: string, to: string): Promise<void>;
  listNotes?(dir: string): Promise<string[]>;
  /** Downloads an image URL (with fallback) and returns encoded WebP/PNG/JPEG bytes + dimensions. */
  fetchImage?(url: string, fallbackUrl?: string): Promise<DecodedRaster | null>;
  progress?(stage: string, done: number, total: number): void;
  event?(name: string, data: Record<string, unknown>): void;
  debug?(what: string, data: unknown): void;
  cancelled?(): boolean;
}
