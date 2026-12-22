export interface StatVehicleData {
  name: string;
  size: string;
  type: string;
  dimensions?: string;
  stats: Record<string, string>;
  abilities: AbilityScores;
  /** Scores written as unknown (`"—"`, `"?"`): shown as "—"; they count as 0 in sums. */
  unknownAbilities?: Array<keyof AbilityScores>;
  features: StatFeatureEntry[];
  text?: string;
  image?: string;
  view?: string;
}

export interface StatMonsterCrRange {
  min?: string;
  max?: string;
}

export interface StatMonsterRank {
  /** Canonical CR string for this rank, e.g. `"1/8"`, `"1"`, `"6"`, `"12"`. */
  cr: string;
  /** Numeric CR value (`0.125`, `1`, `6`, `12`). */
  crNum: number;
  /** Short pill label, e.g. `"Apprentice"`, `"Mage"`, `"Archmage"`, `"Adult"`. */
  label: string;
  /** Full display creature name at this rank, e.g. `"Mage Apprentice"`. */
  name?: string;
  type?: string;
  role?: string;
  subrole?: string;
  image?: string;
  source?: string;
  habitat?: string;
  treasure?: string;
  /** Optional stat rows pinned at this rank (e.g. `ac`, `hp`, `speed`, `senses`, `resistant`). */
  stats?: Record<string, string>;
  /** Optional ability modifiers pinned at this rank. */
  abilities?: Partial<AbilityScores>;
  /** Optional isolated rank lore shown when viewing this rank. */
  lore?: string;
}

export interface StatMonsterTheme {
  /** Theme tab key, e.g. `"Arcane"`, `"Frost"`, `"Pyromancer"`. */
  key: string;
  /** Display name of this theme's main creature, e.g. `"Mage"`, `"Frost Mage"`. */
  name: string;
  type: string;
  /** Main (canonical) CR for this theme, e.g. `"6"` or `"7"`. */
  cr?: string;
  role?: string;
  subrole?: string;
  habitat?: string;
  treasure?: string;
  category?: string;
  source?: string;
  balance?: unknown;
  image?: string;
  stats: Record<string, string>;
  abilities: AbilityScores;
  unknownAbilities?: Array<keyof AbilityScores>;
  /** Active features at this theme's main CR. */
  features: StatFeatureEntry[];
  /** Complete ungated feature list (including `min_cr` / `max_cr` & inherited scaffolding). */
  allFeatures: StatFeatureEntry[];
  /** Named CR ranks for this theme, sorted ascending by `crNum`. */
  ranks?: StatMonsterRank[];
  /** Optional interactive CR bounds (`min` / `max`). */
  crRange?: StatMonsterCrRange;
  /** Isolated Markdown lore for this theme (never leaks across themes). */
  text?: string;
}

