/**
 * Tarot / Deck of Many Things spread detection and layout model for Session Log.
 *
 * Pure domain module (no DOM or Obsidian imports): inspects a `SidebarItem`'s
 * generator rows (and optional live `TableRoll` preview) or a stateful deck/hand
 * pill (`Inspiration Hand`, `Encounter Deck`) and extracts structured card slots,
 * Upright/Reversed orientation, signifier + meaning, and spread geometry.
 */

import {
  editableTerms,
  formatDiceValue,
  parseFormulaLine,
  rollDiceFaces,
  termRolledValue,
  termSlotInitial,
  termSlots,
} from "./formula";
import { dieEditKey, resultEditKey, type SidebarItem, type SidebarPill, type SidebarRow } from "./prose-model";

export type CardTableLookup = (ref: string, roll: number) => string | undefined;

export interface CardSpreadEdit {
  dieEdits: Record<string, string>;
  onDieChange: (source: string, raw: string, slot: number, value: string, nth?: number) => void;
}

/** Canonical 66 cards of *The Deck of Many Things* (22 classic + 44 *Deck of Many More Things*). */
export const DECK_OF_MANY_THINGS_CARDS: readonly string[] = [
  "Aberration",
  "Balance",
  "Beast",
  "Book",
  "Bridge",
  "Campfire",
  "Cavern",
  "Celestial",
  "Comet",
  "Construct",
  "Corpse",
  "Crossroads",
  "Donjon",
  "Door",
  "Dragon",
  "Elemental",
  "Euryale",
  "Expert",
  "Fates",
  "Fey",
  "Fiend",
  "Flames",
  "Fool",
  "Gem",
  "Giant",
  "Humanoid",
  "Jester",
  "Key",
  "Knight",
  "Lance",
  "Mage",
  "Map",
  "Maze",
  "Mine",
  "Monstrosity",
  "Moon",
  "Ooze",
  "Path",
  "Pit",
  "Plant",
  "Priest",
  "Prisoner",
  "Puzzle",
  "Ring",
  "Rogue",
  "Ruin",
  "Sage",
  "Shield",
  "Ship",
  "Skull",
  "Staff",
  "Stairway",
  "Star",
  "Statue",
  "Sun",
  "Talons",
  "Tavern",
  "Temple",
  "Throne",
  "Tomb",
  "Tower",
  "Tree",
  "Undead",
  "Void",
  "Warrior",
  "Well",
];

