import type { ReactNode, FunctionComponent } from "react";

/**
 * RPG UI Toolkit – Public API type declarations
 *
 * Users import this file in their `tsconfig.json` to get IDE autocompletion
 * when writing TypeScript system definitions:
 *
 * ```json
 * {
 *   "compilerOptions": {
 *     "paths": {
 *       "rpg-ui-toolkit": [".obsidian/plugins/obsidian-rpg-ui/api.d.ts"]
 *     }
 *   }
 * }
 * ```
 *
 * Then in your `systems/my-system/index.ts`:
 * ```ts
 * import { CreateSystem } from "rpg-ui-toolkit";
 *
 * export const system = CreateSystem({
 *   name: "My System",
 *   attributes: ["strength", "dexterity", ...],
 *   // ...
 * });
 * ```
 */

// ─── Core System Types ────────────────────────────────────────────────────────

/** Attribute definition */
export interface AttributeDefinition {
  $name: string;
  subtitle?: string;
  alias?: string;
  $contents?: string;
  [key: string]: unknown;
}

/** Trait definition — represents character capabilities */
export interface TraitDefinition {
  $name: string;
  $contents?: string;
  mechanical?: boolean;
  effect?: (context: Record<string, unknown>) => void;
}

/**
 * Props schema entry for a block definition.
 * A string shorthand ("string" | "number" | "boolean") or a full object
 * with `type`, optional `default`, and an optional `required` flag.
 */
export type BlockPropSchema =
  | "string"
  | "number"
  | "boolean"
  | {
      type: "string" | "number" | "boolean";
      default?: unknown;
      required?: boolean;
      description?: string;
    };

/**
 * Create an entity definition. Accepts either a plain `EntityConfig` or a
 * factory function which receives `{ wiki }` and returns an `EntityConfig`
 * (or a Promise thereof). Returned value is consumed by `CreateSystem` which
 * will resolve any factories before building the system.
 *
 * @typeParam TBlocks - Shape of all block props in this entity (e.g. `{ header: HeaderProps; health: HealthProps }`)
 * @typeParam TLookup - Lookup data type for this entity
 * @typeParam TFrontmatter - Frontmatter type for this entity
 */
export declare function CreateEntity<TEntity extends EntityDescriptor<any, any, any, any> = EntityDescriptor>(
  cfg: TEntity | ((ctx: { wiki: Wiki }) => TEntity | Promise<TEntity>)
): TEntity | ((ctx: { wiki: Wiki }) => TEntity | Promise<TEntity>);

/**
 * Bundled entity descriptor type to simplify CreateEntity generics.
 *
 * Order: TBlocks, TLookup, TExpressions, TFrontmatter (friendly for authors)
 */
export type EntityDescriptor<
  TBlocks extends Record<string, Record<string, unknown>> = Record<string, Record<string, unknown>>,
  TLookup = Record<string, unknown>,
  TExpressions extends Record<string, (...args: any[]) => unknown> = Record<string, (...args: any[]) => unknown>,
  TFrontmatter = Record<string, unknown>,
> = EntityConfig<TFrontmatter, TLookup, TBlocks, TExpressions>;

/**
 * Block definition — registers a React component for an `rpg entity.<blockName>`
 * code block in Obsidian notes.
 *
 * When the plugin encounters `\`\`\`rpg entity.<blockName>\`\`\`` in a note, it:
 * 1. Parses the YAML body into a props object (validated against `props` schema)
 * 2. Renders the `component` with those parsed props
 *
 * @example
 * ```ts
 * blocks: {
 *   stats: {
 *     props: {
 *       strength: { type: "number", default: 10 },
 *       dexterity: { type: "number", default: 10 },
 *     },
 *     component: ({ strength, dexterity }) => (
 *       <div>STR: {strength} | DEX: {dexterity}</div>
 *     ),
 *   },
 * }
 * ```
 */
/** @deprecated Use Component (returned by CreateComponent) instead */
export interface BlockDefinition {
  /**
   * Props schema — describes the YAML fields the block expects.
   * Each key maps to a type shorthand or a full prop definition.
   */
  props?: Record<string, BlockPropSchema>;
  /** React component that receives the parsed YAML fields as props */
  component: (props: Record<string, unknown>) => ReactNode;
}

/** System context passed to every block component */
export interface SystemContext {
  skills: SkillDefinition[];
  attributes: AttributeDefinition[];
  conditions?: ConditionDefinition[];
  traits?: TraitDefinition[];
}

/**
 * Context passed to expression functions — entity + system without the `self` block props.
 *
 * @typeParam TLookup - Entity lookup type
 * @typeParam TFrontmatter - Entity frontmatter type
 * @typeParam TBlocks - All blocks' prop shapes
 */
export interface ExpressionProps<
  TLookup = Record<string, unknown>,
  TFrontmatter = Record<string, unknown>,
  TBlocks = Record<string, unknown>,
  TExpressions extends Record<string, unknown> = Record<string, unknown>,
> {
  lookup: TLookup;
  frontmatter: TFrontmatter;
  blocks: TBlocks;
  /** Sibling expressions bound to entity context — call directly: `expressions.mod()` */
  expressions: TExpressions;
  system: SystemContext;
}

/**
 * Derives a setter function for every key in T, following React useState convention.
 *
 * `{ xp: number; label: string }` → `{ setXp: (v: number | ((p: number) => number)) => void; setLabel: ... }`
 *
 * The setter accepts either a plain value or an updater function, identical to
 * the dispatch overload returned by `useState`.
 */
export type Setters<T> = {
  [K in keyof T as K extends string ? `set${Capitalize<K>}` : never]: (value: T[K] | ((prev: T[K]) => T[K])) => void;
};

/**
 * Cross-file fence patcher exposed on every block's `self`. Locates a
 * `\`\`\`rpg <entity>.<block>\`\`\`` fence in the file at `path`,
 * replaces (or appends) the top-level YAML key, and refreshes that
 * file's preview so any open render picks up the change. Used when a
 * block needs to mutate state owned by another file — for example,
 * the character inventory toggling `for_sale` on an item that lives
 * inside a referenced `rpg item.container` stash.
 */
export type ForeignBlockPatcher = (
  path: string,
  entity: string,
  block: string,
  key: string,
  value: unknown
) => Promise<void>;

/**
 * Full props object passed to a block component created with CreateComponent.
 *
 * @typeParam TProps - This block's own YAML-parsed props
 * @typeParam TLookup - Entity lookup type (from CreateEntity)
 * @typeParam TFrontmatter - Entity frontmatter type (from CreateEntity)
 * @typeParam TBlocks - All blocks' prop shapes (from CreateEntity)
 */
export interface ComponentProps<
  TProps = Record<string, unknown>,
  TLookup = Record<string, unknown>,
  TFrontmatter = Record<string, unknown>,
  TBlocks = Record<string, unknown>,
  TExpressions extends Record<string, unknown> = Record<string, unknown>,
> {
  /** Block's own YAML props, augmented with a `setFoo` setter for every `foo` key. */
  self: TProps & Setters<TProps> & { patchForeignBlock: ForeignBlockPatcher };
  lookup: TLookup;
  frontmatter: TFrontmatter;
  blocks: TBlocks;
  /** Entity expressions bound to context — call directly: `expressions.mod()` */
  expressions: TExpressions;
  system: SystemContext /**
   * Trigger a named event scoped to this entity instance (file).
   * All blocks within the same note share the same event scope.
   * @param eventName - One of the event names declared in the system's `events` array.
   */;
  trigger: (eventName: string) => void;
}

/**
 * A typed block React component.
 * Registered directly as a value in the entity `blocks` map.
 *
 * @typeParam TProps - This block's own YAML-parsed props
 * @typeParam TLookup - Entity lookup type
 * @typeParam TFrontmatter - Entity frontmatter type
 * @typeParam TBlocks - All blocks' prop shapes
 */
export type Component<
  TProps = Record<string, unknown>,
  TLookup = Record<string, unknown>,
  TFrontmatter = Record<string, unknown>,
  TBlocks = Record<string, unknown>,
  TExpressions extends Record<string, (...args: any[]) => unknown> = Record<string, (...args: any[]) => unknown>,
> = (props: ComponentProps<TProps, TLookup, TFrontmatter, TBlocks, TExpressions>) => ReactNode;

/**
 * Create a typed block component.
 *
 * Pass a React component function; the resulting descriptor is registered
 * as a value in the entity `blocks` map.
 *
 * @typeParam TProps - This block's own YAML-parsed props
 * @typeParam TLookup - Entity lookup type (from CreateEntity)
 * @typeParam TFrontmatter - Entity frontmatter type (from CreateEntity)
 * @typeParam TBlocks - All blocks' prop shapes map (from CreateEntity)
 *
 * @example
 * ```ts
 * const header = CreateComponent<HeaderProps, CharacterLookup, CharacterFrontmatter, CharacterBlocks>(
 *   ({ self, entity, system }) => (
 *     <div>
 *       <h1>{self.name}</h1>
 *       <p>Level: {self.classes[0]?.level}</p>
 *       <p>HP: {blocks.health.hp.current}</p>
 *     </div>
 *   )
 * );
 * ```
 */