export interface StatMonsterData {
  name: string;
  /** Full type line, e.g. `Large [[Beast]]` (may contain a wikilink). */
  type: string;
  /** Challenge-rating display value, e.g. `1` or `1/4`. */
  cr?: string;
  /** Canonical main CR of the active theme before any CR override. */
  mainCr?: string;
  /** Habitat line, e.g. `[[Arctic]], [[Forest]]` (may contain wikilinks). */
  habitat?: string;
  /** Treasure line, e.g. `None` / `Individual`. */
  treasure?: string;
  /** Monster Vault role: controller, leader, soldier or striker (`rpg statblock roles` guesses and writes it). */
  role?: string;
  /** Its subrole under that role (ambusher, healer…). */
  subrole?: string;
  /** ToV balance status/metrics (`rpg statblock balance` writes or overrides it). */
  balance?: unknown;
  /** Note `source:` frontmatter, used to distinguish official ToV vs adapted statblocks. */
  source?: string;
  /** Link to a `stat.category` note (e.g. `[[Bears]]`). When set, the monster
   *  inherits habitat/treasure from the category and renders neither. */
  category?: string;
  /** Display-ordered stat rows (Armor Class, Hit Points, Speed, …). */
  stats: Record<string, string>;
  /** Ability modifiers (str/dex/… as signed numbers). */
  abilities: AbilityScores;
  /** Scores written as unknown (`"—"`, `"?"`): shown as "—"; they count as 0 in sums. */
  unknownAbilities?: Array<keyof AbilityScores>;
  features: StatFeatureEntry[];
  /** Full ungated feature list (retaining `min_cr` / `max_cr` entries inactive at main CR). */
  allFeatures?: StatFeatureEntry[];
  /** Named CR ranks when multiple statblocks are merged across CRs. */
  ranks?: StatMonsterRank[];
  /** Optional CR stepper bounds (`cr_range: { min, max }`). */
  crRange?: StatMonsterCrRange;
  /** Multi-theme variants declared via `themes:` (length > 1 renders theme switcher). */
  themes?: StatMonsterTheme[];
  /** Active theme key when `themes` is present. */
  activeTheme?: string;
  /** Host note `source:` (before per-rank / per-theme overrides), for cross-source provenance badges. */
  hostSource?: string;
  text?: string;
  /** Markdown image ref (`![[creature.webp|384]]`). */
  image?: string;
}

/** A monster category — shared habitat/treasure + flavor for several monsters. */
export interface StatCategoryData {
  name: string;
  /** Heading level (1–6) for the category title; defaults to 2 when omitted. */
  level?: number;
  subtitle?: string;
  habitat?: string;
  treasure?: string;
  /** Descriptive prose (the category's contents), rendered below the
   *  habitat/treasure line. */
  text?: string;
}

/** @deprecated Use StatCategoryData */
export type StatGroupData = StatCategoryData;

export interface AbilityScores {
  str: number;
  dex: number;
  con: number;
  int: number;
  wis: number;
  cha: number;
}

export interface StatFeatureRef {
  ref: string;
  /** Optional minimum CR gate for fluid statblocks (e.g. `"5"` or `5`). */
  min_cr?: string | number;
  /** Optional maximum CR gate for fluid statblocks (e.g. `"1/2"` or `4`). */
  max_cr?: string | number;
  [key: string]: unknown;
}

export interface ResolvedStatFeature {
  name?: string;
  type?: string;
  text: string;
  /** Optional minimum CR gate for fluid statblocks. */
  min_cr?: string | number;
  /** Optional maximum CR gate for fluid statblocks. */
  max_cr?: string | number;
  /** The values the text was filled from — the chosen tier merged with the
   *  ref's own (`hit`, `damage`, `reach`…), for callers that roll them. */
  params?: Record<string, unknown>;
  /** Where it's described — a note, and the block in it (`Humanoid Traits#Mining Pick`). */
  source?: string;
  /** Added by a template (a sheet's Try on marks it). */
  added?: boolean;
}

/** A statblock feature as authored: a reference to a feature note, or an inline feature. */
export type StatFeatureEntry = StatFeatureRef | ResolvedStatFeature;

export function isStatFeatureRef(entry: StatFeatureEntry): entry is StatFeatureRef {
  return "ref" in entry && typeof entry.ref === "string";
}

export type StatFeatureCategory = "action" | "bonus" | "reaction" | "legendary";

export const STAT_SECTION_LABELS: Record<StatFeatureCategory, string> = {
  action: "ACTIONS",
  bonus: "BONUS ACTIONS",
  reaction: "REACTIONS",
  legendary: "LEGENDARY ACTIONS",
};

export const STAT_SECTION_ORDER: StatFeatureCategory[] = ["action", "bonus", "reaction", "legendary"];

/** True for a score written as unknown: `"—"`, `"–"`, `"?"` or `"unknown"`. */
export function isUnknownScore(value: unknown): boolean {
  return typeof value === "string" && /^\s*(—|–|\?|unknown)\s*$/i.test(value);
}
