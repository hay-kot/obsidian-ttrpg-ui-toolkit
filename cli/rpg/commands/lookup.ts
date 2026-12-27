/**
 * `rpg lookup <note>` — a compendium note as the plugin reads it: its
 * frontmatter, its `rpg` blocks (statblocks, items, features, spells) as data,
 * and its prose. `rpg search <words>` finds notes by name.
 */

import { parse as parseYaml } from "yaml";
import type { StatblockActionGuidance } from "lib/domains/encounter-sim/action-guidance";
import { mapMonster } from "lib/domains/statblocks/monster-fields";
import { parseInlineMonsterModifiers } from "lib/domains/statblocks/variable-cr";
import type { Ctx } from "../app";
import { loadCompanion } from "../companions";
import { loadMonster } from "../sim/monsters";

export interface EvaluatedCompanionSummary {
  name: string;
  species: string;
  type: string;
  stage: "egg" | "taming" | "bonded";
  badge: string;
  bond: number;
  maxBond: number;
  personality?: string;
  initiative: number;
  stats: Record<string, string>;
  scores: Record<string, number>;
  abilities: Record<string, number>;
  boons: string[];
}

export interface LookupResult {
  note: string;
  frontmatter?: Record<string, unknown>;
  blocks: Array<{ meta: string; data: unknown; text?: string }>;
  /** Resolved features when the note carries a `stat.monster` or `stat.companion` block with `@[[…]]` refs. */
  resolvedFeatures?: Array<{ name: string; type?: string; text: string }>;
  /** Evaluated Bond Strength / Personality / Boon progression for `stat.companion` notes. */
  evaluatedCompanion?: EvaluatedCompanionSummary;
  /** CR + role/subrole/archetype baseline & turn-by-turn GM roleplay guidance for monster notes. */
  roleplayBaseline?: StatblockActionGuidance;
  prose: string;
}

