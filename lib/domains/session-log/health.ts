/**
 * Everyone's hit points through a fight — the party's and the foes' alike —
 * so an attack's damage reads as what it left its target with:
 *
 *   @(Kobold, Tinkerer) Parts-Filled Sling → Talon
 *   d: Attack | d20+4=18 vs AC 17 ->            ← Hit
 *   d: Damage | 1d4+2=4                          ← Talon 6/10 HP
 *
 * A creature starts where its page says (a sheet's current HP, a statblock's
 * HP) or where its `[F:…|HP 26]` tag puts it. Each hit then takes its damage
 * from the target the action names (`→ Talon`) — every `Damage` roll in the
 * entry, unless the attack missed. An HP tag written for the target in that
 * entry (`[PC:Talon|HP-4]`, `[F:…|HP-8]`) is the record instead, so nothing is
 * counted twice; HP tags anywhere else move it too.
 *
 * An attack names the AC it's rolled against (`vs AC 17`) — or leaves it to the
 * target: a bare `vs AC`, or an Attack roll with no `vs` at all, is rolled
 * against the target's own AC (from its sheet or statblock).
 */

import type { PersistentTag, RollEntry } from "lib/domains/lonelog/types";
import type { SidebarItem, SidebarRow } from "./prose-model";
import { actionTarget } from "./action-call";
import { matchActor } from "./actors";
import { combatantKey, segmentTags } from "./initiative";
import { countedDice, parseFormula } from "./formula";
import { checkResult } from "./prose-model";
import type { ProseSegment } from "./prose-grouper";

export interface Health {
  current: number;
  max: number;
  /** At 0 HP, how it stands with death — a PC dying (its death saves so far),
   *  stable, or dead; a monster dead. Absent while it has hit points. */
  life?: Life;
}

/**
 * Life at 0 hit points, as Tales of the Valiant has it ("Dropping to 0 Hit
 * Points"): a PC is DYING — a death save each turn, 10 or more a success, a 1
 * two failures, a 20 back at 1 HP; three successes STABLE, three failures DEAD;
 * damage at 0 HP a failure, and damage past its HP maximum (left over on the way
 * down, or taken at 0) death outright. A monster just dies. Healing brings the
 * dying and the stable back; the dead it can't help — only a resurrection can.
 */
export interface Life {
  state: "dying" | "stable" | "dead";
  successes: number;
  failures: number;
  /** A monster's death — it simply drops (`KO`). */
  monster?: boolean;
}

/** What an action did to its target's health (plus additional targets for AoE actions). */
export interface HitResult {
  /** The target, as the action names it (`Talon`). */
  target: string;
  /** Whether the attack hit — absent when no attack roll judged it. */
  hit?: boolean;
  /** The damage it took (0 on a miss). */
  damage: number;
  /** The hit points it got back (Nature's Gift), when it healed. */
  healed?: number;
  /** Healing that did nothing: its target is dead. */
  wasted?: boolean;
  /** Its health after, when known. */
  health?: Health;
  /** Additional target outcomes for multi-target / AoE actions (`→ Stenar A, Stenar B`). */
  others?: HitResult[];
}

export interface HealthFold {
  /** Each action's effect on its target, by the action's segment. */
  hits: Map<number, HitResult>;
  /** Everyone's health as of an entry (the latest at or before it). */
  at: (id: number, name: string) => Health | undefined;
  /** Everyone's health at the end of the log. */
  now: (name: string) => Health | undefined;
}

/** The target an action line names: `Mining Pick → Lilith`. */
const targetOf = (text: string): string | undefined => actionTarget(text);

/**
 * The creatures an action line names after its arrow: `→ Talon`, an area's
 * `→ Stenar A, Stenar B` (or `… and …`), without a closing note in brackets
 * (`→ Stenar B (advantage: it is prone)`).
 */
function targetsOf(text: string): { whole: string; parts: string[] } | undefined {
  const named = targetOf(text)
    ?.replace(/\s*\([^()]*\)\s*$/, "")
    .trim();
  if (!named) return undefined;
  // Commas inside a link (`[[Kobold, A|Fat]]`) are its own.
  const masked = named.replace(/\[\[[^\]\n]*\]\]/g, (m) => m.replace(/,/g, "⸴"));
  const parts = masked
    .split(/\s*,\s*|\s+and\s+/)
    .map((p) => p.replace(/⸴/g, ",").trim())
    .filter(Boolean);
  return { whole: named, parts };
}

