/**
 * `rpg gm reactions <session>` — each PC's reactions and what sets them off,
 * read from their sheets: the basic Opportunity Attack, every feature whose
 * text spends a reaction (Vanguard, Last Stand, Parry…), and every prepared
 * spell or cantrip cast as a reaction (its `casting:` says when: "1 reaction,
 * which you take when you drop to 0 hit points"). The GM goes down this list
 * after each foe's move, attack or damage, and stops to ask the player when
 * one can trigger: a reaction the player "holds" is one to be asked about,
 * not one declined.
 */

import { parse as parseYaml } from "yaml";
import type { Ctx } from "../app";
import { characterSheet } from "../commands/character";
import { logState } from "../commands/log";
import { companionsForCharacter } from "../companions";
import { fencesOf } from "../fences";

export interface PcReaction {
  /** Opportunity Attack, Vanguard (Talent), Last Strike ᴷ… */
  name: string;
  kind: "basic" | "feature" | "spell";
  /** The words that say when it can be used. */
  trigger: string;
  /** A spell's circle: a slot it spends (0 for a cantrip). */
  circle?: number;
}

export interface PartyReactions {
  session: string;
  pcs: Array<{ name: string; note: string; reactions: PcReaction[] }>;
}

const OPPORTUNITY = "a hostile creature you can see leaves your reach (one melee attack against it)";

/** The sentences (or bullet points) of a feature's text that spend a reaction. */
export function reactionSentences(text: string): string[] {
  return text
    .replace(/\s+/g, " ")
    .split(/(?<=[.!?])\s+(?=[A-Z])|\s+-\s+|\s*•\s*/)
    .map((s) => s.trim())
    .filter((s) => /\b(your|as a|use a|a|1) reaction\b|\bopportunity attacks?\b/i.test(s))
    .filter((s) => !/\bcan(?:'|’|no)t take (?:any |a )?reactions?\b/i.test(s))
    .map((s) => (s.length > 320 ? `${s.slice(0, 319)}…` : s));
}

/** A spell's `casting:` when it is a reaction: the trigger after "which you take when…", else the whole line. */
export function reactionCasting(casting: unknown): string | undefined {
  const c = String(casting ?? "").trim();
  if (!/\breaction\b/i.test(c)) return undefined;
  const m = c.match(/which you take\s+(.*)$/i);
  return (m ? m[1] : c).trim();
}

const circleOf = (circle: unknown): number | undefined => {
  const n = String(circle ?? "").match(/\d+/);
  return n ? Number(n[0]) : /cantrip/i.test(String(circle ?? "")) ? 0 : undefined;
};

export async function partyReactions(ctx: Ctx, ref: string): Promise<PartyReactions> {
  const file = ctx.note(ref);
  const state = await logState(ctx, ref, Number.MAX_SAFE_INTEGER);
  const pcs: PartyReactions["pcs"] = [];
  for (const pc of state.party) {
    const sheet = await characterSheet(ctx, pc.note);
    const out: PcReaction[] = [];
    for (const a of sheet.actions as Array<{ name?: string; bucket?: string; summary?: string }>) {
      if (a.bucket !== "reaction" || !a.name) continue;
      out.push({
        name: a.name,
        kind: "basic",
        trigger: /opportunity/i.test(a.name) ? OPPORTUNITY : (a.summary ?? "").trim() || "(see its note)",
      });
    }
    for (const src of sheet.features)
      for (const f of src.features) {
        const said = reactionSentences(f.text ?? "");
        if (said.length && !out.some((r) => r.name === f.name))
          out.push({ name: f.name.replace(/^__auto_\d+$/, src.source), kind: "feature", trigger: said.join(" / ") });
      }
    const spells = new Set(sheet.spells.flatMap((l) => [...l.cantrips, ...Object.values(l.prepared).flat()]));
    for (const name of spells) {
      const note = ctx.vault.resolveLink(name, pc.note);
      if (!note) continue;
      const body = fencesOf(ctx.vault.readSync(note), "spell")[0];
      if (body === undefined) continue;
      let y: { casting?: unknown; circle?: unknown } = {};
      try {
        y = (parseYaml(body.split(/\n---\n/)[0]) ?? {}) as typeof y;
      } catch {
        continue;
      }
      const trigger = reactionCasting(y.casting);
      if (trigger)
        out.push({
          name,
          kind: "spell",
          trigger,
          ...(circleOf(y.circle) !== undefined ? { circle: circleOf(y.circle) } : {}),
        });
    }
    const companions = await companionsForCharacter(ctx, pc.note);
    for (const comp of companions) {
      if (comp.evaluated.stage !== "bonded") continue;
      for (const f of comp.features) {
        if (f.type === "reaction") {
          out.push({
            name: `${comp.name}: ${f.name}`,
            kind: "feature",
            trigger: f.text.replace(/\s+/g, " ").trim(),
          });
        }
      }
    }
    pcs.push({ name: pc.name, note: pc.note, reactions: out });
  }
  return { session: file.path, pcs };
}

export function renderReactions(r: PartyReactions): string {
  const out = [
    `# The party's reactions: ${r.session}`,
    "",
    'After every foe\'s move, attack, spell or damage, go down this list. When one can trigger, stop and ask the player before you roll on; a reaction the player holds means "ask me when it can be used", never "skip it". One reaction a round each.',
    "",
  ];
  for (const pc of r.pcs) {
    out.push(`## ${pc.name}`);
    for (const x of pc.reactions)
      out.push(
        `- **${x.name}** (${x.kind === "spell" ? (x.circle ? `spell, circle ${x.circle}: spends a slot` : "cantrip") : x.kind}): ${x.trigger}`
      );
    if (!pc.reactions.length) out.push("- none found on the sheet");
    out.push("");
  }
  return out.join("\n").trimEnd();
}
