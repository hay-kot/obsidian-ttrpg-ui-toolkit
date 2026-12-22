/**
 * Human- and LLM-readable Markdown renderers for `rpg statblock`, `rpg spell`,
 * `rpg sim`, and `rpg catalog` commands (default output when `--json` is omitted).
 */

import { briefJson } from "./brief";
import type { SimOptions } from "./flags";

type Rec = Record<string, any>;

const pct = (n: unknown): string =>
  typeof n === "number" && Number.isFinite(n) ? `${Math.round(n * 1000) / 10}%` : String(n ?? "—");

const num = (n: unknown): string =>
  typeof n === "number" && Number.isFinite(n) ? String(Math.round(n * 100) / 100) : String(n ?? "—");

const kvCounts = (map: Record<string, number> | undefined): string =>
  map && Object.keys(map).length
    ? Object.entries(map)
        .map(([k, v]) => `${k}: ${v}`)
        .join(" · ")
    : "none";

const groupText = (monsters: unknown): string => {
  if (!Array.isArray(monsters)) return "";
  return monsters
    .map((m) => {
      if (typeof m === "string") return m;
      if (m && typeof m === "object") {
        const r = m as Rec;
        const name = r.name ?? r.note ?? "?";
        const count = typeof r.count === "number" ? r.count : 1;
        return count === 1 ? String(name) : `${name}:${count}`;
      }
      return String(m);
    })
    .join(", ");
};

