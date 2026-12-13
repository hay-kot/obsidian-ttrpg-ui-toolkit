/**
 * Visual Tarot / Deck of Many Things spread renderer for the Session Log.
 *
 * Renders face-down card backs (clickable to draw in live mode) and face-up
 * illustrated cards (`card-<slug>.webp`), rotating `Reversed` cards 180° and
 * arranging spreads in their canonical geometry:
 *   - `single`  : 1 card beside its reading plaque
 *   - `pair`    : 2 cards side by side (Journey Day)
 *   - `three`   : 3 cards in a horizontal row (Past · Present · Future)
 *   - `cross-5` : 3×3 Five-Card Cross (Center, Left, Right, Bottom, Top)
 *   - `cross-9` : 5-column Adventure Spread with crossed sideways pairs
 *   - `dungeon` / `row` : responsive spread grid
 */

import * as React from "react";
import { TFile } from "obsidian";
import { Lucide } from "lib/ui/primitives/Lucide";
import {
  type CardSpread,
  type CardSpreadEdit,
  extractCardSpread,
  type SpreadCard,
} from "lib/domains/session-log/card-spread";
import type { SidebarItem } from "lib/domains/session-log/prose-model";
import { TableRollContext } from "./table-roll-context";

function resolveCardImageUrl(slug: string, sourcePath: string): string | undefined {
  const app = (
    globalThis as {
      app?: {
        metadataCache?: { getFirstLinkpathDest(linkpath: string, sourcePath: string): unknown };
        vault?: {
          getAbstractFileByPath(p: string): unknown;
          getResourcePath(f: TFile): string;
        };
      };
    }
  ).app;
  if (!app?.vault) return undefined;
  const filename = `card-${slug}.webp`;
  const byLink = app.metadataCache?.getFirstLinkpathDest(filename, sourcePath);
  if (byLink instanceof TFile) return app.vault.getResourcePath(byLink);
  const direct = app.vault.getAbstractFileByPath(`pictures/Cards/Deck of Many Things/${filename}`);
  if (direct instanceof TFile) return app.vault.getResourcePath(direct);
  return undefined;
}

interface TarotCardTileProps {
  card: SpreadCard;
  sourcePath: string;
  /** True when placed sideways across another card (Adventure Spread #2 & #9):
   *  per Appendix C, top-left (-90deg) = Upright, top-right (+90deg) = Reversed. */
  sideways?: boolean;
  compact?: boolean;
}

function TarotCardTile({ card, sourcePath, sideways, compact }: TarotCardTileProps) {
  const imgUrl = card.slug && !card.unrolled ? resolveCardImageUrl(card.slug, sourcePath) : undefined;
  const isReversed = card.position === "Reversed";
  const tooltipParts = [
    card.slotLabel,
    card.cardName ? `${card.cardName}${card.position ? ` (${card.position})` : ""}` : "Unrolled — click to draw",
    card.signifier ? `Signifier: ${card.signifier}` : "",
    card.meaning ?? "",
  ].filter(Boolean);
  const title = tooltipParts.join(" — ");

  const classes = [
    "lonelog-tarot-slot",
    card.unrolled ? "is-facedown" : "is-faceup",
    isReversed ? "is-reversed" : "is-upright",
    sideways ? "is-sideways" : "",
    compact ? "is-compact" : "",
  ]
    .filter(Boolean)
    .join(" ");

  const faceContent = card.unrolled ? (
    <div className="lonelog-tarot-back" aria-hidden="true">
      <span className="lonelog-tarot-back-ring">
        <Lucide.Sparkles size={16} />
      </span>
      <span className="lonelog-tarot-back-hint">{card.rollAction ? "Draw" : "—"}</span>
    </div>
  ) : imgUrl ? (
    <img
      src={imgUrl}
      alt={`${card.cardName ?? "Card"}${isReversed ? " (Reversed)" : ""}`}
      className="lonelog-tarot-art"
      loading="lazy"
      draggable={false}
    />
  ) : (
    <div className="lonelog-tarot-fallback">
      <Lucide.Sparkles size={14} />
      <span className="lonelog-tarot-fallback-name">{card.cardName ?? "?"}</span>
    </div>
  );

  return (
    <div className={classes} title={title}>
      {!sideways && <span className="lonelog-tarot-role">{card.slotLabel}</span>}
      {card.rollAction ? (
        <button
          type="button"
          className="lonelog-tarot-card is-interactive"
          aria-label={title}
          onClick={(e) => {
            e.stopPropagation();
            card.rollAction?.();
          }}
        >
          <span className="lonelog-tarot-art-wrap">{faceContent}</span>
        </button>
      ) : (
        <div className="lonelog-tarot-card" role="img" aria-label={title}>
          <span className="lonelog-tarot-art-wrap">{faceContent}</span>
        </div>
      )}
      {!card.unrolled && card.cardName && !sideways && (
        <span className="lonelog-tarot-caption">
          <span className="lonelog-tarot-name">{card.cardName}</span>
          {card.position && (
            <span className={`lonelog-tarot-orient ${isReversed ? "is-rev" : "is-up"}`}>
              {isReversed ? "↓ Rev" : "↑ Up"}
            </span>
          )}
        </span>
      )}
    </div>
  );
}

