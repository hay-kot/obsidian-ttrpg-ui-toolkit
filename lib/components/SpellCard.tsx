import { ArrowDown } from "lucide-react";
import * as React from "react";
import { CardFrame } from "lib/components/card-frame/CardFrame";
import { spellVariantsOf, type SpellBody, type SpellVariant, type SpellVariantBody } from "lib/domains/spells/variants";
import { frameSpec } from "lib/services/card-frame-config";
import { Markdown } from "./markdown";

export type { SpellBody, SpellVariant, SpellVariantBody };

/** Strip wikilink delimiters / md extension / pipe alias from a ref. */
function bareStem(raw: unknown): string {
  let v: unknown = raw;
  while (Array.isArray(v)) v = v[0];
  if (typeof v !== "string") return "";
  return v.replace(/^\[\[/, "").replace(/\]\]$/, "").replace(/\.md$/, "").split("|")[0].trim();
}

/** Format an array or scalar into a comma-joined label for the stats
 *  row. Each element goes through `bareStem` so `[[Divine]]` renders as
 *  `Divine`. Used by stats fields (components, style) where link
 *  behaviour isn't wanted. */
function joinLabels(value: unknown): string {
  if (value == null) return "";
  if (Array.isArray(value)) {
    const parts: string[] = [];
    for (const v of value) {
      const s = bareStem(v);
      if (s) parts.push(s);
      else if (typeof v === "string" && v.trim()) parts.push(v.trim());
    }
    return parts.join(", ");
  }
  if (typeof value === "string") return value.trim();
  if (typeof value === "number") return String(value);
  return "";
}

/** Flatten a `source` (magic source) value into a list of bare stems
 *  suitable for emitting as Obsidian internal-links. Handles the
 *  nested-array shape YAML produces for unquoted `[[Foo]]`. */
function normaliseMagicSource(value: unknown): string[] {
  if (value == null) return [];
  const out: string[] = [];
  const push = (v: unknown) => {
    const stem = bareStem(v);
    if (stem && !out.includes(stem)) out.push(stem);
  };
  if (Array.isArray(value)) {
    for (const v of value) push(v);
  } else {
    push(value);
  }
  return out;
}

export interface SpellCardProps {
  body: SpellBody;
  /** Path used to resolve relative wikilinks in the description / image. */
  sourcePath: string;
  /**
   * When provided, renders the spell name as a card header. Standalone
   * `rpg spell` blocks omit it (the host note's H1 already serves as the
   * heading); `.spell()` imports pass the spell name so a stack of cards
   * stays identifiable.
   */
  title?: string;
  /** Optional initial variant key (`"Ooze"`, `"Gloaming"`, …) when rendering a multi-variant spell. */
  initialVariant?: string;
}

let spellCardInstanceCounter = 0;

/** Compact circle badge label (`"4th-Circle"` → `"4th"`, `"Cantrip"` → `"Cantrip"`). */
function shortCircleBadge(raw: string | undefined): string {
  if (!raw) return "";
  const t = raw.trim();
  if (/^cantrips?$/i.test(t)) return "Cantrip";
  const m = t.match(/^(\d+(?:st|nd|rd|th))/i);
  if (m) return /ritual/i.test(t) ? `${m[1]} Rit.` : m[1];
  return t;
}

