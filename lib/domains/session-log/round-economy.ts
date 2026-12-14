/**
 * What each creature did with its round — its action, bonus action and
 * reaction, and the attacks it made — counted from the log, so the round line
 * can say it at a glance:
 *
 *   » Jacqui Ilitul's round      ◆ action  ◇ bonus  ◇ reaction  ⚔ 1
 *
 * Nothing is blocked: one of each is the rule, but features bend it
 * (Multiattack, Extra Attack, Action Surge), so a second is only flagged.
 *
 * A round (`R(Jacqui Ilitul)`) runs until the next round, turn, or the end of
 * the fight. Each of its entries is classed by the card it plays — the action
 * a call names (`@[[Kowyn]].action("Nature's Gift")` → a bonus action), or the
 * card its text begins with (`@(Talon) Dash`); an attack is any `Attack` roll.
 * Another creature's reaction in the round is its own, and named as such.
 *
 * A Multiattack is one action: the attacks after it in the round are its own,
 * up to its count — `ACTION · multiattack ⚔ 2`, flagged only past that.
 *
 * It's one of the cards that HOLD attacks — an Opportunity Attack is another
 * (a reaction holding one melee attack, made in someone else's round). Each
 * such card's line and the attacks it holds are drawn as one entry, whoever's
 * round it falls in.
 */

import { findActionCalls, leadingActionCall } from "./action-call";
import { matchActor } from "./actors";
import { combatantKey } from "./initiative";
import { mergeItemIds, type SidebarItem, type SidebarRow } from "./prose-model";
import type { ProseSegment } from "./prose-grouper";
import type { MultiattackSpec } from "./multiattack";

export type ActionKind = "action" | "bonus" | "reaction";

/** One creature's round, as the log spent it. */
export interface RoundEconomy {
  /** Whose round it is, as the marker names them. */
  owner: string;
  action: number;
  bonus: number;
  reaction: number;
  attacks: number;
  /** Others who reacted in it (`Talon`). */
  reacted: string[];
  /** What spent each of the owner's slots (`bonus: ["Wind Up"]`) — to say on hover. */
  used: Record<ActionKind, string[]>;
  /** Others' reactions in it, and what they were. */
  reactions: Array<{ actor: string; name: string }>;
  /** A Multiattack it took: its line's entry, and the attacks it held. */
  multiattack?: { opener: number; strikes: number[] };
  /** Every card in the round that held attacks (a Multiattack, an Opportunity
   *  Attack — anyone's): its line's entry, its name, the attacks it held. */
  groups: Array<{ opener: number; name: string; strikes: number[] }>;
  /** Source indices of every segment that fell inside this round (for visual grouping). */
  entries: number[];
}

/** An actor's Multiattack, when the action named is one (`multiattackOf(actor, name)`). */
export type MultiattackOf = (actor: string, name: string | undefined) => MultiattackSpec | undefined;

/**
 * How an entry's action is taken — `kindOf(actor, name, text)` answers from
 * the actor's cards; undefined when no card says (narration, a move).
 */
export type KindOf = (actor: string, name: string | undefined, text: string) => ActionKind | undefined;

const sameActor = (a: string, b: string) =>
  combatantKey(a) === combatantKey(b) || matchActor(a, [{ name: combatantKey(b) }]) >= 0;