export declare function CreateComponent<
  TProps = Record<string, unknown>,
  TLookup = Record<string, unknown>,
  TFrontmatter = Record<string, unknown>,
  TBlocks = Record<string, unknown>,
  TExpressions extends Record<string, (...args: any[]) => unknown> = Record<string, (...args: any[]) => unknown>,
>(
  fn: Component<TProps, TLookup, TFrontmatter, TBlocks, TExpressions>
): Component<TProps, TLookup, TFrontmatter, TBlocks, TExpressions>;

/**
 * Helper type extractors for EntityDescriptor generics
 */
type _EntityLookup<T> = T extends EntityDescriptor<any, infer L, any, any> ? L : Record<string, unknown>;
type _EntityFrontmatter<T> = T extends EntityDescriptor<any, any, any, infer F> ? F : Record<string, unknown>;
type _EntityBlocks<T> =
  T extends EntityDescriptor<infer B, any, any, any> ? B : Record<string, Record<string, unknown>>;
type _EntityExpressions<T> =
  T extends EntityDescriptor<any, any, infer E, any> ? E : Record<string, (...args: any[]) => unknown>;

/** Map extracted expression signatures into callable functions preserving parameters */
type _CallableExpressions<T> = {
  [K in keyof _EntityExpressions<T>]: _EntityExpressions<T>[K] extends (...args: infer A) => infer R
    ? (...args: A) => R
    : (...args: any[]) => unknown;
};

/**
 * Typed function signature for an entity block.
 *
 * TBlock is the shape of this block's own YAML-parsed props.
 * TEntity is an EntityDescriptor describing the parent entity; its generic
 * parameters are used to derive lookup/frontmatter/blocks/expressions types.
 */
export type EntityBlock<TBlock = Record<string, unknown>, TEntity = EntityDescriptor> = (
  props: ComponentProps<
    TBlock,
    _EntityLookup<TEntity>,
    _EntityFrontmatter<TEntity>,
    _EntityBlocks<TEntity>,
    _CallableExpressions<TEntity>
  >
) => ReactNode;

/**
 * Entity configuration for use in CreateEntity / SystemConfig.
 *
 * @typeParam TFrontmatter - Frontmatter data shape for this entity
 * @typeParam TLookup - Lookup values shape for this entity
 * @typeParam TBlocks - Record mapping each block name to its own YAML-parsed props shape
 */
export interface EntityConfig<
  TFrontmatter = Record<string, unknown>,
  TLookup = Record<string, unknown>,
  TBlocks extends Record<string, Record<string, unknown>> = Record<string, Record<string, unknown>>,
  TExpressions extends Record<string, (...args: any[]) => unknown> = Record<string, (...args: any[]) => unknown>,
> {
  frontmatter?: TFrontmatter;
  features?: FeatureEntry[];
  xpTable?: number[];
  lookup?: Readonly<TLookup>;
  lookups?: Record<string, unknown>;
  /**
   * Named expressions — receive `(args, props)` at definition; exposed as
   * call-ready functions in block/expression props.
   *
   * @example
   * ```ts
   * expressions: {
   *   calc_y: ([a, b], { frontmatter }) => a + b + (frontmatter as any).total,
   * }
   * // called inside a block:
   * expressions.calc_y(2, 4)
   * ```
   */
  expressions?: {
    [K in keyof TExpressions]: TExpressions[K] extends (...args: infer A) => infer R
      ? (args: A, props: ExpressionProps<TLookup, TFrontmatter, TBlocks, TExpressions>) => R
      : never;
  };
  blocks?: { [K in keyof TBlocks]: Component<TBlocks[K], TLookup, TFrontmatter, TBlocks, TExpressions> };
}

/** Simple feature entry used in entity default features */
export interface FeatureEntry {
  $name: string;
  $contents?: string;
  type?: string;
  detailed?: boolean;
  /** Sub-features (aspects) that further detail this feature */
  aspects?: FeatureEntry[];
}

/** Skill definition */
export interface SkillDefinition {
  $name: string;
  attribute: string;
  subtitle?: string;
  $contents?: string;
  [key: string]: unknown;
}

/** Feature type definition */
export interface FeatureTypeDefinition {
  id: string;
  label: string;
  icon?: string;
}

/** Feature system configuration */
export interface FeatureSystemConfig {
  categories: FeatureTypeDefinition[];
  traits?: FeatureTypeDefinition[];
  providers: string[];
  collectors: string[];
}

/** Spell circle/level definition */
export interface SpellCircleDefinition {
  id: string;
  label: string;
  icon?: string;
}

/** Spell list definition */
export interface SpellListDefinition {
  id: string;
  label: string;
  icon?: string;
}

/** Spell school definition */
export interface SpellSchoolDefinition {
  id: string;
  label: string;
  icon?: string;
}

/** Spell slot distribution for a single caster level */
export interface SpellSlotDistribution {
  /** Caster level (1–20) */
  level: number;
  /**
   * Number of spell slots per spell circle at this caster level.
   * Index 0 = 1st-level spell slots, index 1 = 2nd-level, etc.
   * Cantrips are unlimited and are not included here.
   */
  slots: number[];
}

/** Spellcasting system configuration */
export interface SpellcastingSystemConfig {
  circles: SpellCircleDefinition[];
  lists?: SpellListDefinition[];
  schools?: SpellSchoolDefinition[];
  tags?: string[];
  spellElements?: string[];
  providers: string[];
  collectors: string[];
  /**
   * Default spell slot progression table for this system.
   * Each entry is an array of slot counts per spell level at a given caster level.
   * Index 0 = level 1, index 1 = level 2, etc.
   * Example: `[[2], [3], [4, 2]]` means level 1: 2×1st, level 2: 3×1st, level 3: 4×1st + 2×2nd.
   */
  slots?: number[][];
  /**
   * Caster type definitions — describe spellcasting progression styles (full, half, third, etc.).
   * Each key is a caster type identifier, and the value defines the name and level conversion.
   */
  casters?: Record<string, CasterTypeDefinition>;
}

/** Condition definition */
export interface ConditionDefinition {
  $name: string;
  icon?: string;
  $contents?: string;
  [key: string]: unknown;
}

// ─── User-facing CreateSystem config ─────────────────────────────────────────

/** Caster type definition — describes a spellcasting progression style */
export interface CasterTypeDefinition {
  /** Display name for this caster type (e.g., "Full Caster", "Half Caster") */
  name: string;
  /**
   * Converts a character level into a spellcaster level for this caster type.
   * For example, a half-caster divides the character level by 2.
   */
  levelConversion: (characterLevel: number) => number;
}

/** User-facing configuration shape for CreateSystem */
export interface SystemConfig {
  name: string;
  attributes: Array<string | AttributeDefinition>;
  entities?: Record<string, any>;
  skills?: SkillDefinition[];
  features?: Partial<FeatureSystemConfig>;
  spellcasting?: Partial<SpellcastingSystemConfig>;
  conditions?: ConditionDefinition[];
  traits?: TraitDefinition[];
  /**
   * Named events that can be triggered from entity block components via `trigger(eventName)`.
   * Scoped per entity instance — triggering in one note file does not affect other notes.
   */
  events?: string[];
}

/** Result of fetching a file from the vault — includes frontmatter and contents */
export interface WikiFileResult {
  [key: string]: any;
  /** Vault-relative path to the file. */
  $path: string;
  /** Bare file name used to reference the file (typically without extension). */
  $name: string;
  /** Body text that follows the frontmatter block. */
  $contents: string;
  /** Deduplicated list of tags extracted from frontmatter, normalised to `#tag` form. */
  $tags: string[];
  /** List of aliases extracted from frontmatter `alias` / `aliases` keys. */
  $aliases: string[];
}

/** Function to fetch a single file by name from the vault */
export interface WikiFileFunction {
  (filename: string): Promise<WikiFileResult>;
}

/** Function to fetch all files in a folder from the vault */
export interface WikiFolderFunction {
  (folderPath: string): Promise<WikiFileResult[]>;
}

/**
 * Wiki fixture providing file and folder access utilities.
 *
 * @example
 * ```ts
 * CreateSystem(({ wiki }) => ({
 *   skills: wiki.folder("systems/dnd5e/skills"),
 *   conditions: [wiki.file("Poisoned")]
 * }))
 * ```
 */
export interface Wiki {
  /** Fetch a single file by name from the vault */
  file: WikiFileFunction;
  /** Fetch all files in a folder from the vault */
  folder: WikiFolderFunction;
}

// ─── UI Components ───────────────────────────────────────────────────────────