/** Stripline: optional distinct variant name, circle, magic-source internal-links, then `(School)`. */
function Stripline({
  body,
  variantTitle,
}: {
  body: SpellVariantBody;
  variantTitle?: string;
}): React.ReactElement | null {
  const refs = normaliseMagicSource(body.source);
  if (!variantTitle && !body.circle && refs.length === 0 && !body.school) return null;

  const parts: React.ReactNode[] = [];
  const pushSep = () => {
    if (parts.length > 0) parts.push(<React.Fragment key={`sep${parts.length}`}>, </React.Fragment>);
  };
  if (body.circle) {
    parts.push(<React.Fragment key="circle">{body.circle}</React.Fragment>);
  }
  refs.forEach((ref, i) => {
    pushSep();
    parts.push(
      <a key={`src${i}`} className="internal-link" href={ref} data-href={ref}>
        {ref}
      </a>
    );
  });

  return (
    <p className="rpg-spell-stripline">
      {variantTitle ? (
        <>
          <strong className="rpg-spell-variant-title">{variantTitle}</strong>
          {parts.length > 0 || body.school ? <span className="rpg-spell-stripline__dash">{" — "}</span> : null}
        </>
      ) : null}
      {parts}
      {body.school ? ` (${body.school})` : null}
    </p>
  );
}

