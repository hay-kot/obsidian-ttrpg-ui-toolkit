/**
 * The balance readout a statblock keeps (`balance:` in its `rpg stat.monster`
 * fence) or computes live from its stats, abilities, speed and resolved features.
 * Pure: both `StatblockMonster` and `rpg statblock balance` read it.
 */

import type { AbilityScores } from "../statblocks/types";
import { evaluateActionGuidance, type StatblockActionGuidance } from "./action-guidance";
import { BALANCE_STATUSES, evaluateMonsterBalance, type BalanceStatus, type MonsterBalance } from "./monster-balance";

export interface WrittenBalance {
  status?: BalanceStatus;
  effectiveCr?: string;
  dpr?: number;
  expectedHp?: number;
  attacks?: number;
  lock?: boolean;
  note?: string;
}

export interface StatblockBalanceInput {
  name: string;
  type?: string;
  cr?: string;
  role?: string;
  subrole?: string;
  source?: string;
  stats: Record<string, string>;
  abilities: AbilityScores;
  features: Array<{ name?: string; type?: string; text: string }>;
  /** Raw `balance:` value from the `stat.monster` YAML, if present. */
  balance?: unknown;
}

export interface StatblockBalance {
  status: BalanceStatus;
  written: boolean;
  note?: string;
  computed?: MonsterBalance;
  /** CR + role/subrole/archetype action pacing & spellcasting roleplay guidance. */
  guidance?: StatblockActionGuidance;
  /** Short badge text when flagged (e.g. "~CR 6", "!", "✓"), empty when balanced. */
  badge: string;
  /** Compact one-line metrics summary for the expanded statblock panel. */
  metricsLine: string;
  /** Compact capabilities summary (movement, multiattack, lockdown). */
  traitsLine: string;
  /** 3-round baseline roleplay rotation line for the GM. */
  rotationLine: string;
  /** Spellcasting / legendary pacing guardrails when present. */
  guardrailLine?: string;
  /** Actions flagged for surpassing the CR baseline or spell circle cap. */
  flaggedActionsLine?: string;
  /** Explanation of flags or author note. */
  detailLine: string;
}

function parseStatusWord(raw: string): BalanceStatus | undefined {
  const w = raw.trim().toLowerCase().replace(/\s+/g, "-");
  return (BALANCE_STATUSES as readonly string[]).includes(w) ? (w as BalanceStatus) : undefined;
}

/** Parses a YAML `balance:` value (either `"status: note"` string or object mapping). */
export function parseWrittenBalance(raw: unknown): WrittenBalance | undefined {
  if (raw == null) return undefined;
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (!trimmed || trimmed === "__" || trimmed === "_") return undefined;
    const colon = trimmed.indexOf(":");
    if (colon > 0) {
      const st = parseStatusWord(trimmed.slice(0, colon));
      const note = trimmed.slice(colon + 1).trim();
      if (st) return { status: st, ...(note ? { note } : {}) };
    }
    const st = parseStatusWord(trimmed);
    return st ? { status: st } : { status: "reviewed", note: trimmed };
  }
  if (typeof raw === "object" && !Array.isArray(raw)) {
    const obj = raw as Record<string, unknown>;
    const status = typeof obj.status === "string" ? parseStatusWord(obj.status) : undefined;
    const effectiveCr =
      obj.effective_cr != null
        ? String(obj.effective_cr)
        : obj.effectiveCr != null
          ? String(obj.effectiveCr)
          : undefined;
    const dpr = typeof obj.dpr === "number" ? obj.dpr : undefined;
    const expectedHp =
      typeof obj.expected_hp === "number"
        ? obj.expected_hp
        : typeof obj.expectedHp === "number"
          ? obj.expectedHp
          : undefined;
    const attacks = typeof obj.attacks === "number" ? obj.attacks : undefined;
    const lock = typeof obj.lock === "boolean" ? obj.lock : undefined;
    const note =
      typeof obj.note === "string" && obj.note.trim()
        ? obj.note.trim()
        : Array.isArray(obj.notes) && obj.notes.length > 0
          ? obj.notes.map(String).join(" ")
          : undefined;
    if (status || effectiveCr || dpr !== undefined || expectedHp !== undefined || note) {
      return {
        ...(status ? { status } : {}),
        ...(effectiveCr ? { effectiveCr } : {}),
        ...(dpr !== undefined ? { dpr } : {}),
        ...(expectedHp !== undefined ? { expectedHp } : {}),
        ...(attacks !== undefined ? { attacks } : {}),
        ...(lock !== undefined ? { lock } : {}),
        ...(note ? { note } : {}),
      };
    }
  }
  return undefined;
}

function formatMovement(m: MonsterBalance["movement"]): string {
  const parts: string[] = [];
  if (m.walk > 0 || (m.fly === 0 && m.swim === 0 && m.burrow === 0)) parts.push(`${m.walk} ft.`);
  if (m.fly > 0) parts.push(`fly ${m.fly} ft.${m.hover ? " (hover)" : ""}`);
  if (m.swim > 0) parts.push(`swim ${m.swim} ft.`);
  if (m.climb > 0) parts.push(`climb ${m.climb} ft.`);
  if (m.burrow > 0) parts.push(`burrow ${m.burrow} ft.`);
  if (m.teleport > 0) parts.push(`teleport ${m.teleport} ft.`);
  for (const t of m.traits) parts.push(t);
  return parts.join(", ");
}