export {
  CharacterHeaderBlock,
  HealthBlock,
  FeaturesCollectorBlock,
  SpellsCollectorBlock,
  ClassFeaturesBlock,
  SpellInfoBlock,
  SpellEffectsBlock,
  FeatureEntryBlock,
  FeatureAspectsBlock,
  StatblockHeaderBlock,
  StatblockTraitsBlock,
  StatblockAttributesBlock,
  StatblockFeaturesBlock,
  Title,
  Pill,
  Progress,
  TriggerButton,
  Button,
  Level,
  Header,
  Line,
  Pills,
  BigElements,
  Buttons,
} from "../ui";
export type { ProgressBarProps } from "../ui";
export type { TriggerButtonProps } from "../ui";
export type { InspirationalLevelProps } from "../ui";
export { Stat } from "../ui";
export type { StatProps, StatDiamondProps } from "../ui";
export { StatUL, SkillLI } from "../ui";
export type { StatULProps, SkillLIProps } from "../ui";
export type { LineType, LinePillsProps } from "../ui";
export type { LineBigElementsProps } from "../ui";
export type { LineButtonsProps } from "../ui";
export { Section } from "../ui";
export type { SectionType } from "../ui";
export { Badge } from "../ui";
export type { BadgeType, BadgeShieldProps } from "../ui";
export { DeathSaveDots } from "../ui";
export type { DeathSaveDotsProps } from "../ui";
export { DeathSaves } from "../ui";
export type { DeathSavesProps } from "../ui";
export { DiceTray } from "../ui";
export type { DiceTrayProps } from "../ui";
export { DiceRollModal } from "../ui";
export type { DiceRollModalProps } from "../ui";
export { RollPopover, formatModifier, parseDice, rollD20, rollDamage } from "../ui";
export type { RollPopoverProps, Vantage } from "../ui";
export { VitalsStrip, SheetLegend, PlayToggle } from "../ui";
export type { VitalsStripProps } from "../ui";
export { PortraitThumb } from "../ui";
export type { PortraitThumbProps } from "../ui";
export { ExhaustionBar } from "../ui";
export type { ExhaustionBarProps } from "../ui";
export { ProgressNumbered } from "../ui";
export type { ProgressNumberedProps } from "../ui";
export { ConditionPill } from "../ui";
export type { ConditionPillProps } from "../ui";
export { StatusPanel } from "../ui";
export type { StatusPanelProps } from "../ui";
export { Panel } from "../ui";
export type { PanelType } from "../ui";
export { Article } from "../ui";
export type { ArticleType, ArticleColumnProps } from "../ui";
export { HGroup } from "../ui";
export type { HGroupType, HGroupRowProps } from "../ui";
export { Figure } from "../ui";
export type { FigureType, FigureColumnProps } from "../ui";
export { Fieldset } from "../ui";
export type { FieldsetType, FieldsetHealthProps } from "../ui";
export type { LineControlProps, LineStatsProps } from "../ui";

/** Runtime Lucide icon collection exported by the UI toolkit. */
export type LucideModule = typeof import("lucide-react");
export const Lucide: LucideModule;

/**
 * Convert a banner frontmatter value into a style object usable in React.
 * Accepts a string (URL or CSS color) or other values; returns an object
 * with either `backgroundImage` or `backgroundColor`, or `undefined`.
 */
export type BannerHeaderProps = {
  background?: string;
  distribution?: string;
};

// ─── Factory function ─────────────────────────────────────────────────────────

/**
 * Create a type-safe RPGSystem from a SystemConfig.
 *
 * @param configFn - Function that receives wiki utilities and returns system configuration
 * @returns A fully realized RPGSystem ready for use by the plugin
 *
 * @example
 * ```ts
 * import { CreateSystem } from "rpg-ui-toolkit";
 *
 * export const system = CreateSystem(({ wiki }) => ({
 *   name: "D&D 5e",
 *   attributes: [
 *     { $name: "strength", alias: "STR" },
 *     { $name: "dexterity", alias: "DEX" },
 *   ],
 *   entities: {
 *     character: {
 *       fields: [
 *         { name: "proficiency_bonus", type: "number", default: 2 },
 *         { name: "level", type: "number", default: 1 },
 *       ],
 *       computed: {
 *         modifier: (ctx) => Math.floor((Number(ctx.score) - 10) / 2),
 *       },
 *     },
 *   },
 *   skills: [{ name: "Acrobatics", attribute: "dexterity" }],
 *   // Use wiki to load data from vault files
 *   conditions: [wiki.file("conditions/Poisoned")],
 * }));
 * ```
 */
export declare function CreateSystem(
  configFn: (context: { wiki: Wiki }) => SystemConfig | Promise<SystemConfig>
): Promise<{
  name: string;
  /** Attribute definitions — strings in the config are normalized to full objects at build time */
  attributes: AttributeDefinition[];
  entities: Record<
    string,
    {
      frontmatter: unknown[];
      features?: FeatureEntry[];
      /** Computed expressions scoped to this entity */
      computed?: Record<string, (context: Record<string, unknown>) => unknown>;
      /** Compiled expression map for this entity */
      expressions?: Map<string, unknown>;
      /** Block component definitions for `rpg entity.<blockName>` code blocks */
      blocks?: Record<string, Component>;
      /** XP thresholds per level for this entity */
      xpTable?: number[];
    }
  >;

  skills: SkillDefinition[];
  features: FeatureSystemConfig;
  spellcasting: SpellcastingSystemConfig;
  conditions: ConditionDefinition[];
  traits?: TraitDefinition[];
}>;

// ─── Features API (re-exported from lib/domains/features) ─────────────────
// Available at runtime via the `rpg-ui-toolkit` shim; declared here so
// system-config TypeScript files can import them without crossing the vault
// boundary into the plugin's `lib/`.

export type TraitValue = string | string[];
export type TraitMap = Record<string, TraitValue>;

export interface ChooseSpec {
  type: "traits" | "asi" | "talent" | "spellcasting";
  category?: string;
  number: number;
  quantity?: number;
  unique?: boolean;
  options?: string[];
}

export interface FeatureLevelAddition {
  level: number;
  traits?: TraitMap;
}

export interface FeatureAspect {
  name?: string;
  text?: string;
  resource?: string;
  max?: number | string | Record<number, number>;
  recovery?: string;
  recharge?: string;
}

export interface FeatureDetails {
  name: string;
  subtitle?: string;
  text?: string;
  traits?: TraitMap;
  choose?: ChooseSpec | ChooseSpec[];
  levels?: FeatureLevelAddition[];
  type?: string;
  level?: number;
  uses?: number;
  link?: string;
  view?: string;
  heading?: number | "p";
  source?: string;
  pick?: number;
  buy?: number | string;
  max?: number | string | Record<number, number>;
  recovery?: string;
  uses_resource?: string;
  action?: FeatureAspect;
  bonus?: FeatureAspect;
  reaction?: FeatureAspect;
  active?: FeatureAspect;
  passive?: FeatureAspect;
  resource?: FeatureAspect;
  /** Roll aspect — surfaced by `rpg character.rolls`. */
  roll?: RollAspect;
}

export interface FeatureChoiceOption {
  parent: string;
  name?: string;
  text?: string;
  traits?: TraitMap;
  type?: string;
  link?: string;
  cost?: number;
  features?: FeatureDetails[];
  uses_resource?: string;
  choose?: ChooseSpec;
}

export interface UnlockBlock {
  kind: "subclass";
  level: number;
}

export type SourceDocKind = "class" | "subclass" | "lineage" | "heritage" | "background" | "talent" | "item";

/** GM-feature aspects (rpg feature.gm) — see lib/domains/features/types.ts. */
/** A drawer stack. The aspect names, plus `meaning` (Meaning Tables) and
 *  `list` (rolls on a lonelog list) for cards that group by use, not aspect. */
export type GMStack = "oracle" | "meaning" | "list" | "combat" | "roll" | "table" | "generator" | "event" | "scene";
export type GMInterpret = Record<string, string>;
export type GMLikelihood =
  | "certain"
  | "near-certain"
  | "very-likely"
  | "likely"
  | "50/50"
  | "unlikely"
  | "very-unlikely"
  | "near-impossible"
  | "impossible";

export interface GMOracleAspect {
  question: string;
  attribution?: string;
  chaos?: boolean;
  cf?: number;
  /** Amounts the card may move the resource by as it opens the question (`[+1, -1]`). */
  adjust?: Array<number | string>;
  /** The oracle that answers (`Fate Chart`, `Fate Check`) → an `o:` line. */
  consult?: string;
  /** The odds the `o:` line asks at; `ask` (default) picks them per question. */
  odds?: GMLikelihood | "ask";
  likelihood?: GMLikelihood;
  roll?: string;
  vs?: string;
  interpret?: GMInterpret;
}
export interface GMRollAspect {
  name?: string;
  die: string;
  vs?: string;
  interpret?: GMInterpret;
}
export interface GMTableAspect {
  source: string | string[];
  die?: string;
}
export interface GMGeneratorAspect {
  name: string;
  roll?: string;
  vs?: string;
  work?: string;
  interpret?: GMInterpret;
}
export interface GMEventAspect {
  text?: string;
  focus?: string;
  meaning?: string[];
}
export interface GMSceneAspect {
  opens?: string;
  consequence?: string;
}
export interface GMFeature {
  /** Utility within its stack (1 = top of the deck). Also on each `cards:` entry. */
  rank?: number;
  /** One sentence on what the card does — the confirmation shown when played. */
  summary?: string;
  /** A Lucide icon name (`help-circle`) drawn large on the card. Also on each `cards:` entry. */
  icon?: string;
  name: string;
  text?: string;
  stack?: GMStack;
  uses?: number;
  recovery?: string;
  source?: string;
  oracle?: GMOracleAspect;
  roll?: GMRollAspect;
  table?: GMTableAspect;
  generator?: GMGeneratorAspect;
  event?: GMEventAspect;
  scene?: GMSceneAspect;
}