export function renderStatblockMarkdown(subcommand: string, raw: unknown, options: SimOptions): string {
  const d = (raw ?? {}) as Rec;
  switch (subcommand) {
    case "scale": {
      const ch = (d.changes ?? {}) as Rec;
      const bal = (d.balance ?? d.after ?? {}) as Rec;
      const arch = typeof bal.archetype === "string" ? bal.archetype : (bal.archetype?.id ?? "standard");
      const hpVal = typeof bal.hp === "object" && bal.hp ? `${bal.hp.value} (expected ~${bal.hp.expected})` : bal.hp;
      const acVal = bal.ac;
      const dprVal = bal.dpr3Round ?? bal.offense?.dpr3Round;
      const lines = [
        `# Scale: ${d.base} (CR ${ch.fromCr} → CR ${ch.toCr})`,
        `Status: **${bal.status ?? "balanced"}** · Archetype: ${arch} · AC ${acVal} · HP ${hpVal} · 3-rd DPR ${num(dprVal)}`,
      ];
      if (d.note) lines.push(`Target note: \`${d.note}\` (${d.written ? "written" : "dry run"})`);
      const notes: string[] = Array.isArray(ch.notes) ? ch.notes : [];
      if (notes.length) {
        lines.push("", "## Notes", ...notes.map((n) => `- ${n}`));
      }
      const yaml = d.statblock;
      if (typeof yaml === "string" && yaml.trim() && !options.brief) {
        lines.push("", "## Scaled Statblock", "```rpg stat.monster", yaml.trimEnd(), "```");
      }
      return lines.join("\n");
    }

    case "balance": {
      if (Array.isArray(d.notes) && typeof d.written === "number" && d.monsters === undefined) {
        return d.notes.length
          ? `Wrote ${d.written} balance stamp${d.written === 1 ? "" : "s"}: ${d.notes.join(", ")}.`
          : "No balance stamps changed.";
      }
      const lines = [
        `# Statblock Balance (${d.monsters ?? 0} creature${d.monsters === 1 ? "" : "s"})`,
        `By status: ${kvCounts(d.byStatus)}`,
      ];
      if (d.byNiche && Object.keys(d.byNiche).length) lines.push(`Niche flags: ${kvCounts(d.byNiche)}`);
      if (typeof d.written === "number") lines.push(`Written to statblocks: ${d.written}`);
      const list: Rec[] = Array.isArray(d.list) ? d.list : [];
      if (list.length) {
        lines.push("");
        for (const m of list) {
          const cr = typeof m.cr === "object" && m.cr ? m.cr.printed : m.cr;
          const eff = typeof m.cr === "object" && m.cr ? m.cr.effective : m.effectiveCr;
          const role = typeof m.role === "object" && m.role ? `${m.role.role}/${m.role.subrole}` : m.role;
          const arch = typeof m.archetype === "object" && m.archetype ? m.archetype.id : m.archetype;
          const archPart = arch && arch !== "standard" ? `, ${arch}` : "";
          const hp =
            typeof m.stats === "object" && m.stats?.hp ? `${m.stats.hp.value}/~${m.stats.hp.expected}` : (m.hp ?? "—");
          const ac = typeof m.stats === "object" && m.stats?.ac ? m.stats.ac.value : (m.ac ?? "—");
          const dpr = typeof m.offense === "object" && m.offense ? m.offense.dpr3Round : m.dpr3;
          const crPart = eff && String(eff) !== String(cr) ? `CR ${cr} → eff ${eff}` : `CR ${cr}`;
          const imp =
            m.impossibleUnderBaseline || m.actionGuidance?.impossibleToStayUnderBaseline
              ? " [impossibleUnderBaseline]"
              : "";
          const rot = m.rotation ?? m.actionGuidance?.rotation?.rounds?.join(" -> ");
          lines.push(
            `- **${m.monster}** (${crPart}, **${m.status}**, ${role}${archPart})${imp} — HP ${hp}, AC ${ac}, DPR ${num(dpr)}${rot && options.brief ? ` · rot: ${rot}` : ""}${m.summary && !options.brief ? ` — ${m.summary}` : ""}`
          );
          const flags: string[] = Array.isArray(m.flags)
            ? m.flags.map((f: any) => (typeof f === "string" ? f : f.message))
            : [];
          for (const f of flags) lines.push(`  - flag: ${f}`);
          const flagged: any[] = m.flaggedActions ?? m.actionGuidance?.flaggedActions ?? [];
          for (const fa of flagged) {
            lines.push(
              `  - flaggedAction: ${typeof fa === "string" ? fa : `${fa.name} [${fa.cause}]: ${fa.adjustment}`}`
            );
          }
          const niches: any[] = m.niche ?? m.nicheFlags ?? [];
          for (const nf of niches) {
            lines.push(`  - niche: ${typeof nf === "string" ? nf : `${nf.kind}: ${nf.reason}`}`);
          }
        }
      }
      if (typeof d.more === "number" && d.more > 0) lines.push("", `…and ${d.more} more (increase --limit).`);
      return lines.join("\n");
    }

    case "roles": {
      if (Array.isArray(d.notes) && typeof d.written === "number" && d.monsters === undefined) {
        return d.notes.length
          ? `Wrote ${d.written} role${d.written === 1 ? "" : "s"}: ${d.notes.join(", ")}.`
          : "No roles changed.";
      }
      const lines = [
        `# Monster Roles (${d.monsters ?? 0} creature${d.monsters === 1 ? "" : "s"})`,
        `By role: ${kvCounts(d.byRole)}`,
        `By confidence: ${kvCounts(d.byConfidence)}`,
      ];
      if (typeof d.written === "number") lines.push(`Written to statblocks: ${d.written}`);
      const list: Rec[] = Array.isArray(d.list) ? d.list : [];
      if (list.length) {
        lines.push("");
        for (const m of list) {
          const origin =
            m.written === true || m.from === "written"
              ? `written${m.guessed ? `, guess was ${m.guessed}` : ""}`
              : `guess: ${m.confidence ?? "?"}${m.alt ? `, alt ${m.alt}` : ""}${m.rule ? `, rule: ${m.rule}` : ""}`;
          const reasons = m.why ?? m.signals;
          const why = Array.isArray(reasons) && reasons.length ? ` — ${reasons.join("; ")}` : "";
          const vitals = m.type ? ` · ${m.type}${m.ac ? `, AC ${m.ac}` : ""}${m.hp ? `, HP ${m.hp}` : ""}` : "";
          lines.push(
            `- **${m.monster ?? m.name}** (CR ${m.cr}${vitals}) — **${m.role}/${m.subrole}** [${origin}]${why}`
          );
          if (Array.isArray(m.features)) {
            for (const f of m.features) lines.push(`  - ${typeof f === "string" ? f : `${f.name}: ${f.text}`}`);
          }
        }
      }
      if (typeof d.more === "number" && d.more > 0) lines.push("", `…and ${d.more} more (increase --limit).`);
      return lines.join("\n");
    }

    case "equivalents": {
      const lines = [`# Equivalents: ${d.monster} (CR ${d.cr}, ${d.role}/${d.subrole})`];
      const eqs: Rec[] = Array.isArray(d.equivalents) ? d.equivalents : [];
      if (!eqs.length) {
        lines.push("No equivalents matched.");
      } else {
        lines.push("");
        for (const e of eqs) {
          const hab = Array.isArray(e.habitat) && e.habitat.length ? ` · ${e.habitat.join(", ")}` : "";
          lines.push(`- **${e.monster}** (CR ${e.cr}, ${e.subrole}) — ${e.type}${hab}`);
        }
      }
      return lines.join("\n");
    }

    case "homebrew": {
      const lines = [
        `# Homebrew: ${d.note} (from ${d.base})`,
        `CR ${d.cr?.from} → ${d.cr?.to} · HP ${d.hp?.from} → ${d.hp?.to} · AC ${d.ac?.from} → ${d.ac?.to} (${d.written ? "written" : "dry run"})`,
      ];
      const byHand: string[] = d.creatureTemplate?.byHand ?? [];
      if (byHand.length) lines.push("", "## Needs Hand Edit", ...byHand.map((b) => `- ${b}`));
      if (Array.isArray(d.notes) && d.notes.length) lines.push("", "## Notes", ...d.notes.map((n: string) => `- ${n}`));
      if (typeof d.statblock === "string" && d.statblock.trim() && !options.brief) {
        lines.push("", "## Statblock", "```rpg stat.monster", d.statblock.trimEnd(), "```");
      }
      return lines.join("\n");
    }

    case "templates": {
      const list: Rec[] = Array.isArray(d.templates) ? d.templates : [];
      const lines = [`# Creature Templates${d.creature ? ` for ${d.creature}` : ""} (${list.length})`];
      if (list.length) {
        lines.push("");
        for (const t of list) {
          const fit = t.fits === true ? " [fits]" : t.fits === false ? ` [unmet: ${(t.unmet ?? []).join(", ")}]` : "";
          const changes = Array.isArray(t.changes) && t.changes.length ? ` · changes: ${t.changes.join("; ")}` : "";
          const choose = Array.isArray(t.choose) && t.choose.length ? ` · --choose: ${t.choose.join(", ")}` : "";
          const feats = Array.isArray(t.features) && t.features.length ? ` · features: ${t.features.join(", ")}` : "";
          const traits = Array.isArray(t.traits) && t.traits.length ? ` · --trait: ${t.traits.join(", ")}` : "";
          lines.push(`- **${t.template}**${fit} — applies to: ${t.appliesTo}${changes}${choose}${feats}${traits}`);
        }
      }
      if (Array.isArray(d.notes) && d.notes.length) lines.push("", ...d.notes.map((n: string) => `- ${n}`));
      return lines.join("\n");
    }

    case "lineages": {
      const list: Rec[] = Array.isArray(d.lineages) ? d.lineages : [];
      const lines = [`# NPC Lineages (${list.length})`];
      if (list.length) {
        lines.push("");
        for (const l of list) {
          const feats = Array.isArray(l.features) && l.features.length ? l.features.join(", ") : "stat adjustments";
          lines.push(`- **${l.lineage}** (${l.from}) → \`${l.note}\` — ${feats}`);
        }
      }
      if (Array.isArray(d.notes) && d.notes.length) lines.push("", ...d.notes.map((n: string) => `- ${n}`));
      return lines.join("\n");
    }

    default:
      return briefJson(raw);
  }
}

