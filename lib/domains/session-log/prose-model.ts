/**
 * Prose Model
 *
 * Transforms grouped lonelog segments into the structures the "prose mode"
 * reading view renders:
 *   - `assembleProse` → scenes of narration / dialogue / joined conclusions,
 *     hiding the mechanical machinery (rolls, oracles, tables, markers).
 *   - `buildSidebarItems` → the mechanical entries surfaced in the right rail.
 *
 * Provenance: every conclusion fragment, dialogue node and sidebar item carries
 * the same `sourceId` (the segment's `sourceIndex`), so the prose dot, the
 * sidebar card and the scroll target all reference one shared id.
 */

import { encounterTagsIn } from "./prepared-encounter";
import { actionTarget, findActionCalls, leadingActionCall } from "./action-call";
import { parseSceneMarker } from "lib/domains/lonelog/parser";
import { stripTags } from "lib/domains/lonelog/tag-extractor";
import { answerFateCheck, answerFateQuestion, fateCheckModifier, fateThreshold } from "lib/domains/gm/fate-chart";
import { parsePickSpec } from "lib/domains/gm/steps";
import { parseFormula, refStem, rolledDice, rolledValue, type FormulaContext, type FormulaVars } from "./formula";
import { labelBeforeRoll } from "./row-label";
import { combatantKey, foldInitiative } from "./initiative";
import { matchActor } from "./actors";
import { conditionChange, type ConditionChange } from "./conditions";
import { foldFoes, segmentFoes } from "./foes";
import type { InitiativeEntry, InitiativeTag, InventoryTag } from "lib/domains/lonelog/types";
import type { RollEntry, PersistentTag, OracleCallEntry } from "lib/domains/lonelog/types";
import type { ResolvedDialOp } from "lib/domains/lonelog/dial-ops";
import type { ResolvedListOp } from "lib/domains/lonelog/list-ops";
import type { ProseSegment } from "./prose-grouper";
import type { RoundEconomy } from "./round-economy";
import {
  arrivalOf,
  encounterOf,
  groupOf,
  leadEffect,
  MIN_DIFFICULTY,
  preparationOf,
  tierOf,
  type LeadResult,
} from "./journey";
import { BASE_ENCOUNTERS, groupTravelOutcome, journeyLengthOf, type JourneyLength } from "./party-cards";
import { summarizeRoll } from "./prose-grouper";

export interface ProseFragment {
  /** Story-facing narration (raw markdown — wikilinks resolve at render time). */
  text: string;
  /** Provenance id linking this fragment's dot to its sidebar card / source. */
  sourceId: number;
}

export interface ProseSceneHead {
  number: string;
  context: string;
  /** Set when the scene was opened by a `=> S## Title` consequence (gets a dot). */
  sourceId?: number;
  /** The source index the scene opens at (its `S1` line, or the `=> S2 …` consequence). */
  startId?: number;
  fromConsequence: boolean;
}

export type ProseNode =
  | { kind: "paragraph"; fragments: ProseFragment[] }
  | { kind: "narration"; text: string; sourceId: number }
  | { kind: "dialogue"; speaker: string; speakerType: "pc" | "npc"; text: string; sourceId: number }
  /** A fight, `[COMBAT]` to `[/COMBAT]`: its turns, and who did what in them. */
  | { kind: "combat"; nodes: ProseNode[]; sourceId: number }
  /** A turn of the fight (`T2`) — a pass through the initiative order. */
  | { kind: "turn"; number: number; sourceId: number }
  /** In a fight, what one creature's action came to — told beside its name. */
  | { kind: "beat"; actor: string; fragments: ProseFragment[] }
  /** A journey starts (`[TRAVEL: [[Map]]]`): its map goes here. */
  | { kind: "travel"; sourceId: number }
  /** A journey ends (`[/TRAVEL: arrive … | … | outcome …]`): when, its numbers, what came of it. */
  | { kind: "arrival"; sourceId: number; arrive?: string; stats: string[]; outcome?: string }
  /** An encounter prepared from the catalog (`[Enc:…|prepared]`): a quiet chip, "fought" once a fight used it. */
  | {
      kind: "prepared";
      sourceId: number;
      name: string;
      link: string;
      foes: string;
      fought: boolean;
      foughtIn?: string;
    };

/**
 * A creature's name as the prose margin shows it, short: a statblock's `Kobold,
 * Tinkerer` as `K. Tinkerer` (the creature, then which one); one told apart by
 * a word before it and a letter after (`Thin Kobold, A`) as `T. Kobold` — the
 * word, then the creature; anything else as written, links read as their text.
 */
