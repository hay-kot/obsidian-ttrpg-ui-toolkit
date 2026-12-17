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

export interface StatMonsterData {
  name: string;
  /** Full type line, e.g. `Large [[Beast]]` (may contain a wikilink). */
  type: string;
  /** Challenge-rating display value, e.g. `1` or `1/4`. */
  cr?: string;
  /** Habitat line, e.g. `[[Arctic]], [[Forest]]` (may contain wikilinks). */
  habitat?: string;
  /** Treasure line, e.g. `None` / `Individual`. */
  treasure?: string;
  /** Monster Vault role: controller, leader, soldier or striker (`rpg sim roles` guesses and writes it). */
  role?: string;
  /** Its subrole under that role (ambusher, healer…). */
  subrole?: string;
  /** ToV balance status/metrics (`rpg sim balance` writes or overrides it). */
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
