/**
 * `rpg sim balance`: evaluates monster statblocks against Tales of the Valiant
 * CR benchmarks, role/subrole tolerances, official ToV peer cohorts, conversion
 * rules, and bestiary niche saturation.
 *
 * Read-only unless `--write` (persists computed `balance:` metadata into matching
 * `stat.monster` blocks, skipping `reviewed` blocks unless `--force`) or
 * `--set "<note>=<status>[: <note>]"` (records a manual review stamp).
 */

import { stringify as stringifyYaml } from "yaml";
import { evaluateActionGuidance, type StatblockActionGuidance } from "lib/domains/encounter-sim/action-guidance";
import {
  analyzeBestiaryNiches,
  BALANCE_STATUSES,
  compareToOfficialCohort,
  evaluateMonsterBalance,
  parseMonsterCr,
  type BalanceStatus,
  type CohortComparison,
  type MonsterBalance,
  type MonsterSourceKind,
  type NicheCandidate,
  type NicheFlag,
} from "lib/domains/encounter-sim/monster-balance";
import { parseWrittenBalance, type WrittenBalance } from "lib/domains/encounter-sim/statblock-balance";
import { parseInlineMonsterModifiers } from "lib/domains/statblocks/variable-cr";
import type { Ctx } from "../app";
import { readNote, writeNote } from "../write";
import { noteRef, wordKey, yieldToEventLoop } from "./brief";
import { UsageError, type BalanceNicheFilter, type BalanceSourceFilter, type SimOptions } from "./flags";
import {
  BESTIARY_PREFIX,
  bestiaryPaths,
  bestiaryVariantSpecs,
  categoryHabitat,
  linkNames,
  loadMonster,
  readMonsterNote,
} from "./monsters";

interface LoadedForBalance extends NicheCandidate {
  filePath: string;
  isDefaultMain: boolean;
  source: string;
  computedStatus: BalanceStatus;
  writtenBalance?: WrittenBalance;
  guidance: StatblockActionGuidance;
}

const STATUS_PRIORITY: Record<BalanceStatus, number> = {
  broken: 0,
  undertuned: 1,
  overtuned: 2,
  "needs-conversion": 3,
  balanced: 4,
  reviewed: 5,
  "non-cr": 6,
};

function noteOf(ctx: Ctx, ref: string): string {
  const base = parseInlineMonsterModifiers(ref).cleanText;
  const st = readMonsterNote(ctx, base);
  if (st.kind === "monster") return st.file.path;
  try {
    return ctx.note(base).path;
  } catch {
    throw new UsageError(`No monster note "${ref}".`);
  }
}

function mainCreatureType(typeLine: string): string {
  return (
    typeLine
      .match(
        /\b(Aberration|Beast|Celestial|Construct|Dragon|Elemental|Fey|Fiend|Giant|Humanoid|Monstrosity|Ooze|Plant|Undead)\b/i
      )?.[1]
      ?.toLowerCase() ?? "other"
  );
}

function folderOf(notePath: string): string {
  return notePath.startsWith(BESTIARY_PREFIX)
    ? notePath.slice(BESTIARY_PREFIX.length).split("/").slice(0, -1).join("/")
    : notePath.split("/").slice(0, -1).join("/");
}