export function SpellCard({ body, sourcePath, title, initialVariant }: SpellCardProps): React.ReactElement {
  const hostStem = React.useMemo(
    () => title ?? sourcePath.split("/").pop()?.replace(/\.md$/, "") ?? "Standard",
    [title, sourcePath]
  );
  const variants = React.useMemo(() => spellVariantsOf(body, hostStem), [body, hostStem]);
  const hasVariants = variants.length > 1;

  const resolveInitialKey = React.useCallback(() => {
    if (initialVariant) {
      const want = initialVariant.trim().toLowerCase();
      const found = variants.find((v) => v.key.toLowerCase() === want);
      if (found) return found.key;
    }
    return variants[0]?.key ?? "Standard";
  }, [initialVariant, variants]);

  const [selectedKey, setSelectedKey] = React.useState<string>(resolveInitialKey);
  React.useEffect(() => {
    setSelectedKey(resolveInitialKey());
  }, [resolveInitialKey]);

  const tabRefs = React.useRef<Array<HTMLButtonElement | null>>([]);
  const instanceId = React.useMemo(() => {
    spellCardInstanceCounter += 1;
    return `rpg-spell-${spellCardInstanceCounter}`;
  }, []);

  const activeIndex = Math.max(
    0,
    variants.findIndex((v) => v.key === selectedKey)
  );
  const activeVariant: SpellVariant | undefined = variants[activeIndex] ?? variants[0];
  const active: SpellVariantBody = activeVariant ? activeVariant.body : body;

  const distinctCircles = React.useMemo(() => {
    const set = new Set(variants.map((v) => (v.body.circle ?? "").trim().toLowerCase()).filter(Boolean));
    return set.size > 1;
  }, [variants]);
  const hasDowncast = React.useMemo(() => variants.some((v) => v.kind === "downcast"), [variants]);
  const barLabel = hasDowncast ? "Variants" : "Themes";

  const onTabKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>, idx: number) => {
    if (!hasVariants) return;
    let nextIdx = -1;
    if (e.key === "ArrowRight") nextIdx = (idx + 1) % variants.length;
    else if (e.key === "ArrowLeft") nextIdx = (idx - 1 + variants.length) % variants.length;
    else if (e.key === "Home") nextIdx = 0;
    else if (e.key === "End") nextIdx = variants.length - 1;
    if (nextIdx >= 0) {
      e.preventDefault();
      const target = variants[nextIdx];
      if (target) {
        setSelectedKey(target.key);
        tabRefs.current[nextIdx]?.focus();
      }
    }
  };

  const stats: Array<[string, string]> = [];
  const addStat = (label: string, value: unknown) => {
    const str = typeof value === "string" ? value.trim() : joinLabels(value);
    if (str) stats.push([label, str]);
  };
  addStat("Casting Time", active.casting);
  addStat("Range", active.range);
  addStat("Components", active.components);
  addStat("Duration", active.duration);
  if (active.style) {
    const styleLabel = joinLabels(active.style);
    if (styleLabel) addStat("Suitable for", `${styleLabel} style`);
  }

  const text = typeof active.text === "string" ? active.text : "";
  const image = typeof active.image === "string" ? active.image : "";
  const frame = frameSpec(active.framed, active["frame-name"], "spell");

  const activeName = typeof active.name === "string" ? active.name.trim() : "";
  const distinctVariantName =
    activeName && activeName.toLowerCase() !== hostStem.toLowerCase() ? activeName : undefined;

  const panelId = `${instanceId}-panel`;
  const activeTabId = `${instanceId}-tab-${activeIndex}`;

  return (
    <article className="rpg-spell-card" data-has-variants={hasVariants ? "true" : undefined}>
      {title ? (
        <header className="rpg-spell-card__header">
          <h3>
            {distinctVariantName ? (
              <>
                {distinctVariantName} <span className="rpg-spell-card__aka">({title})</span>
              </>
            ) : (
              title
            )}
          </h3>
        </header>
      ) : null}

      {hasVariants ? (
        <div className="rpg-spell-variants">
          <span className="rpg-spell-variants__label" aria-hidden="true">
            {barLabel}
          </span>
          <div className="rpg-spell-variants__tabs" role="tablist" aria-label={barLabel}>
            {variants.map((v, idx) => {
              const selected = idx === activeIndex;
              const tabId = `${instanceId}-tab-${idx}`;
              const shortC = shortCircleBadge(v.body.circle);
              return (
                <button
                  key={`${v.kind}:${v.key}`}
                  ref={(el) => {
                    tabRefs.current[idx] = el;
                  }}
                  id={tabId}
                  type="button"
                  role="tab"
                  className="rpg-spell-variants__tab"
                  data-kind={v.kind}
                  aria-selected={selected}
                  aria-controls={panelId}
                  tabIndex={selected ? 0 : -1}
                  onClick={() => setSelectedKey(v.key)}
                  onKeyDown={(e) => onTabKeyDown(e, idx)}
                >
                  <span className="rpg-spell-variants__key">{v.key}</span>
                  {v.kind === "downcast" ? (
                    <span className="rpg-spell-variants__badge">
                      <span className="rpg-sr-only">, downcast </span>
                      <ArrowDown size={10} strokeWidth={2.2} aria-hidden="true" />
                      {shortC || "Low"}
                    </span>
                  ) : distinctCircles && shortC ? (
                    <span className="rpg-spell-variants__badge">
                      <span className="rpg-sr-only">, </span>
                      {shortC}
                    </span>
                  ) : null}
                </button>
              );
            })}
          </div>
        </div>
      ) : null}

      <div
        className="rpg-spell-body"
        id={hasVariants ? panelId : undefined}
        role={hasVariants ? "tabpanel" : undefined}
        aria-labelledby={hasVariants ? activeTabId : undefined}
      >
        <Stripline body={active} variantTitle={!title ? distinctVariantName : undefined} />

        {stats.length > 0 ? (
          <dl className="rpg-spell-stats">
            {stats.map(([dt, dd], i) => (
              <React.Fragment key={i}>
                <dt>{dt}</dt>
                <dd>{dd}</dd>
              </React.Fragment>
            ))}
          </dl>
        ) : null}

        {active.summary ? <p className="rpg-spell-summary">{active.summary}</p> : null}

        {text.trim() ? (
          <div className="rpg-spell-desc">
            <Markdown source={text} sourcePath={sourcePath} />
          </div>
        ) : null}

        {image.trim() ? (
          frame ? (
            // The art alone, drawn in the card frame with the spell's name on its plaque.
            <div className="rpg-spell-figure is-framed">
              <CardFrame
                kind={frame.kind}
                {...(frame.name ? { name: frame.name } : {})}
                title={distinctVariantName ?? title ?? active.name ?? hostStem}
              >
                <Markdown source={image} sourcePath={sourcePath} />
              </CardFrame>
            </div>
          ) : (
            <figure className="rpg-spell-figure">
              <Markdown source={image} sourcePath={sourcePath} />
            </figure>
          )
        ) : null}
      </div>
    </article>
  );
}

export default SpellCard;