export interface SourceDoc {
  name: string;
  path?: string;
  kind: SourceDocKind;
  meta: Record<string, unknown>;
  details: FeatureDetails[];
  options: FeatureChoiceOption[];
  unlocks: UnlockBlock[];
  tables: TableDef[];
  gmFeatures?: GMFeature[];
  parent_class?: string;
}

export interface CharacterDecl {
  classes: Array<{ name: string; level: number; subclass?: string }>;
  lineage?: string;
  heritage?: string;
  background?: string;
  choices?: Record<string, Record<string, string | string[]>>;
  additional?: {
    talents?: ExtraRef[];
    features?: ExtraRef[];
    boons?: ExtraRef[];
    curses?: ExtraRef[];
  };
}

export type ExtraRef = string | { ref: string; source?: string; level?: number };

export interface CompendiumLib {
  classes: Record<string, SourceDoc>;
  subclasses: Record<string, SourceDoc>;
  lineages: Record<string, SourceDoc>;
  heritages: Record<string, SourceDoc>;
  backgrounds: Record<string, SourceDoc>;
  talents?: Record<string, SourceDoc>;
  tagIndex?: Record<string, string[]>;
  folderIndex?: Record<string, string[]>;
}

export interface PendingChoice {
  source: string;
  feature: FeatureDetails;
  options: FeatureChoiceOption[];
  picked: string[];
  remaining: number;
}

export interface ResolvedSource {
  source: string;
  path?: string;
  parent_class?: string;
  kind: SourceDocKind;
  level?: number;
  features: FeatureDetails[];
  pendingChoices: PendingChoice[];
  baseTraits: Record<string, string[]>;
  leveledTraits: Record<string, string[]>;
  traitsByLevel: Record<number, Record<string, string[]>>;
  /** User's pick for a `choose: { type: spellcasting, category: ability }`
   *  spec declared on this source. Empty string = declared but pending. */
  spellcastingAbilityPick?: string;
}

export interface ResolvedView {
  sources: ResolvedSource[];
  traits: Record<string, string[]>;
  pendingChoices: PendingChoice[];
  tables: Record<string, TableDef>;
  casters: ResolvedCaster[];
}

export interface SpellcastingFragment {
  ability?: string;
  type?: "prepared" | "known";
  tier?: "full" | "half" | "third" | "none";
  pool?: string;
  cantrip_pool?: string;
  ritual_pool?: string;
  style?: string[];
  prepared_max?: string;
  cantrips?: number;
  rituals?: number;
  known?: number;
  rituals_per_circle?: number;
  granted?: {
    prepared?: Record<number, unknown[]>;
    cantrips?: Record<number, unknown[]>;
    rituals?: Record<number, unknown[]>;
  };
}

export interface ResolvedCaster {
  source: string;
  level: number;
  ability: string;
  type: "prepared" | "known";
  tier: "full" | "half" | "third" | "none";
  pool?: string;
  cantrip_pool?: string;
  ritual_pool?: string;
  style: string[];
  prepared_max?: string;
  cantrips: number;
  rituals: number;
  ritualsByLevel: Record<number, number>;
  known: number;
  rituals_per_circle: number;
  granted: {
    prepared: Record<number, string[]>;
    cantrips: Record<number, string[]>;
    rituals: Record<number, string[]>;
  };
  grantedBy: Record<string, string>;
}

export interface SourceDocInput {
  $name: string;
  $path?: string;
  $contents?: string;
  [key: string]: unknown;
}

export declare function parseSourceDoc(raw: SourceDocInput, kind: SourceDocKind): SourceDoc;
export declare function parseSourceDocs(raws: SourceDocInput[], kind: SourceDocKind): Record<string, SourceDoc>;
export declare function lookupSubclass(
  subclasses: Record<string, SourceDoc>,
  className: string,
  subclassKey: string
): SourceDoc | undefined;
export declare function resolveFeatures(decl: CharacterDecl, lib: CompendiumLib): ResolvedView;

/**
 * Input shape for `buildCompendiumIndex` — one entry per compendium doc
 * reachable via `#Tag` or `@folder/path` references in `choose.options`.
 */
export interface IndexedDoc {
  $name: string;
  folder: string;
  tags?: string[];
}

export interface CompendiumIndex {
  tagIndex: Record<string, string[]>;
  folderIndex: Record<string, string[]>;
}

/**
 * Build `tagIndex` and `folderIndex` used by the resolver to expand
 * `#Tag` and `@folder/path` references inside inline `choose.options`.
 * The result maps onto `CompendiumLib.tagIndex` / `folderIndex`.
 */
export declare function buildCompendiumIndex(docs: IndexedDoc[]): CompendiumIndex;

/**
 * Expand `#Tag` and `@folder/path` refs in a raw option list against the
 * given indexes. Literal strings pass through untouched; references are
 * replaced by the concrete `"[[Item]]"` wikilinks they point at, deduped
 * in authored order.
 */
export declare function expandOptionRefs(
  options: string[],
  tagIndex: Record<string, string[]> | undefined,
  folderIndex: Record<string, string[]> | undefined
): string[];

export type SpellVariantKind = "theme" | "downcast";

export interface SpellVariantBody {
  circle?: string;
  source?: unknown;
  school?: string;
  casting?: string;
  range?: string;
  components?: unknown;
  duration?: string;
  style?: unknown;
  summary?: string;
  text?: string;
  image?: string;
  name?: string;
  framed?: boolean | string;
  "frame-name"?: boolean | string;
  roll?: RollAspect;
}

export interface SpellVariant {
  key: string;
  kind: SpellVariantKind;
  body: SpellVariantBody;
}

/**
 * Body payload of a `rpg spell` fence — the shape `extractSpellBlocks`
 * returns and `SpellCard` renders.
 */
export interface SpellBody extends SpellVariantBody {
  variants?: SpellVariant[];
}

export interface ResolveSpellVariantOpts {
  selectedTheme?: string;
  casterMagics?: string[];
  casterStyles?: string[];
  maxCircle?: number;
}

export type ResolvedSpellMode = "theme" | "early-downcast";

export interface ResolvedSpellVariant {
  active: SpellVariantBody;
  activeKey: string;
  themeVariant: SpellVariant;
  eligibleThemes: SpellVariant[];
  downcastVariant?: SpellVariant;
  downcastCircle?: number;
  mode: ResolvedSpellMode;
  baseCircle?: number;
  effectiveCircle?: number;
}

/**
 * Parse every `rpg spell` fence body in a markdown doc. Returns the
 * parsed `SpellBody` objects (including `variants` when declared).
 */
export declare function extractSpellBlocks(contents: string): SpellBody[];
export declare function extractPoolMagics(pool: string | undefined): string[];
export declare function parseSpellFenceBody(source: string): SpellBody | null;
export declare function spellVariantsOf(body: SpellBody | undefined, fallbackKey?: string): SpellVariant[];
export declare function spellIndexEntriesOf(body: SpellBody | undefined): SpellVariantBody[];
export declare function spellMagicSources(source: unknown): string[];
export declare function spellStyleNames(style: unknown): string[];
export declare function resolveSpellVariantForCaster(
  body: SpellBody,
  opts?: ResolveSpellVariantOpts,
  fallbackKey?: string
): ResolvedSpellVariant;

/**
 * Classify a spell's `circle` string into one of three broad bands used
 * for composite-tag emission and pool auto-derivation:
 *   "Cantrip"   → cantrips
 *   "Ritual"    → leveled rituals (circle contains "ritual")
 *   "Leveled"   → regular leveled spells
 * Returns null for empty / unrecognisable circles.
 */
export declare function classifySpellCircle(circle: string): "Cantrip" | "Ritual" | "Leveled" | null;

/**
 * Strip `[[…]]` wrapper and alias to get the bare wikilink target name,
 * matching how Obsidian resolves wikilinks. Passes through non-wikilink
 * input unchanged.
 */
export declare function stripWikilinkToName(raw: string): string;

// ─── Inventory ───────────────────────────────────────────────────────────────

export type InventorySectionId = "weapons" | "armor" | "tools" | "visible" | "main_containers" | "other_containers";

export type InventoryEquipSlot = "main_hand" | "off_hand" | "armor" | "shield" | "attuned";

