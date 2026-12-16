import * as React from "react";
import { variantTextUnfilled } from "lib/domains/items/magic-overlay";
import type { ItemMagicData, ItemMagicVariant } from "lib/domains/items/schema";

interface ItemMagicCardProps {
  data: ItemMagicData;
  showDescription?: boolean;
  renderMarkdown?: (source: string) => React.ReactNode;
}

export function ItemMagicCard({ data, showDescription = true, renderMarkdown }: ItemMagicCardProps) {
  const { rows: variantRows, columns: variantColumns, title: variantTitle } = normalizeVariants(data.variants);
  const hasVariants = variantRows.length > 0;
  const subtitle = buildSubtitle(data);
  const displayCost = resolveDisplayCost(data);
  const metaLabel = formatMagicMeta(data);
  const bodyText = data.text ? stripRedundantRuneLead(variantTextUnfilled(data.text)) : "";

  return (
    <article className="rpg-item-magic-card">
      {data.name && (
        <header className="rpg-item-magic-card__header">
          <h3>{data.name}</h3>
        </header>
      )}

      <div className="rpg-item-magic-card__body">
        {subtitle && (
          <p className="rpg-item-magic-card__subtitle">
            <span className="rpg-item-magic-card__subtitle-type">{subtitle.type}</span>
            {displayCost && (
              <>
                {" "}
                <span className="rpg-item-magic-card__subtitle-cost">{displayCost}</span>
              </>
            )}
          </p>
        )}
        {metaLabel && <p className="rpg-item-magic-card__meta">{metaLabel}</p>}

        {showDescription && bodyText && (
          <div className="rpg-item-magic-card__text">
            {/* Its `{{column}}`s, with no strength picked, name their column. */}
            {renderMarkdown ? renderMarkdown(bodyText) : <p>{bodyText}</p>}
          </div>
        )}

        {data.bonus && !hasVariants && (
          <dl className="rpg-item-magic-card__effects">
            <dt>Bonus</dt>
            <dd>{data.bonus}</dd>
            {typeof data.damage_bonus === "number" && data.damage_bonus !== 0 && (
              <>
                <dt>Extra Damage</dt>
                <dd>{signed(data.damage_bonus)}</dd>
              </>
            )}
          </dl>
        )}

        {hasVariants && (
          <div className="el-table rpg-table-wrapper">
            <table className="rpg-table rpg-item-magic-card__variants">
              {variantTitle && <caption>{variantTitle}</caption>}
              <thead>
                <tr>
                  {variantColumns.map((col) => (
                    <th key={col}>{formatColumnLabel(col)}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {variantRows.map((variant, i) => (
                  <tr key={i}>
                    {variantColumns.map((col) => (
                      <td key={col}>{getVariantCell(variant, col)}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {showDescription && data.image && (
        <figure className="rpg-item-card__figure">
          {renderMarkdown ? renderMarkdown(data.image) : <span>{data.image}</span>}
        </figure>
      )}
    </article>
  );
}

function signed(n: number): string {
  if (n > 0) return `+${n}`;
  if (n < 0) return String(n);
  return "+0";
}

function normalizeVariants(raw: ItemMagicData["variants"]): {
  rows: ItemMagicVariant[];
  columns: string[];
  title?: string;
} {
  if (!raw) return { rows: [], columns: [] };
  if (Array.isArray(raw)) {
    const cols = inferColumns(raw);
    return { rows: raw, columns: cols };
  }
  const obj = raw as Record<string, unknown>;
  if (obj.rows && Array.isArray(obj.rows)) {
    const rows = obj.rows as ItemMagicVariant[];
    const cols = (Array.isArray(obj.columns) ? obj.columns.map(String) : null) ?? inferColumns(rows);
    return { rows, columns: cols, title: typeof obj.title === "string" ? obj.title : undefined };
  }
  const rows = Object.values(raw as Record<string, ItemMagicVariant>);
  return { rows, columns: inferColumns(rows) };
}

const DEFAULT_COLUMNS = ["rarity", "bonus", "price"];

function inferColumns(rows: ItemMagicVariant[]): string[] {
  if (rows.length === 0) return DEFAULT_COLUMNS;
  const keys = new Set<string>();
  for (const row of rows) {
    for (const key of Object.keys(row)) keys.add(key);
  }
  return DEFAULT_COLUMNS.filter((c) => keys.has(c) || (c === "price" && keys.has("cost")));
}

function formatColumnLabel(col: string): string {
  return col.charAt(0).toUpperCase() + col.slice(1).replace(/_/g, " ");
}

function getVariantCell(variant: ItemMagicVariant, col: string): string {
  if (col === "price") return variant.price ?? variant.cost ?? "—";
  if (col === "bonus")
    return variant.bonus ?? (typeof variant.damage_bonus === "number" ? signed(variant.damage_bonus) : "—");
  const val = (variant as Record<string, unknown>)[col];
  return val != null ? String(val) : "—";
}

const RARITY_ORDER = ["Common", "Uncommon", "Rare", "Very Rare", "Legendary", "Fabled", "Artifact"];

function summarizeRaritySpan(data: ItemMagicData): string | undefined {
  if (!data.rarity) return undefined;
  if (
    !/^(?:rarity\s+)?varies$/i.test(data.rarity.trim()) ||
    !Array.isArray(data.rarities) ||
    data.rarities.length === 0
  ) {
    return data.rarity;
  }
  const unique = [...new Set(data.rarities.map((r) => r.rarity?.trim()).filter((r): r is string => !!r))];
  if (unique.length === 0) return data.rarity;
  unique.sort((a, b) => {
    const ia = RARITY_ORDER.findIndex((x) => x.toLowerCase() === a.toLowerCase());
    const ib = RARITY_ORDER.findIndex((x) => x.toLowerCase() === b.toLowerCase());
    return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib);
  });
  return unique.length === 1 ? unique[0] : `${unique[0]}–${unique[unique.length - 1]}`;
}

function resolveDisplayCost(data: ItemMagicData): string | undefined {
  const raw = data.cost?.trim();
  if (raw && !/^(?:(?:price|cost)\s+)?varies$/i.test(raw)) return raw;
  if (Array.isArray(data.rarities) && data.rarities.length > 0) {
    const nums = data.rarities
      .map((r) => {
        const m = r.cost?.match(/([\d,]+)\s*gp/i);
        return m ? Number(m[1].replace(/,/g, "")) : NaN;
      })
      .filter((n) => Number.isFinite(n));
    if (nums.length > 0) {
      const min = Math.min(...nums);
      const max = Math.max(...nums);
      return min === max
        ? `${min.toLocaleString("en-US")} gp`
        : `${min.toLocaleString("en-US")}–${max.toLocaleString("en-US")} gp`;
    }
  }
  return raw;
}

function stripRedundantRuneLead(text: string): string {
  return text.replace(/^\s*\*Rune\s*\([^*\n]+\*\s*\n+/, "");
}

function buildSubtitle(data: ItemMagicData): { type: string } | null {
  const baseParts: string[] = [];

  const appliesTo = (typeof data.type === "string" && data.type.trim()) || formatAppliesTo(data.applies_to);
  if (appliesTo) {
    baseParts.push(appliesTo);
  } else {
    baseParts.push("Wondrous Item");
  }

  const rarityLabel = summarizeRaritySpan(data);
  if (rarityLabel) {
    baseParts.push(rarityLabel);
  }

  const qualifiers: string[] = [];
  if (typeof data.transfers_to === "string" && data.transfers_to.trim() && !/transfers\s+to/i.test(appliesTo || "")) {
    qualifiers.push(`(transfers to ${data.transfers_to.trim()})`);
  }
  if (data.attunement) {
    if (typeof data.attunement === "string") {
      qualifiers.push(`(${data.attunement})`);
    } else {
      qualifiers.push("(Requires Attunement)");
    }
  }

  const lead = baseParts.join(", ");
  const full = [lead, ...qualifiers].filter(Boolean).join(" ");
  return full ? { type: full } : null;
}

function formatMagicMeta(data: ItemMagicData): string | null {
  const bits: string[] = [];
  if (data.tier != null && String(data.tier).trim() !== "") {
    const rawTier = String(data.tier).trim();
    bits.push(/^tier\b/i.test(rawTier) ? rawTier : `Tier ${rawTier}`);
  }
  if (Array.isArray(data.themes) && data.themes.length > 0) {
    const labels = data.themes
      .map((t) => String(t).trim())
      .filter(Boolean)
      .map((t) => t.charAt(0).toUpperCase() + t.slice(1).toLowerCase());
    if (labels.length > 0) bits.push(labels.join(", "));
  }
  return bits.length > 0 ? bits.join(" · ") : null;
}

function formatAppliesTo(raw: ItemMagicData["applies_to"]): string | null {
  if (!raw) return null;
  const parts: string[] = [];
  if (raw.kinds && raw.kinds.length > 0) {
    parts.push(raw.kinds.map((k) => k.charAt(0).toUpperCase() + k.slice(1)).join(" / "));
  }
  if (raw.families && raw.families.length > 0) {
    parts.push(`(${raw.families.map(cleanWikilink).join(", ")})`);
  }
  return parts.length > 0 ? parts.join(" ") : null;
}

function cleanWikilink(raw: string): string {
  const m = raw.match(/^\[\[(.+?)\]\]$/);
  const inner = m ? m[1] : raw;
  const pipe = inner.indexOf("|");
  return (pipe >= 0 ? inner.slice(pipe + 1) : inner).split("/").pop()!.trim();
}
