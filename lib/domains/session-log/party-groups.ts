/**
 * A PARTY card that calls on its members — a short rest's hit dice, each
 * member's own entry — drawn in the Log as one entry, as a Multiattack is:
 *
 *   @(Party) Short rest
 *   @(Kowyn) Spends a hit die
 *   d: Healing | 1d8+2=
 *   @(Talon) Spends a hit die
 *   d: Healing | 1d10=
 *   => They patched up by the fire. [Kowyn/Hit Dice-1] [Talon/Hit Dice-1]
 *
 * Its line folds into the first member's header strip (`SHORT REST Party`),
 * their entries run on inside one framed panel.
 */

import { coalescePills, type SidebarItem, type SidebarPill, type SidebarRow } from "./prose-model";
import type { ProseSegment } from "./prose-grouper";

const isParty = (actor?: string) => /^party$/i.test(actor?.trim() ?? "");

const isEmptyRow = (row: SidebarRow) =>
  !row.actorPill && !row.scene && !row.detail && !row.content && row.pills.length === 0 && !row.economy && !row.foe;

/** Each party card's members' entries, by the card's own: what follows it, by
 *  members of the party, until anything else. */
export function partyGroups(segments: ProseSegment[], isMember: (actor: string) => boolean): Map<number, number[]> {
  const out = new Map<number, number[]>();
  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i];
    // One with its own outcome is done (a long rest's `=> … [Time: +8h]`):
    // who acts next isn't a part of it.
    if (seg.type !== "action-group" || !isParty(seg.action.actor) || seg.consequences.length > 0) continue;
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
    }
    if (members.length > 0) out.set(seg.sourceIndex, members);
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
  const role = new Map<number, "part" | "last">();
  const heads = new Map<number, { what: string; openerPills: SidebarPill[] }>();
  const hoisted = new Map<number, SidebarPill[]>();
  const stripOutcome = new Set<number>();
  const folded = new Set<number>();
  for (const [opener, members] of groups) {
    const seg = segments.find((s) => s.sourceIndex === opener);
    const item = items.find((x) => x.id === opener);
    const what = seg?.type === "action-group" ? seg.action.text.trim() : "";
    let firstId = opener;
    // Just its line: folded into the first member's strip. With rolls or an
    // outcome of its own, it stays — the panel's first entry.
    if (item && item.rows.length <= 1 && what) {
      folded.add(opener);
      heads.set(members[0], { what, openerPills: item.rows[0]?.pills ?? [] });
      firstId = members[0];
    } else role.set(opener, "part");
    members.forEach((id, k) => role.set(id, k === members.length - 1 ? "last" : "part"));

    // The party card's single outcome line (`=> … [Kowyn/Hit Dice-1] [Time: +1h]`)
    // parses onto the last member. Hoist its pills to the panel's top strip so they
    // don't land in the middle of the compound block between members.
    const lastId = members[members.length - 1];
    const earlierHaveOutcome = members.slice(0, -1).some((id) => {
      const m = segments.find((s) => s.sourceIndex === id);
      return m?.type === "action-group" && m.consequences.length > 0;
    });
    if (lastId !== firstId && !earlierHaveOutcome) {
      const lastItem = items.find((x) => x.id === lastId);
      const outcomePills = lastItem ? lastItem.rows.slice(1).flatMap((r) => r.pills) : [];
      if (outcomePills.length > 0) {
        hoisted.set(firstId, [...(hoisted.get(firstId) ?? []), ...outcomePills]);
        stripOutcome.add(lastId);
      }
    }
  }
  return items.flatMap((item) => {
    if (folded.has(item.id)) return [];
    const g = role.get(item.id);
    let out = g ? { ...item, group: g } : item;
    if (stripOutcome.has(item.id) && out.rows.length > 1) {
      const rest = out.rows
        .slice(1)
        .map((r) => (r.pills.length > 0 ? { ...r, pills: [] } : r))
        .filter((r) => !isEmptyRow(r));
      out = { ...out, rows: [out.rows[0], ...rest] };
    }
    const head = heads.get(item.id);
    const extra = hoisted.get(item.id);
    if ((head || extra) && out.rows[0]) {
      const lead: SidebarPill[] = head
        ? [{ name: head.what, value: "Party", kind: "multiattack" }, ...head.openerPills]
        : [];
      out = {
        ...out,
        rows: [
          { ...out.rows[0], pills: coalescePills([...lead, ...out.rows[0].pills, ...(extra ?? [])]) },
          ...out.rows.slice(1),
        ],
      };
    }
    return [out];
  });
}