/** An actor's readable name without wikilink markup (`[[Stenar|Stenar B]]` → `Stenar B`). */
const actorDisplay = (name: string) =>
  name
    .replace(/\[\[([^\]|#]+)(?:#[^\]|]*)?(?:\|([^\]]+))?\]\]/g, (_m, target: string, alias?: string) => alias ?? target)
    .replace(/\s+/g, " ")
    .trim();

/** Each round's tally, by the round marker's segment. */
export function roundEconomies(
  segments: ProseSegment[],
  kindOf: KindOf,
  multiattackOf: MultiattackOf = () => undefined
): Map<number, RoundEconomy> {
  const out = new Map<number, RoundEconomy>();
  let open: { id: number; actor: string; tally: RoundEconomy } | undefined;
  // Who's holding attacks still to make, by combatant: what's left, of which,
  // and the group they go to.
  const holding = new Map<string, { left: number; attacks: string[]; group: { strikes: number[] } }>();
  for (const seg of segments) {
    if (seg.type === "turn") {
      open = {
        id: seg.sourceIndex,
        actor: seg.actor,
        tally: {
          owner: seg.actor,
          action: 0,
          bonus: 0,
          reaction: 0,
          attacks: 0,
          reacted: [],
          used: { action: [], bonus: [], reaction: [] },
          reactions: [],
          groups: [],
          entries: [],
        },
      };
      holding.clear();
      out.set(open.id, open.tally);
      continue;
    }
    if (seg.type === "round" || seg.type === "combat-end") {
      open = undefined;
      continue;
    }
    if (!open) continue;
    open.tally.entries.push(seg.sourceIndex);
    if (seg.type !== "action-group" || !seg.action.actor) continue;
    const actor = seg.action.actor;
    const text = seg.action.text ?? "";
    const lead = leadingActionCall(text);
    const name = lead?.name;
    // What the entry is, to say what spent a slot: its call, else its first words.
    const what = name ?? text.split(/\s*(?:→|->|,|\.|\bwith\b)\s*/)[0].trim();
    const attacks = (seg.rolls ?? []).filter((r) => /\battack\b/i.test(r.label ?? "")).length;
    if (!lead && attacks === 0 && /^surprised\b/i.test(text.trim())) continue;
    // Explicit `.bonus(…)` / `.reaction(…)` calls declare their slot directly;
    // `.action(…)` lets the actor's card decide (so `.action("Nature's Gift")`
    // still counts as a bonus action), falling back to `"action"` when the call
    // makes an attack roll (e.g. a stowed weapon not on the main-hand sheet).
    const cardKind = kindOf(actor, name, text);
    const kind =
      lead?.kind === "bonus" || lead?.kind === "reaction"
        ? lead.kind
        : (cardKind ?? (lead && attacks > 0 ? "action" : undefined));
    // A card that holds attacks (Multiattack, Opportunity Attack) opens a group;
    // an attack its holder still owes joins it. If an ally NPC has no loaded
    // statblock card, a leading "Multiattack" call still holds two attacks.
    const spec =
      multiattackOf(actor, name) ?? (name && /^multiattack$/i.test(name) ? { count: 2, attacks: [] } : undefined);
    const key = combatantKey(actor);
    const held = holding.get(key);
    const allowed = (n?: string) => !n || !held!.attacks.length || held!.attacks.includes(n.toLowerCase());
    let joined = false;
    if (spec) {
      const group = { opener: seg.sourceIndex, name: name ?? "Multiattack", strikes: [] as number[] };
      open.tally.groups.push(group);
      holding.set(key, { left: spec.count, attacks: spec.attacks.map((a) => a.toLowerCase()), group });
    } else if (held && held.left > 0 && attacks > 0 && allowed(name)) {
      held.left -= 1;
      held.group.strikes.push(seg.sourceIndex);
      joined = true;
    }
    if (!sameActor(actor, open.actor)) {
      // Someone else's reaction — noted here; spent from THEIR reaction, the
      // one their own latest round gave them (it lasts until their next).
      if (kind === "reaction") {
        const display = actorDisplay(actor);
        if (!open.tally.reacted.includes(display)) open.tally.reacted.push(display);
        open.tally.reactions.push({ actor: display, name: what });
        const theirs = [...out.values()].filter((e) => e !== open!.tally && sameActor(actor, e.owner)).pop();
        if (theirs) {
          theirs.reaction += 1;
          theirs.used.reaction.push(`${what} (in ${open.actor}'s round)`);
        }
      }
      continue;
    }
    open.tally.attacks += attacks;
    // What rides with it (`… with @[[Lilith]].action("Wind Up")`) is spent too,
    // when it's an action of its own — Wind Up's bonus action; Mystic Mark's free.
    for (const call of findActionCalls(text).filter((c) => c.start > 0 || !lead)) {
      const rides = call.kind === "bonus" || call.kind === "reaction" ? call.kind : kindOf(actor, call.name, "");
      if (rides === "bonus" || rides === "reaction") {
        open.tally[rides] += 1;
        open.tally.used[rides].push(name ? `${call.name} (with ${name})` : call.name);
      }
    }
    // The card holding attacks is the slot spent (a Multiattack's action); the
    // attacks it holds spend none of their own.
    if (spec) {
      const slot = kind ?? "action";
      open.tally[slot] += 1;
      open.tally.used[slot].push(name ?? "Multiattack");
      if (slot === "action")
        open.tally.multiattack = { opener: seg.sourceIndex, strikes: holding.get(key)!.group.strikes };
      continue;
    }
    if (joined) continue;
    if (kind) {
      open.tally[kind] += 1;
      open.tally.used[kind].push(what);
    }
  }
  return out;
}

/**
 * The Log's round lines, each with its tally; a Multiattack drawn as the one
 * entry it is — its line folded into its first attack's header strip
 * (`MULTIATTACK 2 attacks · MOVE → H6`), its attacks run on below.
 */
/** Whether a turn + its child items represent a pure `Surprised` no-op turn. */
function surprisedActorOf(tally: RoundEconomy | undefined, children: SidebarItem[]): string | null {
  if (!tally) return null;
  if (tally.action > 0 || tally.bonus > 0 || tally.reaction > 0 || tally.attacks > 0 || tally.reacted.length > 0) {
    return null;
  }
  const active = children.filter((c) => c.kind !== "meta" && c.kind !== "rule");
  if (active.length !== 1 || active[0].kind !== "action" || active[0].rows.length !== 1) return null;
  const r0 = active[0].rows[0];
  if (r0.pills.length > 0 || !/^surprised\b/i.test(r0.content.trim())) return null;
  return r0.actorPill?.label ?? actorDisplay(tally.owner);
}

/**
 * Join each combatant's `R(…)` round header (`» Name's round` + economy slots)
 * and all actions/rolls/reactions/outcomes in that round into ONE turn card, and
 * collapse consecutive `Surprised` no-op turns into a single compact line.
 */
export function withRoundEconomy(items: SidebarItem[], economies: Map<number, RoundEconomy>): SidebarItem[] {
  const heads = new Map<number, number>();
  const firsts = new Map<number, { n: number; name: string }>();
  const roundChildren = new Map<number, Set<number>>();
  for (const [turnId, e] of economies.entries()) {
    roundChildren.set(turnId, new Set(e.entries));
    for (const g of e.groups) {
      if (g.strikes.length === 0) continue;
      heads.set(g.opener, g.strikes.length);
      firsts.set(g.strikes[0], { n: g.strikes.length, name: g.name });
    }
  }

  // First pass: decorate Multiattack / Opportunity Attack strike headers and strip
  // their standalone opener lines (`heads`), while preserving mid-fight `oracle`/`initiative`
  // interruptions (e.g. reinforcements arriving) outside the actor's turn card.
  const prepared: SidebarItem[] = [];
  for (const item of items) {
    if (heads.has(item.id)) continue;
    const first = firsts.get(item.id);
    if (first && item.rows[0]) {
      const pill = { name: first.name, value: `${first.n} attack${first.n > 1 ? "s" : ""}`, kind: "multiattack" };
      prepared.push({
        ...item,
        rows: [{ ...item.rows[0], pills: [pill, ...item.rows[0].pills] }, ...item.rows.slice(1)],
      });
    } else {
      prepared.push(item);
    }
  }

  // Second pass: group each `turn` item with its round's child items, and collapse
  // consecutive `Surprised` no-op turns into one compact row.
  type TurnBundle = {
    turn: SidebarItem;
    tally?: RoundEconomy;
    children: SidebarItem[];
    trailingStandalone: SidebarItem[];
    surprisedWho: string | null;
  };
  const step: Array<SidebarItem | TurnBundle> = [];
  for (let i = 0; i < prepared.length; i++) {
    const cur = prepared[i];
    if (cur.kind !== "turn") {
      step.push(cur);
      continue;
    }
    const tally = economies.get(cur.id);
    const ownedIds = roundChildren.get(cur.id);
    const children: SidebarItem[] = [];
    const trailingStandalone: SidebarItem[] = [];
    let brokeForArrival = false;
    while (i + 1 < prepared.length) {
      const next = prepared[i + 1];
      const belongs =
        next.kind !== "turn" &&
        next.kind !== "round" &&
        !!ownedIds &&
        (ownedIds.has(next.id) || (next.sourceIds ?? []).some((sid) => ownedIds.has(sid)));
      if (!belongs) break;
      i++;
      if (next.kind === "oracle" || next.kind === "initiative") {
        brokeForArrival = true;
      }
      if (brokeForArrival) trailingStandalone.push(next);
      else children.push(next);
    }
    step.push({
      turn: cur,
      tally,
      children,
      trailingStandalone,
      surprisedWho: trailingStandalone.length === 0 ? surprisedActorOf(tally, children) : null,
    });
  }

  const out: SidebarItem[] = [];
  for (let i = 0; i < step.length; i++) {
    const entry = step[i];
    if (!("turn" in entry)) {
      out.push(entry);
      continue;
    }
    // Collapse 1+ consecutive `Surprised` no-op turns into one compact card.
    if (entry.surprisedWho) {
      const run: TurnBundle[] = [entry];
      while (i + 1 < step.length && "turn" in step[i + 1] && (step[i + 1] as TurnBundle).surprisedWho) {
        i++;
        run.push(step[i] as TurnBundle);
      }
      const names = run.map((b) => b.surprisedWho!);
      const allItems = run.flatMap((b) => [b.turn, ...b.children]);
      const metaAndRuleRows = run.flatMap((b) =>
        b.children.filter((c) => c.kind === "meta" || c.kind === "rule").flatMap((c) => c.rows)
      );
      const summary =
        names.length > 1
          ? `Surprised — ${names.join(", ")} (skip first turn)`
          : `${names[0]} — Surprised (skips first turn)`;
      out.push({
        ...mergeItemIds(allItems[0], ...allItems.slice(1)),
        kind: "turn",
        inRound: true,
        rows: [{ icon: { lucide: "ChevronsRight" }, content: summary, pills: [] }, ...metaAndRuleRows],
      });
      continue;
    }

    const headRow: SidebarRow = entry.turn.rows[0]
      ? { ...entry.turn.rows[0], ...(entry.tally ? { economy: entry.tally } : {}) }
      : { icon: { lucide: "ChevronsRight" }, content: "", pills: [], ...(entry.tally ? { economy: entry.tally } : {}) };

    const bodyRows: SidebarRow[] = [];
    let seenAction = false;
    for (const child of entry.children) {
      child.rows.forEach((r, ri) => {
        const startsNewBeat = ri === 0 && (child.kind === "action" || child.kind === "roll") && seenAction;
        bodyRows.push(startsNewBeat ? { ...r, dividerBefore: true } : r);
      });
      if (child.kind === "action" || child.kind === "roll") seenAction = true;
    }

    // Reconcile turn-end self `-prone` onto an earlier `Stands up` step in the same turn card.
    const standIdx = bodyRows.findIndex(
      (r) =>
        !r.detail &&
        !r.rollable &&
        r.actor &&
        entry.tally &&
        sameActor(r.actor, entry.tally.owner) &&
        /^(?:stands?\s+up|gets?\s+up|rises?)\b/i.test(r.content.trim())
    );
    if (standIdx >= 0 && entry.tally) {
      const liftedProne: NonNullable<SidebarRow["inflicts"]> = [];
      for (let ri = 0; ri < bodyRows.length; ri++) {
        if (ri === standIdx || !bodyRows[ri].inflicts?.length) continue;
        const kept: NonNullable<SidebarRow["inflicts"]> = [];
        for (const inf of bodyRows[ri].inflicts!) {
          const isSelfProneLift =
            !inf.add && inf.condition.toLowerCase() === "prone" && (!inf.who || sameActor(inf.who, entry.tally.owner));
          if (isSelfProneLift)
            liftedProne.push({ add: false, condition: inf.condition, ...(inf.from ? { from: inf.from } : {}) });
          else kept.push(inf);
        }
        if (kept.length !== bodyRows[ri].inflicts!.length) {
          bodyRows[ri] = { ...bodyRows[ri], inflicts: kept.length > 0 ? kept : undefined };
        }
      }
      if (liftedProne.length > 0) {
        const existing = bodyRows[standIdx].inflicts ?? [];
        const mergedInflicts = [...existing];
        for (const lp of liftedProne) {
          if (!mergedInflicts.some((x) => !x.add && x.condition.toLowerCase() === "prone")) {
            mergedInflicts.push(lp);
          }
        }
        bodyRows[standIdx] = { ...bodyRows[standIdx], inflicts: mergedInflicts };
      }
    }

    // Reconcile turn-end target `+condition` onto an earlier failed save in the same turn card
    // when the later strike itself had no save (e.g. `Trip` STR save followed by `Glaive` + `[F:...|+prone]`).
    for (let ri = 0; ri < bodyRows.length; ri++) {
      const row = bodyRows[ri];
      if (!row.inflicts?.length || /\bsave\b/i.test(row.content.split("|")[0] ?? "")) continue;
      const kept: NonNullable<SidebarRow["inflicts"]> = [];
      for (const inf of row.inflicts) {
        if (!inf.add) {
          kept.push(inf);
          continue;
        }
        const saveIdx = bodyRows.findIndex(
          (sr, si) =>
            si < ri && !!sr.rollable && /\bsave\b/i.test(sr.content.split("|")[0] ?? "") && /\bfail/i.test(sr.content)
        );
        if (saveIdx >= 0) {
          const prev = bodyRows[saveIdx].inflicts ?? [];
          if (
            !prev.some((x) => x.add && x.condition.toLowerCase() === inf.condition.toLowerCase() && x.who === inf.who)
          ) {
            bodyRows[saveIdx] = { ...bodyRows[saveIdx], inflicts: [...prev, inf] };
          }
        } else {
          kept.push(inf);
        }
      }
      if (kept.length !== row.inflicts.length) {
        bodyRows[ri] = { ...bodyRows[ri], inflicts: kept.length > 0 ? kept : undefined };
      }
    }

    out.push({
      ...mergeItemIds(entry.turn, ...entry.children),
      kind: "turn",
      inRound: true,
      rows: [headRow, ...bodyRows],
    });
    for (const st of entry.trailingStandalone) out.push(st);
  }

  return out;
}

/**
 * What a creature has spent now, to warn a card about to spend it again:
 * its action and bonus action in its own round, if that's the round under
 * way; its reaction since its own round began (a reaction comes back then).
 */
export function slotsUsed(
  segments: ProseSegment[],
  economies: Map<number, RoundEconomy>,
  actor: string
): Record<ActionKind, string[]> {
  const out: Record<ActionKind, string[]> = { action: [], bonus: [], reaction: [] };
  // The round under way: the last marker, unless the turn or the fight has ended since.
  let current: number | undefined;
  for (let i = segments.length - 1; i >= 0; i--) {
    const seg = segments[i];
    if (seg.type === "turn") {
      current = seg.sourceIndex;
      break;
    }
    if (seg.type === "round" || seg.type === "combat-end") break;
  }
  if (current == null) return out;
  const order = [...economies.entries()];
  const now = order.findIndex(([id]) => id === current);
  // Back to the actor's own latest round — its reaction is spent from there on.
  let own = -1;
  for (let i = now; i >= 0; i--) {
    if (sameActor(actor, order[i][1].owner)) {
      own = i;
      break;
    }
  }
  // Not had its round yet this fight: its reaction is spent from the fight's start.
  let fightStart = -Infinity;
  for (const seg of segments)
    if (seg.type === "combat-start" && seg.sourceIndex <= current) fightStart = seg.sourceIndex;
  const from = own >= 0 ? own + 1 : order.findIndex(([id]) => id > fightStart);
  if (own >= 0) {
    const mine = order[own][1];
    if (own === now) {
      out.action.push(...mine.used.action);
      out.bonus.push(...mine.used.bonus);
    }
    // Its reaction window's — its own round's, and those taken in others' rounds since.
    out.reaction.push(...mine.used.reaction);
    return out;
  }
  // Not had its round yet: the reactions it took in others' rounds this fight.
  for (const [, e] of order.slice(Math.max(0, from), now + 1)) {
    for (const r of e.reactions) if (sameActor(actor, r.actor)) out.reaction.push(r.name);
  }
  return out;
}