export interface InventoryYamlEntry {
  name: string;
  qty?: number;
  section?: InventorySectionId;
  container?: "main" | "other";
  slot?: InventoryEquipSlot;
  equipped?: boolean;
  for_sale?: boolean;
  notes?: string;
  /** Its own name, shown instead of the item's (`Sling Pouch`). */
  label?: string;
  contents?: InventoryYamlEntry[];
}

export interface NewInventoryBlock {
  state_key?: string;
  items: InventoryYamlEntry[];
  currency?: { pp?: number; gp?: number; ep?: number; sp?: number; cp?: number };
  encumbrance?: {
    strength?: number | string;
    encumbered?: number;
    heavy?: number;
    carry?: number;
    push?: number;
  };
}

export type LookupFn = (target: string) => Record<string, unknown> | undefined;

/** Fully-materialised inventory ready to pass into the React block. */
export interface ResolvedInventory {
  stateKey?: string;
  sections: Array<{
    id: InventorySectionId;
    items: ResolvedItem[];
    totalWeight: number;
  }>;
  currency: { pp?: number; gp?: number; ep?: number; sp?: number; cp?: number };
  totalWeight: number;
  bands: { encumbered: number; heavy: number; carry: number; push: number };
  load: "free" | "encumbered" | "heavy" | "over";
  strength: number;
  sellTotals: { pp?: number; gp?: number; ep?: number; sp?: number; cp?: number };
  attunement: { active: number; cap: number };
}

/** A resolved inventory entry — composed from the YAML row + the looked-up
 *  item metadata. Drives the inventory rendering pass and the equip-toggle
 *  callback. */
export interface ResolvedItem {
  id: string;
  label: string;
  link: string | null;
  linkTarget: string | null;
  meta: {
    type?: string;
    weight: number;
    cost?: string;
    damage?: string;
    properties?: string[];
    acFormula?: string;
    subtitle?: string;
    containerCapacity?: number;
    forAmmo?: string[];
    ammoCap?: number;
    weightFixed?: boolean;
    image?: string;
  };
  qty: number;
  totalWeight: number;
  contentsWeightRaw: number;
  equipped: boolean;
  slot?: InventoryEquipSlot;
  equipKind: "weapon" | "armor" | "shield" | null;
  forSale: boolean;
  notes?: string;
  isContainer: boolean;
  isAmmoTracking: boolean;
  ammoCarried: number;
  contents: ResolvedItem[];
}

/**
 * Resolve a parsed inventory block into a render-ready model. Items are
 * looked up via the injected `LookupFn` (typically backed by a character
 * entity's `lookup.$items` table).
 */
export declare function resolveInventory(args: {
  block: NewInventoryBlock;
  lookup: LookupFn;
  strength: number;
  attunement?: { active: number; cap: number };
}): ResolvedInventory;

/** React component that renders a resolved inventory. */
export declare const InventoryBlock: React.FC<{
  data: ResolvedInventory;
  onToggleEquip?: (item: ResolvedItem) => void;
  onToggleForSale?: (item: ResolvedItem) => void;
}>;

// ─── Items ───────────────────────────────────────────────────────────────────

export interface ItemWeaponData {
  damage?: string;
  properties?: string[];
  options?: string[];
  bonus?: string;
}

export interface ItemArmorData {
  ac?: string;
  category?: "Light" | "Medium" | "Heavy" | "Shield";
  properties?: string[];
}

export interface ItemContainerData {
  volume_cap?: string;
  weight_cap?: string;
  for_ammo?: string | string[];
  ammo_cap?: number;
}

export interface ItemShopData {
  cheap?: string;
  expensive?: string;
  availability?: string[];
}

/** Fully parsed `rpg item.element` fence body. */
export interface ItemElementData {
  type?: string;
  cost?: string;
  weight?: string | number;
  rarity?: string;
  source?: string;
  image?: string;
  desc?: string;
  weapon?: ItemWeaponData;
  armor?: ItemArmorData;
  container?: ItemContainerData;
  shop?: ItemShopData;
  name?: string;
}

export declare function parseItemElement(yaml: string): ItemElementData | null;
export declare function extractItemElementBlocks(contents: string): ItemElementData[];
export declare function parseItemWeight(raw: unknown): number;
export declare function itemKindFromType(type: string | undefined): "weapon" | "armor" | "shield" | "container" | null;

// ─── Magic templates ─────────────────────────────────────────────────────────

export type MagicItemTheme = "arcana" | "armaments" | "implements" | "relics";

export interface ItemMagicAppliesTo {
  kinds?: Array<"shield" | "armor" | "weapon" | "ammunition" | "wondrous" | "potion" | "staff" | "scroll">;
  families?: string[];
}

export interface ItemMagicRarityEntry {
  variant?: string;
  rarity: string;
  tier?: number | string;
  cost?: string;
  price?: string;
  themes?: MagicItemTheme[];
}

export interface ItemMagicVariant {
  variant?: string;
  rarity?: string;
  tier?: number | string;
  themes?: MagicItemTheme[];
  cost?: string;
  price?: string;
  bonus?: string;
  damage_bonus?: number;
  extra_damage?: DamageSpec[];
  text?: string;
  traits?: Record<string, string[]>;
}

export interface ItemMagicData {
  name?: string;
  type?: string;
  rarity?: string;
  tier?: number | string;
  themes?: MagicItemTheme[];
  rarities?: ItemMagicRarityEntry[];
  attunement?: boolean | string;
  transfers_to?: string;
  cost?: string;
  image?: string;
  text?: string;
  applies_to?: ItemMagicAppliesTo;
  traits?: Record<string, string[]>;
  bonus?: string;
  damage_bonus?: number;
  extra_damage?: DamageSpec[];
  variants?:
    | Record<string, ItemMagicVariant>
    | ItemMagicVariant[]
    | { title?: string; columns?: string[]; rows: ItemMagicVariant[] };
}

export declare function parseItemMagic(yaml: string): ItemMagicData | null;
export declare function extractItemMagicBlocks(contents: string): ItemMagicData[];

// ─── Personal items ──────────────────────────────────────────────────────────

export interface ItemPersonalData {
  name?: string;
  base?: string;
  magic?: string[];
  variants?: Record<string, string>;
  attuned?: boolean;
  notes?: string;
  history?: string;
  discovered?: string[];
  image?: string;
  /** Sub-blocks to hide from the rendered card. Currently understood:
   *  `"base.desc"` skips the base element's description body. */
  hide?: string[];
}

export declare function parseItemPersonal(yaml: string): ItemPersonalData | null;
export declare function extractItemPersonalBlocks(contents: string): ItemPersonalData[];

export interface PersonalResolution {
  effectiveElement: ItemElementData;
  weaponOverlay: WeaponOverlay;
  traits: Record<string, string[]>;
  magicFeatureSources: string[];
  /** Each template's text, its `{{column}}`s filled from the picked strength. */
  magicTexts: string[];
  attuned: boolean;
  notes?: string;
  history?: string;
  discovered?: string[];
  displayName: string;
}

/** A character's loadout: what's in each hand (`loadouts:` on its inventory). */
export interface Loadout {
  name: string;
  hands: Partial<Record<"main_hand" | "off_hand" | "shield", string>>;
}
export declare function readLoadouts(raw: unknown): Loadout[];
export declare function describeLoadout(l: Loadout): string;
export declare function applyLoadout(items: unknown[], loadout: Loadout): { items: unknown[]; missing: string[] };
/** A sheet's loadouts as cards — hotbar icon on the left, name and hands on the right. */
export declare const LoadoutCards: React.FC<{
  loadouts: Loadout[];
  isHeld: (loadout: Loadout) => boolean;
  onEquip?: (loadout: Loadout) => void;
  iconFor?: (name: string) => string | undefined;
}>;

export declare function resolvePersonalItem(
  personal: ItemPersonalData,
  lookups: {
    elements: Record<string, ItemElementData>;
    magic: Record<string, ItemMagicData>;
  },
  personalStem?: string
): PersonalResolution | null;

// ─── Container items ─────────────────────────────────────────────────────────

export interface ItemContainerEntry {
  name: string;
  qty?: number;
  notes?: string;
  for_sale?: boolean;
  contents?: ItemContainerEntry[];
}

export interface ItemContainerSection {
  name?: string;
  items?: ItemContainerEntry[];
}

export interface ItemContainerData {
  name?: string;
  base?: string;
  magic?: string[];
  variants?: Record<string, string>;
  image?: string;
  sections?: ItemContainerSection[];
  items?: ItemContainerEntry[];
  currency?: { pp?: number; gp?: number; ep?: number; sp?: number; cp?: number };
  /** Sub-blocks to hide from the rendered card. Currently understood:
   *  `"base.desc"` skips the base element's description body. */
  hide?: string[];
}

export declare function parseItemContainer(yaml: string): ItemContainerData | null;
export declare function extractItemContainerBlocks(contents: string): ItemContainerData[];