export function renderSpellMarkdown(subcommand: string, raw: unknown): string {
  const d = (raw ?? {}) as Rec;
  if (subcommand === "rolls") {
    const lines = [
      `# Spell Rolls (${d.spells ?? 0} scanned)`,
      `Already had roll: ${d.hasRoll ?? 0} · Derived: ${d.derived ?? 0}${d.written !== undefined ? ` · Written: ${d.written}` : ""}`,
    ];
    if (d.byForm && Object.keys(d.byForm).length) lines.push(`By form: ${kvCounts(d.byForm)}`);
    if (d.skipped && Object.keys(d.skipped).length) lines.push(`Skipped: ${kvCounts(d.skipped)}`);
    const sample: Rec[] = Array.isArray(d.sample) ? d.sample : [];
    if (sample.length) {
      lines.push("", "## Sample Derived Rolls");
      for (const s of sample) lines.push(`- **${s.spell}**: \`${JSON.stringify(s.roll)}\``);
    }
    if (Array.isArray(d.notes) && d.notes.length) lines.push("", ...d.notes.map((n: string) => `- ${n}`));
    return lines.join("\n");
  }
  if (subcommand === "adjust") {
    const adjusted: Rec[] = Array.isArray(d.adjusted) ? d.adjusted : [];
    const refused: Rec[] = Array.isArray(d.refused) ? d.refused : [];
    const lines = [
      `# Spell Adjustments (${d.dryRun ? "dry run" : "written"}: ${adjusted.length} adjusted, ${refused.length} refused)`,
    ];
    if (adjusted.length) {
      lines.push("");
      for (const a of adjusted) {
        lines.push(`- **${a.note}**`);
        for (const c of a.changes ?? []) lines.push(`  - ${c.where}: \`${c.from}\` → \`${c.to}\``);
      }
    }
    if (refused.length) {
      lines.push("", "## Refused");
      for (const r of refused) lines.push(`- **${r.note}**: ${r.error}`);
    }
    if (Array.isArray(d.notes) && d.notes.length) lines.push("", ...d.notes.map((n: string) => `- ${n}`));
    return lines.join("\n");
  }
  return briefJson(raw);
}