export function cardSlug(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

const CARD_BY_SLUG = new Map<string, string>(DECK_OF_MANY_THINGS_CARDS.map((name) => [cardSlug(name), name]));
const CARD_BY_LOWER = new Map<string, string>(DECK_OF_MANY_THINGS_CARDS.map((name) => [name.toLowerCase(), name]));

export type SpreadLayout = "single" | "pair" | "three" | "cross-5" | "cross-9" | "dungeon" | "row";

export type CardOrientation = "Upright" | "Reversed";

export interface SpreadCard {
  index: number;
  slotLabel: string;
  /** Resolved canonical card name (`"Comet"`), or undefined while facedown/unrolled. */
  cardName?: string;
  /** Asset basename stem (`"comet"` -> `card-comet.webp`). */
  slug?: string;
  /** Upright (0°) or Reversed (180° upside-down; sideways cards place top left vs right). */
  position?: CardOrientation;
  /** Optional signifier category (`"Person"`, `"Creature or Trap"`, `"Place"`, `"Treasure"`, `"Situation"`). */
  signifier?: string;
  /** Signifier description or magic deck effect text. */
  meaning?: string;
  /** Primary die value when rolled. */
  roll?: number;
  /** Linked signifier die summary (`"d10 8"`), when rolled through a chain. */
  subRoll?: string;
  /** True when the row's die has not been rolled yet. */
  unrolled: boolean;
  /** Source line + occurrence + first dice term so clicking a card in live mode can roll/reroll it. */
  rollAction?: () => void;
}

export interface CardSpread {
  layout: SpreadLayout;
  spreadName?: string;
  cards: SpreadCard[];
}

const CARD_TABLE_ID_RE =
  /^#(?:draw-a-card|card-[a-z-]+|dungeon-(?:locations|features|story)|starter-deck|roleplaying-deck|lighthearted-deck|deck-of-horrors|deck-of-many-things(?:-22)?|deck-of-many-more-things|single-card-powers|oddlewin-fortunes|inspiration-hand-draw|encounter-deck-draw)$/i;

const TABLE_REF_RE = /(@?\[\[[^\]\n]+\]\])(#[\w./-]+)?/;

/** True when a `@[[note]]#table` reference targets one of the Deck of Many Things card tables. */
export function isCardTableRef(ref: string): boolean {
  const m = ref.match(TABLE_REF_RE);
  if (!m?.[2]) return false;
  if (CARD_TABLE_ID_RE.test(m[2])) {
    if (m[2].toLowerCase().startsWith("#card-")) {
      return CARD_BY_SLUG.has(m[2].slice(6).toLowerCase());
    }
    return true;
  }
  return false;
}

/** Match a card name by exact name or slug. */
export function canonicalCardName(raw: string): string | undefined {
  const cleaned = raw
    .replace(/^\*\*|\*\*$/g, "")
    .replace(/^\*|\*$/g, "")
    .trim();
  return CARD_BY_LOWER.get(cleaned.toLowerCase()) ?? CARD_BY_SLUG.get(cardSlug(cleaned));
}

function stripWikilinks(text: string): string {
  return text
    .replace(/\[\[([^\][|#]+)(?:#[^\]|\\]+)?(?:\\?\|([^\]]*))?\]\]/g, (_m, target: string, alias?: string) =>
      (alias ?? target.split("/").pop() ?? target).trim()
    )
    .replace(/(\*\*|__)(?=\S)([\s\S]*?\S)\1/g, "$2")
    .replace(/(^|[^\w*])\*(?=\S)([^*\n]*?\S)\*(?![\w*])/g, "$1$2")
    .trim();
}

/**
 * Parse a resolved outcome string (from `readRolled` or `resolveTableRoll`) into
 * card name, Upright/Reversed orientation, signifier, and meaning.
 */
export function parseCardOutcome(
  rawOutcome: string,
  fixedCardFromTable?: string
): Pick<SpreadCard, "cardName" | "slug" | "position" | "signifier" | "meaning" | "subRoll"> {
  const text = rawOutcome.trim();
  if (!text) {
    return fixedCardFromTable ? { cardName: fixedCardFromTable, slug: cardSlug(fixedCardFromTable) } : {};
  }

  let cardName = fixedCardFromTable;
  let body = text;
  let subRoll: string | undefined;

  // Chained linked-table line: `↳ Aberration: Position: Reversed · Signifier: Place · Meaning: … (d10 8)`
  const chainMatch = body.match(/(?:^|\n)\s*↳\s*([^:\n]+):\s*([^\n]+)/);
  if (chainMatch) {
    const candidate = canonicalCardName(chainMatch[1]);
    if (candidate) cardName = candidate;
    body = chainMatch[2].trim();
    const dieTail = body.match(/\s*\((\d*d\d+\s+\d+)\)\s*$/i);
    if (dieTail) {
      subRoll = dieTail[1];
      body = body.slice(0, dieTail.index).trim();
    }
  }

  // Structured signifier columns: `Position: Reversed · Signifier: Place · Meaning: …`
  let position: CardOrientation | undefined;
  let signifier: string | undefined;
  let meaning: string | undefined;

  const posMatch = body.match(/\bPosition:\s*(Upright|Reversed)\b/i);
  if (posMatch) {
    position = (posMatch[1][0].toUpperCase() + posMatch[1].slice(1).toLowerCase()) as CardOrientation;
  }
  const sigMatch = body.match(/\bSignifier:\s*([^·\n]+)/i);
  if (sigMatch) {
    signifier = stripWikilinks(sigMatch[1]);
  }
  const meanMatch = body.match(/\bMeaning:\s*([\s\S]+)$/i);
  if (meanMatch) {
    meaning = stripWikilinks(meanMatch[1]);
  }

  if (!cardName) {
    // Saved wikilink (`[[…#Comet|Comet]]`) or leading card name (`**Comet** — …` / `Comet: …`)
    const plain = stripWikilinks(body);
    const exact = canonicalCardName(plain);
    if (exact) {
      cardName = exact;
    } else {
      const lead = plain.match(/^([A-Za-z]+)(?:\s*(?:[—–:-]|\()\s*([\s\S]+))?$/);
      if (lead) {
        const found = canonicalCardName(lead[1]);
        if (found) {
          cardName = found;
          if (!meaning && lead[2]) meaning = lead[2].replace(/\)\s*$/, "").trim();
        }
      }
    }
  }

  if (!meaning && !posMatch && cardName) {
    const plain = stripWikilinks(body);
    const rest = plain.replace(new RegExp(`^${cardName}\\s*(?:[—–:-]\\s*)?`, "i"), "").trim();
    if (rest && rest.toLowerCase() !== cardName.toLowerCase()) meaning = rest;
  }

  // Fallback orientation inference from d10 sub-roll (`1–5` Upright, `6–10` Reversed)
  if (!position && subRoll) {
    const dm = subRoll.match(/^d10\s+(\d+)$/i);
    if (dm) position = Number(dm[1]) >= 6 ? "Reversed" : "Upright";
  }

  return {
    cardName,
    slug: cardName ? cardSlug(cardName) : undefined,
    position,
    signifier,
    meaning,
    subRoll,
  };
}

function chooseSpreadLayout(cards: SpreadCard[], spreadName?: string): SpreadLayout {
  const n = cards.length;
  const s = (spreadName ?? "").toLowerCase();
  if (n === 1) return "single";
  if (n === 2) return "pair";
  if (n === 3) return "three";
  if (n === 5 && (s.includes("five-card") || cards[0]?.slotLabel === "The Quest")) return "cross-5";
  if (n === 9 && (s.includes("adventure") || cards[0]?.slotLabel === "Party Gathers")) return "cross-9";
  if (s.includes("dungeon")) return "dungeon";
  return "row";
}

function selectedSpreadChoice(rows: SidebarRow[]): string | undefined {
  for (const row of rows) {
    if (!row.detail) continue;
    const m = row.content.match(/\[[^\][]+?\s+-\s+([^\][]*?)\]/);
    if (m?.[1]?.trim()) return m[1].trim();
  }
  return undefined;
}

/**
 * Extract a visual `CardSpread` from a `SidebarItem` when its working lines draw
 * from *The Deck of Many Things* tables, or `null` when it is not a card draw.
 */
export function extractCardSpread(
  item: SidebarItem,
  options?: {
    tableRoll?: CardTableLookup;
    edit?: CardSpreadEdit;
  }
): CardSpread | null {
  const { tableRoll, edit } = options ?? {};
  const spreadName = selectedSpreadChoice(item.rows);
  const cards: SpreadCard[] = [];

  for (const row of item.rows) {
    if (!row.detail) continue;
    const rawSource = row.source ?? row.content;
    const refMatch = rawSource.match(/@?\[\[[^\]\n]+\]\](?:#[\w./-]+)?/);
    if (!refMatch || !isCardTableRef(refMatch[0])) continue;

    const ref = refMatch[0];
    const hashSlug = ref.match(/#card-([a-z-]+)$/i)?.[1];
    const fixedCard = hashSlug ? CARD_BY_SLUG.get(hashSlug.toLowerCase()) : undefined;

    const nth = row.sourceNth ?? 0;
    const arrowIdx = row.content.search(/->|→/);
    const formulaHead = arrowIdx >= 0 ? row.content.slice(0, arrowIdx).trim() : row.content;
    const savedResult =
      arrowIdx >= 0
        ? row.content
            .slice(arrowIdx)
            .replace(/^(?:->|→)\s*/, "")
            .trim()
        : "";
    const formula = parseFormulaLine(formulaHead, { vars: row.vars, refs: row.refs })?.[0];
    const diceTerm = formula ? editableTerms(formula).find((t) => t.kind === "dice") : undefined;

    let roll: number | undefined;
    if (diceTerm) {
      const slots = Array.from({ length: termSlots(diceTerm) }, (_, idx) =>
        edit && row.source
          ? (edit.dieEdits[dieEditKey(row.source, diceTerm.raw, idx, nth)] ?? termSlotInitial(diceTerm, idx))
          : termSlotInitial(diceTerm, idx)
      );
      roll = termRolledValue(diceTerm, slots);
    }

    // Outcome priority:
    // 1. User's explicit result edit
    // 2. `tableRoll(ref, roll)` (which follows linked signifier tables even after saving!)
    // 3. Saved text after `->`
    let rawOutcome = "";
    const explicitEdit = edit && row.source ? edit.dieEdits[resultEditKey(row.source, nth)] : undefined;
    if (explicitEdit != null && explicitEdit.trim() !== "") {
      rawOutcome = explicitEdit;
    } else if (roll != null && tableRoll) {
      rawOutcome = tableRoll(ref, roll) ?? savedResult;
    } else if (roll != null) {
      rawOutcome = savedResult;
    }

    const parsed = roll != null ? parseCardOutcome(rawOutcome, fixedCard) : {};
    // For `#card-<slug>` before rolling d10, we know the card name, though it's still unrolled for orientation.
    const unrolled = roll == null;
    const rollAction =
      edit && row.source && diceTerm
        ? () => {
            edit.onDieChange(row.source!, diceTerm.raw, 0, formatDiceValue(diceTerm, rollDiceFaces(diceTerm)), nth);
          }
        : undefined;

    cards.push({
      index: cards.length,
      slotLabel: row.label ?? `Card ${cards.length + 1}`,
      cardName: parsed.cardName ?? (unrolled ? undefined : fixedCard),
      slug: parsed.slug ?? (unrolled ? undefined : fixedCard ? cardSlug(fixedCard) : undefined),
      position: parsed.position ?? (fixedCard && roll != null ? (roll >= 6 ? "Reversed" : "Upright") : undefined),
      signifier: parsed.signifier,
      meaning: parsed.meaning,
      roll,
      subRoll: parsed.subRoll,
      unrolled,
      rollAction,
    });
  }

  if (cards.length > 0) {
    return {
      layout: chooseSpreadLayout(cards, spreadName),
      spreadName,
      cards,
    };
  }

  // Also render communal card hands / encounter deck draws (`[Inspiration Hand+ Comet; Fates]`,
  // `[Inspiration Hand?]`, `[Encounter Deck@! r1=2]`) when every entry is a Deck of Many Things card!
  const handCards = extractHandCardsFromPills(item.rows.flatMap((r) => r.pills));
  if (handCards.length > 0) {
    return {
      layout:
        handCards.length === 1 ? "single" : handCards.length === 2 ? "pair" : handCards.length === 3 ? "three" : "row",
      cards: handCards,
    };
  }

  return null;
}

/**
 * Extract face-up cards from stateful deck/hand list pills (`Inspiration Hand`,
 * `Encounter Deck`, `Deck of Many Things`) when their entries name canonical cards.
 */
export function extractHandCardsFromPills(pills: SidebarPill[]): SpreadCard[] {
  const out: SpreadCard[] = [];
  for (const pill of pills) {
    if (pill.kind !== "list") continue;
    if (!/\b(?:hand|deck|cards?)\b/i.test(pill.name)) continue;
    // Skip removals (`−Comet`) so spending/discarding shows the removal pill cleanly unless it's a `@!` draw.
    if (pill.listOp === "−") continue;
    const rawEntries = pill.items?.length
      ? pill.items
      : pill.value
        ? pill.value
            .replace(/\s*\(\d+\)\s*$/, "")
            .replace(/^[+−]\s*/, "")
            .split(",")
            .map((s) => s.trim())
            .filter(Boolean)
        : [];
    const matched = rawEntries
      .map((raw) => {
        const m = raw.match(/^([A-Za-z]+)(?:\s*\((Upright|Reversed)\))?(?:\s*[—–:-]\s*(.+))?$/i);
        const cname = canonicalCardName(m ? m[1] : raw);
        if (!cname) return null;
        const pos = m?.[2] ? ((m[2][0].toUpperCase() + m[2].slice(1).toLowerCase()) as CardOrientation) : undefined;
        return { cname, pos, note: m?.[3]?.trim() };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null);
    if (matched.length === 0 || matched.length !== rawEntries.length) continue;
    for (const m of matched) {
      out.push({
        index: out.length,
        slotLabel: pill.name,
        cardName: m.cname,
        slug: cardSlug(m.cname),
        position: m.pos,
        meaning: m.note,
        unrolled: false,
      });
    }
  }
  return out;
}