/** Who a saving throw is made by: `d: Stenar A · CON save (Thunderwave) | …`. */
const saveBy = (roll: RollEntry): string | undefined =>
  roll.label?.match(/^(.+?)\s*·\s*.*\bsav(?:e|ing throw)\b/i)?.[1].trim();

/**
 * The damage a roll dealt: what it came to, or the number written as its result
 * when the target took another amount (`1d8+4=8 -> 4 halved`, resistance).
 */
function damageOf(roll: RollEntry): number | null {
  const written = (roll.result ?? "").trim().match(/^(\d+)\b/);
  return written ? parseInt(written[1], 10) : rollTotal(roll);
}

/** A roll line's formula, without its `d:` / `d(Name):`. */
const formulaOf = (roll: RollEntry): string => (roll.raw ?? "").replace(/^d(?:\([^)]*\))?:\s*/, "");

/** An attack roll: one against an AC, or one its label calls an attack. */
const isAttack = (label: string | undefined, formula: string) =>
  /\bvs\s+AC\b/i.test(formula) ||
  (/\battack\b/i.test(label ?? "") && !/\bvs\s+(?:DC|CF)\b/i.test(formula) && !/\bparry\b/i.test(label ?? ""));

/** A healing roll (`d: Healing | 2d4=5`) — not one that heals as a side note of damage. */
const isHealing = (label: string | undefined) =>
  /\bheal(?:ing|s|ed)?\b/i.test(label ?? "") && !/damage/i.test(label ?? "");

/** An attack's formula against the target's AC, when it doesn't name one. */
const againstAc = (formula: string) => {
  if (/\bvs\b/i.test(formula)) return formula;
  const arrow = formula.match(/^(.*?)\s*(->|→)\s*(.*)$/);
  if (arrow) return `${arrow[1].trimEnd()} vs AC ${arrow[2]}${arrow[3] ? ` ${arrow[3]}` : ""}`;
  return `${formula.trimEnd()} vs AC`;
};

/**
 * Whether an attack was a critical hit: a natural 20 on its d20 — the die
 * kept, for advantage (`2d20kh1+6=[20,3]=26`) — or a result written as one.
 */
export function isCrit(roll: RollEntry): boolean {
  if (/\bcrit/i.test(roll.result ?? "")) return true;
  const f = parseFormula(formulaOf(roll), {});
  const term = f?.check.kind === "single" ? f.check.term : f?.check.kind === "contest" ? f.check.left : undefined;
  if (!term || term.kind !== "dice" || term.sides !== 20) return false;
  if (term.values.length > 0) return Math.max(...countedDice(term.values, term.selector)) === 20;
  return term.count <= 1 && term.value === 20;
}

/** What a roll came to — its result, as written (`1d4+2=6` → 6). Null while unrolled. */
function rollTotal(roll: RollEntry): number | null {
  const f = parseFormula(formulaOf(roll), {});
  const term = f?.check.kind === "single" ? f.check.term : f?.check.kind === "contest" ? f.check.left : undefined;
  if (!term || term.kind !== "dice") return roll.total ?? null;
  return term.total ?? term.value ?? null;
}

/** An HP change in a tag: a foe's parsed `hp`, a PC's `HP-4` / `HP 7`. */
function hpChange(
  tag: PersistentTag
): { name: string; max?: number; set?: number; delta?: number; stable?: boolean } | null {
  // Stabilized: `[PC:Jacqui|+stable]`, `[F:Kobold, Elite|+stable]`.
  const marks = tag.kind === "pc" ? tag.changes : tag.kind === "foe" ? tag.tags : [];
  if ((tag.kind === "pc" || tag.kind === "foe") && marks.some((c) => /^\+\s*stable$/i.test(c.trim()))) {
    // Set down and stable at once — a single combat's loser: `[F:Sir Brannoc|HP 0|+stable]`.
    const zero = tag.kind === "foe" ? tag.hp?.set === 0 : tag.changes.some((c) => /^HP\s*0$/i.test(c.trim()));
    return { name: tag.name, stable: true, ...(zero ? { set: 0 } : {}) };
  }
  if (tag.kind === "foe" && tag.hp) return { name: tag.name, ...tag.hp };
  if (tag.kind !== "pc") return null;
  for (const c of tag.changes) {
    const m = c.match(/^HP\s*([+-]?)\s*(\d+)(?:\s*\/\s*(\d+))?$/i);
    if (!m) continue;
    const n = parseInt(m[2], 10);
    const max = m[3] ? parseInt(m[3], 10) : undefined;
    return m[1]
      ? { name: tag.name, delta: m[1] === "-" ? -n : n, ...(max != null ? { max } : {}) }
      : { name: tag.name, set: n, ...(max != null ? { max } : {}) };
  }
  return null;
}

