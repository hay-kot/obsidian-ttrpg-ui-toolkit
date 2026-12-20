/**
 * Multi-variant `rpg spell` blocks (`=== theme: <Key>` and `=== downcast: <Key>`).
 *
 * Lets a single spell note hold full-fidelity `SpellBody` variants — each with
 * its own `circle`, `source`, `school`, `casting`, `range`, `components`,
 * `duration`, `style`, `summary`, `image`, `roll`, and full unindented Markdown
 * prose after `---` — while optionally inheriting shared top-level YAML fields.
 *
 * Pure: no Obsidian dependency and no I/O.
 */

import { parse as parseYaml } from "yaml";
import type { RollAspect } from "lib/domains/features/roll";
import { circleNumber } from "lib/domains/spells/derive-roll";
import { splitFenceBody } from "lib/utils/fence-split";

export type SpellVariantKind = "theme" | "downcast";

export interface SpellVariantBody {
  circle?: string;
  source?: unknown;
  school?: string;
  casting?: string;
  range?: string;
  components?: unknown;
  duration?: string;
  style?: unknown;
  summary?: string;
  text?: string;
  image?: string;
  name?: string;
  framed?: boolean | string;
  "frame-name"?: boolean | string;
  roll?: RollAspect;
}

export interface SpellVariant {
  /** Variant key from `=== theme: <key>` or `=== downcast: <key>`. */
  key: string;
  kind: SpellVariantKind;
  /** Complete resolved spell payload for this variant. */
  body: SpellVariantBody;
}

export interface SpellBody extends SpellVariantBody {
  /** Present when the `rpg spell` fence declares `=== theme:` / `=== downcast:` sections. */
  variants?: SpellVariant[];
}

export interface ResolveSpellVariantOpts {
  /** Persisted Long-Rest theme key from `casters.<Source>.themes[spellStem]`. */
  selectedTheme?: string;
  /** Magic sources in the caster's pool (`["Arcane"]`, `["Divine", "Wyrd"]`, …). */
  casterMagics?: string[];
  /** Magic styles declared on the caster or character (`["Fey", "Alkemancy"]`). */
  casterStyles?: string[];
  /** Highest spell circle currently unlocked by this caster (0 for none, 1..9 for slots). */
  maxCircle?: number;
}

export type ResolvedSpellMode = "theme" | "early-downcast";

export interface ResolvedSpellVariant {
  /** Effective `SpellVariantBody` to display and roll right now. */
  active: SpellVariantBody;
  /** Key of the active variant (`"Beast"`, `"Ooze"`, `"Gloaming"`, …). */
  activeKey: string;
  /** Selected or default Long-Rest theme variant. */
  themeVariant: SpellVariant;
  /** Theme variants this caster can attune to on a Long Rest (length > 1 shows switcher). */
  eligibleThemes: SpellVariant[];
  /** Optional lower-circle downcast variant attached to this spell (for inspection / lower-slot casting once baseCircle is unlocked). */
  downcastVariant?: SpellVariant;
  /** Circle of `downcastVariant` when present (1..8). */
  downcastCircle?: number;
  /** `"early-downcast"` before `baseCircle` unlocks; `"theme"` once `baseCircle` is unlocked. */
  mode: ResolvedSpellMode;
  /** Canonical circle of the selected theme (1..9, or 0 for cantrip). */
  baseCircle?: number;
  /** Circle actually used right now (`downcastCircle` during early-downcast, else `baseCircle`). */
  effectiveCircle?: number;
}

const SECTION_HEADER_RE = /^===\s*(theme|downcast)\s*:\s*(.+?)\s*$/i;

function bareToken(raw: unknown): string {
  let cur: unknown = raw;
  while (Array.isArray(cur)) cur = cur[0];
  if (typeof cur !== "string") return "";
  return cur.replace(/^\[\[/, "").replace(/\]\]$/, "").replace(/\.md$/, "").split("|")[0].trim();
}

/** Extract normalized magic source stems (`["Arcane", "Primordial"]`) from a `source` field. */
export function spellMagicSources(source: unknown): string[] {
  if (source == null) return [];
  const out: string[] = [];
  const push = (v: unknown) => {
    const stem = bareToken(v);
    if (stem && !out.includes(stem)) out.push(stem);
  };
  if (Array.isArray(source)) {
    for (const item of source) push(item);
  } else {
    push(source);
  }
  return out;
}