export function statblockBalance(input: StatblockBalanceInput): StatblockBalance | undefined {
  const written = parseWrittenBalance(input.balance);
  const hasFeatures = input.features.length > 0;
  if (!written && !hasFeatures) return undefined;

  const normalizedFeatures = input.features.map((f) => ({ name: f.name?.trim() || "", type: f.type, text: f.text }));
  const computed = hasFeatures
    ? evaluateMonsterBalance({
        name: input.name,
        type: input.type,
        cr: input.cr,
        role: input.role,
        subrole: input.subrole,
        source: input.source,
        stats: input.stats,
        abilities: input.abilities,
        features: normalizedFeatures,
      })
    : undefined;

  if (computed?.status === "non-cr" && !written) return undefined;

  const guidance =
    computed && computed.cr.numeric !== null
      ? evaluateActionGuidance({
          name: input.name,
          type: input.type,
          cr: input.cr,
          role: input.role,
          subrole: input.subrole,
          source: input.source,
          stats: input.stats,
          abilities: input.abilities,
          features: normalizedFeatures,
          balance: computed,
        })
      : undefined;

  const status: BalanceStatus =
    written?.status === "reviewed" ? "reviewed" : (computed?.status ?? written?.status ?? "balanced");

  const effCr = computed?.cr.effective ?? written?.effectiveCr;
  const printedCr = computed?.cr.printed ?? input.cr ?? "";

  let badge = "";
  if (status === "broken") badge = "!";
  else if (status === "undertuned") badge = effCr && effCr !== printedCr ? `↓${effCr}` : "↓";
  else if (status === "overtuned") badge = effCr && effCr !== printedCr ? `↑${effCr}` : "↑";
  else if (status === "needs-conversion") badge = "≠";

  let metricsLine = "";
  let traitsLine = "";
  if (computed && computed.cr.numeric !== null) {
    const hpPart = `HP ${computed.stats.hp.value} / ~${computed.stats.hp.expected} exp${
      computed.stats.hp.adjustmentPct
        ? ` (${computed.stats.hp.adjustmentPct > 0 ? "+" : ""}${computed.stats.hp.adjustmentPct}%)`
        : ""
    }`;
    const acPart = `AC ${computed.stats.ac.value} (${computed.stats.ac.range[0]}–${computed.stats.ac.range[1]})`;
    const dprPart = `3r DPR ${computed.offense.dpr3Round} (${computed.offense.dprRange[0]}–${computed.offense.dprRange[1]})`;
    const accParts: string[] = [];
    if (computed.stats.attackBonus.value !== null) {
      accParts.push(`${computed.stats.attackBonus.value >= 0 ? "+" : ""}${computed.stats.attackBonus.value} hit`);
    }
    if (computed.stats.saveDc.value !== null) {
      accParts.push(`DC ${computed.stats.saveDc.value}`);
    }
    metricsLine = [effCr ? `Eff. CR ${effCr}` : "", hpPart, acPart, dprPart, accParts.join(" / ")]
      .filter(Boolean)
      .join(" · ");

    const atkLabel =
      computed.offense.attackCount >= 2
        ? `${computed.offense.attackCount} attacks/turn`
        : computed.offense.attackCount === 1
          ? "1 attack/turn"
          : "no weapon attack";
    const lockLabel = computed.control.canLock
      ? `locks (${computed.control.hardConditions.join(", ")}${computed.control.freeLock ? ", keeps damage" : ""})`
      : computed.control.softConditions.length > 0
        ? `hinders (${computed.control.softConditions.slice(0, 3).join(", ")})`
        : "";
    traitsLine = [atkLabel, formatMovement(computed.movement), lockLabel].filter(Boolean).join(" · ");
  } else if (written) {
    const parts: string[] = [];
    if (written.effectiveCr) parts.push(`Eff. CR ${written.effectiveCr}`);
    if (written.expectedHp !== undefined) parts.push(`Exp. HP ~${written.expectedHp}`);
    if (written.dpr !== undefined) parts.push(`3r DPR ${written.dpr}`);
    if (written.attacks !== undefined) parts.push(`${written.attacks} atk`);
    metricsLine = parts.join(" · ");
  }

  const rotationLine = guidance ? guidance.rotation.summaryLine : "";
  const guardrailParts: string[] = [];
  if (guidance?.spellcasting) {
    if (guidance.spellcasting.preCombatSetup.length > 0) {
      guardrailParts.push(`Pre-combat: ${guidance.spellcasting.preCombatSetup.join(", ")}.`);
    }
    for (const g of guidance.spellcasting.guardrails) guardrailParts.push(g);
  }
  if (guidance?.legendary && guidance.legendary.recommendedDpr < guidance.legendary.unpacedMaxDpr) {
    guardrailParts.push(guidance.legendary.plan);
  }
  const guardrailLine = guardrailParts.length > 0 ? guardrailParts.join(" ") : undefined;
  const flaggedActionsLine =
    guidance && guidance.flaggedActions.length > 0
      ? `Flagged actions: ${guidance.flaggedActions.map((f) => `${f.name} (${f.reason} ${f.adjustment})`).join(" · ")}`
      : undefined;

  const detailLine =
    written?.note ??
    (computed && computed.flags.length > 0
      ? computed.flags.map((f) => f.message).join(" ")
      : status === "balanced"
        ? `Balanced for ToV CR ${printedCr}.`
        : "");

  return {
    status,
    written: !!written,
    ...(written?.note ? { note: written.note } : {}),
    ...(computed ? { computed } : {}),
    ...(guidance ? { guidance } : {}),
    badge,
    metricsLine,
    traitsLine,
    rotationLine,
    ...(guardrailLine ? { guardrailLine } : {}),
    ...(flaggedActionsLine ? { flaggedActionsLine } : {}),
    detailLine,
  };
}
