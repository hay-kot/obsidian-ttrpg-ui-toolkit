/**
 * `rpg gm inventory <session> [--grep word]` — what the party carries, read
 * from the notes rather than remembered: each PC's `character.inventory`, the
 * named containers they carry (an `rpg item.container` note such as Kowyn's
 * Bag, its sections and their contents), and the session log's `[Inv:…]`
 * changes, net, across every log of the note.
 *
 * The notes and the log are shown side by side, not added up: a change the
 * log records may already be written on the note (the player keeps the sheets
 * by hand), so a change whose item the note already lists is marked.
 */

import { parse as parseYaml } from "yaml";
import { parseSessionLogBlock } from "lib/domains/session-log";
import { parseLonelog } from "lib/domains/lonelog/parser";
import { collectInventoryChanges } from "lib/domains/session-log/inventory-changes";
import { carriedEntries, itemStem, type CarriedEntry } from "lib/domains/session-log/loot-destinations";
import { groupIntoProse } from "lib/domains/session-log/prose-grouper";
import type { Ctx } from "../app";
import { logState } from "../commands/log";
import { codeBlocksOf, fencesOf } from "../fences";

/** One thing carried, where it is (`["Quiver"]`, `["Party", "Sack"]`) below its holder. */
export interface CarriedRow {
  path: string[];
  name: string;
  qty?: number;
  notes?: string;
}

export interface Holder {
  /** A PC, or a named container. */
  name: string;
  note: string;
  /** For a named container: the PC whose sheet carries it. */
  carriedBy?: string;
  rows: CarriedRow[];
  currency?: Record<string, number>;
}

export interface LogChange {
  /** `Kowyn's Bag › Healing Draft`, `Talon › Quiver › Arrows`. */
  where: string[];
  name: string;
  delta?: number;
  quantity?: number;
  depleted: boolean;
  /** The note of its holder already lists an item of this name. */
  onNote: boolean;
}

export interface PartyInventory {
  session: string;
  holders: Holder[];
  changes: LogChange[];
}

/** An entry's rows: itself, then what it holds, a level down. */
export function rowsOf(entries: CarriedEntry[], path: string[] = []): CarriedRow[] {
  return entries.flatMap((e) => [
    {
      path,
      name: itemStem(e.name),
      ...(e.qty !== undefined ? { qty: e.qty } : {}),
      ...(e.notes ? { notes: e.notes } : {}),
    },
    ...rowsOf(e.contents ?? [], [...path, itemStem(e.name)]),
  ]);
}

/** An `rpg item.container` body's rows, each section a level of its own. */
export function containerRows(body: string): { name?: string; rows: CarriedRow[] } {
  const y = (parseYaml(body) ?? {}) as { name?: unknown; items?: unknown; sections?: unknown };
  const rows = rowsOf(carriedEntries(y.items));
  for (const s of Array.isArray(y.sections) ? (y.sections as Array<Record<string, unknown>>) : [])
    rows.push(...rowsOf(carriedEntries(s.items), typeof s.name === "string" ? [s.name] : []));
  return { ...(typeof y.name === "string" ? { name: y.name } : {}), rows };
}

const lower = (s: string) => s.trim().toLowerCase();