export function actorLabel(name: string): string {
  const shown = name
    .replace(/\[\[([^\]|#]+)(?:#[^\]|]*)?(?:\|([^\]]+))?\]\]/g, (_m, t: string, a?: string) => a ?? t)
    .trim();
  const m = shown.match(/^(.+?),\s*(\S.*)$/);
  if (!m) return shown;
  const words = m[1].trim().split(/\s+/);
  const kind = words.pop()!;
  const which = m[2].trim();
  // A variant letter (`, A`): what tells it apart is the word before the creature.
  if (which.length === 1) {
    return words.length > 0 ? [...words.map((w) => `${w[0]}.`), kind].join(" ") : shown;
  }
  return [...words, `${kind[0]}.`, which].join(" ");
}

export interface ProseScene {
  head: ProseSceneHead | null;
  nodes: ProseNode[];
}

/**
 * Build the prose-mode scene list from grouped segments. Conclusions become
 * dotted fragments; `++` joins consecutive conclusions into one paragraph; a
 * scene-shaped conclusion (`=> S## Title`) opens a new scene carrying a dot.
 */
export function assembleProse(segments: ProseSegment[]): ProseScene[] {
  const scenes: ProseScene[] = [];
  // Which prepared encounters a fight used: a fought `[Enc:]` tag anywhere in the log (it rides on the
  // fight's opening line, whatever segment that became). The segments' own text holds the tags whole.
  const fought = new Map<string, string | undefined>();
  for (const t of encounterTagsIn(JSON.stringify(segments))) if (t.state === "fought") fought.set(t.target, t.scene);
  let current: ProseScene = { head: null, nodes: [] };
  let lastParagraph: Extract<ProseNode, { kind: "paragraph" }> | null = null;
  let joinNext = false;

  // The fight being told, if one is open: what follows goes inside it. A fight
  // opens at its first turn — what's said and done after `[COMBAT]` but before
  // anyone's turn (the standoff, the taunts) is still the story around it.
  let combat: Extract<ProseNode, { kind: "combat" }> | null = null;
  let pendingCombat: number | null = null;
  const into = (): ProseNode[] => (combat ? combat.nodes : current.nodes);
  // A round (`R(Kobold, Tinkerer)`) tells everything done in it as one: its
  // creature's name, beside every action's outcome merged into one paragraph.
  let round: { actor: string; beat: Extract<ProseNode, { kind: "beat" }> | null } | null = null;
  const openCombat = () => {
    if (pendingCombat == null) return;
    combat = { kind: "combat", nodes: [], sourceId: pendingCombat };
    current.nodes.push(combat);
    pendingCombat = null;
    breakFlow();
  };

  const flushScene = () => {
    if (current.head || current.nodes.length > 0) scenes.push(current);
  };

  const startScene = (head: ProseSceneHead) => {
    flushScene();
    current = { head, nodes: [] };
    lastParagraph = null;
    joinNext = false;
    // A fight that runs on into a new scene carries on there.
    if (combat) {
      combat = { kind: "combat", nodes: [], sourceId: combat.sourceId };
      current.nodes.push(combat);
    }
  };

  const addFragment = (fragment: ProseFragment) => {
    if (joinNext && lastParagraph) {
      lastParagraph.fragments.push(fragment);
    } else {
      lastParagraph = { kind: "paragraph", fragments: [fragment] };
      into().push(lastParagraph);
    }
    joinNext = false;
  };

  // A consequence's conclusion either opens a scene or contributes a fragment.
  const consumeConclusion = (conclusion: string | undefined, sourceId: number) => {
    const text = (conclusion ?? "").trim();
    if (!text) return; // tag-only consequence → nothing reaches prose
    const scene = parseSceneMarker(text);
    if (scene) {
      startScene({ number: scene.number, context: scene.context, sourceId, startId: sourceId, fromConsequence: true });
      return;
    }
    addFragment({ text, sourceId });
  };

  const breakFlow = () => {
    lastParagraph = null;
    joinNext = false;
  };

  for (const seg of segments) {
    switch (seg.type) {
      case "scene":
        startScene({
          number: seg.entry.number,
          context: seg.entry.context,
          startId: seg.sourceIndex,
          fromConsequence: false,
        });
        break;

      case "concat":
        joinNext = true;
        break;

      case "action-group": {
        // A fight with no turn marker opens at its first action.
        openCombat();
        // In a fight, each action is told beside who took it — or, in a round,
        // beside whose round it is, joined to what else happened in it.
        const told = seg.consequences.map((c) => (c.conclusion ?? "").trim()).filter((t) => t && !parseSceneMarker(t));
        const fragments = told.map((text) => ({ text, sourceId: seg.sourceIndex }));
        if (combat && round && told.length > 0) {
          const nodes = into();
          // Still the latest thing told (nothing said in between): add to it.
          if (round.beat && nodes[nodes.length - 1] === round.beat) round.beat.fragments.push(...fragments);
          else {
            round.beat = { kind: "beat", actor: round.actor, fragments };
            nodes.push(round.beat);
          }
          breakFlow();
          break;
        }
        if (combat && seg.action.actor && told.length > 0) {
          into().push({ kind: "beat", actor: seg.action.actor, fragments });
          breakFlow();
          break;
        }
        for (const c of seg.consequences) consumeConclusion(c.conclusion, seg.sourceIndex);
        break;
      }

      case "world-event":
        for (const c of seg.consequences) consumeConclusion(c.conclusion, seg.sourceIndex);
        break;

      case "combat-start":
        pendingCombat = seg.sourceIndex;
        break;

      case "travel-start":
        breakFlow();
        into().push({ kind: "travel", sourceId: seg.sourceIndex });
        break;

      case "travel-end":
        breakFlow();
        into().push({
          kind: "arrival",
          sourceId: seg.sourceIndex,
          ...(seg.entry.end?.arrive ? { arrive: seg.entry.end.arrive } : {}),
          stats: seg.entry.end?.stats ?? [],
          ...(seg.entry.end?.outcome ? { outcome: seg.entry.end.outcome } : {}),
        });
        break;

      case "combat-end":
        combat = null;
        pendingCombat = null;
        round = null;
        breakFlow();
        break;

      case "turn":
        // Whose round it is: what's done next is told beside their name.
        openCombat();
        round = combat ? { actor: seg.actor, beat: null } : null;
        break;

      case "round":
        openCombat();
        round = null;
        if (combat) {
          into().push({ kind: "turn", number: seg.round, sourceId: seg.sourceIndex });
          breakFlow();
        }
        break;

      case "oracle":
        for (const c of seg.consequences) consumeConclusion(c.conclusion, seg.sourceIndex);
        break;

      case "standalone-consequence": {
        for (const t of seg.entry.tags ?? []) {
          if (t.kind !== "encounter" || t.state !== "prepared") continue;
          const used = fought.has(t.target);
          into().push({
            kind: "prepared",
            sourceId: seg.sourceIndex,
            name: t.name,
            link: t.link,
            foes: t.foes,
            fought: used,
            ...(used && fought.get(t.target) ? { foughtIn: fought.get(t.target) } : {}),
          });
          breakFlow();
        }
        consumeConclusion(seg.entry.conclusion, seg.sourceIndex);
        break;
      }

      case "dialogue":
        into().push({
          kind: "dialogue",
          speaker: seg.entry.speaker,
          speakerType: seg.entry.speakerType,
          text: seg.entry.text,
          sourceId: seg.sourceIndex,
        });
        breakFlow();
        break;

      case "narrative":
        into().push({ kind: "narration", text: seg.entry.text, sourceId: seg.sourceIndex });
        breakFlow();
        break;

      default:
        // rolls, tables, generators, meta, and structural markers are
        // mechanical-only — they appear in the sidebar, never in prose.
        break;
    }
  }

  flushScene();
  return scenes;
}

export type SidebarItemKind =
  | "action"
  | "world-event"
  | "oracle"
  | "consequence"
  | "roll"
  | "table"
  | "generator"
  | "dial"
  | "meta"
  | "rule"
  | "initiative"
  | "round"
  | "turn";

/**
 * One tag in an entry's top "dateline" strip (e.g. `CF 5`, `Goblin: dead`). The
 * `name` is the key (rendered as a muted small-caps caption in the category's
 * hue); the optional `value` is the state/number (rendered emphasized).
 */
export interface SidebarPill {
  name: string;
  value?: string;
  kind: string;
  /** A consult pill's selectable entries — rendered as an inline picker so the
   *  reader can override the rolled result. */
  options?: string[];
  /** The raw token this pill came from (`[Characters?= Bertha]`), so a pick can
   *  be written back into the source line. */
  token?: string;
  /** The source line holding `token` (trimmed), for the write-back lookup. */
  source?: string;
  /** Which occurrence of `source` the pill's row is (0-based) — disambiguates
   *  verbatim-repeated log lines. */
  sourceNth?: number;
  /** A list pill's live sheet state, so clicking the name can show the printed
   *  page (which rolls address which slot). */
  sheet?: { decl: import("lib/domains/lonelog/list-ops").ListDecl; entries: string[] };
  /** A list draw's dice: the die each roll uses, its value (blank until rolled),
   *  and what it selects — rendered as labelled, editable die badges. */
  dice?: Array<{ sides: number; value?: number; label?: string }>;
  /** Individual phrase entries of a list add/remove op (`+Hunt the beast…`,
   *  `+Shelter Kowyn…`) so long phrases render as distinct scannable items. */
  items?: string[];
  listOp?: "+" | "−";
  listCount?: number;
  /** Internal metadata for coalescing same-dial transitions and PC counter deltas. */
  dialKey?: string;
  dialPrev?: number;
  dialCurr?: number;
  dialFilling?: boolean;
  dialPlaceholder?: boolean;
  pcOp?: { pc: string; resource: string; delta?: number; set?: number };
  /** Actor name when this pill represents a `[PC:Name|HP…]` change (suppressed if `leaves` already shows it). */
  hpActor?: string;
  /** Quiet inline qualifier rendered beside the value (e.g. `2/4 passed · 1 +1`). */
  detail?: string;
  /** Hover tooltip explaining how the value was derived. */
  title?: string;
}

/**
 * The icon shown in a row's first column: a short glyph (`?`, `@`, `!`, `d`), a
 * named lucide icon (for `gen`, `tbl`, `=>`, `->`), or none (continuation rows).
 */
export type RowIcon = { glyph: string } | { lucide: string } | null;

/**
 * A scene-shaped consequence (`=> S## Name`) surfaced as an editable row:
 * `Start Scene(NN): "Name"`. Edits are written back to the `=>` source line.
 */
export interface SceneRowData {
  /** The raw consequence text (after `=>`) — used to locate the source line. */
  original: string;
  /** Scene number without a leading "S" (e.g. "01"). */
  number: string;
  /** Scene name / context. */
  name: string;
  /** Whether the number carried a leading "S" (re-added on save). */
  hadS: boolean;
}

export interface SidebarRow {
  icon: RowIcon;
  /** Markdown — wikilinks resolve at render time. Empty when `scene` drives the row. */
  content: string;
  pills: SidebarPill[];
  /** When set, the row renders editable scene inputs instead of `content`. */
  scene?: SceneRowData;
  /** Indented working/detail line (rendered as a nested bullet). */
  detail?: boolean;
  /** The `label:` prefix of a detail line, styled apart from its content. */
  label?: string;
  /** True for a `(rule: …)` row (standalone or merged into the card it explains). */
  rule?: boolean;
  /** Kind of non-effect meta annotation (`note`, `post`, `hook`), standalone or attached to a beat. */
  metaKind?: "note" | "post" | "hook";
  /** Semantic polarity for a derived mechanical verdict row (Encounter outcome, Journey's End tally). */
  verdict?: "good" | "bad" | "neutral";
  /** Structured standing effect (`(effect: …)` / `(effect-end: …)`), rendered as a compact badge. */
  effect?: { active: boolean; who?: string; name: string; detail?: string; until?: string };
  /** A composed sub-step (authored with a leading `+ `) — rendered one level
   *  deeper than its parent detail row. */
  child?: boolean;
  /** Shown on the same line as the row above (authored `& label: …`). Each part keeps its
   *  own source line, die and result. */
  joined?: boolean;
  /** The columns a second roll below this row chooses among: this row reads as what it offers. */
  pickedBy?: { spec: string; part: number };
  /** A second roll on the row above (`@pick(1,2+3)`): the columns it chooses among. */
  pick?: string;
  /** The row a second roll reads: its raw line and its content, to find its die. */
  pickFrom?: { source: string; content: string; nth?: number }[];
  /** A second roll with no die: it shows the name (or names) its rows make. */
  pickOnly?: boolean;
  /** This step spawns the following step(s) (authored with a trailing ` ...`) —
   *  rendered with a subtle "unfolds into" indicator. */
  spawns?: boolean;
  /** The raw (trimmed) source line — used to write inline die-value edits back. */
  source?: string;
  /**
   * Which occurrence of `source` this row is (0-based). A log may repeat a line
   * verbatim (two identical `? Rolling on the List [Characters@ …]` draws), so
   * text alone is not an identity — an edit must name the occurrence or it
   * rewrites every twin.
   */
  sourceNth?: number;
  /** Running resource values in effect at this row (`CF` → 5), so a bare
   *  threshold in a formula (`d10=8 vs CF`) reads the current value. */
  vars?: FormulaVars;
  /** Who acts on this row (`@(Talon)`, `d(Talon):`) — whose modifiers a
   *  `[[Name]]` term in its roll reads. */
  actor?: string;
  /** An action's actor, shown once before its text — in the `@` squircle, a
   *  link to their page once the log knows it (`Talon` → `Talon Pallton`). */
  actorPill?: { label: string; page?: string };
  /** What a damage row left its target with: the target as the log wrote it
   *  (its link — `Fat [[Kobold, A]]`) and its health after (`6/9 HP`, `KO`). */
  leaves?: { target: string; left: string };
  /** Additional target health outcomes on multi-target AoE damage/healing rows. */
  extraLeaves?: Array<{ target: string; left: string }>;
  /** What the entry did to its target's conditions (`+pinned` from Icicle
   *  Javelin º), shown on its attack/save/effect row — the target's own row
   *  would only repeat the action line. */
  inflicts?: Array<ConditionChange & { who?: string }>;
  /** Visual sub-divider before a secondary reaction/sub-step inside a merged turn card. */
  dividerBefore?: boolean;
  /** A round line's tally: the owner's action, bonus action, reaction and
   *  attacks so far, and who else reacted in it. */
  economy?: RoundEconomy;
  /** The action's target as the log first named it — its link (`Fat [[Kobold, A]]`) —
   *  once its own row is dropped for repeating the action line. */
  targetAs?: string;
  /** The actor's value for each `[[Name]]` on the row (`Insight` → 3), filled
   *  by {@link withActorRefs} once the PCs are loaded. */
  refs?: Record<string, number>;
  /** An initiative-order row's combatant, so its written roll can be worked
   *  back from the total once the combatant's modifiers are known. */
  combatant?: InitiativeEntry;
  /** A foe row: its health and conditions as of this entry, shown on hover. */
  foe?: { current?: number; max?: number; state?: string; conditions?: string[] };
  /** A top-level row whose DICE can be rolled and typed in the Log (an `o:`
   *  line), written back through `source`. Its result is derived, not typed. */
  rollable?: boolean;
  /** A check's result worked out from its roll — `Success` / `Failure` against
   *  its DC — when none was written. */
  derivedResult?: string;
}

/** Rebuild the `=> ` text for an edited scene (re-adding the "S" prefix when it was present). */
export function reconstructScene(number: string, name: string, hadS: boolean): string {
  const num = `${hadS ? "S" : ""}${number}`.trim();
  const label = name.trim();
  return label ? `${num} ${label}` : num;
}

/**
 * Apply scene-line edits to a note's raw markdown. In the first `rpg log` code
 * block, each `=> <from>` line is rewritten to `=> <to>` (matched by the text
 * after `=>`, indentation preserved). Header-agnostic: a YAML header, if any,
 * is left untouched because its lines never match a `=>` line. Returns the
 * content unchanged when there's no block or nothing matched.
 */
export function applySceneEdits(content: string, replacements: Array<{ from: string; to: string }>): string {
  if (replacements.length === 0) return content;
  const codeBlockRegex = /(```rpg log\n)([\s\S]*?)(```)/;
  const match = content.match(codeBlockRegex);
  if (!match) return content;

  const [, fence, blockContent, closing] = match;
  const lines = blockContent.split("\n");
  for (const { from, to } of replacements) {
    const idx = lines.findIndex((line) => line.trim().replace(/^=>\s*/, "") === from);
    if (idx >= 0) {
      const indent = lines[idx].match(/^\s*/)?.[0] ?? "";
      lines[idx] = `${indent}=> ${to}`;
    }
  }

  const updatedBlock = `${fence}${lines.join("\n")}${closing}`;
  return content.replace(codeBlockRegex, () => updatedBlock);
}

/**
 * Rewrite inline tokens (a die's `d10=8`, a threshold's `CF 5`) on matched lines
 * of the first `rpg log` code block. Each edit locates a body line by its trimmed
 * text and swaps the first occurrence of `from` for `to`; edits sharing a line
 * are applied together (so editing two tokens on one line both land), leaving
 * indentation and the rest of the line intact. Unchanged when nothing matched.
 */
export function applyTokenEdits(
  content: string,
  edits: Array<{ line: string; from: string; to: string; nth?: number }>
): string {
  if (edits.length === 0) return content;
  const codeBlockRegex = /(```rpg log\n)([\s\S]*?)(```)/;
  const match = content.match(codeBlockRegex);
  if (!match) return content;

  const [, fence, blockContent, closing] = match;
  const original = blockContent.split("\n");
  const lines = [...original];
  // Group by target line so several token swaps on one line all apply (each is
  // matched against the original line text before any swap changes it).
  // Keyed by line text AND occurrence: a log may repeat a line verbatim, so an
  // edit names which one it means (`nth`, default the first).
  const byLine = new Map<string, Array<{ from: string; to: string }>>();
  for (const { line, from, to, nth } of edits) {
    const key = `${nth ?? 0}\u0000${line}`;
    const swaps = byLine.get(key) ?? [];
    swaps.push({ from, to });
    byLine.set(key, swaps);
  }
  for (const [key, swaps] of byLine) {
    const sep = key.indexOf("\u0000");
    const nth = parseInt(key.slice(0, sep), 10);
    const line = key.slice(sep + 1);
    let seen = 0;
    // Found in the text as it was: a copy rewritten first no longer reads like
    // its twin, which would shift every later copy's count.
    const idx = original.findIndex((l) => l.trim() === line && seen++ === nth);
    if (idx < 0) continue;
    let updated = lines[idx];
    for (const { from, to } of swaps) {
      if (updated.includes(from)) updated = updated.replace(from, to);
    }
    lines[idx] = updated;
  }

  const updatedBlock = `${fence}${lines.join("\n")}${closing}`;
  return content.replace(codeBlockRegex, () => updatedBlock);
}

export interface SidebarItem {
  /** An attack a Multiattack holds (`part`, the `last` of them) — drawn on as
   *  one entry, its line folded into the first one's header strip. */
  group?: "part" | "last";
  /** True when this entry falls inside a combatant's `R(…)` round, so sibling
   *  actions stay visually grouped under the round header. */
  inRound?: boolean;
  /** Shared provenance id (segment.sourceIndex). */
  id: number;
  /** Additional segment sourceIndex values merged into this card, so their prose
   *  provenance dots and downstream folds still resolve to this item. */
  sourceIds?: number[];
  /** True when built from a pure tagless standalone `=>` line (omitted in multi-segment logs). */
  pureProse?: boolean;
  kind: SidebarItemKind;
  /** One row per source line: icon | content | pills. */
  rows: SidebarRow[];
}

/**
 * Stable key for a formula result edit (the text after `->` on a source line).
 * `nth` is which occurrence of `source` the row is (`SidebarRow.sourceNth`): a
 * log may repeat a line verbatim, and each copy keeps its own edit.
 */
export function resultEditKey(source: string, nth = 0): string {
  return `${source}\u0000${nth} #result`;
}

/**
 * Stable key for one die-value edit slot: source line + its occurrence (`nth`,
 * see `resultEditKey`) + die raw + slot index.
 */
export function dieEditKey(source: string, raw: string, slot: number, nth = 0): string {
  return `${source}\u0000${nth}\u0000${raw} #${slot}`;
}

function formatSigned(n: number): string {
  return n >= 0 ? `+${n}` : `−${-n}`;
}

function formatDialOpRaw(tag: Extract<PersistentTag, { kind: "dial-op" }>): string | undefined {
  if (tag.op === "inspect") return "?";
  if (tag.amount == null) return undefined;
  if (tag.op === "inc") return `+${tag.amount}`;
  if (tag.op === "dec") return `−${tag.amount}`;
  return tag.max != null ? `${tag.amount}/${tag.max}` : String(tag.amount);
}

/** A persistent tag split into a key (`name`) and an optional state (`value`). */
function tagPill(tag: PersistentTag): SidebarPill {
  switch (tag.kind) {
    case "npc":
      return {
        name: shownName(tag.name),
        value: tag.tags.length ? tag.tags.map(shownName).join(", ") : undefined,
        kind: tag.kind,
      };
    case "foe":
      // Listed as the entry's foe rows (with tracked HP), not as a pill.
      return { name: "", kind: tag.kind };
    case "location":
      return { name: shownName(tag.name), kind: tag.kind };
    case "pc": {
      const nonCond = tag.changes.filter((c) => !conditionChange(c)).map(shownName);
      if (nonCond.length === 0 && tag.changes.length > 0) return { name: "", kind: tag.kind };
      const pcName = shownName(tag.name);
      if (nonCond.length === 1) {
        const hpM = nonCond[0].match(/^HP\s*([+-]?)\s*(\d+(?:\s*\/\s*\d+)?)$/i);
        if (hpM) {
          const val = hpM[1] === "-" ? `−${hpM[2]}` : hpM[1] === "+" ? `+${hpM[2]}` : hpM[2];
          return { name: `${pcName} · HP`, value: val, kind: tag.kind, hpActor: pcName };
        }
      }
      return { name: pcName, value: nonCond.length ? nonCond.join(", ") : undefined, kind: tag.kind };
    }
    case "clock":
    case "event":
    case "track":
      return { name: shownName(tag.name), value: `${tag.current}/${tag.max}`, kind: tag.kind };
    case "dial":
      return { name: shownName(tag.name), value: `${tag.current} (${tag.min}–${tag.max})`, kind: tag.kind };
    case "dial-op": {
      const rawVal = formatDialOpRaw(tag);
      if (tag.pc && tag.name) {
        const pc = shownName(tag.pc);
        const resource = shownName(tag.name);
        return {
          name: `${pc} · ${resource}`,
          ...(rawVal ? { value: rawVal } : {}),
          kind: "dial",
          dialPlaceholder: true,
          dialKey: `${tag.pc}/${tag.name}`,
          pcOp: {
            pc,
            resource,
            ...(tag.op === "inc" && tag.amount != null
              ? { delta: tag.amount }
              : tag.op === "dec" && tag.amount != null
                ? { delta: -tag.amount }
                : tag.op === "set" && tag.amount != null
                  ? { set: tag.amount }
                  : {}),
          },
        };
      }
      return {
        name: tag.name ?? tag.abbr ?? "",
        ...(rawVal ? { value: rawVal } : {}),
        kind: "dial",
        dialPlaceholder: true,
        dialKey: tag.abbr ?? tag.name ?? "",
      };
    }
    case "list-op":
      // Placeholder — the running entries are filled position-aware below.
      return { name: shownName(tag.name), value: tag.entry ? shownName(tag.entry) : undefined, kind: "list" };
    case "timer":
      return { name: shownName(tag.name), value: String(tag.value), kind: tag.kind };
    case "thread":
      return { name: shownName(tag.name), value: shownName(tag.state), kind: tag.kind };
    case "inventory": {
      const value = tag.depleted
        ? "depleted"
        : tag.delta != null
          ? formatSigned(tag.delta)
          : tag.transition
            ? `${tag.transition.from} → ${tag.transition.to}`
            : tag.quantity != null
              ? String(tag.quantity)
              : undefined;
      return { name: shownName(tag.name), ...(value ? { value } : {}), kind: tag.kind };
    }
    case "wealth": {
      const value =
        tag.delta != null
          ? formatSigned(tag.delta)
          : tag.transition
            ? `${tag.transition.from} → ${tag.transition.to}`
            : tag.amount != null
              ? String(tag.amount)
              : undefined;
      return { name: shownName(tag.currency).toUpperCase(), ...(value ? { value } : {}), kind: tag.kind };
    }
    case "room":
      return { name: `R${tag.id}`, kind: tag.kind };
    case "initiative":
      // Rendered as its own entry (the order list), not as a dateline pill.
      return { name: "", kind: tag.kind };
    case "position":
    case "move":
      // Drawn on the battle map, not shown as a pill.
      return { name: "", kind: tag.kind };
    case "time":
      return { name: "Time", value: tag.raw, kind: "time" };
    case "weather":
      return { name: "Weather", value: tag.parts.map(shownName).join(" · "), kind: "weather" };
    case "group": {
      const who = tag.members?.map(shownName).join(", ");
      const to = tag.to ? shownName(tag.to) : undefined;
      const value =
        tag.op === "define"
          ? who
          : tag.op === "split"
            ? `${who} → ${to}`
            : tag.op === "merge"
              ? `→ ${to}`
              : tag.op === "rename"
                ? `now ${to}`
                : `${tag.op === "add" ? "+" : "−"} ${who}`;
      return { name: shownName(tag.group), value, kind: "group" };
    }
    case "mark":
      return {
        name: shownName(tag.name),
        value: tag.end ? "ends" : tag.until ? `until ${shownName(tag.until)}` : tag.spec,
        kind: "mark",
      };
    case "encounter":
      return {
        name: shownName(tag.name),
        value: tag.state === "fought" ? `fought${tag.scene ? ` ${tag.scene}` : ""}` : "prepared",
        kind: "encounter",
      };
  }
}

/** A resolved dial op → a clean `name: value` pill (with transition `X → Y` for dials,
 *  and `ACTOR · RESOURCE` + delta/total for PC resources). */
function dialOpPill(r: ResolvedDialOp): SidebarPill {
  if (r.pc) {
    const pc = shownName(r.pc);
    const resource = shownName(r.name);
    const delta =
      r.op === "inc" && r.amount != null
        ? `+${r.amount}`
        : r.op === "dec" && r.amount != null
          ? `−${r.amount}`
          : undefined;
    const state = `${r.current}/${r.max}`;
    return {
      name: `${pc} · ${resource}`,
      value: delta ? `${delta} (${state})` : state,
      kind: "dial",
      dialKey: r.key,
      dialPrev: r.prev,
      dialCurr: r.current,
    };
  }
  if (r.filling) {
    const base = `${r.current}/${r.max}`;
    return {
      name: r.name,
      value: r.markText ? `${base} · ${r.markText}` : base,
      kind: "dial",
      dialKey: r.key,
      dialPrev: r.prev,
      dialCurr: r.current,
      dialFilling: true,
    };
  }
  const value =
    r.op !== "set" && r.op !== "inspect" && r.prev !== r.current ? `${r.prev} → ${r.current}` : String(r.current);
  return {
    name: r.name,
    value,
    kind: "dial",
    dialKey: r.key,
    dialPrev: r.prev,
    dialCurr: r.current,
  };
}

/** The exact ROLL token for `name` on a source line — `[Characters@]` or a baked
 *  `[Characters@ Bertha]` — so a pick can swap it in place. */
function consultToken(source: string, name: string): string | undefined {
  const esc = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return source.match(new RegExp(`\\[${esc}\\s*@[^\\][]*\\]`))?.[0];
}

/** Deduplicate repeated entries in a list block (`["A", "B", "B"]` → `["A", "B ×2"]`). */
function dedupeListItems(entries: string[]): string[] {
  const counts = new Map<string, { label: string; count: number }>();
  for (const raw of entries) {
    const clean = shownName(raw.replace(/\s*×\d+$/, ""));
    const mult = raw.match(/\s*×(\d+)$/);
    const add = mult ? parseInt(mult[1], 10) : 1;
    const key = clean.toLowerCase();
    const existing = counts.get(key);
    if (existing) existing.count += add;
    else counts.set(key, { label: clean, count: add });
  }
  return [...counts.values()].map((x) => (x.count > 1 ? `${x.label} ×${x.count}` : x.label));
}

/** A resolved list op → a pill showing what changed and the resulting size:
 *  `Characters  +Bertha (2)`, `Threads  -Find the stone (1)`, `Characters  Bertha`. */
function listOpPill(r: ResolvedListOp): SidebarPill {
  const mark = r.op === "add" ? "+" : r.op === "remove" ? "−" : "";
  const entry = r.entry ? shownName(r.entry) : "";
  if (r.op === "add" || r.op === "remove") {
    // Merged same-line ops list every entry behind one mark, comma-joined for
    // plain text while also carrying the individual entries for structured chips.
    const rawEntries = r.entries?.length ? r.entries : entry ? [entry] : [];
    const entries = dedupeListItems(rawEntries);
    const all = entries.join(", ");
    return {
      name: r.name,
      value: `${mark}${all} (${r.count})`,
      kind: "list",
      ...(entries.length > 0 ? { items: entries, listOp: mark as "+" | "−", listCount: r.count } : {}),
    };
  }
  // An INSPECT shows the whole list, read-only. A ROLL shows the rolled dice
  // (when rolled) and is pickable: its options let the reader override it.
  if (r.op === "inspect") return { name: r.name, value: `${entry} (${r.count})`, kind: "list" };
  // The sheet's dice: a section die (only once the list spans >1 section) plus
  // the row die. Rendered unrolled too, so a bare `[Characters@]` shows the dice
  // waiting to be rolled rather than nothing.
  // Pair the list's CURRENT dice with the recorded roll values, in order — the
  // log stores `r1`/`r2`, the list decides which polyhedron each one is.
  const dice: Array<{ sides: number; value?: number; label?: string }> = [];
  // Label each roll by what it selects. A one-section list rolls only the row, so
  // the labels are derived from which dice actually exist, never assumed.
  const spec: Array<{ sides: number; label: string }> = [];
  if (r.dice?.section) spec.push({ sides: r.dice.section, label: "sec" });
  if (r.dice?.row) spec.push({ sides: r.dice.row, label: "row" });
  spec.forEach((d, i) => dice.push({ sides: d.sides, value: r.rolls?.[i], label: d.label }));
  return {
    name: r.name,
    value: entry,
    kind: "list",
    options: r.options?.map(shownName),
    ...(r.discard ? { listCount: r.count } : {}),
    ...(dice.length > 0 ? { dice } : {}),
  };
}

/**
 * A `d:` / `d(Name):` roll row. The actor goes in `label`, NOT into `content` —
 * a leading `Name: ` sits exactly where the formula parser looks for a die, so
 * folding it in turned every attributed roll into plain text.
 */
const rollRow = (r: RollEntry): SidebarRow => {
  const actorLabel = r.actor ? shownName(r.actor) : undefined;
  let rollText = r.roll;
  if (actorLabel) {
    const esc = actorLabel.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    rollText = rollText.replace(new RegExp(`^${esc}\\s*(?::|·)\\s*`, "i"), "");
  }
  return {
    icon: { glyph: "d" },
    content: `${rollText}${r.result ? ` → ${r.result}` : ""}`,
    label: actorLabel,
    actor: actorLabel ?? r.actor,
    pills: [],
    // Its dice roll and take typed values in the Log (a card's `d: d20+5=`),
    // written back through the line it came from.
    ...(r.raw ? { source: r.raw, rollable: true } : {}),
  };
};

// Indented working lines become nested bullet rows. A leading `label:` prefix
// (e.g. "Alterations: d10=8 …") is split out so it can be styled apart. A
// leading `+ ` marks a composed child (rendered one level deeper); a trailing
// ` ...` marks a step that spawns the following step(s).
const continuationRows = (extras: string[]): SidebarRow[] => withPickSources(extras.map(continuationRow));

/** A name's second roll (`@pick(…)`) reads the rows above it, one per part of its spec: tell it which. */
function withPickSources(rows: SidebarRow[]): SidebarRow[] {
  const seen: SidebarRow[] = [];
  for (const row of rows) {
    const spec = row.source?.match(/@pick\(([^)\n]*)\)/)?.[1];
    if (spec == null) {
      if (row.source && /@?\[\[[^\]\n]+\]\]/.test(row.source)) seen.push(row);
      continue;
    }
    const from = seen.slice(-parsePickSpec(spec).length);
    row.pick = spec;
    row.pickFrom = from.map((r) => ({ source: r.source ?? "", content: r.content }));
    from.forEach((r, part) => {
      r.pickedBy = { spec, part };
    });
  }
  return rows;
}

/**
 * A working line's `& `, label and content. A line that rolls takes any text as its label,
 * up to the last `: ` before the roll (`In stock?:`, `Shopping: bargain:`). One that rolls
 * nothing keeps the narrow reading: Unicode letters, hyphens and a parenthetical, so a table
 * named for its style (`Nörslik 1:`, `Brittonian (Welsh) 1:`, `Dharc-Metallik 1:`) keeps its
 * label while prose with a colon in it stays prose.
 */
function rowLabelMatch(text: string): [string, string | undefined, string, string] | null {
  const joined = text.match(/^&\s+/)?.[0];
  const rolled = labelBeforeRoll(joined ? text.slice(joined.length) : text);
  if (rolled) return [text, joined ? "&" : undefined, rolled.label, rolled.content];
  const m = text.match(/^(?:(&)\s+)?(\p{L}(?:[\p{L}\p{N}_ ,'’/-]|\([\p{L}\p{N}_ ,'’/-]*\))*?):\s+(.+)$/u);
  return m ? [m[0], m[1], m[2], m[3]] : null;
}

const continuationRow = (raw: string): SidebarRow => {
  const child = /^\+\s/.test(raw);
  const spawns = /\s\.\.\.$/.test(raw);
  let text = raw;
  if (child) text = text.replace(/^\+\s+/, "");
  if (spawns) text = text.replace(/\s*\.\.\.$/, "");
  // A word-pair line self-describes its table (`@[[file]]#id d100= ->`) so the
  // roll knows what to fill from. That ref is plumbing, not content — hide it
  // and show just the die + result. `source` keeps the raw line, so editing
  // and re-resolution still find the table.
  // A pool (`2d6=`) is a roll as much as a single die is.
  text = text.replace(/(:\s+)(?:@?\[\[[^\]\n]+\]\](?:#[\w./-]+)?|@pick\([^)\n]*\))\s+(?=\d*d\d)/i, "$1");
  const m = rowLabelMatch(text);
  const row: SidebarRow = m
    ? { icon: null, content: m[3], label: m[2], detail: true, pills: [], source: raw }
    : { icon: null, content: text, detail: true, pills: [], source: raw };
  // A second roll with no die is only its result: the name (or names) the rows above make.
  if (m && /@pick\([^)\n]*\)\s*(->|→)/.test(m[3]) && !/\bd\d/.test(m[3].replace(/@pick\([^)\n]*\)/, ""))) {
    row.content = m[3].replace(/^.*?(?:->|→)\s*/, "");
    row.pickOnly = true;
  }
  // `& Ending: …` — the same line as the row above (a Start and its Ending, one name).
  if (m?.[1]) row.joined = true;
  if (child) row.child = true;
  if (spawns) row.spawns = true;
  return row;
};
/**
 * An `o:` row: `Fate Chart (likely) d100=22 -> Yes`.
 *
 * The odds and the chaos factor pick a cell of the chart, so the row shows what the
 * roll had to beat — the reason to consult a chart at all — and reads the answer off
 * the roll. A written result survives only where the roll cannot decide one.
 */
const oracleCallRow = (call: OracleCallEntry, cf: number | undefined): SidebarRow => {
  const source = { name: call.source, value: call.oddsText ?? "", kind: "oracle" };
  const randomEvent = { name: "Random Event", kind: "warn" };
  // A Fate Check adds two d10s plus the odds and chaos modifiers, so it shows
  // the dice sum that answers Yes rather than a d100 cell.
  if (/fate\s*check/i.test(call.source)) {
    const dice = call.roll ? rolledDice(call.roll) : [];
    const pair = dice.length === 2 ? ([dice[0], dice[1]] as [number, number]) : null;
    const answer = call.likelihood && cf != null && pair ? answerFateCheck(pair, cf, call.likelihood) : null;
    const yesOn = call.likelihood && cf != null ? 11 - fateCheckModifier(cf, call.likelihood) : null;
    const result = answer ? `${answer.wording} (${answer.total})` : (call.result ?? "");
    return {
      icon: { lucide: "Dices" },
      content: `${call.roll ?? ""}${result ? ` → ${result}` : ""}`.trim(),
      ...(call.raw ? { source: call.raw, rollable: true } : {}),
      pills: [
        source,
        ...(yesOn != null ? [{ name: "yes on", value: `≥${yesOn}`, kind: "cf" }] : []),
        ...(answer?.randomEvent ? [randomEvent] : []),
      ],
    };
  }
  const rolled = call.roll ? rolledValue(call.roll) : null;
  const answer =
    call.likelihood && cf != null && rolled != null ? answerFateQuestion(rolled, cf, call.likelihood) : null;
  const threshold = call.likelihood && cf != null ? fateThreshold(cf, call.likelihood) : null;
  const result = answer ? answer.wording : (call.result ?? "");
  return {
    icon: { lucide: "Dices" },
    content: `${call.roll ?? ""}${result ? ` → ${result}` : ""}`.trim(),
    ...(call.raw ? { source: call.raw, rollable: true } : {}),
    pills: [
      source,
      ...(threshold != null ? [{ name: "yes on", value: `≤${threshold}`, kind: "cf" }] : []),
      ...(answer?.randomEvent ? [randomEvent] : []),
    ],
  };
};

/**
 * Whether an entry's `=>` line shows in the Log. A line that is nothing but an
 * `[Inv:]` tag (`=> [Inv:[[Kowyn's Bag]]+1]`) is bookkeeping for the inventory
 * checklist — the entry already says what happened — so it stays out of view.
 */
const isShown = (_c: { conclusion?: string; tags: PersistentTag[] }): boolean => true;

/** A map tag as a sentence: `Placed Talon at C4, Kobold, Elite at H2` / `Moved Lilith to D5`. */
function describeMapTag(t: PersistentTag): string | null {
  if (t.kind === "position") return `Placed ${t.entries.map((e) => `${shownName(e.name)} at ${e.at}`).join(", ")}`;
  if (t.kind === "move") return `Then moved ${t.who ? `${shownName(t.who)} ` : ""}to ${t.path[t.path.length - 1]}`;
  return null;
}

/** A move on an action line, as a pill: `Move → E3` (or `→ G4 › F4 › E4` for a route). */
function movePills(tags: PersistentTag[] | undefined): SidebarPill[] {
  return (tags ?? []).flatMap((t) =>
    // Before the action, a move; after it, what came next.
    t.kind === "move"
      ? [
          {
            name: `${t.after ? "Then" : "Move"}${t.who ? ` ${shownName(t.who)}` : ""}`,
            value: `→ ${t.path.join(" › ")}`,
            kind: "move",
          },
        ]
      : []
  );
}

/** A row with something to show — text, an actor badge, a pill, or a scene to edit. */
const saysSomething = (row: SidebarRow): boolean =>
  !!row.content || !!row.actorPill || row.pills.length > 0 || !!row.scene;

const consequenceRow = (
  c: { conclusion?: string; text: string; tags: PersistentTag[] },
  defaultOwner?: string
): SidebarRow => {
  // A line that only places or moves combatants reads as what it did.
  if (!c.conclusion?.trim() && c.tags.length > 0 && c.tags.every((t) => t.kind === "position" || t.kind === "move")) {
    return { icon: { lucide: "Map" }, content: c.tags.map(describeMapTag).filter(Boolean).join("; "), pills: [] };
  }
  // A tag-only `[Init:…]` line inside an entry says what changed, not its raw tag.
  const inits = c.tags.filter((t): t is InitiativeTag => t.kind === "initiative");
  if (!c.conclusion?.trim() && inits.length > 0) return initiativeHeader(inits);
  const conclusion = c.conclusion?.trim() || (c.tags.length > 0 ? "" : c.text);
  // A move in an outcome comes after the action: `Then → J14`.
  const thenPills: SidebarPill[] = c.tags.flatMap((t) =>
    t.kind === "move"
      ? [{ name: t.who ? `Then ${shownName(t.who)}` : "Then", value: `→ ${t.path.join(" › ")}`, kind: "move" }]
      : []
  );
  const scene = parseSceneMarker(conclusion);
  if (scene) {
    const hadS = /^s/i.test(scene.number);
    const number = hadS ? scene.number.slice(1) : scene.number;
    return {
      icon: { lucide: "CornerDownRight" },
      content: `Start Scene(${number}): "${scene.context}"`,
      pills: [],
      scene: { original: c.text, number, name: scene.context, hadS },
    };
  }
  // Owned `[Inv:]` tags (explicit `Owner/` or inherited `defaultOwner`) render once
  // through `stowRows` below — never duplicated as a bare header pill.
  const said = !!c.conclusion?.trim();
  return {
    icon: { lucide: "CornerDownRight" },
    content: conclusion,
    pills: [
      ...c.tags
        .filter((t) => !(t.kind === "inventory" && (said || !!t.owner || !!defaultOwner)))
        .map(tagPill)
        .filter((p) => p.name),
      ...thenPills,
    ],
  };
};

/**
 * What an entry stowed, by where it went — one detail row per place, what
 * was put inside a container found under it:
 *
 *   • KOWYN'S BAG  +1 Leather · +2 Sling · +1 Pouch
 *     + IN POUCH   +1 Sling bullets
 *   • TALON › QUIVER  −1 Arrows
 */
function stowRows(tags: PersistentTag[], defaultOwner?: string): SidebarRow[] {
  const inv = tags.filter((t): t is InventoryTag => t.kind === "inventory" && !!t.name && !!(t.owner || defaultOwner));
  if (inv.length === 0) return [];
  const item = (t: InventoryTag) => {
    const n = t.delta ?? t.quantity ?? t.transition?.to;
    const count = t.depleted
      ? "used up"
      : n == null
        ? ""
        : t.delta != null
          ? t.delta < 0
            ? `−${-t.delta}`
            : `+${t.delta}`
          : String(n);
    const clean = shownName(t.name);
    return `${count ? `${count} ` : ""}${t.link ? `[[${t.name}]]` : clean}`;
  };
  const places = new Map<string, { at: string[]; items: string[]; seen: Set<string> }>();
  for (const t of inv) {
    const owner = shownName(t.owner ?? defaultOwner!);
    const at = [owner, ...(t.path ?? []).map(shownName)];
    const key = at.join("/").toLowerCase();
    if (!places.has(key)) places.set(key, { at, items: [], seen: new Set() });
    const formatted = item(t);
    const dedupeKey = formatted.toLowerCase();
    if (!places.get(key)!.seen.has(dedupeKey)) {
      places.get(key)!.seen.add(dedupeKey);
      places.get(key)!.items.push(formatted);
    }
  }
  // A place inside something stowed in the same line (a Pouch found) goes under it.
  const keys = [...places.keys()];
  const parentOf = (key: string) =>
    keys.find((k) => k !== key && key.startsWith(`${k}/`) && key.split("/").length === k.split("/").length + 1);
  const rows: SidebarRow[] = [];
  const emit = (key: string, child: boolean) => {
    const p = places.get(key)!;
    rows.push({
      icon: { lucide: "Package" },
      detail: true,
      ...(child ? { child: true } : {}),
      label: child ? `in ${p.at[p.at.length - 1]}` : p.at.join(" › "),
      content: p.items.join(" · "),
      pills: [],
    });
    for (const k of keys) if (parentOf(k) === key) emit(k, true);
  };
  for (const k of keys) if (!parentOf(k)) emit(k, false);
  return rows;
}

/** An outcome's row, and under it what it stowed where. */
const consequenceRows = (
  c: { conclusion?: string; text: string; tags: PersistentTag[] },
  defaultOwner?: string
): SidebarRow[] => [consequenceRow(c, defaultOwner), ...stowRows(c.tags, defaultOwner)];

/** A combatant's name for a caption: links read as their text. */
const shownName = (name: string) =>
  name.replace(/\[\[([^\]|#]+)(?:#[^\]|]*)?(?:\|([^\]]+))?\]\]/g, (_m, t: string, a?: string) => a ?? t).trim();

/**
 * The order as indented rows. A plain value reads `14 Talon`. A written roll
 * reads as the roll — the name as its caption, the dice, and the total it came
 * to (`TALON  d20 +4 INITIATIVE → 14`); the die's face is worked back from that
 * total by {@link withCombatantRolls} once the modifiers are known.
 */
const orderRows = (order: InitiativeEntry[]): SidebarRow[] =>
  order.map((e) =>
    e.roll && e.value != null
      ? {
          icon: null,
          detail: true,
          label: shownName(e.name),
          content: `${e.roll} → ${e.value}`,
          pills: [],
          combatant: e,
        }
      : { icon: null, detail: true, label: e.value != null ? String(e.value) : "—", content: e.name, pills: [] }
  );

/**
 * Fill each initiative roll for its combatant: resolve the roll's `[[Name]]`
 * modifiers, so the total as written reads its die (`d20+[[Initiative]]=14`
 * with Initiative +4 rolled a 10). A roll with a modifier that cannot be
 * resolved stays unrolled.
 */
export function withCombatantRolls(
  items: SidebarItem[],
  resolve: (combatant: string, name: string) => number | undefined
): SidebarItem[] {
  return items.map((item) => ({
    ...item,
    rows: item.rows.map((row) => {
      const c = row.combatant;
      if (!c?.roll || c.value == null) return row;
      const refs: Record<string, number> = {};
      let mods = 0;
      for (const m of c.roll.matchAll(/([+-])\s*(\d+|\[\[[^\]\n]+\]\])/g)) {
        const sign = m[1] === "-" ? -1 : 1;
        if (/^\d+$/.test(m[2])) {
          mods += sign * parseInt(m[2], 10);
          continue;
        }
        const name = refStem(m[2]);
        const value = resolve(c.name, name);
        if (value == null) return row;
        refs[name] = value;
        mods += sign * value;
      }
      void mods;
      return { ...row, content: `${c.roll}${c.value}`, refs };
    }),
  }));
}

/** What `[Init:…]` tags did, as a row: `Initiative — Kobold Archer joins`. */
function initiativeHeader(tags: InitiativeTag[]): SidebarRow {
  const names = (op: InitiativeTag["op"]) =>
    tags.filter((t) => t.op === op).flatMap((t) => t.entries.map((e) => e.name));
  const joined = names("add");
  const left = names("remove");
  const what = [
    ...(joined.length ? [`${joined.join(", ")} joins`] : []),
    ...(left.length ? [`${left.join(", ")} leaves`] : []),
  ];
  return {
    icon: { lucide: "ListOrdered" },
    content: what.length ? `Initiative — ${what.join("; ")}` : "Initiative",
    pills: [],
  };
}

/** A bare `[Init:…]` line: what it did, then the order it leaves. */
function initiativeRows(tags: InitiativeTag[], order: InitiativeEntry[]): SidebarRow[] {
  return [initiativeHeader(tags), ...orderRows(order)];
}

/**
 * A check's result from its roll: `Success` when the die plus its modifiers
 * meets the DC, `Failure` otherwise. Null unless the line is a single die
 * `vs DC n`, rolled, with every modifier known, and no result written.
 */
export function checkResult(content: string, ctx: FormulaContext): string | null {
  const f = parseFormula(content, ctx);
  if (!f || (f.result != null && f.result.trim() !== "") || f.check.kind !== "contest") return null;
  const { left, right } = f.check;
  // A check against a DC succeeds or fails; an attack against an AC hits or misses.
  if (
    left.kind !== "dice" ||
    left.value == null ||
    right.kind !== "threshold" ||
    (right.label !== "DC" && right.label !== "AC")
  )
    return null;
  let mods = 0;
  if (left.mods) {
    for (const m of left.mods) {
      if (m.value == null) return null; // a modifier still unresolved
      mods += m.sign === "-" ? -m.value : m.value;
    }
  } else {
    for (const m of left.modifier.matchAll(/([+-])\s*(\d+)/g)) mods += (m[1] === "-" ? -1 : 1) * parseInt(m[2], 10);
  }
  const met = left.value + mods >= right.value;
  return right.label === "AC" ? (met ? "Hit" : "Miss") : met ? "Success" : "Failure";
}

/** Give each check row with no written result the one its roll implies, and refresh journey verdicts. */
export function withCheckResults(items: SidebarItem[]): SidebarItem[] {
  const judged = items.map((item) => ({
    ...item,
    rows: item.rows.map((row) => {
      if (!(row.detail || row.rollable)) return row;
      const result = checkResult(row.content, { vars: row.vars, refs: row.refs });
      if (!result) return row;
      const content = `${row.content.replace(/\s*(?:->|→)\s*$/, "")} → ${result}`;
      return { ...row, content, derivedResult: result };
    }),
  }));
  return enrichJourneyCards(judged);
}

/** A row's own actor (`d(Kowyn):`) wins; otherwise it acts for its entry's. */
const withActor = (row: SidebarRow, actor: string | undefined): SidebarRow =>
  row.actor || !actor ? row : { ...row, actor };

/**
 * Fill each row's `[[Name]]` terms with its actor's value for them, so
 * `d20+[[Insight]]` under `@(Talon)` reads Talon's Insight. `resolve` is the
 * system's answer (a character's `Modifier` expression) and returns undefined
 * for a name it does not know, which leaves that term unresolved.
 */
export function withActorRefs(
  items: SidebarItem[],
  resolve: (actor: string, name: string) => number | undefined
): SidebarItem[] {
  return items.map((item) => ({
    ...item,
    rows: item.rows.map((row) => {
      if (!row.actor || !row.content.includes("[[")) return row;
      const refs: Record<string, number> = {};
      for (const m of row.content.matchAll(/[+-]\s*(\[\[[^\]\n]+\]\])/g)) {
        const name = refStem(m[1]);
        const value = resolve(row.actor, name);
        if (value != null) refs[name] = value;
      }
      return Object.keys(refs).length > 0 ? { ...row, refs } : row;
    }),
  }));
}

/**
 * The mechanical entries surfaced in the right-rail "Log" sidebar — every `@` /
 * `!` / `?` and the other special stuff (rolls, tables, generators, meta, bare
 * consequences). Each entry becomes a small table: one row per source line
 * (icon | content | pills). Dialogue, narration and scene headers are the prose
 * itself and are intentionally excluded.
 */
export function buildSidebarItems(
  segments: ProseSegment[],
  dialOps?: Map<number, ResolvedDialOp[]>,
  listOps?: Map<number, ResolvedListOp[]>,
  /** Starting values for bare thresholds — the declared resources' defaults. */
  seedVars?: FormulaVars
): SidebarItem[] {
  const items: SidebarItem[] = [];

  // Ops are keyed by ENTRY, items by SEGMENT (its first entry). A segment spans
  // several entries — an action, its rolls, its `=>` lines, a bare `[CF-1]`
  // after them — so an op on any of those lines belongs to the segment it falls
  // in, not to a segment of its own.
  const starts = segments.map((seg) => seg.sourceIndex);
  const bySegment = <T>(m?: Map<number, T[]>): Map<number, T[]> | undefined => {
    if (!m) return m;
    const out = new Map<number, T[]>();
    for (const [i, list] of Array.from(m.entries()).sort((a, b) => a[0] - b[0])) {
      let id = starts[0] ?? i;
      for (const start of starts) {
        if (start > i) break;
        id = start;
      }
      out.set(id, [...(out.get(id) ?? []), ...list]);
    }
    return out;
  };
  // Ops written on a question's own line, before regrouping hides which line
  // they were on: they move the dial BEFORE the question is asked.
  const questionOpCount = new Map<number, number>();
  for (const seg of segments) {
    if (seg.type === "oracle") questionOpCount.set(seg.sourceIndex, dialOps?.get(seg.sourceIndex)?.length ?? 0);
  }
  dialOps = bySegment(dialOps);
  listOps = bySegment(listOps);

  const initAt = foldInitiative(segments);
  const foesAt = foldFoes(segments);

  // Running resource values in effect at each segment, so a bare `vs CF` and a
  // Fate Chart row read what CF IS at that point: declared defaults, then each
  // question's own `[CF:n]` or `[CF±n]` (the value its checks run against), then
  // every later op's result after it.
  const varsAt = new Map<number, FormulaVars>();
  {
    const running: FormulaVars = { ...seedVars };
    for (const seg of segments) {
      const ops = dialOps?.get(seg.sourceIndex) ?? [];
      const asked = questionOpCount.get(seg.sourceIndex) ?? 0;
      const stated = seg.type === "oracle" ? seg.question.chaosFactor : undefined;
      if (stated != null) running.CF = stated;
      for (const op of ops.slice(0, asked)) running[op.key] = op.current;
      varsAt.set(seg.sourceIndex, { ...running });
      for (const op of ops.slice(asked)) running[op.key] = op.current;
    }
  }

  /** Resolve `#characters` / `#threads` table rolls with no written result against running lists. */
  const resolveListDrawResult = (source: string, roll: string, atId: number): string => {
    const m = source.match(/^#?(characters|threads)$/i);
    if (!m || !listOps) return "";
    const targetName = m[1].toLowerCase();
    let latestEntries: string[] | undefined;
    for (const [segId, ops] of [...listOps.entries()].sort((a, b) => a[0] - b[0])) {
      if (segId > atId) break;
      for (const op of ops) {
        if (op.name.toLowerCase() === targetName && op.sheet?.entries) {
          latestEntries = op.sheet.entries;
        }
      }
    }
    if (!latestEntries || latestEntries.length === 0) return "";
    const n = rolledValue(roll) ?? (/^\d+$/.test(roll.trim()) ? parseInt(roll.trim(), 10) : null);
    if (n == null) return latestEntries[0] ? shownName(latestEntries[0]) : "";
    const idx = (Math.max(1, n) - 1) % latestEntries.length;
    return shownName(latestEntries[idx]);
  };

  for (const seg of segments) {
    const id = seg.sourceIndex;
    const extras = seg.continuations ?? [];

    switch (seg.type) {
      case "action-group": {
        // An action called on its actor's page (`@[[Kobold, Elite]].action(…)`)
        // names the actor itself, once — the row is the call, no `Actor:` before it.
        // Either way the actor shows once, in the `@` squircle: an action written
        // plainly (`@(Talon) Checking if the Kobold is lying`) gets it before its
        // text; an assisted one (`@(Talon > Lilith)`) keeps its written form.
        const called = !seg.action.assist && leadingActionCall(seg.action.text);
        const rawActor = seg.action.actor?.trim();
        const actorLink = rawActor?.match(/^\[\[([^\]|#]+)(?:#[^\]|]*)?(?:\|([^\]]+))?\]\]$/);
        const cleanActor = rawActor ? shownName(rawActor) : undefined;
        const pill =
          !called && !seg.action.assist && cleanActor
            ? { label: cleanActor, ...(actorLink ? { page: actorLink[1].trim() } : {}) }
            : undefined;
        let actionText = seg.action.text;
        if ((pill || called) && cleanActor && actionText) {
          const esc = cleanActor.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
          actionText = actionText.replace(new RegExp(`^${esc}\\s*:\\s*`, "i"), "");
        }
        const actor =
          cleanActor && !called && !pill
            ? `${cleanActor}${seg.action.assist ? ` > ${shownName(seg.action.assist)}` : ""}: `
            : "";
        const defaultOwner = cleanActor && !/^party$/i.test(cleanActor) ? cleanActor : undefined;
        const preMoves = movePills((seg.action.tags ?? []).filter((t) => !(t.kind === "move" && t.after)));
        const postMoves = movePills((seg.action.tags ?? []).filter((t) => t.kind === "move" && t.after));
        const rollRows = collapseNumberedBatchRolls(seg.rolls.map(rollRow));
        const contRows = continuationRows(extras);
        const consRows = seg.consequences
          .filter(isShown)
          .flatMap((c) => consequenceRows(c, defaultOwner))
          .filter(saysSomething);
        if (postMoves.length > 0) {
          // Keep post-action movement (`...Longbow → Kobold [Mv: K16]`) after the rolls
          // rather than hoisted above the attack it followed.
          const targetIdx = consRows.findIndex((r) => !r.detail);
          if (targetIdx >= 0) {
            consRows[targetIdx] = { ...consRows[targetIdx], pills: [...postMoves, ...consRows[targetIdx].pills] };
          } else if (rollRows.length > 0 || contRows.length > 0) {
            consRows.push({ icon: null, content: "", pills: postMoves });
          } else {
            preMoves.push(...postMoves);
          }
        }
        items.push({
          id,
          kind: "action",
          rows: [
            {
              icon: called || pill ? null : { glyph: "@" },
              content: `${actor}${actionText}`,
              pills: preMoves,
              ...(pill ? { actorPill: pill } : {}),
            },
            ...rollRows,
            ...contRows,
            ...consRows,
          ].map((row) => withActor(row, cleanActor ?? seg.action.actor)),
        });
        break;
      }

      case "world-event":
        items.push({
          id,
          kind: "world-event",
          rows: [
            {
              icon: { glyph: "!" },
              content: seg.entry.tags.length > 0 ? stripTags(seg.entry.text) : seg.entry.text,
              pills: seg.entry.tags.map(tagPill).filter((p) => p.name),
            },
            ...collapseNumberedBatchRolls(seg.rolls.map(rollRow)),
            ...continuationRows(extras),
            ...seg.consequences
              .filter(isShown)
              .flatMap((c) => consequenceRows(c))
              .filter(saysSomething),
          ],
        });
        break;

      case "oracle": {
        const cleanQActor = seg.question.actor ? shownName(seg.question.actor) : undefined;
        const actor = cleanQActor ? `(${cleanQActor}) ` : "";
        // A question states its CF (`? [CF:4]`) or runs on the current one. Only
        // what was WRITTEN gets a pill — a stated value here, a `[CF±1]` op as its
        // own pill below; the running value surfaces where it is used (`vs CF`, a
        // Fate Chart row), not as a pill on every question.
        const cf = seg.question.chaosFactor ?? varsAt.get(id)?.CF;
        const headPills: SidebarPill[] = [
          ...(seg.question.chaosFactor != null
            ? [{ name: "CF", value: String(seg.question.chaosFactor), kind: "cf" }]
            : []),
          // Dial-op placeholders on the question — resolved to running values by the fill pass.
          ...(seg.question.dialOps ?? []).map(tagPill),
        ];
        const rows: SidebarRow[] = [
          {
            icon: { glyph: "?" },
            content: `${actor}${seg.question.text}`,
            pills: headPills,
            // The raw line (tags intact) so an editable op token on the question
            // can be written back; `text` has had its tags stripped.
            source: seg.question.raw,
          },
        ];
        if (seg.answer) {
          rows.push({
            icon: { lucide: "ArrowRight" },
            content: `${seg.answer.text}${seg.answer.roll ? ` (${seg.answer.roll})` : ""}`.trim(),
            pills: [],
          });
        }
        // Each oracle consulted gets its own row: source and odds as pills, the
        // number to beat, and the answer READ OFF THE ROLL rather than typed.
        for (const o of seg.oracles) rows.push(oracleCallRow(o, cf));
        for (const g of seg.generators) {
          rows.push({ icon: { lucide: "Sprout" }, content: `${g.source}${g.result ? ` ${g.result}` : ""}`, pills: [] });
        }
        for (const t of seg.tables) {
          const resolvedResult = t.result || resolveListDrawResult(t.source, t.roll, id);
          rows.push({
            icon: { lucide: "Table" },
            content: `${t.source} ${t.roll}${resolvedResult ? ` → ${resolvedResult}` : ""}`.trim(),
            pills: [],
          });
        }
        rows.push(...collapseNumberedBatchRolls(seg.rolls.map(rollRow)));
        rows.push(...continuationRows(extras));
        rows.push(
          ...seg.consequences
            .filter(isShown)
            .flatMap((c) => consequenceRows(c))
            .filter(saysSomething)
        );
        items.push({ id, kind: "oracle", rows: rows.map((row) => withActor(row, cleanQActor ?? seg.question.actor)) });
        break;
      }

      case "standalone-consequence": {
        const conclusion = (seg.entry.conclusion ?? "").trim();
        const initTags = seg.entry.tags.filter((t): t is InitiativeTag => t.kind === "initiative");
        // A bare `[Init: …]` line → the combat order, as its own entry.
        if (!conclusion && initTags.length > 0) {
          items.push({ id, kind: "initiative", rows: initiativeRows(initTags, initAt.get(id)?.order ?? []) });
          break;
        }
        const dialTags = seg.entry.tags.filter((t) => t.kind === "dial-op");
        // A bare dial-op line (`[CF+1]`) → a mechanical dial entry (no prose);
        // its pills get the computed running value in the fill pass below.
        if (!conclusion && dialTags.length > 0 && dialTags.length === seg.entry.tags.length) {
          items.push({
            id,
            kind: "dial",
            rows: [{ icon: { lucide: "Gauge" }, content: "", pills: dialTags.map(tagPill) }],
          });
          break;
        }
        const pureProse = seg.entry.tags.length === 0 && !parseSceneMarker(conclusion) && extras.length === 0;
        items.push({
          id,
          kind: "consequence",
          ...(pureProse ? { pureProse: true } : {}),
          rows: [...consequenceRows(seg.entry), ...continuationRows(extras)],
        });
        break;
      }

      case "standalone-roll":
        items.push({ id, kind: "roll", rows: [rollRow(seg.entry), ...continuationRows(extras)] });
        break;

      case "standalone-table": {
        const resolvedResult = seg.entry.result || resolveListDrawResult(seg.entry.source, seg.entry.roll, id);
        items.push({
          id,
          kind: "table",
          rows: [
            {
              icon: { lucide: "Table" },
              content: `${seg.entry.source} ${seg.entry.roll}${resolvedResult ? ` → ${resolvedResult}` : ""}`.trim(),
              pills: [],
            },
            ...continuationRows(extras),
          ],
        });
        break;
      }

      case "standalone-generator":
        items.push({
          id,
          kind: "generator",
          rows: [
            {
              icon: { lucide: "Sprout" },
              content: `${seg.entry.source}${seg.entry.result ? ` ${seg.entry.result}` : ""}`,
              pills: [],
            },
            ...continuationRows(extras),
          ],
        });
        break;

      case "meta": {
        const ruleMatch = seg.entry.text.match(/^rule:\s*(.+)$/i);
        if (ruleMatch) {
          items.push({
            id,
            kind: "rule",
            rows: [
              { icon: { lucide: "BookOpen" }, label: "Rule", rule: true, content: ruleMatch[1], pills: [] },
              ...continuationRows(extras),
            ],
          });
          break;
        }
        const noteMatch = seg.entry.text.match(/^(note|post|hook|effect-end|effect):\s*(.+)$/i);
        const noteKind = noteMatch?.[1].toLowerCase();
        const noteLabel = noteMatch ? noteMatch[1][0].toUpperCase() + noteMatch[1].slice(1).toLowerCase() : undefined;
        let effectData: SidebarRow["effect"];
        if (noteKind === "effect" && noteMatch) {
          const parts = noteMatch[2]
            .split(/\s+[·|]\s+/)
            .map((p) => p.trim())
            .filter(Boolean);
          if (parts.length === 1) {
            effectData = { active: true, name: parts[0] };
          } else if (parts.length === 2) {
            effectData = { active: true, name: parts[0], detail: parts[1] };
          } else if (parts.length >= 3) {
            effectData = {
              active: true,
              who: parts[0],
              name: parts[1],
              detail: parts[2],
              ...(parts[3] ? { until: parts.slice(3).join(" · ") } : {}),
            };
          }
        } else if (noteKind === "effect-end" && noteMatch) {
          effectData = { active: false, name: noteMatch[2].trim() };
        }
        const metaKind: SidebarRow["metaKind"] =
          noteKind === "note" || noteKind === "post" || noteKind === "hook" ? noteKind : undefined;
        const metaIcon: RowIcon = effectData
          ? { glyph: effectData.active ? "+" : "−" }
          : metaKind === "post"
            ? { lucide: "Bookmark" }
            : metaKind === "hook"
              ? { lucide: "Compass" }
              : { glyph: "※" };
        items.push({
          id,
          kind: "meta",
          rows: [
            {
              icon: metaIcon,
              ...(noteMatch ? { label: noteLabel, content: noteMatch[2] } : { content: seg.entry.text }),
              ...(effectData ? { effect: effectData } : {}),
              ...(metaKind ? { metaKind } : {}),
              pills: [],
            },
            ...continuationRows(extras),
          ],
        });
        break;
      }

      case "round":
        items.push({
          id,
          kind: "round",
          rows: [{ icon: { lucide: "RotateCw" }, content: `Turn ${seg.round}`, pills: [] }],
        });
        break;

      case "turn":
        items.push({
          id,
          kind: "turn",
          rows: [{ icon: { lucide: "ChevronsRight" }, content: `${shownName(seg.actor)}'s round`, pills: [] }],
        });
        break;

      default:
        // scenes, dialogue, narration, concat, structural markers
        break;
    }
  }

  // Number each row against its source text, so a repeated line can be edited by
  // OCCURRENCE rather than by text (which would hit all its twins — a log may
  // repeat `? Rolling on the List [Characters@ …]` verbatim).
  const seenSource = new Map<string, number>();
  for (const item of items) {
    for (const row of item.rows) {
      // A second roll reads rows above it: the latest occurrence of each is the one it means.
      for (const f of row.pickFrom ?? []) f.nth = Math.max(0, (seenSource.get(f.source) ?? 1) - 1);
      if (!row.source) continue;
      const nth = seenSource.get(row.source) ?? 0;
      row.sourceNth = nth;
      seenSource.set(row.source, nth + 1);
    }
  }

  // Position-aware fill: replace placeholder dial pills (a `[CF+1]` token) with the
  // computed running value when matched by key (`dialKey`), leaving undeclared PC
  // counters (`Hit Dice`, `SP`, `Luck`) with their formatted `ACTOR · VALUE` pills.
  if (dialOps) {
    for (const item of items) {
      // A question's stated `[CF:n]` is a set with no pill of its own to fill.
      const ops = dialOps.get(item.id)?.filter((op) => !op.stated);
      if (!ops || ops.length === 0) continue;
      let oi = 0;
      for (const row of item.rows) {
        row.pills = row.pills.flatMap((p) => {
          if (!p.dialPlaceholder || oi >= ops.length) return [p];
          if (ops[oi].key.toLowerCase() !== (p.dialKey ?? "").toLowerCase()) return [p];
          const r = ops[oi++];
          // Omit clamped no-op session dial deltas (e.g. `[CF-1]` when CF is already at floor 1).
          if ((r.op === "inc" || r.op === "dec") && !r.pc && !r.filling && r.prev === r.current) return [];
          return [dialOpPill(r)];
        });
      }
      item.rows = item.rows.filter((r) => saysSomething(r) || r.detail || !!r.economy || !!r.foe);
    }
  }

  // Same pass for LIST ops (`[Characters+ …]`): the placeholder carries only the
  // list name, so swap in the resolved entry + running count, in order.
  if (listOps) {
    for (const item of items) {
      const ops = listOps.get(item.id);
      if (!ops || ops.length === 0) continue;
      let oi = 0;
      for (const row of item.rows) {
        // flatMap, not map: same-line ops on one list MERGE, so there can be
        // fewer resolved ops than placeholders — skip the surplus placeholders
        // that belonged to the merged op rather than stealing a later row's op.
        let skipSame = 0;
        let skipName = "";
        row.pills = row.pills.flatMap((p) => {
          if (p.kind !== "list") return [p];
          if (skipSame > 0 && p.name.toLowerCase() === skipName) {
            skipSame--;
            return [];
          }
          skipSame = 0;
          if (oi >= ops.length || ops[oi].name.toLowerCase() !== p.name.toLowerCase()) return [];
          const r = ops[oi++];
          if (r.entries && r.entries.length > 1) {
            skipSame = r.entries.length - 1;
            skipName = r.name.toLowerCase();
          }
          const pill = listOpPill(r);
          if (r.sheet) pill.sheet = r.sheet;
          // Carry the source line + the exact roll token so a pick can be
          // written back into the note (mirrors the die-edit token swap).
          const src = row.source ?? row.content;
          if (r.op === "roll" && src) {
            const token = consultToken(src, r.name);
            if (token) {
              pill.source = src;
              pill.token = token;
              pill.sourceNth = row.sourceNth ?? 0;
            }
          }
          return [pill];
        });
      }
      // Drop any consequence row left completely blank once surplus placeholders are removed.
      item.rows = item.rows.filter((r) => saysSomething(r) || r.detail || !!r.economy || !!r.foe);
    }
  }

  for (const item of items) {
    const vars = varsAt.get(item.id);
    if (vars && Object.keys(vars).length > 0) for (const row of item.rows) row.vars = vars;
  }

  // Combat order on entries that are not the bare `[Init:]` line: an action
  // taken ahead of its turn gets a pill; an `[Init:]` written on an `=>` line
  // (`=> Reinforcements arrive. [Init:+ Kobold Archer 14]`) lists the new order
  // under the entry it changed.
  for (const item of items) {
    const at = initAt.get(item.id);
    if (!at || item.kind === "initiative") continue;
    if (at.outOfTurn && item.rows[0]) {
      item.rows[0] = { ...item.rows[0], pills: [...item.rows[0].pills, { name: "out of turn", kind: "warn" }] };
    }
    if (at.changed) item.rows.push(...orderRows(at.order));
  }

  // Attach condition changes (`+prone`, `-prone`, `+pinned`, `+sanctuary`) from BOTH
  // `[F:...]` and `[PC:...]` tags inline onto the save, attack, or action row that
  // caused/lifted them, and list remaining foes under the entry's first line.
  for (const item of items) {
    if (item.rows.length === 0) continue;
    const segHere = segments.find((s) => s.sourceIndex === item.id);
    const segAllTags: PersistentTag[] = segHere
      ? [
          ...(segHere.type === "oracle" ? (segHere.question.foes ?? []) : []),
          ...(segHere.type === "action-group"
            ? [...(segHere.action.tags ?? []), ...segHere.consequences.flatMap((c) => c.tags)]
            : segHere.type === "world-event"
              ? [...segHere.entry.tags, ...segHere.consequences.flatMap((c) => c.tags)]
              : segHere.type === "standalone-consequence"
                ? segHere.entry.tags
                : []),
        ]
      : [];

    const allConds: Array<ConditionChange & { bearer: string; tagKind: "pc" | "foe" }> = [];
    for (const tag of segAllTags) {
      if (tag.kind !== "foe" && tag.kind !== "pc") continue;
      const list = tag.kind === "pc" ? tag.changes : tag.tags;
      for (const raw of list) {
        const ch = conditionChange(raw);
        if (ch) allConds.push({ ...ch, bearer: shownName(tag.name), tagKind: tag.kind });
      }
    }

    const all = foesAt.get(item.id) ?? [];
    const caller =
      item.kind === "action" && (item.rows[0].actorPill || leadingActionCall(item.rows[0].content))
        ? item.rows[0].actor
        : undefined;
    const others = caller
      ? all.filter(
          (f) =>
            combatantKey(f.name) !== combatantKey(caller) && matchActor(caller, [{ name: combatantKey(f.name) }]) < 0
        )
      : all;
    const target =
      item.kind === "action"
        ? actionTarget(item.rows[0].content)
            ?.replace(/\s*\([^()]*\)\s*$/, "")
            .trim()
        : undefined;
    const isTarget = (name: string) => !!target && combatantKey(name) === combatantKey(target);
    const tagsOf = (name: string) =>
      (segHere ? segmentFoes(segHere) : []).filter((t) => combatantKey(t.name) === combatantKey(name));
    const onlyConditions = (name: string) => {
      const tags = tagsOf(name);
      return (
        tags.length > 0 &&
        tags.every((t) => !t.hp && !t.state && t.tags.every((x) => conditionChange(x)?.add === false))
      );
    };
    const foes = others.filter((f) => !isTarget(f.name) && !onlyConditions(f.name));
    const named = others.find((f) => isTarget(f.name));
    if (named) item.rows[0] = { ...item.rows[0], targetAs: named.name };

    // Place inline condition chips on the exact roll/action/outcome row that caused them:
    //   - PC conditions (`[PC:Kowyn|+prone]`, `[PC:Jacqui|+sanctuary]`) attach inline;
    //   - Foe conditions attach inline when the foe is the action's target or the actor itself;
    //   - Off-target expired condition removals (`[F:Fat Kobold, A|-marked]` when attacking
    //     another target) drop into footer pills instead of cluttering the `@` action header.
    const distinctBearers = new Set(allConds.map((c) => combatantKey(c.bearer)));
    for (const c of allConds) {
      const bearerKey = combatantKey(c.bearer);
      const isCaller = !!caller && combatantKey(caller) === bearerKey;
      const isFoeUntargeted = foes.some((f) => combatantKey(f.name) === bearerKey) && !isTarget(c.bearer) && !isCaller;
      if (isFoeUntargeted) continue;

      const labelOf = (r: SidebarRow) => r.content.split("|")[0] ?? "";
      const rollIdxs = item.rows.map((r, i) => (r.rollable ? i : -1)).filter((i) => i >= 0);
      const namedSave = rollIdxs.find(
        (i) => /\bsave\b/i.test(labelOf(item.rows[i])) && combatantKey(labelOf(item.rows[i])).includes(bearerKey)
      );
      const anySave =
        distinctBearers.size === 1 ? rollIdxs.find((i) => /\bsave\b/i.test(labelOf(item.rows[i]))) : undefined;

      // Off-target expired condition removal (`Fat Kobold, A · −marked` while attacking `Kobold, Tinkerer`):
      // emit as a footer pill on the consequence/last row rather than pinning onto row 0.
      if (!c.add && !isTarget(c.bearer) && !isCaller && namedSave == null && anySave == null) {
        const lastIdx = item.rows.length - 1;
        const expiredPill: SidebarPill = {
          name: c.bearer,
          value: `−${c.condition}`,
          kind: c.tagKind,
        };
        item.rows[lastIdx] = { ...item.rows[lastIdx], pills: [...item.rows[lastIdx].pills, expiredPill] };
        continue;
      }

      const standRowIdx =
        isCaller && !c.add && c.condition.toLowerCase() === "prone"
          ? item.rows.findIndex(
              (r) => !r.detail && !r.rollable && /\b(?:stands?\s+up|gets?\s+up|rises?)\b/i.test(r.content)
            )
          : -1;
      const attackIdx = isTarget(c.bearer)
        ? (rollIdxs.find((i) => /attack/i.test(labelOf(item.rows[i]))) ?? rollIdxs[rollIdxs.length - 1])
        : undefined;
      const at = standRowIdx >= 0 ? standRowIdx : (namedSave ?? anySave ?? attackIdx ?? 0);
      const callerTargetsSomeoneElse = isCaller && !c.add && !!target && !isTarget(c.bearer) && standRowIdx < 0;
      const rowContextNamesBearer =
        !callerTargetsSomeoneElse &&
        (isTarget(c.bearer) || isCaller || combatantKey(labelOf(item.rows[at])).includes(bearerKey));
      const chip: ConditionChange & { who?: string } = {
        add: c.add,
        condition: c.condition,
        ...(c.from ? { from: c.from } : {}),
        ...(!rowContextNamesBearer ? { who: c.bearer } : {}),
      };
      const prev = item.rows[at].inflicts ?? [];
      if (!prev.some((x) => x.add === chip.add && x.condition === chip.condition && x.who === chip.who)) {
        item.rows[at] = { ...item.rows[at], inflicts: [...prev, chip] };
      }
    }

    if (foes.length === 0) continue;
    const rows: SidebarRow[] = foes.map((f) => ({
      icon: null,
      detail: true,
      content: f.name,
      pills: [],
      foe: {
        current: f.current,
        max: f.max,
        state: f.state,
        ...(f.conditions?.length ? { conditions: f.conditions } : {}),
      },
    }));
    item.rows.splice(1, 0, ...rows);
  }

  // Drop items whose rows all emptied out (e.g. a clamped no-op `[CF-1]` at floor 1).
  const nonEmptyItems = items.filter((it) => it.rows.length > 0);

  // Structural markers (`[COMBAT]`, `[/COMBAT]`, `[TRAVEL]`, `[/TRAVEL]`, `S##`) emit no
  // sidebar item of their own, so record which sidebar items sit immediately after one —
  // `mergeSidebarItems` never merges across a fight/journey/scene boundary — and which
  // items fall inside `[COMBAT]`…`[/COMBAT]`.
  const boundaryIds = new Set<number>();
  const proseBoundaryIds = new Set<number>();
  const inCombatIds = new Set<number>();
  {
    let crossedBoundary = false;
    let crossedProse = false;
    let inCombat = false;
    const itemById = new Set(nonEmptyItems.map((it) => it.id));
    for (const seg of segments) {
      if (seg.type === "combat-start" || seg.type === "round") inCombat = true;
      if (seg.type === "dialogue" || seg.type === "narrative") {
        crossedProse = true;
        continue;
      }
      if (
        seg.type === "combat-start" ||
        seg.type === "combat-end" ||
        seg.type === "travel-start" ||
        seg.type === "travel-end" ||
        seg.type === "scene"
      ) {
        crossedBoundary = true;
        crossedProse = true;
        if (seg.type === "combat-end") inCombat = false;
        continue;
      }
      if (itemById.has(seg.sourceIndex)) {
        if (crossedBoundary) boundaryIds.add(seg.sourceIndex);
        if (crossedProse) proseBoundaryIds.add(seg.sourceIndex);
        if (inCombat) inCombatIds.add(seg.sourceIndex);
        crossedBoundary = false;
        crossedProse = false;
      }
    }
  }

  return mergeSidebarItems(nonEmptyItems, segments.length > 1, boundaryIds, inCombatIds, proseBoundaryIds);
}

/** Parse a relative time advance (`+1h`, `+4h`, `+0.25h`, `+30min`, `+1d 2h`) into minutes. */
function parseRelativeTimeMinutes(raw: string | undefined): { minutes: number; hadDays: boolean } | null {
  if (!raw) return null;
  const m = raw
    .trim()
    .match(
      /^\+\s*(?:(\d+(?:\.\d+)?)\s*d)?\s*(?:(\d+(?:\.\d+)?)\s*h(?:rs?)?)?\s*(?:(\d+(?:\.\d+)?)\s*m(?:in(?:s)?)?)?$/i
    );
  if (!m || (!m[1] && !m[2] && !m[3])) return null;
  const days = m[1] ? parseFloat(m[1]) : 0;
  const hours = m[2] ? parseFloat(m[2]) : 0;
  const mins = m[3] ? parseFloat(m[3]) : 0;
  const total = Math.round(days * 1440 + hours * 60 + mins);
  return total > 0 ? { minutes: total, hadDays: !!m[1] } : null;
}

function formatRelativeTimeMinutes(total: number, hadDays: boolean): string {
  if (hadDays && total >= 1440 && total % 1440 === 0) return `+${total / 1440}d`;
  const h = Math.floor(total / 60);
  const m = Math.round(total % 60);
  if (h > 0 && m > 0) return `+${h}h ${m}m`;
  if (h > 0) return `+${h}h`;
  return `+${m}m`;
}

/**
 * Coalesce redundant/split pills within a tag strip:
 *  - Collapse multiple non-filling session dial ops on the same key (e.g. `CF 4` + `CF 2`
 *    or `CF=3` + `CF-1`) into a single `X → Y` transition pill (`CHAOS FACTOR 3 → 2`).
 *  - Sum multiple counter deltas for the same PC + resource (`Lilith · SP −17` + `+3` → `−14`).
 *  - Group identical resource deltas shared by 2+ PCs (`Hit Dice −1 each · Kowyn, Talon`,
 *    `Luck +1 each · Talon, Jacqui, Kowyn, Lilith`).
 *  - Merge adjacent/same-strip `list` add/remove blocks of the same list + op (`CHARACTERS 12`
 *    + `CHARACTERS 15`) into one deduplicated list block.
 *  - Remove exact duplicate `(kind, name, value)` pills.
 */
export function coalescePills(pills: SidebarPill[]): SidebarPill[] {
  if (pills.length <= 1) return pills;

  // 1. Collapse non-filling session dials (such as CF) sharing the same `dialKey`.
  const dialKeyOf = (p: SidebarPill): string | undefined =>
    p.kind === "cf"
      ? "CF"
      : p.kind === "dial" && !p.pcOp && !p.dialFilling && p.dialKey && !p.dialKey.includes("/")
        ? p.dialKey
        : undefined;
  const dialCurrOf = (p: SidebarPill): number | undefined =>
    p.dialCurr ?? (p.kind === "cf" && p.value && /^\d+$/.test(p.value) ? parseInt(p.value, 10) : undefined);

  const sessionDialSpans = new Map<string, { firstIdx: number; first: SidebarPill; last: SidebarPill; name: string }>();
  pills.forEach((p, idx) => {
    const dk = dialKeyOf(p);
    if (!dk) return;
    const k = dk.toUpperCase();
    const cur = sessionDialSpans.get(k);
    if (!cur) {
      sessionDialSpans.set(k, { firstIdx: idx, first: p, last: p, name: p.name });
    } else {
      cur.last = p;
      if (p.kind === "dial" && p.name.length > cur.name.length) cur.name = p.name;
    }
  });

  // 2. Sum same-PC same-resource counter deltas (`Lilith · SP -17` + `Lilith · SP +3` → `-14`).
  const pcDeltaSums = new Map<
    string,
    { firstIdx: number; pc: string; resource: string; delta: number; count: number }
  >();
  pills.forEach((p, idx) => {
    if (!p.pcOp || p.pcOp.delta == null) return;
    // Leave XP to `withXpAward`.
    if (/^xp$/i.test(p.pcOp.resource)) return;
    const k = `${p.pcOp.pc.toLowerCase()}\u0000${p.pcOp.resource.toLowerCase()}`;
    const cur = pcDeltaSums.get(k);
    if (!cur) {
      pcDeltaSums.set(k, { firstIdx: idx, pc: p.pcOp.pc, resource: p.pcOp.resource, delta: p.pcOp.delta, count: 1 });
    } else {
      cur.delta += p.pcOp.delta;
      cur.count += 1;
    }
  });

  const step1: SidebarPill[] = [];
  pills.forEach((p, idx) => {
    const dk = dialKeyOf(p);
    if (dk) {
      const k = dk.toUpperCase();
      const span = sessionDialSpans.get(k)!;
      if (idx !== span.firstIdx) return;
      if (span.first === span.last) {
        step1.push(p);
        return;
      }
      // If the first op in the span was an explicit `set` (`[CF=3]`, whose pill value
      // has no `→`), start the transition from the value it set (`3 → 2`), not the
      // pre-carryover default (`5 → 2`).
      const firstWasTransition = !!span.first.value?.includes("→");
      const from = firstWasTransition ? (span.first.dialPrev ?? dialCurrOf(span.first)) : dialCurrOf(span.first);
      const to = dialCurrOf(span.last);
      const value =
        from != null && to != null && from !== to ? `${from} → ${to}` : (span.last.value ?? span.first.value);
      step1.push({
        ...span.last,
        name: span.name,
        kind: span.last.kind === "cf" && span.first.kind === "cf" ? "cf" : "dial",
        value,
      });
      return;
    }
    if (p.pcOp && p.pcOp.delta != null && !/^xp$/i.test(p.pcOp.resource)) {
      const k = `${p.pcOp.pc.toLowerCase()}\u0000${p.pcOp.resource.toLowerCase()}`;
      const sum = pcDeltaSums.get(k)!;
      if (idx !== sum.firstIdx) return;
      if (sum.count > 1) {
        if (sum.delta === 0) return;
        step1.push({
          ...p,
          name: `${sum.pc} · ${sum.resource}`,
          value: formatSigned(sum.delta),
          pcOp: { pc: sum.pc, resource: sum.resource, delta: sum.delta },
        });
        return;
      }
    }
    step1.push(p);
  });

  // 3. Group 2+ PCs sharing the exact same resource + delta (`Hit Dice −1 each · Kowyn, Talon`).
  const sharedByRes = new Map<string, { firstIdx: number; resource: string; delta: number; pcs: string[] }>();
  step1.forEach((p, idx) => {
    if (!p.pcOp || p.pcOp.delta == null || /^xp$/i.test(p.pcOp.resource)) return;
    const k = `${p.pcOp.resource.toLowerCase()}\u0000${p.pcOp.delta}`;
    const cur = sharedByRes.get(k);
    if (!cur) {
      sharedByRes.set(k, { firstIdx: idx, resource: p.pcOp.resource, delta: p.pcOp.delta, pcs: [p.pcOp.pc] });
    } else if (!cur.pcs.includes(p.pcOp.pc)) {
      cur.pcs.push(p.pcOp.pc);
    }
  });

  const step2: SidebarPill[] = [];
  step1.forEach((p, idx) => {
    if (p.pcOp && p.pcOp.delta != null && !/^xp$/i.test(p.pcOp.resource)) {
      const k = `${p.pcOp.resource.toLowerCase()}\u0000${p.pcOp.delta}`;
      const group = sharedByRes.get(k)!;
      if (group.pcs.length >= 2) {
        if (idx !== group.firstIdx) return;
        step2.push({
          name: group.resource,
          value: `${formatSigned(group.delta)} each · ${group.pcs.join(", ")}`,
          kind: "dial",
        });
        return;
      }
    }
    step2.push(p);
  });

  // 4. Sum multiple relative `TIME +…` advances (`+1h` + `+4h` → `+5h`) in the same strip.
  const relTimes = step2
    .map((p, idx) => ({ idx, parsed: p.kind === "time" ? parseRelativeTimeMinutes(p.value) : null }))
    .filter((x): x is { idx: number; parsed: { minutes: number; hadDays: boolean } } => x.parsed != null);
  const step3: SidebarPill[] =
    relTimes.length >= 2
      ? (() => {
          const totalMin = relTimes.reduce((s, x) => s + x.parsed.minutes, 0);
          const hadDays = relTimes.some((x) => x.parsed.hadDays);
          const firstTimeIdx = relTimes[0].idx;
          const skipTimeIdxs = new Set(relTimes.slice(1).map((x) => x.idx));
          return step2.flatMap((p, idx) => {
            if (skipTimeIdxs.has(idx)) return [];
            if (idx === firstTimeIdx) return [{ ...p, value: formatRelativeTimeMinutes(totalMin, hadDays) }];
            return [p];
          });
        })()
      : step2;

  // 5. Merge same-list `list` add/remove blocks and drop exact duplicate pills.
  const out: SidebarPill[] = [];
  const seenExact = new Set<string>();
  for (const p of step3) {
    if (p.kind === "list" && p.listOp && p.items?.length) {
      const existing = out.find(
        (x) => x.kind === "list" && x.listOp === p.listOp && x.name.toLowerCase() === p.name.toLowerCase()
      );
      if (existing) {
        const mergedItems = dedupeListItems([...(existing.items ?? []), ...p.items]);
        const count = p.listCount ?? existing.listCount;
        existing.items = mergedItems;
        existing.listCount = count;
        existing.value = `${p.listOp}${mergedItems.join(", ")}${count != null ? ` (${count})` : ""}`;
        if (p.sheet) existing.sheet = p.sheet;
        continue;
      }
    }
    const sig = `${p.kind}\u0000${p.name.toLowerCase()}\u0000${p.value ?? ""}\u0000${p.token ?? ""}`;
    if (!p.options && seenExact.has(sig)) continue;
    seenExact.add(sig);
    out.push(p);
  }
  return out;
}

const isPillsOnlyRow = (row: SidebarRow): boolean =>
  !row.actorPill && !row.scene && !row.detail && !row.content && row.pills.length > 0 && !row.economy && !row.foe;

const isPillsOnlyItem = (item: SidebarItem): boolean =>
  (item.kind === "consequence" || item.kind === "dial") && item.rows.length > 0 && item.rows.every(isPillsOnlyRow);

const isGroupSetupItem = (item: SidebarItem): boolean =>
  isPillsOnlyItem(item) && item.rows.every((r) => r.pills.every((p) => p.kind === "group"));

const isPositionItem = (item: SidebarItem): boolean =>
  item.kind === "consequence" &&
  item.rows.length > 0 &&
  item.rows.every(
    (r) =>
      !r.scene &&
      !r.detail &&
      r.pills.length === 0 &&
      r.icon != null &&
      "lucide" in r.icon &&
      r.icon.lucide === "Map" &&
      /^Placed\s/.test(r.content)
  );

const isBookkeepingItem = (item: SidebarItem): boolean => isPillsOnlyItem(item) && !isGroupSetupItem(item);

/** Combine provenance IDs when merging multiple SidebarItems into one card. */
export function mergeItemIds(primary: SidebarItem, ...others: SidebarItem[]): { id: number; sourceIds?: number[] } {
  const extra = new Set<number>(primary.sourceIds ?? []);
  for (const o of others) {
    if (o.id !== primary.id) extra.add(o.id);
    for (const sid of o.sourceIds ?? []) if (sid !== primary.id) extra.add(sid);
  }
  return extra.size > 0 ? { id: primary.id, sourceIds: [...extra] } : { id: primary.id };
}

/** Whether `item` is a scene-test oracle (`? Does the "..." scene...`) waiting for its `=> S##` row. */
function isSceneTestOracle(item: SidebarItem): boolean {
  if (item.kind !== "oracle") return false;
  if (item.rows.some((r) => !!r.scene)) return true;
  const head = item.rows[0];
  return !!head && (head.pills.some((p) => p.kind === "dial" || p.kind === "cf") || /\bscene\b/i.test(head.content));
}

/** Whether `items[idx]` opens a scene — directly (holds a `Start Scene` row), or as
 *  a scene-test oracle whose `Start Scene` row sits right after setup rolls/notes. */
function isSceneStartItem(items: SidebarItem[], idx: number): boolean {
  const item = items[idx];
  if (item.rows.some((r) => !!r.scene)) return true;
  if (!isSceneTestOracle(item)) return false;
  for (let j = idx + 1; j < items.length; j++) {
    const k = items[j].kind;
    if (k === "meta" || k === "rule" || k === "roll" || k === "table" || k === "generator" || k === "dial") continue;
    return k === "consequence" && items[j].rows.some((r) => !!r.scene);
  }
  return false;
}

const stripRowIcon = (row: SidebarRow): SidebarRow => (row.icon ? { ...row, icon: null } : row);

/** Whether a `(rule: …)` or `(effect: …)` item belongs inside the preceding beat card. */
function isAttachedRuleOrEffect(prev: SidebarItem | undefined, item: SidebarItem): boolean {
  if (!prev || item.rows.length === 0) return false;
  if (item.kind === "meta") {
    const lbl = item.rows[0]?.label?.toLowerCase();
    return (prev.kind === "action" || prev.kind === "roll") && (lbl === "effect" || lbl === "effect-end");
  }
  if (item.kind !== "rule") return false;
  const head = prev.rows[0]?.content ?? "";
  const rule = item.rows[0].content;
  if (prev.kind === "action" && /^Travels to\b/i.test(head)) {
    return /^(?:Group Travel Check|Preparations)\b/i.test(rule);
  }
  if (prev.kind === "action" && /^Preparations\b/i.test(head)) {
    return /^Preparations\b/i.test(rule);
  }
  if (prev.kind === "action" && (/^Short rest\b/i.test(head) || /\bspends?\s+a?\s*hit\s+di(?:e|ce)\b/i.test(head))) {
    return /^Short rest on the road\b/i.test(rule);
  }
  if (prev.kind === "action" && /^Encounter\s*·/i.test(head)) {
    return /^(?:Encounter\s*·|(?:Leader|Outrider|Quartermaster|Sentry)\s+(?:failed|succeeded)\b)/i.test(rule);
  }
  if (
    (prev.kind === "action" || prev.kind === "oracle" || prev.kind === "roll") &&
    /\b(?:journey's end|Abandons the journey|journey fails catastrophically|journey's toll)\b/i.test(
      prev.rows.map((r) => r.content).join(" ")
    )
  ) {
    return /^Journey's End\b/i.test(rule);
  }
  // Campcraft / ritual / activity rules (`Maintenance Rituals`, `Chronicle Adventures`,
  // `Put on a Show`, `Pray for a Sign`) attach to the action/roll beat that performed them.
  if (prev.kind === "action" || prev.kind === "roll") {
    const ruleLead = rule.match(/^([A-Z][A-Za-z' -]{2,32}?)(?::|,)/)?.[1]?.trim();
    if (
      ruleLead &&
      !/^(?:Half cover|Three-quarters cover|Surprised|Elemental Resilience|XP\b|Correction\b|Inn stay\b)/i.test(
        ruleLead
      )
    ) {
      const prevText = prev.rows.map((r) => r.content).join(" ");
      if (
        prevText.toLowerCase().includes(ruleLead.toLowerCase()) ||
        /^(?:Maintenance Rituals|Chronicle Adventures|Put on a Show|Pray for a Sign|Research the Area|Mourn the Lost)$/i.test(
          ruleLead
        )
      ) {
        return true;
      }
    }
  }
  return false;
}

/** Collapse runs of 2+ numbered identical-subtable `d:` rows (`Common gemstone 1 (...) | 1d10=10`
 *  .. `Common gemstone 7 (...) | 1d10=4`, with optional `→ Result`) into one compact multi-die batch row. */
function collapseNumberedBatchRolls(rows: SidebarRow[]): SidebarRow[] {
  const parseNumbered = (row: SidebarRow): { base: string; table?: string; expr: string } | null => {
    if (!row.rollable || row.detail || row.pills.length > 0) return null;
    const bar = row.content.indexOf("|");
    if (bar <= 0) return null;
    const head = row.content.slice(0, bar).trim();
    const expr = row.content.slice(bar + 1).trim();
    if (!/^\d*d\d+=\d+(?:\s*(?:->|→)\s*[^;]+)?$/i.test(expr)) return null;
    const m = head.match(/^(.+?)\s+\d+(?:\s*\(([^)]+)\))?$/);
    if (!m) return null;
    return { base: m[1].trim(), table: m[2]?.trim(), expr };
  };

  const out: SidebarRow[] = [];
  let i = 0;
  while (i < rows.length) {
    const first = parseNumbered(rows[i]);
    if (!first) {
      out.push(rows[i++]);
      continue;
    }
    const run: Array<{ row: SidebarRow; parsed: NonNullable<ReturnType<typeof parseNumbered>> }> = [
      { row: rows[i], parsed: first },
    ];
    let j = i + 1;
    while (j < rows.length) {
      const next = parseNumbered(rows[j]);
      if (!next || next.base.toLowerCase() !== first.base.toLowerCase()) break;
      run.push({ row: rows[j], parsed: next });
      j++;
    }
    if (run.length >= 2) {
      const batchTitle = `${first.table || first.base} ×${run.length}`;
      const formulas = run.map((r, k) => (k === 0 ? `${batchTitle} | ${r.parsed.expr}` : r.parsed.expr)).join("; ");
      out.push({
        icon: { glyph: "d" },
        content: formulas,
        pills: [],
      });
      i = j;
      continue;
    }
    out.push(rows[i++]);
  }
  return out;
}

/** Whether `item` is a pure post-scene setup dial/weather line (`=> [Weather: ...]`, `=> [CF-2]`). */
function isSceneSetupTail(item: SidebarItem): boolean {
  if (!isBookkeepingItem(item)) return false;
  const pills = item.rows.flatMap((r) => r.pills);
  return (
    pills.length > 0 && pills.every((p) => (p.kind === "weather" || p.kind === "dial" || p.kind === "cf") && !p.pcOp)
  );
}

/** True when an `action` item carries zero mechanical content (only its `@` header and
 *  plain prose `=>` lines, with no rolls, pills, moves, feature calls, rules/effects, or stow rows). */
function isZeroMechanicAction(item: SidebarItem): boolean {
  if (item.kind !== "action" || item.rows.length === 0) return false;
  const r0 = item.rows[0];
  if (leadingActionCall(r0.content) || findActionCalls(r0.content).length > 0) return false;
  for (let i = 0; i < item.rows.length; i++) {
    const r = item.rows[i];
    if (
      r.rollable ||
      r.detail ||
      r.rule ||
      r.metaKind ||
      r.verdict ||
      r.effect ||
      r.scene ||
      r.economy ||
      r.foe ||
      r.leaves ||
      r.extraLeaves
    )
      return false;
    if (r.pills.length > 0 || (r.inflicts && r.inflicts.length > 0)) return false;
    if (i > 0) {
      const isPlainOutcome = !!r.icon && "lucide" in r.icon && r.icon.lucide === "CornerDownRight";
      if (!isPlainOutcome) return false;
    }
  }
  return true;
}

/** Whether a `consequence` item's PC-scoped pills belong exclusively to a different PC than `actionActor`. */
function consequenceBelongsToOtherPc(actionActor: string | undefined, cons: SidebarItem): boolean {
  if (!actionActor || /^party$/i.test(actionActor.trim()) || actionActor.includes(",")) return false;
  const pcOwners = cons.rows
    .flatMap((r) => r.pills)
    .flatMap((p) => (p.pcOp ? [p.pcOp.pc] : p.hpActor ? [p.hpActor] : []));
  if (pcOwners.length === 0) return false;
  return pcOwners.every((who) => combatantKey(who) !== combatantKey(actionActor));
}

const itemHasProseConsequence = (it: SidebarItem): boolean =>
  it.rows.some(
    (r) => !!r.icon && "lucide" in r.icon && r.icon.lucide === "CornerDownRight" && !r.scene && !!r.content.trim()
  );

/**
 * Coalesce adjacent setup, scene-openers, exploration check beats, batch table loops,
 * and bookkeeping items so single game beats share one sidebar card:
 *   1. `[Group: …]` + `[Pos: …]` → one card.
 *   2. Scene-test `oracle` split from `=> S## Title` by setup rolls/notes → one scene-opener card
 *      (including immediate post-scene `[Weather: ...]` / `[CF...]` setup tags).
 *   2b. Prompt `@` action + immediately following `?` oracle(s) → one card.
 *   3. Standalone/paired `d:` rolls + attached rules/effects + trailing `=>` outcome (or `?` oracle) → one beat card
 *      (collapsing 2+ numbered subtable rolls into one horizontal batch row).
 *   4. Consecutive `tbl:` rolls on the same table + `=>` outcomes → one haul/table card.
 *   5. `@` action split from its `d:` roll / `=>` outcome by dialogue → one beat card; omit zero-mechanic `@` cards.
 *   6. Carryover bookkeeping at start of log merges into the opening scene card; end-of-scene
 *      `[Threads+]`/`[Characters+]` fold into the footer of the preceding same-scene card.
 */
function mergeSidebarItems(
  items: SidebarItem[],
  dropPureProse = false,
  rawBoundaryIds: Set<number> = new Set(),
  inCombatIds: Set<number> = new Set(),
  proseBoundaryIds: Set<number> = new Set()
): SidebarItem[] {
  const boundaryIds = new Set(rawBoundaryIds);
  const hasBoundary = (it: SidebarItem) => boundaryIds.has(it.id);
  const hasProseBoundary = (it: SidebarItem) => proseBoundaryIds.has(it.id);
  const grouped: SidebarItem[] = [];

  /** Find the latest non-`pureProse` item in `grouped` when no boundary sits after it. */
  const findPrevSubstantiveIdx = (cur: SidebarItem): number => {
    if (hasBoundary(cur)) return -1;
    for (let k = grouped.length - 1; k >= 0; k--) {
      if (!(dropPureProse && grouped[k].pureProse)) return k;
      if (hasBoundary(grouped[k])) return -1;
    }
    return -1;
  };

  for (let i = 0; i < items.length; i++) {
    const cur = items[i];

    // 1. Adjacent Group + Placement setup blocks.
    if (isGroupSetupItem(cur) && i + 1 < items.length && !hasBoundary(items[i + 1]) && isPositionItem(items[i + 1])) {
      const rows: SidebarRow[] = [];
      const merged: SidebarItem[] = [];
      while (
        i < items.length &&
        (merged.length === 0 || !hasBoundary(items[i])) &&
        (isGroupSetupItem(items[i]) || isPositionItem(items[i]))
      ) {
        rows.push(...(isGroupSetupItem(items[i]) ? items[i].rows.map(stripRowIcon) : items[i].rows));
        merged.push(items[i]);
        i++;
      }
      i--;
      grouped.push({ ...mergeItemIds(merged[0], ...merged.slice(1)), kind: "consequence", rows });
      continue;
    }

    // 2. Scene-opener (`oracle` or `world-event` Keyed Scene): absorb setup rolls/notes up to `=> S##`
    //    and any immediate post-scene `[Weather: ...]` / `[CF...]` setup tags.
    if (
      (isSceneTestOracle(cur) && isSceneStartItem(items, i)) ||
      (cur.kind === "world-event" && cur.rows.some((r) => !!r.scene))
    ) {
      let card: SidebarItem = { ...cur, rows: [...cur.rows] };
      if (!card.rows.some((r) => !!r.scene)) {
        let j = i + 1;
        const absorbed: SidebarItem[] = [];
        while (j < items.length) {
          const next = items[j];
          absorbed.push(next);
          if (next.kind === "consequence" && next.rows.some((r) => !!r.scene)) {
            j++;
            break;
          }
          j++;
        }
        card = {
          ...card,
          ...mergeItemIds(card, ...absorbed),
          rows: [...card.rows, ...absorbed.flatMap((x) => x.rows)],
        };
        i = j - 1;
      }
      // Absorb immediate post-scene setup tags (`=> [Weather: ...]`, `=> [CF-2]`).
      while (i + 1 < items.length && !hasBoundary(items[i + 1]) && isSceneSetupTail(items[i + 1])) {
        i++;
        card = {
          ...card,
          ...mergeItemIds(card, items[i]),
          rows: [...card.rows, ...items[i].rows.map(stripRowIcon)],
        };
      }
      grouped.push(card);
      continue;
    }

    // 2b. Roll-less, prose-less `@` prompt action (`@(Party) Ask Harold...`) immediately followed
    //     by 1+ non-scene `?` oracle cards → join into one prompt + oracle card.
    if (
      cur.kind === "action" &&
      !inCombatIds.has(cur.id) &&
      cur.rows.length === 1 &&
      isZeroMechanicAction(cur) &&
      i + 1 < items.length &&
      !hasBoundary(items[i + 1]) &&
      items[i + 1].kind === "oracle" &&
      !isSceneStartItem(items, i + 1)
    ) {
      let card: SidebarItem = { ...cur, kind: "oracle", rows: [...cur.rows] };
      let j = i + 1;
      while (j < items.length && !hasBoundary(items[j]) && items[j].kind === "oracle" && !isSceneStartItem(items, j)) {
        const hadProse = itemHasProseConsequence(card);
        if (hadProse) break;
        card = { ...card, ...mergeItemIds(card, items[j]), rows: [...card.rows, ...items[j].rows] };
        j++;
        // Also absorb a trailing bookkeeping/consequence line directly attached to the chained oracles
        // (e.g. `=> [Characters+ Doon; Gilta]` followed by `=> I walked out...`).
        while (
          !itemHasProseConsequence(card) &&
          j < items.length &&
          !hasBoundary(items[j]) &&
          items[j].kind === "consequence" &&
          !items[j].rows.some((r) => !!r.scene) &&
          !isGroupSetupItem(items[j]) &&
          !isPositionItem(items[j])
        ) {
          card = {
            ...card,
            ...mergeItemIds(card, items[j]),
            rows: [...card.rows, ...(isBookkeepingItem(items[j]) ? items[j].rows.map(stripRowIcon) : items[j].rows)],
            pureProse: undefined,
          };
          j++;
        }
      }
      i = j - 1;
      grouped.push(card);
      continue;
    }

    // 3. Standalone / paired `d:` check & hoard-roll beats (outside combat `R(...)` turns, which
    //    `withRoundEconomy` groups by combatant).
    if (cur.kind === "roll" && !inCombatIds.has(cur.id)) {
      const merged: SidebarItem[] = [cur];
      const rows: SidebarRow[] = [...cur.rows];
      let j = i + 1;
      while (j < items.length && !hasBoundary(items[j]) && items[j].kind === "roll") {
        rows.push(...items[j].rows);
        merged.push(items[j]);
        j++;
      }
      const compactRows = collapseNumberedBatchRolls(rows);
      let card: SidebarItem = { ...mergeItemIds(cur, ...merged.slice(1)), kind: "roll", rows: compactRows };
      while (j < items.length && !hasBoundary(items[j])) {
        const next = items[j];
        const nextIsMidRule =
          next.kind === "rule" &&
          !hasProseBoundary(next) &&
          j + 1 < items.length &&
          !hasBoundary(items[j + 1]) &&
          (items[j + 1].kind === "consequence" || items[j + 1].kind === "roll") &&
          !items[j + 1].rows.some((r) => !!r.scene) &&
          !isBookkeepingItem(items[j + 1]);
        const nextIsMidNote = next.kind === "meta" && next.rows[0]?.metaKind === "note" && !hasProseBoundary(next);
        if (isAttachedRuleOrEffect(card, next) || nextIsMidRule || nextIsMidNote) {
          card = { ...card, ...mergeItemIds(card, next), rows: [...card.rows, ...next.rows] };
          j++;
          continue;
        }
        if (
          next.kind === "consequence" &&
          !next.rows.some((r) => !!r.scene) &&
          !isBookkeepingItem(next) &&
          !isGroupSetupItem(next) &&
          !isPositionItem(next)
        ) {
          card = { ...card, ...mergeItemIds(card, next), rows: [...card.rows, ...next.rows], pureProse: undefined };
          j++;
          // Pair a second `=>` outcome when 2+ distinct checks were made (e.g. Lilith + Jacqui History checks).
          if (
            compactRows.length >= 2 &&
            j < items.length &&
            !hasBoundary(items[j]) &&
            items[j].kind === "consequence" &&
            !items[j].rows.some((r) => !!r.scene) &&
            !isBookkeepingItem(items[j])
          ) {
            card = { ...card, ...mergeItemIds(card, items[j]), rows: [...card.rows, ...items[j].rows] };
            j++;
          }
          break;
        }
        // Lead-in check with no prose consequence of its own (`d: Jacqui: Insight...`) followed
        // immediately by the `?` oracle question(s) it unlocks → join into one card.
        if (!itemHasProseConsequence(card) && next.kind === "oracle" && !isSceneStartItem(items, j)) {
          card = { ...card, kind: "oracle", ...mergeItemIds(card, next), rows: [...card.rows, ...next.rows] };
          j++;
          while (
            !itemHasProseConsequence(card) &&
            j < items.length &&
            !hasBoundary(items[j]) &&
            items[j].kind === "oracle" &&
            !isSceneStartItem(items, j)
          ) {
            card = { ...card, ...mergeItemIds(card, items[j]), rows: [...card.rows, ...items[j].rows] };
            j++;
          }
          break;
        }
        break;
      }
      i = j - 1;
      // If the preceding substantive grouped item is a roll-less `action` split across spoken dialogue
      // (`@(Jacqui) Presents us...` -> dialogue/prose -> `d: Jacqui · Persuasion`, or `@(Party) Asks Harold...`
      // -> dialogue -> `d: Harold's account...`), fold this roll beat directly into that action card!
      const prevIdx = findPrevSubstantiveIdx(cur);
      const prev = prevIdx >= 0 ? grouped[prevIdx] : undefined;
      const prevActor = prev?.kind === "action" ? prev.rows[0]?.actor : undefined;
      const rollActor =
        card.rows[0]?.actor ?? card.rows[0]?.content.match(/^([A-Z][\w' -]{1,20})\s*(?:·|:)/)?.[1]?.trim();
      const prevHasRoll = prev?.rows.some((r) => r.rollable);
      const prevUnresolved = !!prev && prev.kind === "action" && !prevHasRoll && isZeroMechanicAction(prev);
      const sameOrPartyActor =
        !!prevActor &&
        (/^party$/i.test(prevActor.trim()) || !rollActor || combatantKey(prevActor) === combatantKey(rollActor));
      if (prev && prevIdx >= 0 && prevUnresolved && sameOrPartyActor) {
        // Keep pooling subsequent rolls/consequences in the same party questioning beat (e.g. Harold's 3 rolls).
        let combined: SidebarItem = {
          ...prev,
          ...mergeItemIds(prev, card),
          rows: [...prev.rows, ...card.rows],
        };
        while (
          /^party$/i.test(prevActor!.trim()) &&
          i + 1 < items.length &&
          !hasBoundary(items[i + 1]) &&
          (items[i + 1].kind === "roll" ||
            (items[i + 1].kind === "consequence" &&
              !items[i + 1].rows.some((r) => !!r.scene) &&
              !isBookkeepingItem(items[i + 1]) &&
              !isGroupSetupItem(items[i + 1]) &&
              !isPositionItem(items[i + 1])))
        ) {
          i++;
          if (dropPureProse && items[i].pureProse) continue;
          combined = {
            ...combined,
            ...mergeItemIds(combined, items[i]),
            rows: [...combined.rows, ...items[i].rows],
          };
        }
        grouped[prevIdx] = combined;
      } else {
        grouped.push(card);
      }
      continue;
    }

    // 4. Consecutive `tbl:` subtable rolls on the same source table (+ immediate outcomes) → one haul card.
    if (cur.kind === "table") {
      const tableSource = (it: SidebarItem) => it.rows[0]?.content.split(/\s+/)[0]?.toLowerCase() ?? "";
      const baseSource = tableSource(cur);
      let card: SidebarItem = { ...cur, rows: [...cur.rows] };
      let j = i + 1;
      const takeOutcome = () => {
        if (
          j < items.length &&
          !hasBoundary(items[j]) &&
          items[j].kind === "consequence" &&
          !items[j].rows.some((r) => !!r.scene) &&
          !isBookkeepingItem(items[j])
        ) {
          card = { ...card, ...mergeItemIds(card, items[j]), rows: [...card.rows, ...items[j].rows] };
          j++;
        }
      };
      takeOutcome();
      while (
        j < items.length &&
        !hasBoundary(items[j]) &&
        items[j].kind === "table" &&
        tableSource(items[j]) === baseSource
      ) {
        card = { ...card, ...mergeItemIds(card, items[j]), rows: [...card.rows, ...items[j].rows] };
        j++;
        takeOutcome();
      }
      i = j - 1;
      grouped.push(card);
      continue;
    }

    // 5. Fold attached `(rule:)` / `(effect:)` / mid-beat `(note:)` annotations into the preceding card,
    //    AND if an `action` was split from its `=>` consequence by that rule/note or by spoken dialogue
    //    (`@(Kowyn) Mourns...` -> `N(Egil): ...` -> `=> Kowyn slipped out... [Luck+1]`), reunite the
    //    consequence with the action!
    const prevIdx = findPrevSubstantiveIdx(cur);
    const prev = prevIdx >= 0 ? grouped[prevIdx] : undefined;
    const prevHasConsequence =
      !!prev && prev.rows.some((r) => !!r.icon && "lucide" in r.icon && r.icon.lucide === "CornerDownRight");
    const isMidBeatRule =
      cur.kind === "rule" &&
      !hasProseBoundary(cur) &&
      !!prev &&
      (prev.kind === "action" || prev.kind === "roll") &&
      !prevHasConsequence &&
      i + 1 < items.length &&
      !hasBoundary(items[i + 1]) &&
      (items[i + 1].kind === "consequence" || items[i + 1].kind === "roll") &&
      !items[i + 1].rows.some((r) => !!r.scene) &&
      !isBookkeepingItem(items[i + 1]);
    const isMidBeatNote =
      cur.kind === "meta" &&
      cur.rows[0]?.metaKind === "note" &&
      !hasProseBoundary(cur) &&
      !!prev &&
      (prev.kind === "action" || prev.kind === "roll") &&
      !prevHasConsequence;
    if ((isAttachedRuleOrEffect(prev, cur) || isMidBeatRule || isMidBeatNote) && prevIdx >= 0) {
      let updated: SidebarItem = { ...prev!, ...mergeItemIds(prev!, cur), rows: [...prev!.rows, ...cur.rows] };
      if (
        i + 1 < items.length &&
        !hasBoundary(items[i + 1]) &&
        (prev!.kind === "action" || prev!.kind === "roll") &&
        items[i + 1].kind === "consequence" &&
        !items[i + 1].rows.some((r) => !!r.scene) &&
        !isBookkeepingItem(items[i + 1])
      ) {
        i++;
        updated = {
          ...updated,
          ...mergeItemIds(updated, items[i]),
          rows: [...updated.rows, ...items[i].rows],
          pureProse: undefined,
        };
      }
      grouped[prevIdx] = updated;
      continue;
    }
    if (
      prev?.kind === "action" &&
      prevIdx >= 0 &&
      !inCombatIds.has(prev.id) &&
      (!prevHasConsequence || isZeroMechanicAction(prev)) &&
      !prev.rows[0].pills.some((p) => p.kind === "move") &&
      cur.kind === "consequence" &&
      !(dropPureProse && cur.pureProse) &&
      !cur.rows.some((r) => !!r.scene) &&
      !isBookkeepingItem(cur) &&
      !isGroupSetupItem(cur) &&
      !isPositionItem(cur) &&
      !consequenceBelongsToOtherPc(prev.rows[0]?.actor, cur)
    ) {
      grouped[prevIdx] = {
        ...prev,
        ...mergeItemIds(prev, cur),
        rows: [...prev.rows, ...cur.rows],
        pureProse: undefined,
      };
      continue;
    }

    grouped.push(cur);
  }

  // Filter unmerged `pureProse` consequences and zero-mechanic narrative `@` cards in multi-segment
  // logs (keeping combat actions and 1-row `@(Party)` group openers for `withPartyGroups`), propagating boundaries.
  const filteredGrouped: SidebarItem[] = [];
  {
    let carryBoundary = false;
    for (const it of grouped) {
      const isPartyGroupOpener =
        it.kind === "action" && it.rows.length === 1 && /^party$/i.test((it.rows[0]?.actor ?? "").trim());
      const dropIt =
        dropPureProse &&
        (!!it.pureProse || (!inCombatIds.has(it.id) && !isPartyGroupOpener && isZeroMechanicAction(it)));
      if (dropIt) {
        if (boundaryIds.has(it.id)) carryBoundary = true;
        continue;
      }
      if (carryBoundary) {
        boundaryIds.add(it.id);
        carryBoundary = false;
      }
      filteredGrouped.push(it);
    }
  }

  // Pass 2: coalesce consecutive bookkeeping items; attach to the following scene-start card
  // when at the very start of the log (carryover header) or when pure dial/weather scene setup;
  // fold trailing scene-end `[Threads+]`/`[Characters+]` updates into the footer of the
  // immediately preceding visible card in the same scene (never across a scene boundary).
  const merged: SidebarItem[] = [];
  for (let i = 0; i < filteredGrouped.length; i++) {
    if (!isBookkeepingItem(filteredGrouped[i])) {
      merged.push(filteredGrouped[i]);
      continue;
    }
    const pending: SidebarItem[] = [];
    while (
      i < filteredGrouped.length &&
      (pending.length === 0 || !hasBoundary(filteredGrouped[i])) &&
      isBookkeepingItem(filteredGrouped[i])
    ) {
      pending.push(filteredGrouped[i]);
      i++;
    }
    const hasPriorNarrativeItems = merged.some((m) => m.kind !== "meta");
    const hasListUpdates = pending.some((p) => p.rows.some((r) => r.pills.some((pill) => pill.kind === "list")));
    const attachToScene =
      i < filteredGrouped.length &&
      isSceneStartItem(filteredGrouped, i) &&
      (!hasPriorNarrativeItems || !hasListUpdates);
    if (attachToScene) {
      const target = filteredGrouped[i];
      const absorbed = pending.flatMap((p) => p.rows.map(stripRowIcon));
      merged.push({
        ...target,
        ...mergeItemIds(target, ...pending),
        rows: [...absorbed, ...target.rows],
      });
      continue;
    }
    const atSceneEnd =
      i >= filteredGrouped.length || isSceneStartItem(filteredGrouped, i) || hasBoundary(filteredGrouped[i]);
    const prevVisible = merged[merged.length - 1];
    if (
      hasListUpdates &&
      atSceneEnd &&
      !hasBoundary(pending[0]) &&
      prevVisible &&
      prevVisible.kind !== "meta" &&
      prevVisible.kind !== "round" &&
      !isBookkeepingItem(prevVisible)
    ) {
      const absorbed = pending.flatMap((p) => p.rows.map(stripRowIcon));
      merged[merged.length - 1] = {
        ...prevVisible,
        ...mergeItemIds(prevVisible, ...pending),
        rows: [...prevVisible.rows, ...absorbed],
      };
      i--;
      continue;
    }
    if (pending.length > 1) {
      const [first, ...rest] = pending;
      merged.push({
        ...first,
        ...mergeItemIds(first, ...rest),
        rows: [...first.rows, ...rest.flatMap((p) => p.rows.map(stripRowIcon))],
      });
    } else {
      merged.push(pending[0]);
    }
    i--;
  }

  const normalized = merged.map((item) => ({
    ...item,
    rows: item.rows.map((row) => (row.pills.length > 1 ? { ...row, pills: coalescePills(row.pills) } : row)),
  }));
  return enrichJourneyCards(normalized);
}

const capitalize = (s: string) => (s ? s[0].toUpperCase() + s.slice(1) : s);
const isRollRow = (r: SidebarRow) => !!r.rollable && !r.detail;
const rollLabelOf = (r: SidebarRow) => (r.content.split("|")[0] ?? "").trim();

function rowCheckResult(r: SidebarRow): { ok: boolean; margin?: number; stoodIn?: boolean } | undefined {
  const trailing = r.content.match(/(?:->|→)\s*(\S.*)$/)?.[1];
  const raw = (r.derivedResult ?? trailing ?? "").trim();
  if (!/^(success|fail)/i.test(raw)) return undefined;
  const total = r.content.match(/=\s*(\d+)\s+vs\b/)?.[1];
  const dc = r.content.match(/\bvs\s+(?:DC\s+)?(\d+)/i)?.[1];
  return {
    ok: /^success/i.test(raw),
    ...(total && dc ? { margin: Number(total) - Number(dc) } : {}),
    ...(raw && /\bstands\s+in\b/i.test(raw) ? { stoodIn: true } : {}),
  };
}

function updateMatchingPill(
  rows: SidebarRow[],
  match: (p: SidebarPill) => boolean,
  updater: (p: SidebarPill) => SidebarPill
): boolean {
  for (let i = 0; i < rows.length; i++) {
    const idx = rows[i].pills.findIndex(match);
    if (idx >= 0) {
      const nextPills = [...rows[i].pills];
      nextPills[idx] = updater(nextPills[idx]);
      rows[i] = { ...rows[i], pills: nextPills };
      return true;
    }
  }
  return false;
}

function setVerdictRow(rows: SidebarRow[], verdict: SidebarRow): void {
  const existing = rows.findIndex((r) => !!r.verdict);
  if (existing >= 0) rows[existing] = verdict;
  else rows.push(verdict);
}

const isJePill = (p: SidebarPill) => p.dialKey?.toUpperCase() === "JE" || /^encounters left$/i.test(p.name);
const isJdPill = (p: SidebarPill) => p.dialKey?.toUpperCase() === "JD" || /^journey difficulty$/i.test(p.name);

/**
 * Enrich journey cards (Travel, Encounter lead/group, Journey's End, Short rest on the road)
 * natively from their own rolls & pills — and absorb any legacy `(rule: …)` summaries from
 * older logs into the same compact pill qualifiers, effect badges, and semantic verdict rows.
 * Idempotent: safe to run both after `mergeSidebarItems` and again after `withCheckResults`.
 */
export function enrichJourneyCards(items: SidebarItem[]): SidebarItem[] {
  return items.map(enrichJourneyCard);
}

function enrichJourneyCard(item: SidebarItem): SidebarItem {
  if (item.rows.length === 0) return item;
  const head = item.rows[0]?.content ?? "";

  // 1. Travel stage & Preparations: Preparations → JD pill delta + effect chips; Group Travel Check → JE pill breakdown.
  if (
    item.kind === "action" &&
    (/^Travels to\b/i.test(head) ||
      /^Preparations\b/i.test(head) ||
      item.rows.some((r) => isRollRow(r) && /^Prepare\s*·/i.test(rollLabelOf(r))))
  ) {
    const legacyPreps: string[] = [];
    const legacyGtc: string[] = [];
    const rows: SidebarRow[] = [];
    for (const r of item.rows) {
      if (r.rule && /^Preparations\b/i.test(r.content)) {
        legacyPreps.push(r.content);
        continue;
      }
      if (r.rule && /^Group Travel Check\b/i.test(r.content)) {
        legacyGtc.push(r.content);
        continue;
      }
      rows.push(r);
    }

    const prepRows = rows.filter((r) => isRollRow(r) && /^Prepare\s*·/i.test(rollLabelOf(r)));
    const roleRows = rows.filter((r) => isRollRow(r) && !/^Prepare\s*·/i.test(rollLabelOf(r)));
    let prepsPending = false;

    if (legacyPreps.length > 0) {
      const raw = legacyPreps[legacyPreps.length - 1];
      if (/before them\s*$/i.test(raw)) {
        prepsPending = true;
        updateMatchingPill(rows, isJdPill, (p) => ({ ...p, detail: "awaiting preparations", title: raw }));
      } else {
        const pm = raw.match(
          /^Preparations\s*·\s*(?:(.+?)\s*·\s*)?Journey Difficulty\s+(\d+)\s*(?:→|->)\s*(\d+)(\s*\([^)]+\))?(?:\s*·\s*(.+))?$/i
        );
        if (pm) {
          const how = pm[1]?.trim();
          const base = pm[2];
          const dc = pm[3];
          const floor = pm[4]?.trim().replace(/^\(|\)$/g, "");
          const benefits = pm[5]?.trim();
          const detail = [how, floor].filter(Boolean).join(", ") || undefined;
          const updatedJd = updateMatchingPill(rows, isJdPill, (p) => ({
            ...p,
            value: base !== dc ? `${base} → ${dc}` : dc,
            ...(detail ? { detail } : {}),
            title: raw,
          }));
          if (!updatedJd && base !== dc) {
            rows[rows.length - 1] = {
              ...rows[rows.length - 1],
              pills: [
                ...rows[rows.length - 1].pills,
                {
                  name: "Journey Difficulty",
                  value: `${base} → ${dc}`,
                  kind: "dial",
                  dialKey: "JD",
                  ...(detail ? { detail } : {}),
                  title: raw,
                },
              ],
            };
          }
          if (benefits) {
            for (const entry of benefits.split(/;\s*/)) {
              const bm = entry.match(/^([^:]+):\s*(.+)$/);
              if (!bm) continue;
              const name = bm[1].trim();
              const already = rows.some((r) => r.effect && r.effect.name.toLowerCase() === name.toLowerCase());
              if (!already) {
                rows.push({
                  icon: { glyph: "+" },
                  label: "Effect",
                  content: `Party · ${name} · ${bm[2].trim()} · until journey's end`,
                  effect: { active: true, who: "Party", name, detail: bm[2].trim(), until: "until journey's end" },
                  pills: [],
                });
              }
            }
          }
        }
      }
    } else if (prepRows.length > 0) {
      const prepResults = prepRows.map((r) => ({
        name: rollLabelOf(r)
          .replace(/^Prepare\s*·\s*/i, "")
          .trim(),
        res: rowCheckResult(r),
      }));
      if (prepResults.some((x) => !x.res)) {
        prepsPending = true;
        updateMatchingPill(rows, isJdPill, (p) => ({ ...p, detail: "awaiting preparations" }));
      } else {
        let delta = 0;
        const parts: string[] = [];
        for (const { name, res } of prepResults) {
          const prep = preparationOf(name);
          if (!prep || !res) continue;
          const d = res.ok ? (prep.success ?? 0) + ((res.margin ?? 0) >= 5 ? (prep.by5 ?? 0) : 0) : (prep.failure ?? 0);
          delta += d;
          if (d) parts.push(`${prep.name} ${d < 0 ? `−${-d}` : `+${d}`}`);
        }
        if (delta !== 0) {
          const detail = parts.join(", ");
          updateMatchingPill(rows, isJdPill, (p) => {
            const dc = /^\d+$/.test(p.value ?? "") ? Number(p.value) : undefined;
            if (dc != null && dc > MIN_DIFFICULTY) {
              return { ...p, value: `${dc - delta} → ${dc}`, detail };
            }
            return { ...p, detail: dc === MIN_DIFFICULTY ? `${detail}, min ${MIN_DIFFICULTY}` : detail };
          });
        }
      }
    }

    const legacyLength = legacyGtc
      .map((s) => s.match(/\b(Short|Medium|Long|Very Long)\s+journey\b/i)?.[1] as JourneyLength | undefined)
      .find(Boolean);
    const length = legacyLength ?? journeyLengthOf(head);
    const roleResults = roleRows.map(rowCheckResult);
    const allRolesJudged = roleRows.length > 0 && roleResults.every((r): r is NonNullable<typeof r> => !!r);

    if (allRolesJudged && !prepsPending) {
      const g = groupTravelOutcome(
        roleResults.map((r) => r.ok),
        length
      );
      const base = BASE_ENCOUNTERS[length];
      const step = g.change === 0 ? `base ${base}` : `base ${base} ${g.change > 0 ? "+" : "−"} ${Math.abs(g.change)}`;
      const detail = `${g.succeeded}/${g.checks} passed · ${step}`;
      const many = g.encounters === 1 ? "encounter" : "encounters";
      const sum =
        g.change === 0
          ? `${g.encounters}`
          : `${base} ${g.change > 0 ? "+" : "−"}${Math.abs(g.change)} = ${g.encounters}`;
      const title = `${length} journey · ${g.succeeded} of ${g.checks} succeeded (${g.outcome}): ${sum} ${many}`;
      const updatedJe = updateMatchingPill(rows, isJePill, (p) => ({ ...p, detail, title }));
      if (!updatedJe) {
        const polarity: "good" | "bad" | "neutral" = g.change < 0 ? "good" : g.change > 0 ? "bad" : "neutral";
        setVerdictRow(rows, {
          icon: { glyph: "→" },
          content: `${g.succeeded}/${g.checks} passed · ${length} journey (${sum} ${many})`,
          verdict: polarity,
          pills: [],
        });
      }
    } else if (legacyGtc.length > 0) {
      const raw = legacyGtc[legacyGtc.length - 1];
      const gm = raw.match(
        /^Group Travel Check\s*·\s*([^·]+?)\s*·\s*(\d+)\s+of\s+(\d+)\s+succeeded,\s*([^:]+):\s*(.+)$/i
      );
      if (gm) {
        const detail = `${gm[2]}/${gm[3]} passed · ${gm[5].replace(/\s*=\s*\d+\s+encounters?$/i, "").trim()}`;
        const updatedJe = updateMatchingPill(rows, isJePill, (p) => ({ ...p, detail, title: raw }));
        if (!updatedJe) {
          setVerdictRow(rows, {
            icon: { glyph: "→" },
            content: `${gm[2]}/${gm[3]} passed · ${gm[1].trim()} (${gm[5].trim()})`,
            verdict: "neutral",
            pills: [],
          });
        }
      } else if (/before the checks\s*$/i.test(raw)) {
        updateMatchingPill(rows, isJePill, (p) => ({
          ...p,
          detail: prepsPending ? "base · awaiting preparations" : "base · awaiting checks",
          title: raw,
        }));
      }
    } else if (roleRows.length > 0) {
      updateMatchingPill(rows, isJePill, (p) => ({
        ...p,
        detail: prepsPending ? "base · awaiting preparations" : "base · awaiting checks",
      }));
    }

    return { ...item, rows };
  }

  // 2. Encounter lead check: strip repeated prefix, render a semantic verdict row.
  const leadHead =
    item.kind === "action"
      ? head.match(/^Encounter\s*·\s*(.+?):\s*the\s+(Leader|Outrider|Quartermaster|Sentry)'s\s+check\b/i)
      : null;
  if (leadHead) {
    const legacy: string[] = [];
    const rows: SidebarRow[] = [];
    for (const r of item.rows) {
      if (
        r.rule &&
        /^(?:Encounter\s*·|(?:Leader|Outrider|Quartermaster|Sentry)\s+(?:failed|succeeded)\b)/i.test(r.content)
      ) {
        legacy.push(r.content);
        continue;
      }
      rows.push(r);
    }
    const type = encounterOf(leadHead[1]);
    const rollRow = rows.find(isRollRow);
    const r = rollRow ? rowCheckResult(rollRow) : undefined;
    let leadRes: LeadResult | undefined = r
      ? r.ok
        ? (r.margin ?? 0) >= 5
          ? "by5"
          : "success"
        : "failure"
      : undefined;
    const legacyMatch = legacy[legacy.length - 1]?.match(
      /^Encounter\s*·\s*.+?\s*·\s*lead\s*·\s*(success by 5 or more|success|failure)\s*:\s*(.+)$/i
    );
    if (!leadRes && legacyMatch) {
      leadRes =
        legacyMatch[1].toLowerCase() === "success by 5 or more" ? "by5" : (legacyMatch[1].toLowerCase() as LeadResult);
    }
    if (leadRes && type?.lead) {
      const eff = leadEffect(type.lead, leadRes);
      const polarity: "good" | "bad" | "neutral" =
        leadRes === "failure" ? "bad" : leadRes === "by5" || type.lead.effect !== "vantage" ? "good" : "neutral";
      setVerdictRow(rows, {
        icon: { glyph: "→" },
        content: capitalize(eff.text),
        verdict: polarity,
        pills: [],
      });
    } else if (legacyMatch) {
      setVerdictRow(rows, {
        icon: { glyph: "→" },
        content: capitalize(legacyMatch[2].trim()),
        verdict: legacyMatch[1].toLowerCase() === "failure" ? "bad" : "good",
        pills: [],
      });
    }
    return { ...item, rows };
  }

  // 3. Encounter group check: compact tally + stand-in + tier verdict, no `RULE` chrome.
  const groupHead =
    item.kind === "action"
      ? head.match(
          /^Encounter\s*·\s*(.+?)(?:\s+\((\w+)\s+it\))?:\s*the\s+group\s+check(?:\s+\(the\s+\w+,\s*(.+?),\s*may\s+stand\s+in\))?\b/i
        )
      : null;
  if (groupHead) {
    const legacy: string[] = [];
    const rows: SidebarRow[] = [];
    for (const r of item.rows) {
      if (r.rule && /^Encounter\s*·/i.test(r.content)) {
        legacy.push(r.content);
        continue;
      }
      rows.push(r);
    }
    const type = encounterOf(groupHead[1]);
    const check = type ? groupOf(type, groupHead[2]) : undefined;
    const rollRows = rows.filter(isRollRow);
    const parsed = rollRows.map((row) => ({ row, who: row.actor ?? rollLabelOf(row), res: rowCheckResult(row) }));
    const allJudged = parsed.length > 0 && parsed.every((p) => !!p.res);

    if (type && check && allJudged) {
      if (check.individual) {
        const failed = parsed.filter((p) => !p.res!.ok).map((p) => p.who);
        const hasExhPill = rows.some((r) => r.pills.some((p) => /exhaustion/i.test(p.name)));
        const text =
          failed.length === 0
            ? "Everyone endures it"
            : hasExhPill
              ? `${parsed.length - failed.length}/${parsed.length} endured`
              : `${failed.join(", ")} ${failed.length === 1 ? check.individual.failure.text : check.individual.failure.text.replace(/^gains/, "each gain")}`;
        setVerdictRow(rows, {
          icon: { glyph: "→" },
          content: text,
          verdict: failed.length === 0 ? "good" : "bad",
          pills: [],
        });
      } else {
        const results = parsed.map((p) => ({ who: p.who, ok: p.res!.ok, stoodIn: !!p.res!.stoodIn }));
        let succeeded = results.filter((r) => r.ok || r.stoodIn).length;
        let standInWho = results.find((r) => r.stoodIn)?.who;
        if (!standInWho && check.replacer && groupHead[3]) {
          const holder = groupHead[3].trim();
          const theirs = results.find((r) => r.who.toLowerCase() === holder.toLowerCase());
          const failedOther = results.find((r) => !r.ok && r.who.toLowerCase() !== holder.toLowerCase());
          if (
            theirs?.ok &&
            failedOther &&
            tierOf(succeeded + 1, results.length) !== tierOf(succeeded, results.length)
          ) {
            succeeded++;
            standInWho = failedOther.who;
            failedOther.ok = true;
          }
        }
        const tier = tierOf(succeeded, results.length);
        const eff = check.tiers[tier] ?? (tier === "all" ? check.tiers.most : check.tiers.few);
        const parts = [`${succeeded}/${results.length} succeeded`];
        if (standInWho && check.replacer) parts.push(`${check.replacer} stood in for ${standInWho}`);
        if (eff.text) parts.push(capitalize(eff.text));
        if (eff.failed) {
          const stillFailed = results.filter((r) => !r.ok && !r.stoodIn).map((r) => r.who);
          if (stillFailed.length)
            parts.push(`${stillFailed.join(", ")} ${stillFailed.length === 1 ? "is" : "are"} ${eff.failed}`);
        }
        const polarity: "good" | "bad" | "neutral" =
          tier === "all" || tier === "most"
            ? "good"
            : tier === "none"
              ? "bad"
              : eff.failed || eff.encounters || eff.each?.some((t) => /-/.test(t))
                ? "bad"
                : "neutral";
        setVerdictRow(rows, {
          icon: { glyph: "→" },
          content: parts.join(" · "),
          verdict: polarity,
          pills: [],
        });
      }
    } else if (legacy.length > 0 && !/before the checks\s*$/i.test(legacy[legacy.length - 1])) {
      const stripped = legacy[legacy.length - 1]
        .replace(/^Encounter\s*·\s*[^·]+(?:\s*·\s*(?:Track|Avoid))?\s*·\s*/i, "")
        .trim();
      if (stripped) {
        setVerdictRow(rows, { icon: { glyph: "→" }, content: capitalize(stripped), verdict: "neutral", pills: [] });
      }
    }
    return { ...item, rows };
  }

  // 4. Journey's End: enrich Arrival roll tier + compact non-redundant save tally.
  //    Never match `(effect: … until journey's end)` rows — only the header, roll labels, or Journey's End rule.
  const isJourneysEndCard =
    (item.kind === "action" || item.kind === "oracle" || item.kind === "roll") &&
    (/\b(?:Arrives at the journey's end|Abandons the journey|The journey fails catastrophically|journey's end)\b/i.test(
      head
    ) ||
      item.rows.some((r) => isRollRow(r) && /\bjourney's toll\b/i.test(r.content)) ||
      item.rows.some((r) => r.rule && /^Journey's End\b/i.test(r.content)));
  if (isJourneysEndCard) {
    const legacy: string[] = [];
    const rows: SidebarRow[] = [];
    for (const r of item.rows) {
      if (r.rule && /^Journey's End\b/i.test(r.content)) {
        legacy.push(r.content);
        continue;
      }
      rows.push(r);
    }
    if (/fails catastrophically/i.test(head)) {
      const hasPills = rows.some((r) => r.pills.length > 0);
      if (!hasPills) {
        setVerdictRow(rows, {
          icon: { glyph: "→" },
          content: "Party broken · each gains a level of exhaustion",
          verdict: "bad",
          pills: [],
        });
      }
      return { ...item, rows };
    }
    const arrive = !/\bAbandons\b/i.test(head) && !legacy.some((s) => /\babandon\b/i.test(s));
    for (let i = 0; i < rows.length; i++) {
      if (isRollRow(rows[i]) && /\bArrival\b/i.test(rollLabelOf(rows[i])) && !/(?:->|→)/.test(rows[i].content)) {
        const v = rows[i].content.match(/=\s*(\d+)\s*$/)?.[1];
        if (v) rows[i] = { ...rows[i], content: `${rows[i].content} → ${arrivalOf(Number(v)).name}` };
      }
    }
    const saveRows = rows.filter((r) => isRollRow(r) && !/\bArrival\b/i.test(rollLabelOf(r)));
    const parsedSaves = saveRows.map((row) => ({
      who: row.actor ?? rollLabelOf(row).split(/\s*[·:]\s*/)[0],
      res: rowCheckResult(row),
    }));
    if (parsedSaves.length > 0 && parsedSaves.every((s) => !!s.res)) {
      const passed = parsedSaves.filter((s) => s.res!.ok).map((s) => s.who);
      const failed = parsedSaves.filter((s) => !s.res!.ok).map((s) => s.who);
      const hasTempHpPill = rows.some((r) =>
        r.pills.some((p) => /temp hp/i.test(p.value ?? "") || /temp hp/i.test(p.name))
      );
      const parts = [`${passed.length}/${parsedSaves.length} saves succeeded`];
      if (arrive && passed.length > 0 && !hasTempHpPill) {
        parts.push(`${passed.join(", ")} ${passed.length === 1 ? "gains" : "gain"} temp HP equal to level`);
      }
      const polarity: "good" | "bad" | "neutral" =
        failed.length === 0 ? "good" : passed.length === 0 ? "bad" : "neutral";
      setVerdictRow(rows, { icon: { glyph: "→" }, content: parts.join(" · "), verdict: polarity, pills: [] });
    } else if (legacy.length > 0 && !/before the saves\s*$/i.test(legacy[legacy.length - 1])) {
      const stripped = legacy[legacy.length - 1].replace(/^Journey's End\s*·\s*(?:arrive|abandon)\s*·\s*/i, "").trim();
      if (stripped) {
        setVerdictRow(rows, { icon: { glyph: "→" }, content: capitalize(stripped), verdict: "neutral", pills: [] });
      }
    }
    return { ...item, rows };
  }

  // 5. Short rest on the road: absorb legacy rule row and qualify the JE+1 pill
  //    (works both on standalone `@(Party) Short rest…` and unified `withPartyGroups` cards).
  const partyRestPill = item.rows[0]?.pills.find((p) => p.kind === "multiattack" && /^Short rest\b/i.test(p.name));
  if (item.kind === "action" && (/^Short rest\b/i.test(head) || !!partyRestPill)) {
    let roadRest =
      /^Short rest on the road\b/i.test(head) || /^Short rest on the road\b/i.test(partyRestPill?.name ?? "");
    const rows: SidebarRow[] = [];
    for (const r of item.rows) {
      if (r.rule && /^Short rest on the road\b/i.test(r.content)) {
        roadRest = true;
        continue;
      }
      rows.push(r);
    }
    if (roadRest) {
      updateMatchingPill(rows, isJePill, (p) => ({
        ...p,
        detail: "road rest",
        title: "Short rest on the road · once a journey: one more encounter",
      }));
      return { ...item, rows };
    }
  }

  return item;
}

// Re-export so the prose view can summarize rolls from one module.
export { summarizeRoll };

/** Give each action's actor pill the page it links to — the actor's sheet or
 *  statblock, as `pageOf` finds it from the name the log writes — and a damage
 *  row's target written plainly (`Talon`) a link to theirs (`[[Talon Pallton|Talon]]`). */
export function withActorPages(items: SidebarItem[], pageOf: (actor: string) => string | undefined): SidebarItem[] {
  const linkTarget = (target: string): string => {
    if (target.includes("[[")) return target;
    const page = pageOf(target);
    if (!page) return target;
    return page === target ? `[[${page}]]` : `[[${page}|${target}]]`;
  };
  return items.map((item) => {
    const rows = item.rows.map((row) => {
      let updated = row;
      if (updated.actorPill && !updated.actorPill.page) {
        const page = pageOf(updated.actorPill.label);
        if (page) updated = { ...updated, actorPill: { ...updated.actorPill, page } };
      }
      if (updated.leaves) {
        const linked = linkTarget(updated.leaves.target);
        if (linked !== updated.leaves.target) updated = { ...updated, leaves: { ...updated.leaves, target: linked } };
      }
      if (updated.extraLeaves?.length) {
        const nextExtra = updated.extraLeaves.map((ex) => {
          const linked = linkTarget(ex.target);
          return linked !== ex.target ? { ...ex, target: linked } : ex;
        });
        if (nextExtra.some((ex, idx) => ex !== updated.extraLeaves![idx])) {
          updated = { ...updated, extraLeaves: nextExtra };
        }
      }
      return updated;
    });
    return rows.some((r, i) => r !== item.rows[i]) ? { ...item, rows } : item;
  });
}