export interface ContainerResolution {
  effectiveElement: ItemElementData;
  sections: ItemContainerSection[];
  traits: Record<string, string[]>;
  magicFeatureSources: string[];
  magicTexts: string[];
  displayName: string;
}

export declare function resolveContainer(
  container: ItemContainerData,
  lookups: {
    elements: Record<string, ItemElementData>;
    magic: Record<string, ItemMagicData>;
  },
  containerStem?: string
): ContainerResolution | null;

// ─── Attack aspect ───────────────────────────────────────────────────────────

export interface DamageSpec {
  roll: string;
  type: string;
  bonus?: string;
}

export interface RollSave {
  ability: string;
  dc?: string;
  on_success?: string;
}

export type RollEffect = string | { icon: string; label?: string };

/**
 * A condition a roll can leave on what it hits (`pinned`), and how it's shaken
 * off: a saving throw (`STR`) made `when` (at the start of its turn), what a
 * failure means, and whether it only `may` apply (next to a wall, say).
 */
export interface RollInflict {
  condition: string;
  save?: string;
  when?: string;
  fail?: string;
  /** It may apply — the caster says whether it does (`if next to a wall`). */
  optional?: boolean;
  note?: string;
  /** It lands on a hit, or — `fail` — only when the target fails the roll's save
   *  too (Luminous Bolt's `blinded`). */
  on?: "fail";
}

/** Subset of RollAspect fields a variant can override. Excludes `form`
 *  and the variant fields themselves. Shallow merge. */
export type RollOverride = Partial<
  Pick<RollAspect, "name" | "damage" | "to_hit" | "range" | "save" | "effects" | "notes">
>;

/** Automatic per-level scaling. `by` defaults to `"class"` for feature
 *  rolls, `"character"` for spell rolls. Block picks the override with
 *  the highest threshold key ≤ current level and merges it onto base. */
export interface RollLeveled {
  by?: "class" | "character";
  at: Record<number, RollOverride>;
}

/** Upcast overrides by spell circle. Keys are circles the caster can
 *  spend a slot for; values override the base roll. Interactive. */
export type RollUpcast = Record<number, RollOverride>;

/** One option in a swap selector. `value` is the text shown in the
 *  target cell; the remaining fields override the base roll. */
export interface RollSwapOption extends RollOverride {
  value: string;
}

/** User-interactive cell-attached alternates. The specified cell
 *  cycles through `options` on click. */
export interface RollSwap {
  field: "range" | "name";
  options: RollSwapOption[];
}

/** Resource cost for a roll — hit dice, Channel Divinity uses, Wild
 *  Shape uses, class-specific pools, etc. Rendered in the Cost
 *  column with a glyph + tooltip; `max` > `amount` makes the cell a
 *  click-to-cycle button so players can dial in the spend. `max` is
 *  either a literal number or a formula string evaluated from the
 *  character context (`"PB"`, `"level"`, `"class_level"`). */
export interface RollCost {
  type: string;
  amount: number;
  max?: number | string;
}

/**
 * One thing an entity can do in a session — a card the session log offers for
 * it. A system returns these from an entity expression named `SessionActions`
 * (a character's attacks and basic actions, a creature's statblock actions);
 * the log builds the cards, so its notation is the same in every system.
 */
export interface SessionAction {
  name: string;
  /** Its drawer stack: `attack`, `action`, `bonus`, `reaction`, … Defaults to
   *  `attack` when it rolls to hit, else `action`. */
  bucket?: string;
  /** Attack bonus (`+5`, or `+[[Initiative]]`-style notation). With it, the
   *  card rolls an attack and asks for a target. */
  hit?: string;
  /** Damage dice and type: `1d6+3 piercing`. */
  damage?: string;
  /** A saving throw it forces: `DEX 13`. */
  save?: string;
  /** The skills it checks with, one picked when played (`Study`: Arcana,
   *  History, …) — the card rolls `d20+[[Skill]]` for the chosen one. */
  skills?: string[];
  /** It is aimed at a creature (Influence), so the card asks for a target. */
  target?: boolean;
  /** Free-form: the card asks what happens (and, optionally, how it turns out
   *  and any item gained) instead of naming itself — for anything no other
   *  card covers. */
  freeform?: boolean;
  range?: string;
  /** The confirmation sentence shown before the card plays. */
  summary?: string;
  icon?: string;
  rank?: number;
  /** The note that describes it (`Dash`, `Shortsword`, `Humanoid Traits#Mining Pick`) —
   *  where a card's hover reads the action's description from. */
  link?: string;
  /**
   * A rider — rolled WITH an attack, never on its own (Mystic Mark): the extra
   * damage it adds, the uses it costs (`Mystic Mark`, 1), and the condition it
   * leaves on the target (`marked`), which later attacks find and ride free on.
   */
  rider?: { damage?: string; cost?: { resource: string; amount: number }; mark?: string };
  /** The ammunition each shot spends, and where the actor carries it. */
  ammo?: { item: string; path?: string[] };
  /** Where it comes from — a `spell`, a `weapon`, a `feature`, or one of the
   *  `basic` actions anyone has — so a crowded stack can be split by it. */
  origin?: "spell" | "weapon" | "feature" | "basic";
  /** A spell cast with a slot: its lowest circle, and its damage at each
   *  circle it can be cast at (`{ 1: "3d8 cold", 2: "4d8 cold" }`). */
  cast?: { circle: number; damage: Record<number, string> };
  /** A condition it can leave on its target (Icicle Javelin's `pinned`). */
  inflicts?: {
    condition: string;
    save?: string;
    when?: string;
    fail?: string;
    optional?: boolean;
    note?: string;
    on?: "fail";
  };
  /** The hit points it restores to its target, as dice (`2d4`) — aimed at the party. */
  heal?: string;
  /** The uses it spends as it plays, as the log names them (`Nature's Gift`, 1). */
  spends?: { resource: string; amount: number };
  /** A Multiattack: how many attacks, and which, its one action holds. */
  multiattack?: { count: number; attacks: string[] };
  /** An attack's reach — a `melee` or `ranged` weapon, or a `spell`. */
  attackForm?: "melee" | "ranged" | "spell";
}

export interface RollAspect {
  name?: string;
  form: "melee" | "ranged" | "spell" | "save" | "rider" | "healing" | "temp";
  /** A rider's mark: the condition it leaves on what it hits (`marked`). */
  mark?: string;
  /** A condition it can leave on what it hits, and how it's shaken off. */
  inflicts?: RollInflict;
  /** Spell circle (0 = cantrip). When set with `form: spell`, the form
   *  icon renders as a circled numeral. With `upcast`, it becomes a
   *  clickable cycle button. */
  circle?: number;
  damage?: DamageSpec | DamageSpec[];
  to_hit?: string;
  range?: string;
  save?: RollSave;
  /** Equipment requirement. `none` = always available (spells / mental);
   *  `one_hand` = weapon must be in a hand slot; `two_hands` = weapon in
   *  main_hand with off_hand empty; `free_hand` = at least one hand free
   *  (unarmed attacks). */
  requires?: "none" | "one_hand" | "two_hands" | "free_hand";
  /** Explicit pill-list for the Effects cell. Each entry is a predefined
   *  condition key (consumer-defined vocabulary) or a custom glyph
   *  object. Nothing is inferred from `notes`. */
  effects?: RollEffect[];
  notes?: string;
  /** Auto level-scaling (cantrips, class-feature dice growth). */
  leveled?: RollLeveled;
  /** User-selectable upcast overrides. Interactive form icon. */
  upcast?: RollUpcast;
  /** User-selectable cell-attached alternates. */
  swapOn?: RollSwap;
  /** Resource cost — rendered in the Cost column. */
  cost?: RollCost;
}

export interface WielderStats {
  str: number;
  dex: number;
  con: number;
  int: number;
  wis: number;
  cha: number;
  pb: number;
}

export interface WeaponOverlay {
  attackBonus?: number;
  extraDamage?: DamageSpec[];
  offHand?: boolean;
}

export declare function deriveWeaponForm(type: string | undefined): "melee" | "ranged";
export declare function parseWeaponDamage(raw: string | undefined): DamageSpec | null;
export declare function parseWeaponBonus(raw: string | undefined): number;
export declare function signed(n: number): string;
export declare function deriveWeaponRoll(
  element: ItemElementData,
  stats: WielderStats,
  overlay?: WeaponOverlay,
  displayName?: string
): RollAspect | null;

/**
 * Plural variant of `deriveWeaponRoll`. Prefers the element's
 * `weapon.rolls:` explicit templates when present (one row per
 * entry); falls back to a single-entry derivation from
 * `weapon.damage` when the list is absent.
 */
export declare function deriveWeaponRolls(
  element: ItemElementData,
  stats: WielderStats,
  overlay?: WeaponOverlay,
  displayName?: string
): RollAspect[];

/** React card for a parsed `rpg item.element` body. No auto-title or
 *  source footer — the host note's own heading + markdown supply those. */
export declare const ItemElementCard: React.FC<{
  data: ItemElementData;
  showDescription?: boolean;
  renderMarkdown?: (source: string) => React.ReactNode;
}>;