/**
 * Follow everyone's health through the log. `start` gives a creature's health
 * before the log touches it (from its sheet or statblock), when known.
 */
export function foldHealth(
  segments: ProseSegment[],
  start: (name: string) => Health | undefined,
  acOf: (name: string) => number | undefined = () => undefined,
  /** One of the party — dying at 0 HP, where a monster dies. */
  isPc: (name: string) => boolean = () => false
): HealthFold {
  const state = new Map<string, Health>();
  const hits = new Map<number, HitResult>();
  const history: Array<{ id: number; state: Map<string, Health> }> = [];

  const keyOf = (name: string): string => {
    const key = combatantKey(name);
    if (state.has(key)) return key;
    const keys = [...state.keys()];
    const i = matchActor(
      name,
      keys.map((k) => ({ name: k }))
    );
    return i >= 0 ? keys[i] : key;
  };
  const healthOf = (name: string): Health | undefined => {
    const key = keyOf(name);
    if (!state.has(key)) {
      const s = start(name);
      if (s) state.set(key, { ...s });
    }
    return state.get(key);
  };

  // Damage taken, life and death with it.
  const hurt = (name: string, before: Health, damage: number, crit = false): Health => {
    if (damage <= 0 || before.life?.state === "dead") return before;
    const pc = isPc(name);
    if (before.current > 0) {
      const left = damage - before.current;
      if (left < 0) return { current: before.current - damage, max: before.max };
      // Down to 0: a monster dies; a PC dies outright on damage past its maximum, else is dying.
      if (!pc)
        return { current: 0, max: before.max, life: { state: "dead", successes: 0, failures: 0, monster: true } };
      const dead = left >= before.max;
      return { current: 0, max: before.max, life: { state: dead ? "dead" : "dying", successes: 0, failures: 0 } };
    }
    // At 0 already: a failed death save — or death, on damage past its maximum.
    if (!pc) return { current: 0, max: before.max, life: { state: "dead", successes: 0, failures: 0, monster: true } };
    if (damage >= before.max)
      return { current: 0, max: before.max, life: { state: "dead", successes: 0, failures: 0 } };
    const life = before.life?.state === "dying" ? before.life : { state: "dying" as const, successes: 0, failures: 0 };
    // A critical hit at 0 HP is two failures.
    const failures = life.failures + (crit ? 2 : 1);
    return {
      current: 0,
      max: before.max,
      life: failures >= 3 ? { state: "dead", successes: 0, failures } : { ...life, failures },
    };
  };
  // Healing: the dying and the stable come back; the dead stay dead.
  const heal = (before: Health, amount: number): Health =>
    before.life?.state === "dead" || amount <= 0
      ? before
      : { current: Math.min(before.max, before.current + amount), max: before.max };

  // Untagged rolled damage dealt earlier in the current combatant's `R(...)` turn,
  // so a turn-closing summary tag (`[PC:Lilith|HP-7]`) on a follow-up action in the
  // same turn reconciles with the earlier hit instead of subtracting the damage twice.
  const turnRolledDamage = new Map<string, number>();

  for (const seg of segments) {
    if (seg.type === "turn" || seg.type === "round" || seg.type === "combat-start" || seg.type === "combat-end") {
      turnRolledDamage.clear();
    }
    // A death save, made by a dying PC at the start of its turn: a d20, 10 or
    // more a success; a 1, two failures; a 20, back at 1 HP.
    if (seg.type === "action-group" && seg.action.actor) {
      for (const r of (seg.rolls ?? []).filter((x) => /death\s*save/i.test(x.label ?? ""))) {
        const key = keyOf(seg.action.actor);
        const was = state.get(key) ?? healthOf(seg.action.actor);
        const roll = rollTotal(r);
        if (!was || was.life?.state !== "dying" || roll == null) continue;
        if (roll >= 20) {
          state.set(key, { current: 1, max: was.max });
          continue;
        }
        const life = { ...was.life };
        if (roll === 1) life.failures += 2;
        else if (roll >= 10) life.successes += 1;
        else life.failures += 1;
        state.set(key, {
          current: 0,
          max: was.max,
          life:
            life.failures >= 3
              ? { state: "dead", successes: life.successes, failures: life.failures }
              : life.successes >= 3
                ? { state: "stable", successes: 0, failures: 0 }
                : life,
        });
      }
    }
    // Its tags — a fight's opening question names its foes too (`? Combat
    // begins. [F:…|HP 26]`), and an action line may carry its own.
    const tags = [
      ...(seg.type === "oracle" ? (seg.question.foes ?? []) : []),
      ...(seg.type === "action-group" ? (seg.action.tags ?? []) : []),
      ...segmentTags(seg),
    ];
    // Its target — or, healing with none named (a hit die spent on a short
    // rest), whoever heals.
    const healsSelf =
      seg.type === "action-group" &&
      !targetOf(seg.action.text) &&
      !!seg.action.actor &&
      (seg.rolls ?? []).some((r) => isHealing(r.label)) &&
      !(seg.rolls ?? []).some((r) => /damage|attack/i.test(r.label ?? ""));
    // Several targets only when the whole isn't one creature (`Kobold, Elite`)
    // and every part is (`Stenar A, Stenar B`).
    const named = seg.type === "action-group" ? targetsOf(seg.action.text) : undefined;
    const targets = named
      ? named.parts.length > 1 && !healthOf(named.whole) && named.parts.every((p) => healthOf(p))
        ? named.parts
        : [named.whole]
      : seg.type === "action-group" && healsSelf && seg.action.actor
        ? [seg.action.actor]
        : [];
    const target = targets[0];
    const targetKeys = targets.map(keyOf);
    const tagged = new Set<string>();

    const segDamages =
      seg.type === "action-group" ? (seg.rolls ?? []).filter((r) => /damage/i.test(r.label ?? "")) : [];
    const segRolledDamage = segDamages.reduce((sum, r) => sum + (damageOf(r) ?? 0), 0);

    for (const tag of tags) {
      const ch = hpChange(tag);
      if (!ch) continue;
      const key = keyOf(ch.name);
      if (targetKeys.includes(key)) tagged.add(key);
      // If an earlier hit in the same `R(...)` turn already deducted this exact damage
      // and the current segment rolled no new damage of its own, treat `[PC:...|HP-N]`
      // as the turn's summary tag rather than double-counting the loss.
      if (ch.delta != null && ch.delta < 0 && segRolledDamage === 0 && turnRolledDamage.get(key) === -ch.delta) {
        turnRolledDamage.delete(key);
        continue;
      }
      const was = state.get(key) ?? (ch.max != null || ch.set != null ? undefined : healthOf(ch.name));
      const rawMax = ch.max ?? was?.max ?? ch.set;
      if (rawMax == null) continue;
      // Never produce impossible `current > max` ratios (e.g. `15/10 HP`); an explicit
      // `HP N` above the prior max (such as a level-up `[PC:Lilith|HP 20]`) raises max
      // unless an explicit `/max` ceiling was written (`HP 15/10` clamps current to max).
      const max = ch.set != null && ch.max == null ? Math.max(rawMax, ch.set) : rawMax;
      // Stabilized (`[PC:Jacqui|+stable]` — a Medicine check, a spell): dying no more.
      if (ch.stable) {
        const was = state.get(key) ?? healthOf(ch.name);
        if (was?.life?.state === "dying")
          state.set(key, { ...was, life: { state: "stable", successes: 0, failures: 0 } });
        // Dropped to 0 and stable together: unconscious, not dying (nor a monster's death).
        else if (was && ch.set === 0 && was.life?.state !== "dead")
          state.set(key, { current: 0, max: was.max, life: { state: "stable", successes: 0, failures: 0 } });
        continue;
      }
      const base: Health =
        ch.set != null
          ? { current: Math.min(ch.set, max), max }
          : ch.max != null && !was
            ? { current: max, max }
            : { ...(was ?? { current: max, max }), max };
      // An HP change is damage or healing as any other: life and death with it.
      const next = ch.delta == null ? base : ch.delta < 0 ? hurt(ch.name, base, -ch.delta) : heal(base, ch.delta);
      state.set(key, next.current < 0 ? { ...next, current: 0 } : next);
    }

    if (seg.type === "action-group") {
      const rolls = seg.rolls ?? [];
      const saveTargets = !target
        ? [...new Set(rolls.map(saveBy).filter((s): s is string => !!s && !!healthOf(s)))]
        : [];
      const effectiveTargets = targets.length > 0 ? targets : saveTargets;
      if (effectiveTargets.length > 0) {
        const attack = rolls.find((r) => isAttack(r.label, formulaOf(r)));
        const damages = rolls.filter((r) => /damage/i.test(r.label ?? ""));
        const rolled = damages.reduce((sum, r) => sum + (damageOf(r) ?? 0), 0);
        // A healing roll gives its target hit points back, up to their max.
        const healed = rolls.filter((r) => isHealing(r.label)).reduce((sum, r) => sum + (rollTotal(r) ?? 0), 0);
        const outcomes: HitResult[] = [];
        effectiveTargets.forEach((who) => {
          const ac = acOf(who);
          const judged = attack
            ? attack.result?.trim() || checkResult(againstAc(formulaOf(attack)), ac != null ? { vars: { AC: ac } } : {})
            : null;
          const hit = judged ? /^(?:hit|success|crit)/i.test(judged) : undefined;
          // With no attack, the target's own save (`d: Stenar A · CON save | … -> Success`)
          // decides: half the damage on a success, all of it on a failure.
          const save = attack ? undefined : rolls.find((r) => saveBy(r) != null && keyOf(saveBy(r)!) === keyOf(who));
          const saved = save ? /success|pass/i.test(save.result ?? "") : false;
          const damage = hit === false ? 0 : saved ? Math.floor(rolled / 2) : rolled;
          if (!attack && damage <= 0 && healed <= 0) return;
          const before = healthOf(who);
          const wasted = healed > 0 && before?.life?.state === "dead";
          if (before && !tagged.has(keyOf(who)) && (damage > 0 || healed > 0)) {
            state.set(keyOf(who), heal(hurt(who, before, damage, !!attack && hit !== false && isCrit(attack)), healed));
            if (damage > 0) {
              turnRolledDamage.set(keyOf(who), (turnRolledDamage.get(keyOf(who)) ?? 0) + damage);
            }
          }
          const after = state.get(keyOf(who));
          outcomes.push({
            target: who,
            ...(hit != null ? { hit } : {}),
            damage,
            ...(healed > 0 && !wasted ? { healed } : {}),
            ...(wasted ? { wasted: true } : {}),
            ...(after ? { health: { ...after } } : {}),
          });
        });
        if (outcomes.length > 0) {
          hits.set(seg.sourceIndex, {
            ...outcomes[0],
            ...(outcomes.length > 1 ? { others: outcomes.slice(1) } : {}),
          });
        }
      }
    }

    history.push({
      id: seg.sourceIndex,
      state: new Map([...state].map(([k, v]) => [k, { ...v, ...(v.life ? { life: { ...v.life } } : {}) }])),
    });
  }

  const lookupIn = (map: Map<string, Health>, name: string): Health | undefined => {
    const key = combatantKey(name);
    if (map.has(key)) return map.get(key);
    const keys = [...map.keys()];
    const i = matchActor(
      name,
      keys.map((k) => ({ name: k }))
    );
    return i >= 0 ? map.get(keys[i]) : undefined;
  };
  return {
    hits,
    at: (id, name) => {
      let found: Map<string, Health> | undefined;
      for (const h of history) {
        if (h.id > id) break;
        found = h.state;
      }
      return found ? lookupIn(found, name) : undefined;
    },
    now: (name) => lookupIn(state, name) ?? start(name),
  };
}