function CrossedStation({ base, across, sourcePath }: { base: SpreadCard; across: SpreadCard; sourcePath: string }) {
  return (
    <div className="lonelog-tarot-crossed-station">
      <span className="lonelog-tarot-role">
        {base.slotLabel} × {across.slotLabel}
      </span>
      <div className="lonelog-tarot-crossed-pair">
        <TarotCardTile card={base} sourcePath={sourcePath} compact />
        <div className="lonelog-tarot-across-overlay">
          <TarotCardTile card={across} sourcePath={sourcePath} sideways compact />
        </div>
      </div>
      {(!base.unrolled || !across.unrolled) && (
        <span className="lonelog-tarot-crossed-names">
          <span>
            {base.cardName ?? "—"}
            {base.position === "Reversed" ? " ↓" : base.position === "Upright" ? " ↑" : ""}
          </span>
          <span className="lonelog-tarot-cross-sep">×</span>
          <span>
            {across.cardName ?? "—"}
            {across.position === "Reversed" ? " ↓" : across.position === "Upright" ? " ↑" : ""}
          </span>
        </span>
      )}
    </div>
  );
}

function SpreadBody({ spread, sourcePath }: { spread: CardSpread; sourcePath: string }) {
  const { layout, cards } = spread;

  if (layout === "single" && cards[0]) {
    const c = cards[0];
    return (
      <div className="lonelog-tarot-single">
        <TarotCardTile card={c} sourcePath={sourcePath} />
        {!c.unrolled && (c.signifier || c.meaning) && (
          <div className="lonelog-tarot-reading">
            {c.signifier && (
              <div className="lonelog-tarot-signifier">
                <span className="lonelog-tarot-sig-badge">{c.signifier}</span>
                {c.position && <span className="lonelog-tarot-pos-text">{c.position}</span>}
              </div>
            )}
            {c.meaning && <p className="lonelog-tarot-meaning">{c.meaning}</p>}
          </div>
        )}
      </div>
    );
  }

  if (layout === "cross-5" && cards.length === 5) {
    // Appendix B Five-Card Cross: 0=Center, 1=Left, 2=Right, 3=Bottom, 4=Top
    const areas = ["center", "left", "right", "bottom", "top"] as const;
    return (
      <div className="lonelog-tarot-cross5">
        {cards.map((c, idx) => (
          <div key={c.index} className={`lonelog-tarot-area-${areas[idx]}`}>
            <TarotCardTile card={c} sourcePath={sourcePath} compact />
          </div>
        ))}
      </div>
    );
  }

  if (layout === "cross-9" && cards.length === 9) {
    // Appendix C Adventure Spread:
    // Col 1: [0 Party Gathers × 1 Adventure Begins]
    // Col 2: [2 Journey]
    // Col 3: [3 Entrance]
    // Col 4: [4 First Challenge / 5 Second Challenge / 6 Third Challenge]
    // Col 5: [7 Treasure × 8 Guardian]
    return (
      <div className="lonelog-tarot-cross9">
        <div className="lonelog-tarot-c9-start">
          <CrossedStation base={cards[0]} across={cards[1]} sourcePath={sourcePath} />
        </div>
        <div className="lonelog-tarot-c9-journey">
          <TarotCardTile card={cards[2]} sourcePath={sourcePath} compact />
        </div>
        <div className="lonelog-tarot-c9-entrance">
          <TarotCardTile card={cards[3]} sourcePath={sourcePath} compact />
        </div>
        <div className="lonelog-tarot-c9-ch1">
          <TarotCardTile card={cards[4]} sourcePath={sourcePath} compact />
        </div>
        <div className="lonelog-tarot-c9-ch2">
          <TarotCardTile card={cards[5]} sourcePath={sourcePath} compact />
        </div>
        <div className="lonelog-tarot-c9-ch3">
          <TarotCardTile card={cards[6]} sourcePath={sourcePath} compact />
        </div>
        <div className="lonelog-tarot-c9-goal">
          <CrossedStation base={cards[7]} across={cards[8]} sourcePath={sourcePath} />
        </div>
      </div>
    );
  }

  return (
    <div className={`lonelog-tarot-row is-${layout}`}>
      {cards.map((c) => (
        <TarotCardTile key={c.index} card={c} sourcePath={sourcePath} compact={cards.length > 3} />
      ))}
    </div>
  );
}

export function CardSpreadRow({
  item,
  sourcePath,
  edit,
}: {
  item: SidebarItem;
  sourcePath: string;
  edit?: CardSpreadEdit;
}) {
  const tableRoll = React.useContext(TableRollContext);
  const spread = extractCardSpread(item, { tableRoll, edit });
  if (!spread) return null;

  const drawable = spread.cards.filter((c) => c.unrolled && c.rollAction);

  return (
    <tr className="lonelog-tarot-spread-tr">
      <td className="lonelog-tarot-spread-cell" colSpan={2}>
        <div className="lonelog-tarot-spread">
          {drawable.length > 1 && (
            <div className="lonelog-tarot-toolbar">
              <button
                type="button"
                className="lonelog-roll-both lonelog-draw-spread-btn"
                title={`Draw all ${drawable.length} facedown cards`}
                onClick={(e) => {
                  e.stopPropagation();
                  for (const c of drawable) c.rollAction?.();
                }}
              >
                <Lucide.Sparkles size={13} />
                <span>Draw spread ({drawable.length})</span>
              </button>
            </div>
          )}
          <SpreadBody spread={spread} sourcePath={sourcePath} />
        </div>
      </td>
    </tr>
  );
}