export function renderSimMarkdown(subcommand: string, raw: unknown, options: SimOptions): string {
  const d = (raw ?? {}) as Rec;
  switch (subcommand) {
    case "run": {
      const foes = groupText(d.monsters);
      const pcs = Array.isArray(d.party)
        ? d.party.map((p: any) => (typeof p === "string" ? p : p.name)).join(", ")
        : "";
      const diffText =
        d.difficulty && typeof d.difficulty === "object"
          ? `${d.difficulty.label} (total CR ${d.difficulty.totalCr}, benchmark ${d.difficulty.benchmark})`
          : String(d.difficulty ?? "—");
      const lines = [
        `# Encounter Simulation: ${foes} vs ${pcs}`,
        `Difficulty: **${diffText}** · Trials: ${d.trials} (seed ${d.seed})`,
        `Win: **${pct(d.winRate)}** · TPK: **${pct(d.tpkRate)}** · Stalemate: ${pct(d.stalemateRate)} · Avg rounds: ${num(d.avgRounds)}${d.avgHpLost !== undefined ? ` · Avg HP lost: **${pct(d.avgHpLost)}**` : ""}${d.anyDeathRate !== undefined ? ` · Any death: ${pct(d.anyDeathRate)}` : ""}`,
      ];
      if (d.fit && typeof d.fit === "object") {
        lines.push(`Fit: easy=${d.fit.easy}, challenging=${d.fit.challenging}, deadly=${d.fit.deadly}`);
      }
      if (d.koRate && typeof d.koRate === "object" && Object.keys(d.koRate).length) {
        lines.push(
          `KO rate: ${Object.entries(d.koRate)
            .map(([k, v]) => `${k} ${pct(v)}`)
            .join(" · ")}`
        );
      }
      if (d.skipped && typeof d.skipped === "object" && Object.keys(d.skipped).length) {
        lines.push(
          `Skipped: ${Object.entries(d.skipped)
            .map(([k, v]) => `${k}: ${(v as string[]).join(", ")}`)
            .join("; ")}`
        );
      } else if (!options.brief && d.fidelity && typeof d.fidelity === "object") {
        const skipped: string[] = [];
        for (const [owner, recs] of Object.entries(d.fidelity as Record<string, Rec[]>)) {
          const items = (recs ?? [])
            .filter((r) => r.status === "skipped" && r.reason !== "utility-spell")
            .map((r) => `${r.name}${r.reason ? ` (${r.reason})` : ""}`);
          if (items.length) skipped.push(`${owner.split("/").pop()?.replace(/\.md$/, "")}: ${items.join(", ")}`);
        }
        if (skipped.length) lines.push(`Skipped: ${skipped.join("; ")}`);
      }
      return lines.join("\n");
    }

    case "plan": {
      const prof = (d.profile ?? {}) as Rec;
      const lines = [
        `# Encounter Plan (${d.difficulty}, tier ${prof.tier ?? "?"}, benchmark CR ${prof.benchmark ?? "?"})`,
        `Party: ${(d.party ?? []).join(", ")}${d.catalog ? ` · Catalog: \`${d.catalog}\`` : ""}`,
      ];
      const opts: Rec[] = Array.isArray(d.options) ? d.options : [];
      if (!opts.length) {
        lines.push("", "No fitting options found.");
      } else {
        lines.push("");
        opts.forEach((o, i) => {
          const groups = groupText(o.monsters);
          lines.push(
            `${i + 1}. **${o.name ?? groups}** [${o.from}${o.id ? `: \`${o.id}\`` : ""}] — \`${groups}\` · HP lost ${pct(o.avgHpLost)}, TPK ${pct(o.tpkRate)}, win ${pct(o.winRate)}`
          );
          if (o.scene) lines.push(`   Scene: ${o.scene}`);
        });
      }
      if (Array.isArray(d.notes) && d.notes.length) lines.push("", "## Notes", ...d.notes.map((n: string) => `- ${n}`));
      return lines.join("\n");
    }

    case "suggest": {
      const tgt = (d.target ?? {}) as Rec;
      const lines = [`# Suggested Encounters (${tgt.difficulty}, target CR ${tgt.targetTotal}, ranked by ${tgt.rank})`];
      if (d.note) lines.push(String(d.note));
      const cands: Rec[] = Array.isArray(d.candidates) ? d.candidates : [];
      if (!cands.length) {
        lines.push("", "No candidates matched.");
      } else {
        lines.push("");
        cands.forEach((c, i) => {
          const groups = Array.isArray(c.monsters)
            ? groupText(c.monsters)
            : groupText([...(c.base ?? []), ...(c.composition ? [c.composition] : [])]);
          lines.push(
            `${i + 1}. \`${groups}\` (CR ${c.totalCr}, **${c.fit}**) — HP lost ${pct(c.avgHpLost)}, TPK ${pct(c.tpkRate)}, win ${pct(c.winRate)}, ~${num(c.avgRounds)} rds`
          );
        });
      }
      if (d.added) lines.push("", `Added draft \`${d.added.id}\` (${d.added.name}) to catalog.`);
      return lines.join("\n");
    }

    case "build": {
      const lines = [`# Built Encounters (${d.difficulty})`];
      const opts: Rec[] = Array.isArray(d.options) ? d.options : Array.isArray(d.encounters) ? d.encounters : [];
      if (!opts.length) {
        lines.push("", "No built encounters matched.");
      } else {
        lines.push("");
        opts.forEach((o, i) => {
          const groups = groupText(o.monsters);
          lines.push(
            `${i + 1}. **${o.model ?? o.label ?? "Encounter"}** — \`${groups}\`${o.totalCr ? ` (CR ${o.totalCr})` : ""} · HP lost ${pct(o.avgHpLost)}, TPK ${pct(o.tpkRate)}, win ${pct(o.winRate)}`
          );
        });
      }
      if (d.added) lines.push("", `Added draft \`${d.added}\` to catalog.`);
      if (Array.isArray(d.notes) && d.notes.length) lines.push("", "## Notes", ...d.notes.map((n: string) => `- ${n}`));
      return lines.join("\n");
    }

    case "calibrate": {
      const fights: Rec[] = Array.isArray(d.fights) ? d.fights : [];
      const lines = [`# Simulator Calibration (${fights.length} fight${fights.length === 1 ? "" : "s"})`];
      if (fights.length) {
        lines.push("");
        for (const f of fights) {
          lines.push(
            `- **${f.fight}** (${f.map ?? f.note}) — actual HP lost ${pct(f.actual?.hpLost)} in ${f.actual?.rounds} rds (${f.fit?.actual}) vs predicted ${pct(f.predicted?.avgHpLost)} in ~${num(f.predicted?.avgRounds)} rds (${f.fit?.predicted}) · percentile ${pct(f.percentile)}`
          );
        }
      }
      const skipped: Rec[] = Array.isArray(d.skipped) ? d.skipped : [];
      if (skipped.length && !options.brief) {
        lines.push("", `Skipped ${skipped.length} fight${skipped.length === 1 ? "" : "s"}.`);
      }
      if (Array.isArray(d.notes) && d.notes.length) lines.push("", "## Notes", ...d.notes.map((n: string) => `- ${n}`));
      return lines.join("\n");
    }

    default:
      return briefJson(raw);
  }
}

