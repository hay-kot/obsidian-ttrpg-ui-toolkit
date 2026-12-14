/**
 * A PARTY card that calls on its members — a short rest's hit dice, each
 * member's own entry — drawn in the Log as one unified card:
 *
 *   @(Party) Short rest
 *   @(Kowyn) Spends a hit die
 *   d: Healing | 1d8+2=
 *   @(Talon) Spends a hit die
 *   d: Healing | 1d10=
 *   => They patched up by the fire. [Kowyn/Hit Dice-1] [Talon/Hit Dice-1]
 *
 * Its line folds into the card's header strip (`SHORT REST Party`), and
 * all member entries + closing outcome run inside one single `SidebarItem`.
 */

import {
  coalescePills,
  enrichJourneyCards,
  mergeItemIds,
  type SidebarItem,
  type SidebarPill,
  type SidebarRow,
} from "./prose-model";
import type { ProseSegment } from "./prose-grouper";

const isParty = (actor?: string) => /^party$/i.test(actor?.trim() ?? "");

const isHitDieSpend = (seg: ProseSegment): seg is Extract<ProseSegment, { type: "action-group" }> =>
  seg.type === "action-group" &&
  !!seg.action.actor &&
  !isParty(seg.action.actor) &&
  /\bspends?\s+a?\s*hit\s+di(?:e|ce)\b/i.test(seg.action.text);

/** Each party card's members' entries, by the card's own: what follows it, by
 *  members of the party, until anything else (also grouping consecutive member
 *  hit-die spends when no explicit `@(Party) Short rest` header preceded them). */
export function partyGroups(segments: ProseSegment[], isMember: (actor: string) => boolean): Map<number, number[]> {
  const out = new Map<number, number[]>();
  const claimed = new Set<number>();
  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i];
    if (claimed.has(seg.sourceIndex)) continue;
    // One with its own outcome is done (a long rest's `=> … [Time: +8h]`):
    // who acts next isn't a part of it.
    if (seg.type === "action-group" && isParty(seg.action.actor) && seg.consequences.length === 0) {
      const members: number[] = [];
      for (let j = i + 1; j < segments.length; j++) {
        const next = segments[j];
        if (
          next.type !== "action-group" ||
          !next.action.actor ||
          isParty(next.action.actor) ||
          !isMember(next.action.actor)
        )
          break;
        members.push(next.sourceIndex);
        claimed.add(next.sourceIndex);
      }
      if (members.length > 0) out.set(seg.sourceIndex, members);
      continue;
    }
    if (isHitDieSpend(seg) && seg.action.actor && isMember(seg.action.actor)) {
      const members: number[] = [];
      for (let j = i + 1; j < segments.length; j++) {
        const next = segments[j];
        if (!isHitDieSpend(next) || !next.action.actor || !isMember(next.action.actor)) break;
        members.push(next.sourceIndex);
        claimed.add(next.sourceIndex);
      }
      if (members.length > 0) out.set(seg.sourceIndex, members);
    }
  }
  return out;
}

export function withPartyGroups(
  items: SidebarItem[],
  segments: ProseSegment[],
  isMember: (actor: string) => boolean
): SidebarItem[] {
  const groups = partyGroups(segments, isMember);
  if (groups.size === 0) return items;

  const byId = new Map(items.map((it) => [it.id, it]));
  const absorbedIds = new Set<number>();
  const unifiedAt = new Map<number, SidebarItem>();

  for (const [opener, members] of groups) {
    const seg = segments.find((s) => s.sourceIndex === opener);
    const openerItem = byId.get(opener);
    const memberItems = members.map((id) => byId.get(id)).filter((x): x is SidebarItem => !!x);
    if (memberItems.length === 0) continue;

    const openerIsParty = seg?.type === "action-group" && isParty(seg.action.actor);
    const what = openerIsParty ? seg.action.text.trim() : "Short rest";
    const foldOpener = openerIsParty && (!openerItem || openerItem.rows.length <= 1);

    const parts: SidebarItem[] = foldOpener ? memberItems : [...(openerItem ? [openerItem] : []), ...memberItems];
    if (parts.length === 0) continue;

    const anchorId = openerItem ? opener : parts[0].id;
    if (openerItem && opener !== anchorId) absorbedIds.add(opener);
    for (const m of memberItems) if (m.id !== anchorId) absorbedIds.add(m.id);

    const headLead: SidebarPill[] = what
      ? [{ name: what, value: "Party", kind: "multiattack" }, ...(foldOpener ? (openerItem?.rows[0]?.pills ?? []) : [])]
      : [];

    const combinedRows: SidebarRow[] = [];
    parts.forEach((part, pi) => {
      part.rows.forEach((r, ri) => {
        let nextRow = r;
        if (pi === 0 && ri === 0 && headLead.length > 0) {
          nextRow = { ...nextRow, pills: coalescePills([...headLead, ...nextRow.pills]) };
        }
        if (pi > 0 && ri === 0) {
          nextRow = { ...nextRow, dividerBefore: true };
        }
        combinedRows.push(nextRow);
      });
    });

    const allInvolved = [...(openerItem ? [openerItem] : []), ...memberItems];
    const primary = parts[0];
    const rest = allInvolved.filter((x) => x !== primary);
    unifiedAt.set(anchorId, {
      ...primary,
      ...mergeItemIds(primary, ...rest),
      rows: combinedRows,
    });
  }

  return enrichJourneyCards(
    items.flatMap((item) => {
      if (absorbedIds.has(item.id)) return [];
      const unified = unifiedAt.get(item.id);
      return [unified ?? item];
    })
  );
}
