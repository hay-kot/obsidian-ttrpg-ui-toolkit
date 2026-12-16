/**
 * Vocabulary notes: a note whose frontmatter has a `vocabulary` key explains one word
 * (an oak, a cairn, a ford) for a reader who doesn't know it. A link to such a note is
 * drawn as plain text, and only a long hover (or a tap) shows its card: the picture, the
 * word in the reader's language and a line saying what it is.
 *
 * ```yaml
 * vocabulary:
 *   translation: carvalho
 *   summary: A broad, slow-growing tree with lobed leaves and acorns.
 *   image: "[[oak-tree.jpg]]"
 *   credit: Photo by …, CC BY-SA 4.0, Wikimedia Commons
 * ```
 *
 * `vocabulary: true` is enough to mark a note; the card then shows its name alone.
 */

export interface VocabularyEntry {
  /** The word, as the note names it. */
  term: string;
  /** The word in the reader's language. */
  translation?: string;
  /** One or two sentences saying what it is. */
  summary?: string;
  /** The picture's link path (`oak-tree.jpg`), from a wikilink, an embed or a plain path. */
  image?: string;
  /** Who made the picture and its licence. */
  credit?: string;
}

const text = (v: unknown): string | undefined => {
  if (typeof v === "string") return v.trim() || undefined;
  if (Array.isArray(v)) {
    const joined = v.filter((x) => typeof x === "string" && x.trim()).join(", ");
    return joined || undefined;
  }
  return undefined;
};

/** `[[a.jpg|300]]`, `![[a.jpg]]` or `a.jpg` → `a.jpg`. */
export function imageLinkpath(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  const m = /^!?\[\[([^\]|#]+)(?:[|#][^\]]*)?\]\]$/.exec(raw.trim());
  const path = (m ? m[1] : raw).trim();
  return path || undefined;
}

/** The note's vocabulary entry, or null when its frontmatter doesn't mark it as one. */
export function vocabularyEntryOf(
  frontmatter: Record<string, unknown> | undefined | null,
  noteName: string
): VocabularyEntry | null {
  const v = frontmatter?.vocabulary;
  if (v === undefined || v === null || v === false) return null;
  const term = text(frontmatter?.term) ?? noteName;
  if (v === true || typeof v !== "object" || Array.isArray(v)) return { term };
  const o = v as Record<string, unknown>;
  return {
    term: text(o.term) ?? term,
    translation: text(o.translation),
    summary: text(o.summary),
    image: imageLinkpath(text(o.image)),
    credit: text(o.credit),
  };
}