export function renderCatalogMarkdown(action: string | undefined, raw: unknown): string {
  const d = (raw ?? {}) as Rec;
  switch (action) {
    case "init":
      return `Created catalog \`${d.catalog}\` for **${d.party}** (${(d.pcs ?? []).length} PCs, difficulty: ${d.difficulty}, session: ${d.session}).`;

    case "add":
      return `Added **${d.added?.name}** (\`${d.added?.id}\`: ${groupText(d.added?.monsters)}) to \`${d.catalog}\`.`;

    case "confirm":
      return `Confirmed ${(d.confirmed ?? []).length} entr${(d.confirmed ?? []).length === 1 ? "y" : "ies"} in \`${d.catalog}\`${(d.confirmed ?? []).length ? `: ${d.confirmed.join(", ")}` : ""}.`;

    case "remove":
      return `Removed ${(d.removed ?? []).join(", ")} from \`${d.catalog}\` (${d.remaining} remaining).`;

    case "tag":
      return `Updated tags on ${(d.changed ?? []).length} entr${(d.changed ?? []).length === 1 ? "y" : "ies"} in \`${d.catalog}\`.`;

    case "use":
      return `Recorded use of ${(d.used ?? []).map((u: Rec) => `\`${u.id}\``).join(", ")} (offered again from session ${d.offeredAgainFrom}).`;

    case "session":
      return `Catalog \`${d.catalog}\` session: **${d.session}** (was ${d.was}, from ${d.from}).`;

    case "prepare":
      return [
        `Prepared ${(d.prepared ?? []).length} encounter${(d.prepared ?? []).length === 1 ? "" : "s"} in \`${d.session}\`:`,
        ...(d.prepared ?? []).map((p: Rec) => `- \`${p.id}\`: \`${p.line}\``),
      ].join("\n");

    case "check": {
      const p = (d.partition ?? {}) as Rec;
      const lines = [
        `# Catalog Check: \`${d.catalog}\` (session ${d.session}, ${d.difficulty})`,
        `Checked: ${d.checked} · Unchanged: ${d.unchanged} · Fit: ${p.fit ?? 0}, too-easy: ${p.tooEasy ?? 0}, too-hard: ${p.tooHard ?? 0}`,
      ];
      if (Array.isArray(d.errors) && d.errors.length) {
        lines.push(
          "",
          "## Errors",
          ...d.errors.map((e: Rec) => `- \`${e.id}\`: ${e.error ?? e.message ?? JSON.stringify(e)}`)
        );
      }
      return lines.join("\n");
    }

    case "list":
    case "suggest": {
      const entries: Rec[] = Array.isArray(d.entries) ? d.entries : [];
      const lines = [
        `# Catalog ${action === "list" ? "Entries" : "Suggestions"}${d.party ? `: ${d.party}` : ""} (${entries.length}/${d.matched ?? entries.length} matched, ${d.difficulty})`,
      ];
      if (d.hint) lines.push(String(d.hint));
      if (entries.length) {
        lines.push("");
        for (const e of entries) {
          const fitState = typeof e.fit === "string" ? e.fit : (e.fit?.state ?? "unchecked");
          const hp = typeof e.fit === "object" && e.fit ? e.fit.avgHpLost : e.avgHpLost;
          const tpk = typeof e.fit === "object" && e.fit ? e.fit.tpkRate : e.tpkRate;
          const metrics = hp !== undefined ? ` — HP lost ${pct(hp)}, TPK ${pct(tpk)}` : "";
          const tags = Array.isArray(e.tags) && e.tags.length ? ` [${e.tags.join(", ")}]` : "";
          lines.push(
            `- \`${e.id}\` **${e.name}** (${e.review}, **${fitState}**)${metrics} — \`${groupText(e.monsters)}\`${tags}`
          );
          if (e.scene) lines.push(`  Scene: ${e.scene}`);
        }
      }
      return lines.join("\n");
    }

    case "draft": {
      const drafts: Rec[] = Array.isArray(d.drafts) ? d.drafts : [];
      const lines = [
        `# Catalog Drafts (${d.total ?? 0} found across ${d.notes ?? 0} note${d.notes === 1 ? "" : "s"}${d.accepted !== undefined ? `, accepted ${d.accepted}` : ", dry run"})`,
        `By confidence: ${kvCounts(d.byConfidence)}`,
      ];
      if (drafts.length) {
        lines.push("");
        for (const dr of drafts) {
          lines.push(
            `- \`${dr.id}\` **${dr.name}** [${dr.confidence}] — \`${groupText(dr.monsters)}\`${dr.scene ? ` — ${dr.scene}` : ""}`
          );
          if (Array.isArray(dr.reasons) && dr.reasons.length) {
            lines.push(`  Reasons: ${dr.reasons.join("; ")}`);
          }
          if (Array.isArray(dr.unresolved) && dr.unresolved.length) {
            lines.push(`  Unresolved: ${dr.unresolved.join(", ")}`);
          }
        }
      }
      return lines.join("\n");
    }

    case "adjust": {
      const adj: Rec[] = Array.isArray(d.adjusted) ? d.adjusted : [];
      const lines = [`# Catalog Adjustments (${adj.length} entr${adj.length === 1 ? "y" : "ies"}, ${d.difficulty})`];
      if (d.note) lines.push(String(d.note));
      for (const a of adj) {
        lines.push(
          "",
          `## \`${a.id}\` (was ${a.fit}, HP lost ${pct(a.avgHpLost)})${a.added ? ` → added \`${a.added}\`` : ""}`
        );
        const opts: Rec[] = Array.isArray(a.options) ? a.options : [];
        if (!opts.length && a.closest) {
          lines.push(`- Closest (${a.closest.fit}): ${a.closest.change} → \`${groupText(a.closest.monsters)}\``);
        }
        for (const o of opts) {
          lines.push(
            `- [${o.pick}] ${o.change}: \`${groupText(o.monsters)}\` — HP lost ${pct(o.avgHpLost)}, TPK ${pct(o.tpkRate)}, win ${pct(o.winRate)}`
          );
        }
        if (Array.isArray(a.tactics) && a.tactics.length) {
          lines.push(`- Tactics: ${a.tactics.join(" · ")}`);
        }
      }
      if (d.hint) lines.push("", String(d.hint));
      return lines.join("\n");
    }

    default:
      return briefJson(raw);
  }
}