/**
 * Extract magic tradition stems (`["Divine"]`, `["Arcane", "Wyrd"]`) from a caster
 * `pool` expression such as `"[[Divine]]"`, `"#Primordial-Leveled"`, or `"#Arcane-Cantrip"`.
 */
export function extractPoolMagics(pool: string | undefined): string[] {
  if (!pool || !pool.trim()) return [];
  const out: string[] = [];
  for (const part of pool.split(",")) {
    const raw = part.trim();
    if (!raw || raw.startsWith("@")) continue;
    const cleaned = bareToken(raw.replace(/^#+/, ""))
      .replace(/-(leveled|cantrips?|rituals?)$/i, "")
      .trim();
    if (cleaned && !out.includes(cleaned)) out.push(cleaned);
  }
  return out;
}

/** Extract normalized lowercase style names from a `style` field. */
export function spellStyleNames(style: unknown): string[] {
  if (style == null) return [];
  const out: string[] = [];
  const visit = (v: unknown) => {
    if (v == null) return;
    if (Array.isArray(v)) {
      if (v.length === 1 && Array.isArray(v[0]) && v[0].length === 1 && typeof v[0][0] === "string") {
        const s = bareToken(v[0][0]).toLowerCase();
        if (s && !out.includes(s)) out.push(s);
        return;
      }
      for (const item of v) visit(item);
      return;
    }
    if (typeof v === "string") {
      for (const part of v.split(",")) {
        const s = bareToken(part).toLowerCase();
        if (s && !out.includes(s)) out.push(s);
      }
    }
  };
  visit(style);
  return out;
}

function parseSingleSegment(segment: string): SpellVariantBody | null {
  if (!segment || !segment.trim()) return {};
  const { yaml, text } = splitFenceBody(segment);
  const parsed: unknown = yaml.trim() ? parseYaml(yaml) : {};
  if (parsed == null) {
    return text !== undefined ? { text } : {};
  }
  if (typeof parsed !== "object" || Array.isArray(parsed)) {
    return null;
  }
  const body = { ...(parsed as Record<string, unknown>) } as SpellVariantBody;
  if (text !== undefined && !("text" in body)) {
    body.text = text;
  }
  return body;
}

/**
 * Parse a `rpg spell` fence body supporting both single-spell fences and
 * multi-section fences with `=== theme: <Key>` / `=== downcast: <Key>` headers.
 */
export function parseSpellFenceBody(source: string): SpellBody | null {
  if (!source || !source.trim()) return {};
  try {
    const lines = source.split("\n");
    const sections: Array<{ kind: SpellVariantKind; key: string; content: string }> = [];
    const headLines: string[] = [];
    let currentHeader: { kind: SpellVariantKind; key: string; lines: string[] } | null = null;

    for (const line of lines) {
      const m = SECTION_HEADER_RE.exec(line);
      if (m) {
        if (currentHeader) {
          sections.push({
            kind: currentHeader.kind,
            key: currentHeader.key,
            content: currentHeader.lines.join("\n"),
          });
        }
        currentHeader = {
          kind: m[1].toLowerCase() as SpellVariantKind,
          key: m[2].trim(),
          lines: [],
        };
      } else if (currentHeader) {
        currentHeader.lines.push(line);
      } else {
        headLines.push(line);
      }
    }
    if (currentHeader) {
      sections.push({
        kind: currentHeader.kind,
        key: currentHeader.key,
        content: currentHeader.lines.join("\n"),
      });
    }

    if (sections.length === 0) {
      return parseSingleSegment(source);
    }

    const headBody = parseSingleSegment(headLines.join("\n"));
    if (headBody === null) return null;

    // Shared defaults exclude prose/name/roll when the head itself is a full base spell
    // with `---` prose followed by an appended `=== downcast:` section.
    const headIsStandaloneBase = Boolean(headBody.text && headBody.text.trim().length > 0);
    const sharedDefaults: SpellVariantBody = headIsStandaloneBase
      ? {
          ...(headBody.source !== undefined ? { source: headBody.source } : {}),
          ...(headBody.school !== undefined ? { school: headBody.school } : {}),
          ...(headBody.casting !== undefined ? { casting: headBody.casting } : {}),
          ...(headBody.range !== undefined ? { range: headBody.range } : {}),
          ...(headBody.components !== undefined ? { components: headBody.components } : {}),
          ...(headBody.duration !== undefined ? { duration: headBody.duration } : {}),
          ...(headBody.style !== undefined ? { style: headBody.style } : {}),
        }
      : { ...headBody };

    const variants: SpellVariant[] = [];
    if (headIsStandaloneBase) {
      variants.push({
        key: headBody.name?.trim() || "Canonical",
        kind: "theme",
        body: { ...headBody },
      });
    }

    for (const sec of sections) {
      const secBody = parseSingleSegment(sec.content);
      if (secBody === null) return null;
      const merged: SpellVariantBody = {
        ...sharedDefaults,
        ...secBody,
      };
      // Downcast is strictly casting the base spell with a lower-circle slot using adapted
      // rules; spending a higher-circle slot casts the normal version, so downcast never upcasts.
      if (sec.kind === "downcast" && merged.roll?.upcast !== undefined) {
        const rollWithoutUpcast = { ...merged.roll };
        delete rollWithoutUpcast.upcast;
        merged.roll = rollWithoutUpcast;
      }
      variants.push({
        key: sec.key,
        kind: sec.kind,
        body: merged,
      });
    }

    const primary = variants.find((v) => v.kind === "theme") ?? variants[0];
    if (!primary) return headBody;

    return {
      ...primary.body,
      variants,
    };
  } catch {
    return null;
  }
}

/** Return normalized variants for any `SpellBody` (wrapping single-variant spells cleanly). */
export function spellVariantsOf(body: SpellBody | undefined, fallbackKey = "Standard"): SpellVariant[] {
  if (!body) return [];
  const resolvedFallback = fallbackKey && fallbackKey !== "Canonical" ? fallbackKey : "Standard";
  if (Array.isArray(body.variants) && body.variants.length > 0) {
    return body.variants.map((v) =>
      v.key === "Canonical"
        ? {
            ...v,
            key: v.body.name?.trim() || resolvedFallback,
          }
        : v
    );
  }
  const rest: SpellBody = { ...body };
  delete rest.variants;
  return [
    {
      key: rest.name?.trim() || resolvedFallback,
      kind: "theme",
      body: rest,
    },
  ];
}

/**
 * Return every distinct `SpellVariantBody` inside a `SpellBody` so compendium
 * indexers (`extraTagsFor`) register every theme and downcast's `(source, circle)` tags.
 */
export function spellIndexEntriesOf(body: SpellBody | undefined): SpellVariantBody[] {
  return spellVariantsOf(body).map((v) => v.body);
}

function variantMatchesCasterPool(
  variantBody: SpellVariantBody,
  casterMagics: string[] | undefined,
  casterStyles: string[] | undefined
): boolean {
  if ((!casterMagics || casterMagics.length === 0) && (!casterStyles || casterStyles.length === 0)) {
    return true;
  }
  const vMagics = spellMagicSources(variantBody.source).map((s) => s.toLowerCase());
  const wantMagics = (casterMagics ?? []).map((s) => bareToken(s).toLowerCase()).filter(Boolean);
  if (wantMagics.length > 0 && vMagics.some((m) => wantMagics.includes(m))) {
    return true;
  }
  const vStyles = spellStyleNames(variantBody.style);
  const wantStyles = (casterStyles ?? []).map((s) => bareToken(s).toLowerCase()).filter(Boolean);
  if (wantStyles.length > 0 && vStyles.some((st) => wantStyles.includes(st))) {
    return true;
  }
  return wantMagics.length === 0 && wantStyles.length === 0;
}

/**
 * Resolve which variant (`theme` or `early-downcast`) is active for a given caster,
 * along with eligible Long-Rest theme choices and any inspectable lower-circle downcast.
 */
export function resolveSpellVariantForCaster(
  body: SpellBody,
  opts: ResolveSpellVariantOpts = {},
  fallbackKey = "Canonical"
): ResolvedSpellVariant {
  const all = spellVariantsOf(body, fallbackKey);
  const allThemes = all.filter((v) => v.kind === "theme");
  const allDowncasts = all.filter((v) => v.kind === "downcast");

  const hasCasterFilter =
    Boolean(opts.casterMagics && opts.casterMagics.some((m) => bareToken(m).length > 0)) ||
    Boolean(opts.casterStyles && opts.casterStyles.some((s) => bareToken(s).length > 0));

  const poolThemes = hasCasterFilter
    ? allThemes.filter((v) => variantMatchesCasterPool(v.body, opts.casterMagics, opts.casterStyles))
    : allThemes;
  const poolDowncasts = hasCasterFilter
    ? allDowncasts.filter((v) => variantMatchesCasterPool(v.body, opts.casterMagics, opts.casterStyles))
    : allDowncasts;

  // Cross-tradition downcast (e.g. Primordial caster on Revivify [3rd Divine] + Revive Beast [2nd Primordial]):
  // when no theme matches the caster's pool/style, but a downcast variant does, that downcast IS this
  // caster's canonical spell at its own circle across all levels.
  if (hasCasterFilter && poolThemes.length === 0 && poolDowncasts.length > 0) {
    const selectedNorm = opts.selectedTheme?.trim().toLowerCase();
    const chosen =
      (selectedNorm ? poolDowncasts.find((v) => v.key.toLowerCase() === selectedNorm) : undefined) ?? poolDowncasts[0];
    const c = circleNumber(chosen.body.circle);
    return {
      active: chosen.body,
      activeKey: chosen.key,
      themeVariant: chosen,
      eligibleThemes: poolDowncasts,
      downcastVariant: undefined,
      downcastCircle: undefined,
      mode: "theme",
      baseCircle: c,
      effectiveCircle: c,
    };
  }

  // When neither themes nor downcasts matched (e.g. a subclass-granted out-of-pool spell),
  // allow all themes/downcasts so granted spells still resolve cleanly.
  const candidateThemes = poolThemes.length > 0 ? poolThemes : allThemes;
  const rawDowncast = poolThemes.length > 0 ? poolDowncasts[0] : (poolDowncasts[0] ?? allDowncasts[0]);

  const unlockedThemes =
    opts.maxCircle !== undefined
      ? candidateThemes.filter((v) => {
          const c = circleNumber(v.body.circle);
          return c === undefined || c <= opts.maxCircle!;
        })
      : candidateThemes;

  const eligibleThemes = unlockedThemes.length > 0 ? unlockedThemes : candidateThemes;
  const fallbackTheme = eligibleThemes[0] ??
    candidateThemes[0] ??
    all[0] ?? {
      key: fallbackKey,
      kind: "theme" as const,
      body,
    };

  const selectedNorm = opts.selectedTheme?.trim().toLowerCase();
  const themeVariant =
    (selectedNorm
      ? (eligibleThemes.find((v) => v.key.toLowerCase() === selectedNorm) ??
        candidateThemes.find((v) => v.key.toLowerCase() === selectedNorm) ??
        allThemes.find((v) => v.key.toLowerCase() === selectedNorm))
      : undefined) ?? fallbackTheme;

  const baseCircle = circleNumber(themeVariant.body.circle);
  const rawDowncastCircle = rawDowncast ? circleNumber(rawDowncast.body.circle) : undefined;
  const validLowerDowncast =
    rawDowncast && rawDowncastCircle !== undefined && (baseCircle === undefined || rawDowncastCircle < baseCircle)
      ? rawDowncast
      : undefined;
  const downcastCircle = validLowerDowncast ? rawDowncastCircle : undefined;

  // Before the caster unlocks `baseCircle`, if only the lower-circle downcast fits `maxCircle`,
  // activate the downcast directly as the spell's effective form.
  if (
    opts.maxCircle !== undefined &&
    baseCircle !== undefined &&
    baseCircle > opts.maxCircle &&
    validLowerDowncast &&
    downcastCircle !== undefined &&
    downcastCircle <= opts.maxCircle
  ) {
    return {
      active: validLowerDowncast.body,
      activeKey: validLowerDowncast.key,
      themeVariant,
      eligibleThemes: unlockedThemes,
      downcastVariant: validLowerDowncast,
      downcastCircle,
      mode: "early-downcast",
      baseCircle,
      effectiveCircle: downcastCircle,
    };
  }

  // Once `baseCircle` is unlocked, the canonical/selected theme is always the primary spell;
  // `downcastVariant` remains attached solely for inspecting downcast rules and lower-slot rolls.
  return {
    active: themeVariant.body,
    activeKey: themeVariant.key,
    themeVariant,
    eligibleThemes,
    downcastVariant: validLowerDowncast,
    downcastCircle,
    mode: "theme",
    baseCircle,
    effectiveCircle: baseCircle,
  };
}