export declare const ItemMagicCard: React.FC<{
  data: ItemMagicData;
  showDescription?: boolean;
  renderMarkdown?: (source: string) => React.ReactNode;
}>;

/**
 * Spell compendium card. Renders a `rpg spell` fence body (parse with
 * `extractSpellBlocks`). Pass `title` to show the spell name as a header
 * (omit it when the host note's H1 already serves as the heading).
 */
export declare const SpellCard: React.FC<{
  body: SpellBody;
  sourcePath: string;
  title?: string;
  initialVariant?: string;
}>;

export declare const ItemPersonalCard: React.FC<{
  data: ItemPersonalData;
  resolution: PersonalResolution | null;
  renderMarkdown?: (source: string) => React.ReactNode;
}>;

export interface ContainerForSaleLocation {
  source: "section" | "items";
  sectionIndex: number;
  path: number[];
}

export declare const ItemContainerCard: React.FC<{
  data: ItemContainerData;
  resolution: ContainerResolution | null;
  lookup?: (target: string) => Record<string, unknown> | undefined;
  renderMarkdown?: (source: string) => React.ReactNode;
  onToggleForSale?: (location: ContainerForSaleLocation) => void;
}>;

// ─── Tables ───────────────────────────────────────────────────────────────────

export interface TableCell {
  value: string;
  colspan?: number;
}
export interface TableRow {
  cells: TableCell[];
}
export type FooterSegment =
  | { kind: "text"; text: string }
  | { kind: "roll"; targets: string[]; by?: string }
  | { kind: "oracle"; dice: string; answers: string[] }
  | { kind: "paginate"; size: number; controls: "prev-next" | "pages" | "show-more" };
export interface FooterCell {
  segments: FooterSegment[];
}
export interface FooterRow {
  cells: FooterCell[];
}
export type FooterRowItem =
  | { kind: "cells"; cells: TableCell[] }
  | { kind: "expr"; cells: FooterCell[] }
  | { kind: "divider" };
export interface TableDef {
  name: string;
  source?: string;
  columns: string[];
  columnLabels: string[];
  rows: TableRow[];
  headerRows: TableRow[];
  keyColumn?: string;
  caption?: string;
  classes: string[];
  footer: FooterRowItem[];
}

export interface EvalContext {
  tables: Record<string, TableDef>;
  vars: Record<string, string | number>;
  defaultSeed?: string;
}

export declare function parseTableBlock(name: string, body: string): TableDef;
export declare const RpgTable: React.FC<{
  def: TableDef;
  filePath?: string;
  sourcePath?: string;
}>;
export declare function substituteExpressions(source: string, ctx: EvalContext): string;

export interface PendingChoiceRowProps {
  pending: PendingChoice;
  onToggle?: (option: string) => void;
  onPick?: (option: string, delta: 1 | -1) => void;
  buyBudget?: number;
}
export declare const PendingChoiceRow: FunctionComponent<PendingChoiceRowProps>;

export interface MarkdownProps {
  source: string;
  sourcePath?: string;
  className?: string;
  /**
   * Optional expression-substitution context. When supplied, the component
   * runs `substituteExpressions(source, context)` before handing the text to
   * Obsidian's MarkdownRenderer.
   */
  context?: EvalContext;
}
export declare const Markdown: FunctionComponent<MarkdownProps>;

// ── Rule-value resolver ────────────────────────────────────────────
// Source-of-truth for runtime config values declared in `rpg rule.content`
// frontmatter `values:` maps. See lib/domains/rules/value-resolver-api.ts.

export interface GetRuleValueOpts<T> {
  /** Returned when the id isn't indexed (warmup not done, or no such block). */
  fallback?: T;
}

/**
 * Sync lookup of a value declared in a `rpg rule.content` block's
 * frontmatter `values:` map. `path` supports dotted notation
 * (`"reset.die"`).
 */
export declare function getRuleValue<T = unknown>(id: string, path: string, opts?: GetRuleValueOpts<T>): T | undefined;

export declare function getRuleValuesById(id: string): Record<string, unknown> | undefined;
export declare function listRuleValues(): Map<string, Record<string, unknown>>;

/**
 * Resolve a vault image path (wikilink, relative, or absolute URL) to a
 * browser-usable resource URL. Returns `null` if unresolvable.
 */
export declare function resolveVaultImage(raw: unknown, sourcePath: string): string | null;

// ── Rule view registry ─────────────────────────────────────────────
// Per-system view functions consumed by the rule-call processor. Export
// from your system's `config/rule-views.tsx` and re-export from
// `config/index.ts` so the ts-loader picks it up.

export type RuleViewMode = "join" | "each" | "args";

export interface RuleViewCtx {
  /** Filename of the imported file (no extension). */
  name: string;
  /** Body markdown. For `join` mode, all matching block bodies concatenated;
   *  for `each`/`args`, the single block's body. */
  content: string;
  /** YAML frontmatter of the (first / only) matching block. */
  frontmatter: Record<string, unknown>;
  /** Path of the imported file, for cross-references. */
  file: string;
  /** Named parameters from the call site, template-interpolated against
   *  frontmatter. Undefined keys mean "use default". */
  params?: Record<string, unknown>;
}

export interface RuleViewEntry {
  mode: RuleViewMode;
  /** Optional HTML tag to wrap all rendered items (e.g., `"ul"` for lists). */
  wrapper?: string;
  /** When true, whole-file imports pass the raw file body without inlining rpg fences. */
  raw?: boolean;
  render(ctx: RuleViewCtx, args?: unknown[]): import("react").ReactNode;
}

export type RuleViewMap = Record<string, RuleViewEntry>;

// ── Rule.side wrapper component ────────────────────────────────────
// React component for rendering an arbitrary string as a rule.side
// block from inside a view function. Composes the same float / callout /
// commentary / spread / note variants used by the `rpg rule.side` block
// processor.

export type SideKind = "float" | "callout" | "commentary" | "spread" | "note";
export type SidePreset =
  | "note"
  | "info"
  | "tip"
  | "success"
  | "question"
  | "warning"
  | "danger"
  | "example"
  | "quote"
  | "rules";

export interface RuleSideProps {
  /** Structural variant. Default `float`. */
  variant?: SideKind;
  /** Heading title (commentary and note may omit). */
  title?: string;
  /** Subtitle line — only used by the `spread` variant. */
  subtitle?: string;
  /** Markdown body. */
  content: string;
  /** Preset (note/tip/warning/rules/etc.) — applies default color/icon/title
   *  unless overridden by explicit props. */
  type?: SidePreset;
  /** Override accent color. */
  color?: string;
  /** Override icon (Lucide name or single emoji). */
  icon?: string;
  /** Float side — only meaningful for variant=float. Default right. */
  direction?: "left" | "right";
  /** Source path passed to the inner Markdown renderer for wikilink resolution. */
  sourcePath?: string;
}

export declare const RuleSide: FunctionComponent<RuleSideProps>;

// ── Statblock types ─────────────────────────────────────────────────────────

export interface StatVehicleData {
  name: string;
  size: string;
  type: string;
  dimensions?: string;
  stats: Record<string, string>;
  abilities: AbilityScores;
  features: StatFeatureEntry[];
  text?: string;
  view?: string;
  [key: string]: unknown;
}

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
  [key: string]: unknown;
}

export interface ResolvedStatFeature {
  name?: string;
  type?: string;
  text: string;
}

export type StatFeatureEntry = StatFeatureRef | ResolvedStatFeature;

export interface StatblockVehicleProps {
  name: string;
  size: string;
  type: string;
  dimensions?: string;
  stats: Record<string, string>;
  abilities: AbilityScores;
  /** Scores not known (an import could not read them; written as "—"): shown as "—". */
  unknownAbilities?: Array<keyof AbilityScores>;
  features: ResolvedStatFeature[];
  body?: string;
  image?: string;
  view?: string;
  sourcePath?: string;
}

export declare const StatblockVehicle: FunctionComponent<StatblockVehicleProps>;

export interface StatMonsterData {
  name: string;
  type: string;
  cr?: string;
  habitat?: string;
  treasure?: string;
  /** Monster Vault role and subrole, when written in the statblock. */
  role?: string;
  subrole?: string;
  /** ToV balance status/metrics (`rpg statblock balance` writes or overrides it). */
  balance?: unknown;
  /** Note `source:` frontmatter, when present. */
  source?: string;
  /** Link to a `stat.category` note. Categorized monsters inherit its habitat/
   *  treasure when fetched (own value wins) and hide their own habitat line. */
  category?: string;
  stats: Record<string, string>;
  abilities: AbilityScores;
  /** Scores not known (an import could not read them; written as "—"): shown as "—". */
  unknownAbilities?: Array<keyof AbilityScores>;
  features: StatFeatureEntry[];
  allFeatures?: StatFeatureEntry[];
  mainCr?: string;
  ranks?: Array<{
    cr: string;
    crNum: number;
    label: string;
    name?: string;
    type?: string;
    role?: string;
    subrole?: string;
    image?: string;
    source?: string;
    habitat?: string;
    treasure?: string;
    stats?: Record<string, string>;
    abilities?: Partial<AbilityScores>;
    lore?: string;
  }>;
  crRange?: { min?: string; max?: string };
  themes?: Array<{
    key: string;
    name: string;
    type: string;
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
    features: StatFeatureEntry[];
    allFeatures: StatFeatureEntry[];
    ranks?: StatMonsterData["ranks"];
    crRange?: { min?: string; max?: string };
    text?: string;
  }>;
  activeTheme?: string;
  hostSource?: string;
  text?: string;
  [key: string]: unknown;
}

