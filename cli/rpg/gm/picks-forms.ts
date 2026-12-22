/**
 * What a druid's turn card needs beyond the sheet's action list: the Wild Shape
 * effects (one Beast Form option a known form, Draw Power, reverting), each
 * form's numbers read from its `rpg stat.monster` statblock, and the routing of
 * features whose text says "As a bonus action" to the bonus action.
 *
 * The pure parts (`formHp`, `beastFormDetail`, `drawPowerBlocked`…) are tested
 * on their own; `loadForm` and `formHpTableOf` read the vault.
 */

import { readMonsterNote } from "../sim/monsters";
import type { Ctx } from "../app";
import type { CharacterSheet } from "../commands/character";
import { fencesOf } from "../fences";
import { resolveStatFeatures } from "lib/domains/statblocks/resolve-features";

/** The Transformation rule's Hit Points by Form Size, the number before "+ your PB" (by lower-case size). */
export const DEFAULT_FORM_HP: Record<string, number> = { tiny: 2, small: 5, medium: 12, large: 22 };

const SIZES = ["tiny", "small", "medium", "large", "huge", "gargantuan"];

/** Rows `|Tiny|2 + your PB|` of a Hit Points by Form Size table, or undefined when none is there. */
export function formHpTable(text: string): Record<string, number> | undefined {
  const out: Record<string, number> = {};
  for (const m of text.matchAll(/^\|\s*([A-Za-z]+)\s*\|\s*(\d+)\s*\+\s*(?:your\s+)?PB\s*\|/gim)) {
    const size = m[1].toLowerCase();
    if (SIZES.includes(size)) out[size] = parseInt(m[2], 10);
  }
  return Object.keys(out).length ? out : undefined;
}

/** The vault's own table (the note the link "Transformation" finds), else the book's numbers. */
export function formHpTableOf(ctx: Ctx, from: string): Record<string, number> {
  const note = ctx.vault.resolveLink("Transformation", from);
  if (!note) return DEFAULT_FORM_HP;
  const text = ctx.vault.readSync(note);
  const fence = fencesOf(text, "table.hit-points-by-form-size")[0];
  return formHpTable(fence ?? text) ?? DEFAULT_FORM_HP;
}

/** "Large Beast" → "large". */
export function sizeOf(type: string): string | undefined {
  return type
    .toLowerCase()
    .split(/[^a-z]+/)
    .find((w) => SIZES.includes(w));
}

/** A form's hit points in Wild Shape: by its size, plus the druid's PB. */
export function formHp(
  type: string,
  pb: number,
  table: Record<string, number> = DEFAULT_FORM_HP
): { size: string; hp: number } | undefined {
  const size = sizeOf(type);
  if (!size || table[size] === undefined) return undefined;
  return { size, hp: table[size] + pb };
}

export interface BeastForm {
  name: string;
  /** As the statblock writes it ("12", "13 (natural armor)"). */
  ac?: string;
  /** "Large Beast". */
  type: string;
  /** "30 ft., swim 30 ft.". */
  speed?: string;
  features: Array<{ name: string; type?: string; text: string }>;
}

/** "Bite +4, 1d6+2 piercing" from an attack's prose; the bare name when it is no attack. */
export function attackLine(f: { name: string; text: string }): string {
  const hit = f.text.match(/([+-]\d+)\s+to hit/i);
  if (!hit) return f.name;
  const dmg =
    f.text.match(/Hit:\*?\s*\d+\s*\(([^)]+)\)\s*([a-z]+)\s+damage/i) ??
    f.text.match(/Hit:\*?\s*(\d+)\s+([a-z]+)\s+damage/i);
  const roll = dmg ? `, ${dmg[1].replace(/\s+/g, "")} ${dmg[2].toLowerCase()}` : "";
  return `${f.name} ${hit[1]}${roll}`;
}

/** A short line for a save the bonus action asks for ("DC 12 STR"). */
const saveOf = (text: string) => text.match(/DC\s*(\d+)\s*(STR|DEX|CON|INT|WIS|CHA|Strength|Dexterity|Constitution)/i);

/** What the form gives the druid: AC, HP by size, speeds, attacks, bonus actions. `**bold**` kept. */
export function beastFormDetail(form: BeastForm, pb: number, table: Record<string, number> = DEFAULT_FORM_HP): string {
  const hp = formHp(form.type, pb, table);
  const ac = form.ac?.match(/^\s*(\d+)/)?.[1];
  const actions = form.features.filter((f) => f.type === "action").map(attackLine);
  const bonus = form.features
    .filter((f) => f.type === "bonus")
    .map((f) => {
      const save = saveOf(f.text);
      return save ? `${f.name} (DC ${save[1]} ${save[2].slice(0, 3).toUpperCase()})` : f.name;
    });
  return [
    ac ? `AC **${ac}**` : "",
    hp ? `HP **${hp.hp}** (${hp.size[0].toUpperCase()}${hp.size.slice(1)}: ${hp.hp - pb} + PB)` : "",
    form.speed ?? "",
    actions.length ? actions.join("; ") : "",
    bonus.length ? `bonus: ${bonus.join(", ")}` : "",
  ]
    .filter(Boolean)
    .join(" · ");
}

/** The form's traits (passive features), for the reference section. */
export function formTraits(form: BeastForm): string[] {
  return form.features.filter((f) => !f.type || f.type === "trait").map((f) => f.name);
}

/** `[[Snake, Constrictor]]`, `[[a/b/Owl|Owl]]` → the note's name. */
export function formName(link: string): string {
  return link
    .replace(/^\[\[|\]\]$/g, "")
    .replace(/\|.*$/, "")
    .split("/")
    .pop()!
    .replace(/\.md$/, "")
    .trim();
}