const FENCE = /^(`{3,})\s*rpg\s+([\w.-]+)[^\n]*\n(?:([\s\S]*?)\n)??\1\s*$/gm;

export async function lookupNote(ctx: Ctx, ref: string, full = false): Promise<LookupResult> {
  const mod = parseInlineMonsterModifiers(ref);
  const cleanRef = mod.cleanText;
  const file = ctx.note(cleanRef);
  const raw = ctx.vault.readSync(file).replace(/^---\n[\s\S]*?\n---\n?/, "");
  const blocks: LookupResult["blocks"] = [];
  for (const m of raw.matchAll(FENCE)) {
    const body = m[3] ?? "";
    const sep = body.split("\n").findIndex((l) => l.trim() === "---");
    const yaml = sep >= 0 ? body.split("\n").slice(0, sep).join("\n") : body;
    const text =
      sep >= 0
        ? body
            .split("\n")
            .slice(sep + 1)
            .join("\n")
            .trim()
        : undefined;
    let data: unknown = yaml;
    try {
      data = parseYaml(yaml) ?? {};
    } catch {
      data = yaml;
    }
    blocks.push({ meta: m[2], data, ...(text ? { text } : {}) });
  }
  let prose = raw
    .replace(FENCE, "")
    .replace(/!\[\[[^\]]*\]\]/g, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

  let resolvedFeatures: LookupResult["resolvedFeatures"];
  let evaluatedCompanion: LookupResult["evaluatedCompanion"];
  let roleplayBaseline: LookupResult["roleplayBaseline"];
  const monsterBlock = blocks.find((b) => b.meta === "stat.monster");
  const companionBlock = blocks.find((b) => b.meta === "stat.companion");
  if (companionBlock) {
    try {
      const loadedComp = await loadCompanion(ctx, cleanRef);
      if (loadedComp) {
        if (loadedComp.features.length > 0) resolvedFeatures = loadedComp.features;
        const ev = loadedComp.evaluated;
        evaluatedCompanion = {
          name: loadedComp.name,
          species: loadedComp.species,
          type: ev.type,
          stage: ev.stage,
          badge: ev.headerBadge,
          bond: ev.bond,
          maxBond: ev.maxBond,
          ...(ev.personality ? { personality: ev.personality.name } : {}),
          initiative: ev.initiative,
          stats: ev.stats,
          scores: { ...ev.scores },
          abilities: { ...ev.abilities },
          boons: ev.activeBoons.map((b) => b.raw),
        };
        if (ev.lore && (!prose || /^#\s+[^\n]+$/.test(prose))) {
          prose = ev.lore;
        }
      }
    } catch {
      // Partial companion blocks fall back cleanly to raw block data.
    }
  } else if (
    monsterBlock &&
    monsterBlock.data &&
    typeof monsterBlock.data === "object" &&
    !Array.isArray(monsterBlock.data)
  ) {
    const mappedVariant = mapMonster({
      ...(monsterBlock.data as Record<string, unknown>),
      ...(!cleanRef.includes("/") ? { _targetHint: cleanRef } : {}),
      ...(mod.theme ? { _theme: mod.theme } : {}),
      ...(mod.cr ? { _cr: mod.cr } : {}),
    });
    if (mappedVariant.text && (!prose || /^#\s+[^\n]+$/.test(prose))) {
      prose = mappedVariant.text;
    }
    try {
      const loaded = await loadMonster(ctx, ref);
      if (loaded.features.length > 0) resolvedFeatures = loaded.features;
      if (loaded.guidance) roleplayBaseline = loaded.guidance;
    } catch {
      // Partial or malformed statblocks fall back cleanly to raw block data.
    }
  }
  if (!full && prose.length > 6000) prose = `${prose.slice(0, 6000)} … (more with --full)`;

  return {
    note: file.path,
    frontmatter: ctx.metadataCache.frontmatterOf(file),
    blocks,
    ...(resolvedFeatures ? { resolvedFeatures } : {}),
    ...(evaluatedCompanion ? { evaluatedCompanion } : {}),
    ...(roleplayBaseline ? { roleplayBaseline } : {}),
    prose,
  };
}

export function renderLookup(r: LookupResult): string {
  const out: string[] = [`# ${r.note.split("/").pop()?.replace(/\.md$/, "")}`, `(${r.note})`, ""];
  if (r.frontmatter && Object.keys(r.frontmatter).length)
    out.push("## Frontmatter", "```yaml", JSON.stringify(r.frontmatter, null, 1), "```", "");
  for (const b of r.blocks) {
    out.push(`## rpg ${b.meta}`, "```json", JSON.stringify(b.data, null, 1), "```");
    if (b.text) out.push(b.text);
    out.push("");
  }
  if (r.evaluatedCompanion) {
    const ec = r.evaluatedCompanion;
    out.push(
      "## Evaluated Companion",
      `- **${ec.name}** (${ec.type.replace(/\[\[|\]\]/g, "")}) — ${ec.badge} (max Bond ${ec.maxBond})${ec.personality ? ` · Personality: ${ec.personality}` : ""}`,
      `- **Stats**: AC ${ec.stats.ac ?? "?"} · HP ${ec.stats.hp ?? "?"} · Speed ${ec.stats.speed ?? "?"} · Init ${ec.initiative >= 0 ? `+${ec.initiative}` : ec.initiative} · PP ${ec.stats.pas_perception ?? "?"}`,
      ...(ec.boons.length ? [`- **Active Bond Boons**: ${ec.boons.join(", ")}`] : []),
      ""
    );
  }
  if (r.resolvedFeatures?.length) {
    out.push("## Resolved Features");
    for (const f of r.resolvedFeatures) {
      out.push(`- **${f.name}** (${f.type ?? "trait"}): ${f.text}`);
    }
    out.push("");
  }
  if (r.roleplayBaseline && r.roleplayBaseline.status !== "non-cr") {
    const g = r.roleplayBaseline;
    const b = g.baseline;
    out.push(
      "## Roleplay & CR Baseline",
      `- **Archetype & Role**: CR ${b.cr} ${b.role}/${b.subrole} (${b.archetypeLabel}) — ${b.subroleMeaning}`,
      `- **CR Baseline Window**: ${b.floorDpr}–${b.ceilingDpr} DPR (target ~${b.targetDpr} DPR, single-round cap ${b.singleRoundCap}, GMG table ${b.tableDprRange[0]}–${b.tableDprRange[1]})`,
      `- **Recommended 3-Round Rotation**: ${g.rotation.summaryLine}`
    );
    if (g.spellcasting) {
      const sc = g.spellcasting;
      if (sc.preCombatSetup.length) out.push(`- **Pre-Combat Spells**: ${sc.preCombatSetup.join("; ")}`);
      if (sc.combatRotationSpells.length) {
        out.push(
          `- **Combat Spells (<=Circle ${sc.maxAllowedCircle}${sc.dc ? `, DC ${sc.dc}` : ""})**: ` +
            sc.combatRotationSpells
              .map(
                (s) =>
                  `${s.name} [${s.frequency}, C${s.circle}, ${s.role}, ${s.rawDpr > 0 ? `${s.rawDpr} dmg` : `~${s.effectiveDpr} eff`}${s.status !== "within-baseline" ? `, ${s.status}: ${s.note}` : ""}]`
              )
              .join("; ")
        );
      }
      if (sc.nonCombatSpells.length) {
        out.push(`- **Non-Combat / Utility Spells (skip in combat)**: ${sc.nonCombatSpells.join(", ")}`);
      }
      for (const gr of sc.guardrails) out.push(`- **Spell Guardrail**: ${gr}`);
    }
    if (g.legendary) {
      out.push(`- **Legendary Pacing (${g.legendary.pointsPerRound} pts/round)**: ${g.legendary.plan}`);
    }
    if (g.flaggedActions.length) {
      out.push("- **Flagged Actions (Exceed Baseline / Cause for Adjustment)**:");
      for (const fa of g.flaggedActions) {
        out.push(`  - \`${fa.name}\` [${fa.cause}]: ${fa.reason} -> ${fa.adjustment}`);
      }
    }
    out.push("");
  }
  if (r.prose) out.push("## Text", r.prose);
  return out.join("\n");
}

export function searchNotes(ctx: Ctx, words: string): string[] {
  const parts = words.toLowerCase().split(/\s+/).filter(Boolean);
  return ctx.vault
    .getMarkdownFiles()
    .filter((f) => parts.every((p) => f.path.toLowerCase().includes(p)))
    .map((f) => f.path)
    .sort((a, b) => a.length - b.length)
    .slice(0, 50);
}