export async function partyInventory(ctx: Ctx, ref: string): Promise<PartyInventory> {
  const file = ctx.note(ref);
  const text = ctx.vault.readSync(file);
  const state = await logState(ctx, ref, Number.MAX_SAFE_INTEGER);
  const holders: Holder[] = [];
  const seen = new Set<string>();
  for (const pc of state.party) {
    const pcFile = ctx.vault.getFileByPath(pc.note);
    if (!pcFile) continue;
    const blocks = codeBlocksOf(ctx.vault.readSync(pcFile)).get("character.inventory") ?? [];
    const y = (blocks[0] ? parseYaml(blocks[0]) : {}) as { items?: unknown; currency?: unknown };
    const entries = carriedEntries(y?.items);
    const currency = Object.fromEntries(
      Object.entries((y?.currency ?? {}) as Record<string, unknown>).filter(
        ([, v]) => typeof v === "number" && v !== 0
      ) as Array<[string, number]>
    );
    holders.push({
      name: pc.name,
      note: pc.note,
      rows: rowsOf(entries),
      ...(Object.keys(currency).length ? { currency } : {}),
    });
    // The named containers this PC carries, at any depth: each shown once, as a holder of its own.
    const walk = (list: CarriedEntry[]) => {
      for (const e of list) {
        const target = ctx.vault.resolveLink(itemStem(e.name), pcFile.path);
        if (target && !seen.has(target.path)) {
          const body = fencesOf(ctx.vault.readSync(target), "item.container")[0];
          if (body !== undefined) {
            seen.add(target.path);
            const c = containerRows(body);
            holders.push({ name: c.name ?? target.basename, note: target.path, carriedBy: pc.name, rows: c.rows });
          }
        }
        walk(e.contents ?? []);
      }
    };
    walk(entries);
  }

  // Every log of the note: the party's things outlast a log block.
  const segments = fencesOf(text, "log").flatMap((body) =>
    groupIntoProse(parseLonelog(parseSessionLogBlock(body).body))
  );
  const holderOf = (owner: string | undefined) => {
    if (!owner) return undefined;
    const o = lower(itemStem(owner));
    return holders.find((h) => lower(h.name) === o || lower(h.name).split(/\s+/)[0] === o.split(/\s+/)[0]);
  };
  const changes: LogChange[] = collectInventoryChanges(segments).map((c) => {
    const holder = holderOf(c.owner);
    const name = itemStem(c.name);
    return {
      where: [...(c.owner ? [itemStem(c.owner)] : ["(party)"]), ...(c.path ?? []).map(itemStem)],
      name,
      ...(c.delta !== undefined ? { delta: c.delta } : {}),
      ...(c.quantity !== undefined ? { quantity: c.quantity } : {}),
      depleted: c.depleted,
      onNote: !!holder?.rows.some((r) => lower(r.name) === lower(name)),
    };
  });
  return { session: file.path, holders, changes };
}

/** Words to look for: `/regex/` as written, else the words as they are; case ignored. */
function matcher(grep: string | undefined): (s: string) => boolean {
  if (!grep?.trim()) return () => true;
  const re = grep.match(/^\/(.+)\/([a-z]*)$/);
  const rx = re
    ? new RegExp(re[1], re[2].includes("i") ? re[2] : `${re[2]}i`)
    : new RegExp(grep.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
  return (s) => rx.test(s);
}

const rowText = (r: CarriedRow) =>
  `${[...r.path, r.name].join(" › ")}${r.qty !== undefined ? ` ×${r.qty}` : ""}${r.notes ? ` — ${r.notes}` : ""}`;

const changeText = (c: LogChange) => {
  const amount = c.depleted
    ? "used up"
    : c.quantity !== undefined
      ? `now ${c.quantity}`
      : c.delta !== undefined
        ? c.delta > 0
          ? `+${c.delta}`
          : String(c.delta)
        : "noted";
  return `${[...c.where, c.name].join(" › ")}: ${amount}${c.onNote ? " (the note lists it too)" : ""}`;
};

export function renderInventory(inv: PartyInventory, grep?: string): string {
  const hit = matcher(grep);
  const out: string[] = [
    `# What the party carries: ${inv.session}`,
    "",
    "The sheets and container notes as written now, then the log's [Inv:] changes. A change may already be on the note: compare them, do not add them up blindly.",
    "",
  ];
  let any = false;
  for (const h of inv.holders) {
    const rows = h.rows.filter((r) => hit(rowText(r)));
    const money = h.currency ? Object.entries(h.currency).map(([k, v]) => `${v} ${k}`) : [];
    if (!rows.length && !(money.length && !grep)) continue;
    any = true;
    out.push(`## ${h.name}${h.carriedBy ? ` (carried by ${h.carriedBy})` : ""} — ${h.note}`);
    out.push(...rows.map((r) => `- ${rowText(r)}`));
    if (money.length && !grep) out.push(`- Coins: ${money.join(", ")}`);
    out.push("");
  }
  if (!any) out.push(grep ? `No note lists anything matching "${grep}".` : "No inventory on the party's notes.", "");
  const changes = inv.changes.filter((c) => hit(changeText(c)));
  out.push("## Changes the log records ([Inv:] tags, net)");
  out.push(
    ...(changes.length ? changes.map((c) => `- ${changeText(c)}`) : ["- none" + (grep ? ` matching "${grep}"` : "")])
  );
  return out.join("\n");
}