/** The sheet's known forms (its "Known Forms" trait category). */
export function knownForms(sheet: Pick<CharacterSheet, "traits">): string[] {
  return (sheet.traits["Known Forms"] ?? []).map(formName).filter(Boolean);
}

/** The druid's own level: its Druid class entry, else the character's level. */
export function druidLevelOf(sheet: Pick<CharacterSheet, "identity" | "level">): number {
  const classes = (sheet.identity as { classes?: Array<{ name?: unknown; level?: unknown }> }).classes;
  const druid = Array.isArray(classes) ? classes.find((c) => /druid/i.test(String(c?.name ?? ""))) : undefined;
  const lv = typeof druid?.level === "number" ? druid.level : sheet.level;
  return lv ?? 1;
}

/** Uses of Wild Shape between rests (the Druid table: 1 at 2nd, 2 at 6th, 3 at 13th, 4 at 18th). */
export function wildShapeUses(druidLevel: number): number {
  return druidLevel >= 18 ? 4 : druidLevel >= 13 ? 3 : druidLevel >= 6 ? 2 : 1;
}

type Spent = Array<{ resource: string; change: number }>;

/** Why Wild Shape cannot be spent now: every use spent this log (by its net `[PC/Wild Shape-1]`). */
export function wildShapeBlocked(spent: Spent, uses: number): string | undefined {
  const net = spent.filter((s) => /^wild shape$/i.test(s.resource.trim())).reduce((n, s) => n + s.change, 0);
  return -net >= uses ? "Wild Shape spent (back on a short or long rest)" : undefined;
}

/** The circles of spell slots the log shows spent (`[Kowyn/1st-Circle Slot-1]`), lowest first. */
export function slotCirclesSpent(spent: Spent): number[] {
  const out = new Set<number>();
  for (const s of spent) {
    const m = s.resource.match(/(\d+)\s*(?:st|nd|rd|th)?[- ]circle\s+slot/i);
    if (m && s.change < 0) out.add(parseInt(m[1], 10));
  }
  return [...out].sort((a, b) => a - b);
}

/** Why Draw Power cannot be used now: no slot of a circle up to PB to recover, or Wild Shape spent. */
export function drawPowerBlocked(spent: Spent, pb: number, uses: number): string | undefined {
  if (!slotCirclesSpent(spent).some((c) => c <= pb)) return "no spell slot spent to recover";
  return wildShapeBlocked(spent, uses);
}

/** Does the feature's text make it a bonus action ("As a bonus action, choose one creature…")? */
export const isBonusActionText = (text: string | undefined) => /\bas a bonus action\b/i.test(text ?? "");

/** Has the sheet the Wild Shape feature with its Draw Power effect? */
export function hasDrawPower(sheet: Pick<CharacterSheet, "features">): boolean {
  return sheet.features.some((s) =>
    s.features.some((f) => /^wild shape/i.test(f.name) && /Draw Power/.test(f.text ?? ""))
  );
}

/** A form's statblock: the druid-forms folder's note of that name first, else wherever the link leads. */
export async function loadForm(ctx: Ctx, name: string, from: string): Promise<BeastForm | undefined> {
  const inFolder = ctx.vault
    .getMarkdownFiles()
    .find((f) => /\/druid-forms\//.test(f.path) && f.basename.toLowerCase() === name.toLowerCase());
  const path = inFolder?.path ?? ctx.vault.resolveLink(name, from)?.path;
  if (!path) return undefined;
  const state = readMonsterNote(ctx, path);
  if (state.kind !== "monster") return undefined;
  const { data, file, yaml } = state;
  // resolveStatFeatures reads the global `app`, which the last boot() set: point it at this vault.
  (globalThis as Record<string, unknown>).app = ctx.app;
  let features: BeastForm["features"] = [];
  try {
    const resolved = await resolveStatFeatures(data.features, file.path, {
      ...yaml,
      name: (data.name || file.basename).toLowerCase(),
      type: data.type,
      cr: data.cr,
      abilities: data.abilities,
      stats: data.stats,
    });
    features = resolved.map((f) => ({ name: (f.name ?? "").trim(), type: f.type, text: f.text ?? "" }));
  } catch {
    // The numbers still come from the statblock; the attacks are left out.
  }
  return {
    name: data.name || file.basename,
    ac: data.stats.ac,
    type: data.type ?? "",
    speed: data.stats.speed,
    features: features.filter((f) => f.name),
  };
}

/**
 * A weapon option note's rule text, as a line: its `rpg rule.content` body
 * without the prerequisite and the "Uses a bonus action." footer.
 */
export function weaponOptionText(note: string): string | undefined {
  const body = fencesOf(note, "rule.content")[0];
  if (body === undefined) return undefined;
  const sep = body.split("\n").findIndex((l) => l.trim() === "---");
  const prose =
    sep >= 0
      ? body
          .split("\n")
          .slice(sep + 1)
          .join("\n")
      : body;
  const paras = prose
    .split(/\n\s*\n/)
    .map((p) => p.replace(/\s+/g, " ").trim())
    .filter((p) => p && !/^\*Prerequisite/i.test(p) && !/^\*?Uses (a|an|your) [^.]*\.\*?$/i.test(p))
    .map((p) =>
      p
        .replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g, "$2")
        .replace(/\[\[([^\]]+)\]\]/g, "$1")
        // The page keeps `**bold**` only: a single-star emphasis would show its stars.
        .replace(/(?<!\*)\*([^*\n]+)\*(?!\*)/g, "$1")
    );
  return paras.length ? paras.join(" ") : undefined;
}