function extractSource(rawText: string): string {
  const m = rawText.match(/^source:\s*(.+)$/m);
  return m ? m[1].trim().replace(/^['"]|['"]$/g, "") : "";
}

function matchesSourceFilter(kind: MonsterSourceKind, filters: BalanceSourceFilter[]): boolean {
  if (filters.length === 0) return true;
  return filters.some((f) => {
    if (f === "official") return kind === "official-tov";
    if (f === "adapted") return kind !== "official-tov";
    if (f === "wotc") return kind === "wotc-2024" || kind === "wotc-5e";
    if (f === "kp5e") return kind === "kobold-5e";
    if (f === "third-party") return kind === "third-party-5e";
    if (f === "homebrew") return kind === "homebrew";
    return false;
  });
}

function matchesNicheFilter(flags: NicheFlag[], filter: BalanceNicheFilter | undefined): boolean {
  if (!filter) return true;
  if (flags.length === 0) return false;
  if (filter === "any") return true;
  if (filter === "duplicate") {
    return flags.some(
      (f) => f.kind === "duplicate-official" || f.kind === "duplicate-adapted" || f.kind === "duplicate-folder"
    );
  }
  if (filter === "crowded") return flags.some((f) => f.kind === "crowded-niche");
  if (filter === "gimmick") {
    return flags.some((f) => f.kind === "boss-part" || f.kind === "campaign-npc" || f.kind === "novelty");
  }
  if (filter === "summon") return flags.some((f) => f.kind === "scaling-summon");
  return false;
}

/**
 * Replaces or inserts `balance:` inside a note's first `rpg stat.monster` fence
 * (placed right after `subrole:`, `role:`, or `cr:`).
 */
export function withBalanceYaml(noteText: string, balanceValue: string | Record<string, unknown>): string | null {
  const lines = noteText.split("\n");
  const open = lines.findIndex((l) => /^`{3,}\s*rpg\s+stat\.monster\b/.test(l));
  if (open < 0) return null;
  const fence = /^(`{3,})/.exec(lines[open])![1];
  let close = open + 1;
  while (close < lines.length && !new RegExp(`^${fence}\\s*$`).test(lines[close])) close++;
  if (close >= lines.length) return null;

  const rawBody = lines.slice(open + 1, close);
  const cleaned: string[] = [];
  let skippingBalanceBlock = false;
  for (const line of rawBody) {
    if (/^balance\s*:/.test(line)) {
      skippingBalanceBlock = true;
      continue;
    }
    if (skippingBalanceBlock) {
      if (/^\s+\S/.test(line) && line.trim() !== "---") continue;
      skippingBalanceBlock = false;
    }
    cleaned.push(line);
  }

  let insertAt = -1;
  cleaned.forEach((l, i) => {
    if (/^(subrole|role|cr)\s*:/.test(l)) insertAt = i;
  });
  if (insertAt < 0) {
    cleaned.forEach((l, i) => {
      if (insertAt < 0 && /^(name|type)\s*:/.test(l)) insertAt = i;
    });
  }

  const serialized =
    typeof balanceValue === "string"
      ? [`balance: ${JSON.stringify(balanceValue)}`]
      : stringifyYaml({ balance: balanceValue }, { lineWidth: 0 }).trimEnd().split("\n");

  cleaned.splice(insertAt + 1, 0, ...serialized);
  return [...lines.slice(0, open + 1), ...cleaned, ...lines.slice(close)].join("\n");
}

function parseBalanceSet(raw: string): { note: string; status: BalanceStatus; comment?: string } {
  const eq = raw.lastIndexOf("=");
  const note = eq >= 0 ? raw.slice(0, eq).trim() : "";
  const rhs = eq >= 0 ? raw.slice(eq + 1).trim() : "";
  const colon = rhs.indexOf(":");
  const statusWord = (colon >= 0 ? rhs.slice(0, colon) : rhs).trim().toLowerCase().replace(/\s+/g, "-");
  const comment = colon >= 0 ? rhs.slice(colon + 1).trim() : undefined;
  const valid = (BALANCE_STATUSES as readonly string[]).includes(statusWord);
  if (!note || !valid) {
    throw new UsageError(
      `--set "${raw}": write "<note>=<status>[: <note>]"; statuses: ${BALANCE_STATUSES.join(", ")}.`
    );
  }
  return { note, status: statusWord as BalanceStatus, ...(comment ? { comment } : {}) };
}

function medianOf(nums: number[]): number {
  if (nums.length === 0) return 0;
  const s = [...nums].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return Math.round(((s.length % 2 === 1 ? s[m] : (s[m - 1] + s[m]) / 2) || 0) * 100) / 100;
}

function formatEntry(
  ctx: Ctx,
  item: LoadedForBalance,
  cohort: CohortComparison | null,
  niches: NicheFlag[],
  brief: boolean
) {
  const b = item.balance;
  const g = item.guidance;
  if (brief) {
    return {
      monster: noteRef(ctx, item.note),
      cr: b.cr.printed,
      effectiveCr: b.cr.effective,
      source: b.sourceKind,
      role: `${b.role.role}/${b.role.subrole}`,
      ...(b.archetype && b.archetype.id !== "standard" ? { archetype: b.archetype.id } : {}),
      status: b.status,
      hp: `${b.stats.hp.value}/~${b.stats.hp.expected}`,
      ac: b.stats.ac.value,
      dpr3: b.offense.dpr3Round,
      pacedDpr3: g.rotation.rawDpr3Round,
      dprTarget: `${b.offense.dprRange[0]}-${b.offense.dprRange[1]}`,
      baselineBand: `${g.baseline.floorDpr}-${g.baseline.ceilingDpr}`,
      rotation: g.rotation.rounds.join(" -> "),
      ...(g.impossibleToStayUnderBaseline ? { impossibleUnderBaseline: true } : {}),
      attacks: b.offense.attackCount,
      ...(b.control.canLock ? { lock: b.control.hardConditions.join(",") } : {}),
      ...(cohort
        ? { vsOfficialMedian: { hp: cohort.hpVsCohortRatio, dpr: cohort.dprVsCohortRatio, peers: cohort.peerCount } }
        : {}),
      ...(g.flaggedActions.length
        ? { flaggedActions: g.flaggedActions.map((fa) => `${fa.name} [${fa.cause}]: ${fa.adjustment}`) }
        : {}),
      ...(b.flags.length ? { flags: b.flags.map((f) => f.message) } : {}),
      ...(niches.length ? { niche: niches.map((n) => `${n.kind}: ${n.reason}`) } : {}),
      ...(item.writtenBalance?.note ? { note: item.writtenBalance.note } : {}),
    };
  }

  return {
    monster: noteRef(ctx, item.note),
    path: item.note,
    source: item.source || "(none)",
    sourceKind: b.sourceKind,
    status: b.status,
    ...(item.writtenBalance ? { writtenBalance: item.writtenBalance } : {}),
    cr: b.cr,
    role: b.role,
    ...(b.archetype ? { archetype: b.archetype } : {}),
    stats: b.stats,
    movement: b.movement,
    offense: b.offense,
    control: b.control,
    actionGuidance: g,
    ...(cohort ? { officialCohort: cohort } : {}),
    flags: b.flags,
    ...(niches.length ? { nicheFlags: niches } : {}),
    summary: item.writtenBalance?.note ?? b.summary,
  };
}

export async function simBalance(ctx: Ctx, options: SimOptions): Promise<{ doc: unknown }> {
  if (options.set.length > 0) {
    const sets = options.set.map(parseBalanceSet);
    const written: string[] = [];
    for (const s of sets) {
      const path = noteOf(ctx, s.note);
      const cur = readNote(ctx.root, path);
      const val = s.comment ? `${s.status}: ${s.comment}` : s.status;
      const next = cur === null ? null : withBalanceYaml(cur, val);
      if (next && next !== cur) {
        writeNote(ctx.root, path, next);
        written.push(noteRef(ctx, path));
      }
    }
    return { doc: { written: written.length, notes: written } };
  }

  const onlyPairs = options.args.map((rawArg) => ({ rawArg: rawArg.trim(), path: noteOf(ctx, rawArg) }));
  const onlySet = onlyPairs.length ? new Set(onlyPairs.map((p) => p.path)) : null;
  const allPaths = bestiaryPaths(ctx);
  if (onlySet) {
    for (const p of onlySet) {
      if (!allPaths.includes(p)) allPaths.push(p);
    }
  }

  const loaded: LoadedForBalance[] = [];
  const unreadableNotes: Array<{ note: string; why: string }> = [];

  for (const path of allPaths) {
    await yieldToEventLoop();
    const state = readMonsterNote(ctx, path);
    if (state.kind === "non-monster") {
      if (onlySet?.has(path)) throw new UsageError(`"${path}" is not a monster note (no stat.monster block).`);
      continue;
    }
    if (state.kind === "unresolvable") {
      if (onlySet?.has(path)) throw new Error(`"${path}" cannot be read as a monster: ${state.why}`);
      unreadableNotes.push({ note: path, why: state.why });
      continue;
    }

    const rawText = ctx.vault.readSync(state.file);
    const fileSource = extractSource(rawText);
    const variants = bestiaryVariantSpecs(state, ctx);

    for (const v of variants) {
      let m;
      try {
        m = await loadMonster(ctx, v.spec);
      } catch (e) {
        if (onlySet?.has(path)) throw e;
        unreadableNotes.push({ note: v.spec, why: (e as Error).message });
        continue;
      }

      const source = v.data.source ?? fileSource;
      const writtenBalance = parseWrittenBalance(
        v.data.balance !== undefined ? v.data.balance : v.isDefaultMain ? state.yaml.balance : undefined
      );

      const computed: MonsterBalance = evaluateMonsterBalance({
        name: m.name,
        type: m.monsterType,
        cr: v.data.cr,
        role: v.data.role,
        subrole: v.data.subrole,
        source,
        stats: v.data.stats,
        abilities: v.data.abilities,
        features: m.features,
        modelledActions: m.actor.actions,
        legendaryActions: m.actor.legendary?.actions,
        legendaryPoints: m.actor.legendary?.points,
      });

      const effectiveBalance: MonsterBalance =
        writtenBalance?.status === "reviewed" ? { ...computed, status: "reviewed" } : computed;

      const guidance = evaluateActionGuidance({
        name: m.name,
        type: m.monsterType,
        cr: v.data.cr,
        role: v.data.role,
        subrole: v.data.subrole,
        source,
        stats: v.data.stats,
        abilities: v.data.abilities,
        features: m.features,
        modelledActions: m.actor.actions,
        legendaryActions: m.actor.legendary?.actions,
        legendaryPoints: m.actor.legendary?.points,
        balance: computed,
        resolvedSpells: m.resolvedSpells,
      });

      const where = linkNames(v.data.habitat ?? categoryHabitat(ctx, v.data.category, state.file.path));

      loaded.push({
        note: v.isDefaultMain ? state.file.path : m.note,
        filePath: state.file.path,
        isDefaultMain: v.isDefaultMain,
        basename: v.isDefaultMain ? state.file.basename : m.name,
        name: m.name,
        folder: folderOf(state.file.path),
        creatureType: mainCreatureType(m.monsterType),
        habitat: where,
        source,
        balance: effectiveBalance,
        computedStatus: computed.status,
        ...(writtenBalance ? { writtenBalance } : {}),
        guidance,
      });
    }
  }

  const officialPool = loaded.filter(
    (x) => x.balance.sourceKind === "official-tov" && (x.folder.startsWith("families/") || x.folder === "npcs")
  );
  const nicheMap = analyzeBestiaryNiches(loaded);

  const wantedRoles = new Set<string>(options.roles);
  const wantedStatuses = new Set<string>(options.balanceStatuses);
  const habitatKey = options.habitat !== undefined ? wordKey(options.habitat) : undefined;
  const typeFilter = options.type?.toLowerCase();
  const crFilter = options.cr !== undefined ? parseMonsterCr(options.cr) : undefined;

  const matchesOnlyArg = (m: LoadedForBalance): boolean => {
    if (!onlySet) return true;
    if (!onlySet.has(m.filePath)) return false;
    const forFile = onlyPairs.filter((p) => p.path === m.filePath);
    // Whole-file match when arg names the file path, basename, or default creature without `@`
    for (const { rawArg } of forFile) {
      const lower = rawArg.toLowerCase();
      if (!rawArg.includes("@")) {
        const stem = m.filePath.replace(/\.md$/i, "").split("/").pop()?.toLowerCase();
        if (lower === m.filePath.toLowerCase() || lower === `${stem}.md` || lower === stem) {
          return true;
        }
      }
      if (
        lower === m.name.toLowerCase() ||
        lower === m.note.toLowerCase() ||
        lower === noteRef(ctx, m.note).toLowerCase()
      ) {
        return true;
      }
    }
    return false;
  };

  const kept = loaded
    .filter(matchesOnlyArg)
    .filter((m) => matchesSourceFilter(m.balance.sourceKind, options.sources))
    .filter((m) => wantedStatuses.size === 0 || wantedStatuses.has(m.balance.status))
    .filter((m) => matchesNicheFilter(nicheMap.get(m.note) ?? [], options.niche))
    .filter(
      (m) => wantedRoles.size === 0 || wantedRoles.has(m.balance.role.role) || wantedRoles.has(m.balance.role.subrole)
    )
    .filter(
      (m) => !typeFilter || m.creatureType.includes(typeFilter) || m.balance.role.tags.some((t) => t === typeFilter)
    )
    .filter((m) => crFilter === undefined || m.balance.cr.numeric === crFilter)
    .filter((m) => !habitatKey || m.habitat.some((h) => wordKey(h) === habitatKey))
    .sort((a, b) => {
      const pa = STATUS_PRIORITY[a.balance.status];
      const pb = STATUS_PRIORITY[b.balance.status];
      if (pa !== pb) return pa - pb;
      const na = (nicheMap.get(b.note)?.length ?? 0) - (nicheMap.get(a.note)?.length ?? 0);
      if (a.balance.status === "balanced" && na !== 0) return na;
      const stepDiff = Math.abs(b.balance.cr.stepDelta) - Math.abs(a.balance.cr.stepDelta);
      if (stepDiff !== 0) return stepDiff;
      return (a.balance.cr.numeric ?? -1) - (b.balance.cr.numeric ?? -1) || a.basename.localeCompare(b.basename);
    });

  let writtenCount: number | undefined;
  if (options.write) {
    writtenCount = 0;
    for (const m of kept) {
      if (!m.isDefaultMain) continue;
      if (m.writtenBalance?.status === "reviewed" && !options.force) continue;
      const cur = readNote(ctx.root, m.filePath);
      if (cur === null) continue;
      const payload: Record<string, unknown> = {
        status: m.computedStatus,
        effective_cr: m.balance.cr.effective,
        expected_hp: m.balance.stats.hp.expected,
        dpr: m.balance.offense.dpr3Round,
        attacks: m.balance.offense.attackCount,
        lock: m.balance.control.canLock,
        ...(m.balance.flags.length ? { notes: m.balance.flags.map((f) => f.message) } : {}),
      };
      const next = withBalanceYaml(cur, payload);
      if (next && next !== cur) {
        writeNote(ctx.root, m.filePath, next);
        writtenCount++;
      }
    }
  }

  const countBy = (fn: (m: LoadedForBalance) => string) =>
    kept.reduce<Record<string, number>>((acc, m) => ({ ...acc, [fn(m)]: (acc[fn(m)] ?? 0) + 1 }), {});

  const sourceStats: Record<
    string,
    { count: number; medianHpRatio: number; medianDprRatio: number; multiattackShare: number }
  > = {};
  for (const kind of ["official-tov", "wotc-2024", "wotc-5e", "kobold-5e", "third-party-5e", "homebrew"] as const) {
    const group = kept.filter(
      (m) => m.balance.sourceKind === kind && m.balance.cr.numeric !== null && m.balance.cr.numeric >= 0.5
    );
    if (group.length === 0) continue;
    sourceStats[kind] = {
      count: group.length,
      medianHpRatio: medianOf(group.map((g) => g.balance.stats.hp.ratio)),
      medianDprRatio: medianOf(group.map((g) => g.balance.offense.dprRatio)),
      multiattackShare:
        Math.round((group.filter((g) => g.balance.offense.attacksTwiceOrMore).length / group.length) * 100) / 100,
    };
  }

  const nicheCounts: Record<string, number> = {};
  for (const m of kept) {
    for (const nf of nicheMap.get(m.note) ?? []) {
      nicheCounts[nf.kind] = (nicheCounts[nf.kind] ?? 0) + 1;
    }
  }

  const limit = options.limitSet ? options.limit : kept.length;
  const shown = kept.slice(0, limit);

  return {
    doc: {
      monsters: kept.length,
      byStatus: countBy((m) => m.balance.status),
      byArchetype: countBy((m) => m.balance.archetype?.id ?? "non-cr"),
      bySourceCrHalfPlus: sourceStats,
      ...(Object.keys(nicheCounts).length ? { byNiche: nicheCounts } : {}),
      ...(unreadableNotes.length ? { unreadable: unreadableNotes.length } : {}),
      ...(!onlySet && unreadableNotes.length && !options.brief ? { unreadableNotes } : {}),
      ...(writtenCount !== undefined ? { written: writtenCount } : {}),
      list: shown.map((m) =>
        formatEntry(ctx, m, compareToOfficialCohort(m, officialPool), nicheMap.get(m.note) ?? [], options.brief)
      ),
      ...(limit < kept.length ? { more: kept.length - limit } : {}),
    },
  };
}