export interface StatblockMonsterProps {
  name: string;
  type: string;
  cr?: string;
  mainCr?: string;
  habitat?: string;
  treasure?: string;
  /** Link to a `stat.category` note (`[[Bears]]`). When set, the monster's own
   *  Habitat/Treasure line is hidden (the category supplies those). */
  category?: string;
  image?: string;
  stats: Record<string, string>;
  abilities: AbilityScores;
  /** Scores not known (an import could not read them; written as "—"): shown as "—". */
  unknownAbilities?: Array<keyof AbilityScores>;
  features: ResolvedStatFeature[];
  allFeatures?: StatFeatureEntry[];
  ranks?: StatMonsterData["ranks"];
  crRange?: { min?: string; max?: string };
  themes?: StatMonsterData["themes"];
  activeTheme?: string;
  body?: string;
  hideTitle?: boolean;
  sourcePath?: string;
  /** Monster Vault role as written (`role:`): controller, leader, soldier or striker. Without it the card shows a guess, marked as one. */
  role?: string;
  /** Its subrole as written (`subrole:`), e.g. ambusher, healer, rank-and-file. */
  subrole?: string;
  /** ToV balance status/metrics (`balance:` in YAML), or computed live from resolved features. */
  balance?: unknown;
  /** Note `source:` frontmatter, when present. */
  source?: string;
  /** Host note `source:` before rank/theme overrides. */
  hostSource?: string;
  /** No role chip. */
  hideRole?: boolean;
  /** A kind shown in the title bar ("Summon"). */
  kind?: string;
}

export declare const StatblockMonster: FunctionComponent<StatblockMonsterProps>;

/** A creature template as a `rpg stat.template` block holds it (see the plugin's template-block.ts). */
export interface TemplateBlockData {
  name: string;
  /** A lineage: what a Humanoid (Any Lineage) NPC gains to be of it. */
  kind?: "lineage";
  appliesText: string;
  applies: {
    types: string[];
    other: string[];
    trueDragon?: boolean;
    ages?: string[];
    minInt?: number;
    minCr?: number;
    maxCr?: number;
    maxSize?: string;
    anyLineage?: boolean;
  };
  choose?: Array<{ key: string; damage: string[] }>;
  chooseText?: string;
  changes: Array<{ stat: string; [key: string]: unknown }>;
  features: Array<{
    id: string;
    name: string;
    type: string;
    formulas?: Record<string, string>;
    optional?: boolean;
    choice?: string;
    defence?: string;
    ref?: string;
  }>;
  alters?: Array<{ name: string; text: string }>;
  rules?: string[];
  loses?: string;
  featureNote: string;
}

/** A `stat.template` block's YAML read into a template. */
export declare function parseTemplateBlock(raw: Record<string, unknown>): TemplateBlockData;

/** The template sheet: its changes, and Try on (the template on a creature of the bestiary, Save as homebrew). */
export declare const StatblockTemplate: FunctionComponent<{ block: TemplateBlockData; sourcePath?: string }>;

/** A summon as a `rpg stat.summon` block holds it (see the plugin's summon.ts). */
export interface SummonBlockData {
  name: string;
  type: string;
  summoner?: string;
  params: Array<{
    name: string;
    label?: string;
    default?: number;
    min?: number;
    max?: number;
    ordinal?: boolean;
    from?: string;
  }>;
  forms: Array<{ name: string; stats?: Record<string, string>; features?: Array<Record<string, unknown>> }>;
  stats: Record<string, string>;
  abilities: Record<string, number>;
  features: Array<Record<string, unknown>>;
  apply?: { templates: string[]; types?: string[]; ac?: string; damage?: string; tempHp?: string };
  text?: string;
}

/** A `stat.summon` block's YAML read into a summon. */
export declare function parseSummonBlock(raw: Record<string, unknown>): SummonBlockData;

/** The summon sheet: numbers filled for the summoner, the circle and the form, each formula on a tap. */
export declare const StatblockSummon: FunctionComponent<{ block: SummonBlockData; sourcePath?: string }>;

/** A companion as a `rpg stat.companion` block holds it (see the plugin's companion.ts). */
export interface CompanionBlockData {
  name: string;
  image?: string;
  type: string;
  habitat?: string;
  source?: string;
  base?: string;
  adopted?: boolean;
  handler?: string;
  companion: {
    rarity?: string;
    environment?: string;
    diet?: string;
    taming?: string;
    startingBond: number;
    suggestedPersonalities: string[];
    familiar?: boolean;
  };
  personality?: string;
  cleverSkill?: string;
  bond?: number;
  companionCount?: number;
  lordOfTheHerd?: boolean;
  masterTrainer?: boolean;
  magicalBond?: boolean;
  stage?: "egg" | "taming" | "bonded";
  upkeep: { playRests: number; groomed: boolean };
  tamingProgress?: { successes: number; failures: number };
  egg?: { days: number; targetDays: number; warmToday?: boolean; moistToday?: boolean };
  trainingDrills: Partial<Record<string, { progress: number; setbacks: number }>>;
  boons: string[];
  training: AbilityScores;
  hitDice?: string;
  stats: Record<string, string>;
  scores: AbilityScores;
  abilities: AbilityScores;
  features: StatFeatureEntry[];
  variants?: Array<Record<string, unknown>>;
  activeVariant?: string;
  text?: string;
}

/** A `stat.companion` block's YAML read into a companion. */
export declare function parseCompanionBlock(raw: Record<string, unknown>): CompanionBlockData;

/** Evaluate a companion's effective stats, abilities, initiative, and Bond features. */
export declare function evaluateCompanion(
  block: CompanionBlockData,
  state?: Record<string, unknown>
): {
  name: string;
  type: string;
  bond: number;
  abilities: AbilityScores;
  stats: Record<string, string>;
  initiative: number;
  addedFeatures: ResolvedStatFeature[];
};

/** The companion sheet: Bond profile, Personality, Handler, Bond Strength (1–20), Boons, Training, and Adopt. */
export declare const StatblockCompanion: FunctionComponent<{ block: CompanionBlockData; sourcePath?: string }>;

export interface BondedCompanionEntry {
  path: string;
  name: string;
  species: string;
  type: string;
  bond: number;
  ac: string;
  hp: string;
  personality?: string;
}

/** Adopted companions in `<system>/adventuring/companions/` bonded to the character at `characterPath`. */
export declare function companionsOfCharacter(characterPath: string): Promise<BondedCompanionEntry[]>;

/** Map a creature note's frontmatter/fence into structured monster data. */
export declare function mapMonster(self: Record<string, unknown>): StatMonsterData;

export interface StatCategoryData {
  name: string;
  /** Heading level (1–6) for the category title; defaults to 2. */
  level?: number;
  subtitle?: string;
  habitat?: string;
  treasure?: string;
  text?: string;
  [key: string]: unknown;
}

/** @deprecated Use StatCategoryData */
export type StatGroupData = StatCategoryData;

export interface StatblockCategoryProps {
  name: string;
  /** Heading level (1–6) for the title; defaults to 2. */
  level?: number;
  subtitle?: string;
  habitat?: string;
  treasure?: string;
  body?: string;
  hideTitle?: boolean;
  sourcePath?: string;
}

/** @deprecated Use StatblockCategoryProps */
export type StatblockGroupProps = StatblockCategoryProps;

export declare const StatblockCategory: FunctionComponent<StatblockCategoryProps>;
/** @deprecated Use StatblockCategory */
export declare const StatblockGroup: FunctionComponent<StatblockCategoryProps>;

/** Map a `rpg stat.category` fence body into structured category data. */
export declare function mapCategory(self: Record<string, unknown>): StatCategoryData;
/** @deprecated Use mapCategory */
export declare function mapGroup(self: Record<string, unknown>): StatCategoryData;

export declare function resolveStatFeatures(
  refs: StatFeatureEntry[],
  sourcePath: string,
  selfProps: Record<string, unknown>
): Promise<ResolvedStatFeature[]>;

// ─── Fence utilities ────────────────────────────────────────────────────────

/**
 * Strip all `rpg <entity>.<block>` fences from a markdown body.
 * Fences with a `---` separator have their body text preserved inline;
 * fences without a separator are removed entirely.
 * Handles nested fences by matching backtick counts.
 */
export declare function stripRpgFences(source: string): string;