/**
 * What a creature is left with, as the Log says it: `6/10 HP`; at 0, a monster
 * `KO`, a PC `dying (1✓ 2✗)`, `stable` or `dead` — and healing that came too
 * late, `dead — healing can't help`.
 */
export function leftWith(health: Health, wasted?: boolean): string {
  if (wasted) return "dead — healing can't help";
  if (health.current > 0) return `${health.current}/${health.max} HP`;
  const life = health.life;
  if (!life) return "KO";
  if (life.state === "dying")
    return life.successes || life.failures ? `dying (${life.successes}✓ ${life.failures}✗)` : "dying";
  return life.monster ? "KO" : life.state;
}

/** A creature's name as shown: links read as their text. */
const shown = (name: string) =>
  name.replace(/\[\[([^\]|#]+)(?:#[^\]|]*)?(?:\|([^\]]+))?\]\]/g, (_m, t: string, a?: string) => a ?? t).trim();

/**
 * What an entry's damage (or healing) left the target with, on its LAST such row — after
 * every die of it, a rider's too (`Mystic Mark damage | 1d4=3 → Talon 6/10 HP`;
 * at 0, `→ Fat Kobold, A KO`) — once its attack is known to have hit (or when
 * no attack roll judges it).
 */
export function withTargetHealth(
  items: SidebarItem[],
  hits: Map<number, HitResult>,
  at?: (id: number, name: string) => Health | undefined
): SidebarItem[] {
  // A foe's row reads its health as the hits have left it, not only as its tags say.
  const withFoeHealth = (item: SidebarItem): SidebarItem =>
    at && item.rows.some((r) => r.foe)
      ? {
          ...item,
          rows: item.rows.map((r) => {
            const h = r.foe ? at(item.id, r.content) : undefined;
            return h && r.foe ? { ...r, foe: { ...r.foe, current: h.current, max: h.max } } : r;
          }),
        }
      : item;
  return items.map(withFoeHealth).map((item) => {
    const hit = hits.get(item.id);
    if (!hit) return item;
    const allHits = [hit, ...(hit.others ?? [])].filter(
      (h) => !!h.health && h.hit !== false && (h.damage > 0 || !!h.healed || !!h.wasted)
    );
    if (allHits.length === 0) return item;
    const isDamage = (row: SidebarRow) =>
      !!row.rollable && (/damage/i.test(row.content.split("|")[0] ?? "") || isHealing(row.content.split("|")[0]));
    const last = item.rows.map(isDamage).lastIndexOf(true);
    if (last < 0) return item;
    const matchesAnyTarget = (row: SidebarRow) =>
      !!row.foe && allHits.some((h) => shown(row.content).toLowerCase() === shown(h.target).toLowerCase());
    const mapped = allHits.map((h, idx) => {
      const matchedRow = item.rows.find(
        (row) => !!row.foe && shown(row.content).toLowerCase() === shown(h.target).toLowerCase()
      );
      const named =
        matchedRow?.content ?? (idx === 0 && allHits.length === 1 ? item.rows[0]?.targetAs : undefined) ?? h.target;
      return { target: named, left: leftWith(h.health!, h.wasted) };
    });
    return {
      ...item,
      rows: item.rows
        .map((row, i) =>
          i === last
            ? {
                ...row,
                leaves: mapped[0],
                ...(mapped.length > 1 ? { extraLeaves: mapped.slice(1) } : {}),
              }
            : row
        )
        .filter((row) => !matchesAnyTarget(row)),
    };
  });
}

/**
 * The Log's attack rows rolled against their target's AC: a bare `vs AC` reads
 * the target's (shown, not edited — the sheet owns it), and an Attack roll
 * that names no AC is given one. Before checks are judged, so they hit or miss.
 */
export function withTargetAc(items: SidebarItem[], acOf: (name: string) => number | undefined): SidebarItem[] {
  const cleanTarget = (raw: string | undefined) => raw?.replace(/\s*\([^()]*\)\s*$/, "").trim();
  return items.map((item) => {
    let currentTarget = item.rows[0] ? cleanTarget(actionTarget(item.rows[0].content)) : undefined;
    let changed = false;
    const rows = item.rows.map((row) => {
      if (!row.detail && !row.rollable) {
        const nextTarget = cleanTarget(actionTarget(row.content));
        if (nextTarget) currentTarget = nextTarget;
        return row;
      }
      if (!row.rollable || !currentTarget) return row;
      const ac = acOf(currentTarget);
      if (ac == null) return row;
      const bar = row.content.indexOf("|");
      const label = bar >= 0 ? row.content.slice(0, bar) : "";
      if (!isAttack(label, bar >= 0 ? row.content.slice(bar + 1) : row.content)) return row;
      changed = true;
      return { ...row, content: againstAc(row.content), vars: { ...(row.vars ?? {}), AC: ac } };
    });
    return changed ? { ...item, rows } : item;
  });
}
