import { parseArgs } from "node:util";
import {
  DEFAULT_RECHECK_EVERY_SESSIONS,
  DEFAULT_REUSE_AFTER_SESSIONS,
  type ReviewFlag,
} from "lib/domains/encounter-catalog/catalog";
import type { Confidence } from "lib/domains/encounter-catalog/extract-row";
import type { FitStateName } from "lib/domains/encounter-catalog/fit-state";
import { parseCr } from "lib/domains/encounter-sim/difficulty";
import { BALANCE_STATUSES, type BalanceStatus } from "lib/domains/encounter-sim/monster-balance";
import type { PacingMode, TrialRules } from "lib/domains/encounter-sim/types";
import {
  MONSTER_ROLES,
  parseRole,
  parseSubrole,
  type MonsterRole,
  type Subrole,
} from "lib/domains/encounter-sim/monster-role";

/** A wrong flag, value or subcommand of `rpg sim` (exit 1, with the usage). */
export class UsageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UsageError";
  }
}

export type Difficulty = "easy" | "challenging" | "deadly";

export const DIFFICULTIES: readonly Difficulty[] = ["easy", "challenging", "deadly"];

export type Rank = "cr" | "outcome";

export const RANKS: readonly Rank[] = ["cr", "outcome"];

export const PACING_MODES: readonly PacingMode[] = ["baseline", "max"];

/** Which tiers of play an encounter may be from: the party's own, it and lower ones, or any. */
export type TierScope = "same" | "lower" | "all";

export const TIER_SCOPES: readonly TierScope[] = ["same", "lower", "all"];

export const CONFIDENCES: readonly Confidence[] = ["high", "medium", "low"];

export const FIT_STATE_NAMES: readonly FitStateName[] = ["fit", "too-easy", "too-hard"];

export const REVIEW_FLAGS: readonly ReviewFlag[] = ["draft", "confirmed"];

export const BALANCE_SOURCE_FILTERS = ["official", "adapted", "wotc", "kp5e", "third-party", "homebrew"] as const;
export type BalanceSourceFilter = (typeof BALANCE_SOURCE_FILTERS)[number];

export const BALANCE_NICHE_FILTERS = ["duplicate", "crowded", "gimmick", "summon", "any"] as const;
export type BalanceNicheFilter = (typeof BALANCE_NICHE_FILTERS)[number];

/** The actions of `rpg sim catalog <action>`. */
export const CATALOG_ACTIONS = [
  "init",
  "draft",
  "add",
  "confirm",
  "remove",
  "tag",
  "use",
  "prepare",
  "adjust",
  "session",
  "check",
  "suggest",
  "list",
] as const;
export type CatalogAction = (typeof CATALOG_ACTIONS)[number];

export interface SimFlag {
  name: string;
  kind: "string" | "boolean";
  multiple?: boolean;
  default: string | number | boolean | string[] | undefined;
  description: string;
  short?: string;
  /** The placeholder shown for the flag's value in the help. */
  value?: string;
}

/** Every flag of `rpg sim`: parsed from this table and the help is written from it. */
export const SIM_FLAGS: readonly SimFlag[] = [
  {
    name: "pc",
    kind: "string",
    multiple: true,
    default: [],
    value: "<note>",
    description: "a party member's note; repeat for each (default: the four stock characters)",
  },
  {
    name: "monster",
    kind: "string",
    multiple: true,
    default: [],
    value: '"<note>[:<count>]"',
    description: "a monster note and how many (count defaults to 1); repeat for each group",
  },
  {
    name: "base",
    kind: "string",
    multiple: true,
    default: [],
    value: '"<note>[:<count>]"',
    description:
      "`suggest`, `plan`: a group always in the fight (as --monster); one more kind is swept and added to it; repeat for each",
  },
  {
    name: "seed",
    kind: "string",
    default: 1,
    value: "<n>",
    description: "the random seed (an integer); the same seed gives the same result",
  },
  {
    name: "trials",
    kind: "string",
    default: 200,
    value: "<n>",
    description: "how many fights to simulate (a positive integer)",
  },
  {
    name: "rounds",
    kind: "string",
    default: 20,
    value: "<n>",
    description: "the round cap of a fight (a positive integer)",
  },
  {
    name: "distance",
    kind: "string",
    default: 30,
    value: "<feet>",
    description:
      "how far apart the sides start, in feet: melee needs its reach, creatures move their speed, ranged attacks next to an enemy have disadvantage or draw opportunity attacks",
  },
  {
    name: "lair",
    kind: "boolean",
    default: false,
    description: "the fight is in a lair: a monster with lair actions (its category note's) uses one on initiative 20",
  },
  {
    name: "terrain",
    kind: "string",
    default: undefined,
    value: "difficult",
    description: "difficult terrain: moving on the ground costs double (fliers aloft are spared)",
  },
  {
    name: "cover",
    kind: "string",
    multiple: true,
    default: [],
    value: "<side>:half|three-quarters",
    description:
      "cover for a side (party or monsters) not in melee: +2 or +5 to AC against ranged attacks and to DEX saves; repeatable",
  },
  {
    name: "map",
    kind: "string",
    default: undefined,
    value: "<note>",
    description:
      "`run` only: fight on the note's rpg map (its walls, cover and difficult ground, everyone on their token); with no --monster, the monsters its tokens link",
  },
  {
    name: "high-ground",
    kind: "string",
    default: undefined,
    value: "<side>:<feet>",
    description: "that side's back line stands on a ledge this high; climbing to it costs double",
  },
  {
    name: "surprise",
    kind: "string",
    default: undefined,
    value: "party|monsters",
    description: "that side is caught unready: its first round's turns are skipped",
  },
  {
    name: "morale",
    kind: "boolean",
    default: false,
    description:
      "a beaten side scatters: a monster below half its HP with half or more of its side down quits the fight (never returns); PCs never flee",
  },
  {
    name: "resources",
    kind: "string",
    default: undefined,
    value: "<share>",
    description:
      "the party starts at this share of its hit points and spell slots (0.75 for a day that already cost a quarter); the spent share counts into the HP lost",
  },
  {
    name: "pacing",
    kind: "string",
    default: "max",
    value: "baseline|max",
    description:
      "monster action pacing: roleplay actions, AoE target caps, spells and legendary points within each statblock's CR + subtype baseline (baseline), or greedy max output (max)",
  },
  {
    name: "difficulty",
    kind: "string",
    default: "challenging",
    value: "easy|challenging|deadly",
    description:
      "the difficulty `suggest` aims for (`catalog init`: the one the catalog's encounters are judged by; `plan`: the catalog's)",
  },
  {
    name: "tiers",
    kind: "string",
    default: "same",
    value: "same|lower|all",
    description:
      "`suggest`, `plan`, `catalog check|suggest|list`: encounters of the party's tier only (same), also lower tiers for story use (lower), or any (all); an untagged entry or a swept monster is in the tier when no monster is above the party's single-monster CR",
  },
  {
    name: "rank",
    kind: "string",
    default: "outcome",
    value: "cr|outcome",
    description:
      "`suggest`: rank by simulated outcome with a wide sweep (outcome), or by total CR near the target (cr)",
  },
  {
    name: "habitat",
    kind: "string",
    default: undefined,
    value: "<name>",
    description: "`suggest`, `plan`: only monsters of this habitat (`plan`: also catalog entries tagged with it)",
  },
  {
    name: "type",
    kind: "string",
    default: undefined,
    value: "<text>",
    description: "`suggest`, `plan`: only monsters whose type contains this text",
  },
  {
    name: "cr",
    kind: "string",
    default: undefined,
    value: "<cr>",
    description: "`suggest`, `plan`: only monsters of exactly this CR (e.g. 1/2); `homebrew`: the new creature's CR",
  },
  {
    name: "limit",
    kind: "string",
    default: 20,
    value: "<n>",
    description:
      "`suggest`: the most candidates to list (0 or more); `plan`: the most options (3); `catalog`: the most entries to check or list (draft: 40, suggest: 10, check and list: all)",
  },
  {
    name: "party-name",
    kind: "string",
    default: undefined,
    value: '"<name>"',
    description: "`catalog init`: the party's name (the catalog's file is named from it)",
  },
  {
    name: "catalog",
    kind: "string",
    default: undefined,
    value: "<path|party name>",
    description:
      "`catalog`, `plan`: the catalog note, a vault path or a party name (default: the one catalog under <system>/gm-tools/encounter-catalog/)",
  },
  {
    name: "name",
    kind: "string",
    default: undefined,
    value: '"<name>"',
    description: "`catalog add`: the encounter's name; `homebrew`: the new creature's",
  },
  {
    name: "every",
    kind: "string",
    default: DEFAULT_RECHECK_EVERY_SESSIONS,
    value: "<n>",
    description: "`catalog init`: check an entry again after this many sessions (0 turns it off)",
  },
  {
    name: "reuse-after",
    kind: "string",
    default: DEFAULT_REUSE_AFTER_SESSIONS,
    value: "<n>",
    description: "`catalog init`: an encounter run at session S is offered again from session S + n (0: at once)",
  },
  {
    name: "session",
    kind: "string",
    default: undefined,
    value: "<n>",
    description:
      "`catalog init|check|suggest|use`, `plan`: the party's session number (default: 0 on init, else the catalog's own); `catalog session`: set it",
  },
  {
    name: "only",
    kind: "string",
    multiple: true,
    default: [],
    value: "<id>",
    description:
      "`catalog draft`: with --accept, write only these drafts (whatever their confidence), the ones a review kept; repeat for each",
  },
  {
    name: "add-tag",
    kind: "string",
    multiple: true,
    default: [],
    value: "<tag>",
    description: "`catalog tag`: a tag to add to the entries; repeat for each",
  },
  {
    name: "drop-tag",
    kind: "string",
    multiple: true,
    default: [],
    value: "<tag>",
    description: "`catalog tag`: a tag to take off the entries (plural or not); repeat for each",
  },
  {
    name: "include-used",
    kind: "boolean",
    default: false,
    description: "`catalog suggest`, `plan`: also entries run too recently (see --reuse-after)",
  },
  {
    name: "fit",
    kind: "string",
    multiple: true,
    default: [],
    value: "fit|too-easy|too-hard",
    description: "`suggest`: only candidates with this fit; repeat for each (default: all)",
  },
  {
    name: "tag",
    kind: "string",
    multiple: true,
    default: [],
    value: "<tag>",
    description: "`catalog`, `plan`: a tag the entry must have; repeat for each (all must match)",
  },
  {
    name: "any-tag",
    kind: "string",
    multiple: true,
    default: [],
    value: "<tag>",
    description: "`catalog suggest|list`, `plan`: the entry must have at least one of these tags; repeat for each",
  },
  {
    name: "state",
    kind: "string",
    multiple: true,
    default: [],
    value: "fit|too-easy|too-hard",
    description: "`catalog suggest|list`: the fit states to show; repeat for each (suggest default: fit)",
  },
  {
    name: "review",
    kind: "string",
    default: undefined,
    value: "draft|confirmed",
    description: "`catalog list`: only entries with this review flag",
  },
  {
    name: "min-confidence",
    kind: "string",
    default: "high",
    value: "high|medium|low",
    description: "`catalog draft`: with --accept, the lowest confidence that is written to the catalog",
  },
  {
    name: "accept",
    kind: "boolean",
    default: false,
    description:
      "`catalog draft`: write the drafts (at or above --min-confidence) to the catalog; `catalog adjust`, `build`, `suggest`: write the best (or --pick) as a new draft; else a dry run",
  },
  {
    name: "model",
    kind: "string",
    multiple: true,
    default: [],
    value: "single|double|boss|matched|horde",
    description:
      "`build`: only this encounter model (single big monster, double trouble, boss and lieutenants, matched set of foes, horde of minions); repeat for each (default: all)",
  },
  {
    name: "pick",
    kind: "string",
    default: 1,
    value: "<n>",
    description:
      "`catalog adjust`, `build`, `suggest`: with --accept, which of the shown options to keep (1 is the best)",
  },
  {
    name: "force",
    kind: "boolean",
    default: false,
    description:
      "`catalog check`: simulate every entry again, not only the ones that need it; `templates --write`: write every template note's stat.template block again from its prose",
  },
  {
    name: "refresh",
    kind: "boolean",
    default: false,
    description: "`catalog suggest`: run `check` first, then suggest",
  },
  {
    name: "include-stale",
    kind: "boolean",
    default: false,
    description: "`catalog suggest`: also entries whose fit is out of date or unchecked",
  },
  {
    name: "include-draft",
    kind: "boolean",
    default: false,
    description: "`catalog suggest`: also entries nobody has confirmed",
  },
  {
    name: "brief",
    kind: "boolean",
    default: false,
    description:
      "`run`, `suggest`, `catalog suggest`: the short answer a model needs (groups as --monster takes them, no per-trial arrays or statblocks)",
  },
  {
    name: "role",
    kind: "string",
    multiple: true,
    default: [],
    value: "<role|subrole>",
    description:
      "`roles`: only monsters of this role (controller, leader, soldier, striker) or subrole (ambusher, healer…); repeat for each; `equivalents`: look for this role or subrole instead of the monster's own",
  },
  {
    name: "write",
    kind: "boolean",
    default: false,
    description:
      "`roles`: write each guess at or above --min-confidence as `role:` in its statblock (never over a written role); `homebrew`: write the new creature's note; else a dry run",
  },
  {
    name: "template",
    kind: "string",
    default: undefined,
    value: '"<template>"',
    description:
      "`homebrew`: apply this creature template (a note in <system>/worldbuilding/bestiary/templates/: Zombie, Skeleton, Shadow…); `rpg statblock templates` lists them",
  },
  {
    name: "choose",
    kind: "string",
    default: undefined,
    value: "<option>",
    description:
      "`homebrew --template`: the option the template asks for (an element, a season, a damage type: fire, summer, air:thunder)",
  },
  {
    name: "trait",
    kind: "string",
    multiple: true,
    default: [],
    value: '"<feature>"',
    description:
      "`homebrew --template`: a feature to choose from the template's list (Demon Caller's Stench…); repeat for each",
  },
  {
    name: "dice",
    kind: "string",
    multiple: true,
    default: [],
    value: "<from>=<to>[:occ]",
    description:
      "`spells adjust`: swap this damage dice literal for that one (2d6=4d6), occurrence :N (1-based, before the At Higher Circles part) when the text has several; the roll.damage YAML follows the first; repeat for each",
  },
  {
    name: "upcast-step",
    kind: "string",
    default: undefined,
    value: "1|2|3",
    description:
      "`spells adjust`: (re)build the roll.upcast ladder off the base damage at this cadence (1 die for each | every two | every three slots above the circle) and phrase the At Higher Circles sentence to it",
  },
  {
    name: "fix-terms",
    kind: "boolean",
    default: false,
    description: "`spells adjust`: 5e wording sweep (slot level → slot, Nth level → Nth circle in slot phrasing)",
  },
  {
    name: "set",
    kind: "string",
    multiple: true,
    default: [],
    value: '"<note>=<role>/<subrole>"',
    description:
      "`roles`: write this role and subrole in the monster's statblock (over any written; the role alone, or the subrole alone with its role implied); repeat for each",
  },
  {
    name: "confidence",
    kind: "string",
    multiple: true,
    default: [],
    value: "high|medium|low",
    description: "`roles`: only guesses of this confidence (a written role counts as none); repeat for each",
  },
  {
    name: "features",
    kind: "boolean",
    default: false,
    description:
      "`roles`: add each monster's stats and features as prose (a dossier for a person or a model to decide the role from)",
  },
  {
    name: "steps",
    kind: "string",
    default: 1,
    value: "<n>",
    description: "`equivalents`: how many steps of the CR ladder (… 1/4, 1/2, 1, 2 …) from the monster's CR to look",
  },
  {
    name: "source",
    kind: "string",
    multiple: true,
    default: [],
    value: "official|adapted|wotc|kp5e|third-party|homebrew",
    description: "`balance`: only monsters from this source group; repeat for each (default: all)",
  },
  {
    name: "status",
    kind: "string",
    multiple: true,
    default: [],
    value: "balanced|undertuned|overtuned|needs-conversion|broken|non-cr|reviewed",
    description: "`balance`: only monsters with this balance verdict; repeat for each (default: all)",
  },
  {
    name: "niche",
    kind: "string",
    default: undefined,
    value: "duplicate|crowded|gimmick|summon|any",
    description: "`balance`: only monsters flagged for bestiary niche overlap or redundancy",
  },
  {
    name: "full",
    kind: "boolean",
    default: false,
    description: "`show`: include full note prose without truncation",
  },
  {
    name: "vault",
    kind: "string",
    default: undefined,
    value: "<path>",
    description: "the vault (default: $RPG_VAULT, else the one this plugin is in)",
  },
  {
    name: "json",
    kind: "boolean",
    default: false,
    description: "JSON instead of Markdown",
  },
  {
    name: "help",
    kind: "boolean",
    short: "h",
    default: false,
    description: "this help",
  },
];

export interface MonsterGroup {
  note: string;
  count: number;
}

export interface SimOptions {
  /** The subcommand: `run`, `suggest`, `plan` or `catalog` (others are the dispatcher's to refuse). */
  subcommand: string | undefined;
  /** `catalog` only: the action (the second bare word). */
  action?: string;
  /** `catalog`: the bare words after the action (notes and folders to draft from, entry ids); `plan`, `build`, `suggest`: theme words. */
  args: string[];
  pc: string[];
  monsters: MonsterGroup[];
  /** `suggest` only: groups that are always part of the fight. */
  base: MonsterGroup[];
  seed: number;
  trials: number;
  rounds: number;
  /** How far apart the sides start, in feet (positions). */
  distance: number;
  /** The fight is in a lair. */
  lair: boolean;
  /** `run --map`: the note of the battle map to fight on. */
  map?: string;
  /** Difficult terrain, cover by side, and a side's high ground. */
  difficult: boolean;
  cover: Partial<Record<"party" | "monsters", number>>;
  highGround?: { side: "party" | "monsters"; height: number };
  /** The side caught unready (its first round's turns are skipped). */
  surprise?: "party" | "monsters";
  /** A beaten side scatters (monsters fleeing). */
  morale: boolean;
  /** The share of its hit points and spell slots the party starts with (the day so far); absent or 1: full. */
  resources?: number;
  /** Monster action pacing: `"baseline"` paces output to CR + subtype baseline, `"max"` plays greedily. */
  pacing: PacingMode;
  difficulty: Difficulty;
  rank: Rank;
  tiers: TierScope;
  habitat?: string;
  type?: string;
  cr?: string;
  limit: number;
  /** The flags that were written on the command line (long names), in no order; `catalog` checks them against its action. */
  given: string[];
  /** Whether --limit was given (the catalog actions have defaults of their own). */
  limitSet: boolean;
  partyName?: string;
  catalog?: string;
  name?: string;
  every?: number;
  reuseAfter?: number;
  session?: number;
  addTags: string[];
  dropTags: string[];
  /** `catalog draft --accept`: only these draft ids. */
  only: string[];
  includeUsed: boolean;
  /** `suggest`: the fits to keep (empty: all). */
  fits: FitStateName[];
  tags: string[];
  anyTags: string[];
  states: FitStateName[];
  review?: ReviewFlag;
  minConfidence: Confidence;
  accept: boolean;
  force: boolean;
  refresh: boolean;
  includeStale: boolean;
  includeDraft: boolean;
  vault?: string;
  json: boolean;
  full: boolean;
  /** `run`, `suggest`, `catalog suggest`: print the short form (see brief.ts). */
  brief: boolean;
  /** `roles`: the roles or subroles to list; `equivalents`: the role or subrole to look for. */
  roles: Array<MonsterRole | Subrole>;
  /** `roles`: `<note>=<role>` to write. */
  set: string[];
  /** `homebrew`: the creature template to apply. */
  template?: string;
  /** `homebrew --template`: the template's option. */
  choose?: string;
  /** `homebrew --template`: features chosen from its list. */
  traits: string[];
  /** `spells adjust`: dice swaps as `<from>=<to>[:occ]`. */
  dice: string[];
  /** `spells adjust`: upcast ladder cadence (1 die for each | every two | every three slots above). */
  upcastStep?: string;
  /** `spells adjust`: the 5e wording sweep. */
  fixTerms: boolean;
  /** `roles`: write the guesses. */
  write: boolean;
  /** `equivalents`: CR ladder steps to look. */
  steps: number;
  /** `roles`: the guess confidences to keep (empty: all). */
  confidences: Confidence[];
  /** `roles`: add each monster's stats and features. */
  features: boolean;
  /** `catalog adjust`, `build`: which option `--accept` keeps (1-based). */
  pick: number;
  /** `build`: the encounter models to fill. */
  models: string[];
  /** `balance`: source groups to filter by. */
  sources: BalanceSourceFilter[];
  /** `balance`: balance statuses to filter by. */
  balanceStatuses: BalanceStatus[];
  /** `balance`: niche overlap filter. */
  niche?: BalanceNicheFilter;
}

export interface ParsedSim {
  subcommand: string | undefined;
  help: boolean;
  options: SimOptions;
}

function flagDefault<T>(name: string): T {
  const flag = SIM_FLAGS.find((f) => f.name === name);
  if (!flag) throw new Error(`No sim flag "${name}".`);
  return flag.default as T;
}

function defaultOptions(subcommand: string | undefined): SimOptions {
  return {
    subcommand,
    args: [],
    pc: [],
    monsters: [],
    base: [],
    seed: flagDefault<number>("seed"),
    trials: flagDefault<number>("trials"),
    rounds: flagDefault<number>("rounds"),
    distance: flagDefault<number>("distance"),
    lair: false,
    difficult: false,
    morale: false,
    pacing: flagDefault<PacingMode>("pacing"),
    cover: {},
    difficulty: flagDefault<Difficulty>("difficulty"),
    rank: flagDefault<Rank>("rank"),
    tiers: flagDefault<TierScope>("tiers"),
    limit: flagDefault<number>("limit"),
    given: [],
    limitSet: false,
    tags: [],
    anyTags: [],
    states: [],
    addTags: [],
    dropTags: [],
    only: [],
    includeUsed: false,
    fits: [],
    minConfidence: flagDefault<Confidence>("min-confidence"),
    accept: false,
    force: false,
    refresh: false,
    includeStale: false,
    includeDraft: false,
    json: false,
    full: false,
    brief: false,
    roles: [],
    set: [],
    traits: [],
    dice: [],
    upcastStep: flagDefault<string>("upcast-step"),
    fixTerms: false,
    write: false,
    steps: flagDefault<number>("steps"),
    confidences: [],
    features: false,
    pick: flagDefault<number>("pick"),
    models: [],
    sources: [],
    balanceStatuses: [],
  };
}

/** The values of a repeatable tag flag, trimmed; an empty one is refused. */
function tagList(flag: string, raw: string | boolean | string[] | undefined): string[] {
  const values = Array.isArray(raw) ? raw : [];
  return values.map((value) => {
    const tag = value.trim();
    if (!tag) throw new UsageError(`--${flag} needs a tag, got an empty value.`);
    return tag;
  });
}

/** Upper bounds that keep a run's memory and time sane (per-trial arrays, one combatant per monster). */
export const MAX_TRIALS = 100_000;
export const MAX_MONSTER_COUNT = 100;

const INTEGER = /^[+-]?\d+$/;

function integer(flag: string, raw: string, min: number | undefined, what: string): number {
  const text = raw.trim();
  const n = INTEGER.test(text) ? Number(text) : NaN;
  if (!Number.isSafeInteger(n) || (min !== undefined && n < min)) {
    throw new UsageError(`--${flag} must be ${what}, got "${raw}".`);
  }
  return n;
}

/** `Note:3` -> {note, count}: split at the last colon, no colon means one. `flag` names the option in errors. */
export function parseMonster(raw: string, flag = "monster"): MonsterGroup {
  const at = raw.lastIndexOf(":");
  if (at < 0) {
    if (!raw.trim()) throw new UsageError(`--${flag} must name a note, got "${raw}".`);
    return { note: raw.trim(), count: 1 };
  }
  const note = raw.slice(0, at).trim();
  const suffix = raw.slice(at + 1).trim();
  if (!/^\d+$/.test(suffix) || !Number.isSafeInteger(Number(suffix)) || Number(suffix) < 1) {
    throw new UsageError(
      `--${flag} "${raw}": the count "${suffix}" must be a positive integer (use "Name:3" or just "Name").`
    );
  }
  if (!note) throw new UsageError(`--${flag} "${raw}" has no note name.`);
  if (Number(suffix) > MAX_MONSTER_COUNT) {
    throw new UsageError(`--${flag} "${raw}": the count "${suffix}" must be at most ${MAX_MONSTER_COUNT}.`);
  }
  return { note, count: Number(suffix) };
}

/**
 * Whether the tokens ask for help: `-h`/`--help` anywhere, or `help` as the first bare token.
 * Decided before any parsing, so help wins over every other error.
 */
function asksForHelp(tokens: string[]): boolean {
  if (tokens.some((t) => t === "-h" || t === "--help")) return true;
  // Only a leading `help`: a later bare token may be a flag's value (`--monster help`), and the
  // `--vault X help` form is the parsed subcommand, which dispatch treats as help too.
  return tokens[0] === "help";
}

function parseOptionsTable(): Record<string, { type: "string" | "boolean"; multiple?: boolean; short?: string }> {
  const table: Record<string, { type: "string" | "boolean"; multiple?: boolean; short?: string }> = {};
  for (const flag of SIM_FLAGS) {
    table[flag.name] = {
      type: flag.kind,
      ...(flag.multiple ? { multiple: true } : {}),
      ...(flag.short ? { short: flag.short } : {}),
    };
  }
  return table;
}

/** Parse and validate the tokens after `sim`. Throws UsageError on any bad flag or value. */
export function parseSimArgv(tokens: string[]): ParsedSim {
  if (asksForHelp(tokens)) {
    return { subcommand: tokens[0] === "help" ? "help" : undefined, help: true, options: defaultOptions(undefined) };
  }

  // Allow signed step shifts after `--cr` (e.g. `rpg sim scale "Owlbear" --cr -2`) without `parseArgs` reading `-2` as a flag.
  const normalizedTokens: string[] = [];
  for (let i = 0; i < tokens.length; i++) {
    if (tokens[i] === "--cr" && i + 1 < tokens.length && /^[+-]\d+$/.test(tokens[i + 1])) {
      normalizedTokens.push(`--cr=${tokens[i + 1]}`);
      i++;
    } else {
      normalizedTokens.push(tokens[i]);
    }
  }

  let parsed;
  try {
    parsed = parseArgs({
      args: normalizedTokens,
      allowPositionals: true,
      strict: true,
      options: parseOptionsTable(),
    });
  } catch (err) {
    throw new UsageError(err instanceof Error ? err.message : String(err));
  }
  const values = parsed.values as Record<string, string | boolean | string[] | undefined>;
  const [subcommand, ...extra] = parsed.positionals;
  // `catalog` takes an action and then bare words of its own, `plan` and `suggest` theme words; the others take none.
  const isCatalog = subcommand === "catalog";
  const takesWords =
    subcommand === "plan" ||
    subcommand === "suggest" ||
    subcommand === "roles" ||
    subcommand === "equivalents" ||
    subcommand === "build" ||
    subcommand === "homebrew" ||
    subcommand === "scale" ||
    subcommand === "templates" ||
    subcommand === "calibrate" ||
    subcommand === "spells" ||
    subcommand === "rolls" ||
    subcommand === "adjust" ||
    subcommand === "show" ||
    subcommand === "balance";
  if (!isCatalog && !takesWords && extra.length) {
    throw new UsageError(`Unexpected argument "${extra[0]}".`);
  }

  const options = defaultOptions(subcommand);
  if (isCatalog) {
    options.action = extra[0];
    options.args = extra.slice(1);
  } else if (subcommand === "plan" || subcommand === "build" || subcommand === "suggest") {
    options.args = extra.flatMap((word) => word.split(/\s+/)).filter((word) => word.length > 0);
  } else if (takesWords) {
    options.args = extra.map((word) => word.trim()).filter((word) => word.length > 0);
  }

  const pcs = (values.pc as string[] | undefined) ?? [];
  for (const pc of pcs) {
    if (!pc.trim()) throw new UsageError(`--pc needs a note, got an empty value.`);
  }
  options.pc = pcs.map((pc) => pc.trim());
  options.monsters = ((values.monster as string[] | undefined) ?? []).map((m) => parseMonster(m));
  options.base = ((values.base as string[] | undefined) ?? []).map((m) => parseMonster(m, "base"));

  if (typeof values.seed === "string") {
    options.seed = integer("seed", values.seed, undefined, "an integer");
    // The stream folds its seed to 32 bits: a larger one would silently repeat another seed's run.
    if (Math.abs(options.seed) > 0xffffffff) {
      throw new UsageError(`--seed must be an integer no larger than 4294967295, got "${values.seed}".`);
    }
  }
  if (typeof values.trials === "string") {
    options.trials = integer("trials", values.trials, 1, "a positive integer");
    if (options.trials > MAX_TRIALS) {
      throw new UsageError(`--trials must be at most ${MAX_TRIALS}, got "${values.trials}".`);
    }
  }
  if (typeof values.rounds === "string") {
    options.rounds = integer("rounds", values.rounds, 1, "a positive integer");
  }
  if (typeof values.distance === "string") {
    options.distance = integer("distance", values.distance, 0, "a whole number of feet, 0 or more");
  }
  if (typeof values.limit === "string") {
    options.limit = integer("limit", values.limit, 0, "a non-negative integer");
    options.limitSet = true;
  }
  if (typeof values.every === "string") options.every = integer("every", values.every, 0, "a non-negative integer");
  if (typeof values.session === "string") {
    options.session = integer("session", values.session, 0, "a non-negative integer");
  }
  if (typeof values["reuse-after"] === "string") {
    options.reuseAfter = integer("reuse-after", values["reuse-after"], 0, "a non-negative integer");
  }
  options.addTags = tagList("add-tag", values["add-tag"]);
  options.only = ((values.only as string[] | undefined) ?? []).map((v) => v.trim()).filter(Boolean);
  options.dropTags = tagList("drop-tag", values["drop-tag"]);
  options.includeUsed = values["include-used"] === true;
  options.lair = values.lair === true;
  if (typeof values.map === "string" && values.map.trim()) options.map = values.map.trim();
  if (typeof values.terrain === "string") {
    if (values.terrain.trim().toLowerCase() !== "difficult")
      throw new UsageError(`--terrain must be "difficult", got "${values.terrain}".`);
    options.difficult = true;
  }
  for (const raw of (values.cover as string[] | undefined) ?? []) {
    const m = raw
      .trim()
      .toLowerCase()
      .match(/^(party|monsters):(half|three-quarters|3\/4|1\/2)$/);
    if (!m) throw new UsageError(`--cover takes <side>:half|three-quarters (party or monsters), got "${raw}".`);
    options.cover[m[1] as "party" | "monsters"] = m[2] === "half" || m[2] === "1/2" ? 2 : 5;
  }
  if (typeof values["high-ground"] === "string") {
    const m = values["high-ground"]
      .trim()
      .toLowerCase()
      .match(/^(party|monsters):(\d+)$/);
    if (!m)
      throw new UsageError(`--high-ground takes <side>:<feet> (party or monsters), got "${values["high-ground"]}".`);
    options.highGround = { side: m[1] as "party" | "monsters", height: parseInt(m[2], 10) };
  }
  if (typeof values.surprise === "string") {
    const s = values.surprise.trim().toLowerCase();
    if (s !== "party" && s !== "monsters") {
      throw new UsageError(`--surprise must be party or monsters, got "${values.surprise}".`);
    }
    options.surprise = s;
  }
  if (typeof values.resources === "string") {
    const raw = values.resources.trim();
    const n = Number(raw);
    if (!Number.isFinite(n) || n <= 0 || n > 1) {
      throw new UsageError(
        `--resources must be a share greater than 0 and at most 1 (like 0.75), got "${values.resources}".`
      );
    }
    options.resources = n;
  }
  options.morale = values.morale === true;
  if (typeof values.pacing === "string") {
    const p = values.pacing.trim().toLowerCase();
    if (!(PACING_MODES as readonly string[]).includes(p)) {
      throw new UsageError(`--pacing must be one of ${PACING_MODES.join(", ")}, got "${values.pacing}".`);
    }
    options.pacing = p as PacingMode;
  }
  options.fits = ((values.fit as string[] | undefined) ?? []).map((raw) => {
    const fit = raw.trim().toLowerCase();
    if (!(FIT_STATE_NAMES as readonly string[]).includes(fit)) {
      throw new UsageError(`--fit must be one of ${FIT_STATE_NAMES.join(", ")}, got "${raw}".`);
    }
    return fit as FitStateName;
  });
  options.tags = tagList("tag", values.tag);
  options.anyTags = tagList("any-tag", values["any-tag"]);
  options.states = ((values.state as string[] | undefined) ?? []).map((raw) => {
    const state = raw.trim().toLowerCase();
    if (!(FIT_STATE_NAMES as readonly string[]).includes(state)) {
      throw new UsageError(`--state must be one of ${FIT_STATE_NAMES.join(", ")}, got "${raw}".`);
    }
    return state as FitStateName;
  });
  if (typeof values.review === "string") {
    const review = values.review.trim().toLowerCase();
    if (!(REVIEW_FLAGS as readonly string[]).includes(review)) {
      throw new UsageError(`--review must be one of ${REVIEW_FLAGS.join(", ")}, got "${values.review}".`);
    }
    options.review = review as ReviewFlag;
  }
  if (typeof values["min-confidence"] === "string") {
    const confidence = values["min-confidence"].trim().toLowerCase();
    if (!(CONFIDENCES as readonly string[]).includes(confidence)) {
      throw new UsageError(
        `--min-confidence must be one of ${CONFIDENCES.join(", ")}, got "${values["min-confidence"]}".`
      );
    }
    options.minConfidence = confidence as Confidence;
  }
  for (const flag of ["party-name", "catalog", "name"] as const) {
    const value = values[flag];
    if (typeof value === "string" && !value.trim()) throw new UsageError(`--${flag} needs a value, got an empty one.`);
  }
  if (typeof values["party-name"] === "string") options.partyName = values["party-name"].trim();
  if (typeof values.catalog === "string") options.catalog = values.catalog.trim();
  if (typeof values.name === "string") options.name = values.name.trim();
  options.given = Object.entries(values)
    .filter(([, value]) => value !== undefined)
    .map(([flag]) => flag);
  options.accept =
    values.accept === true ||
    (values.write === true && (subcommand === "suggest" || subcommand === "build" || subcommand === "catalog"));
  options.force = values.force === true;
  options.refresh = values.refresh === true;
  options.includeStale = values["include-stale"] === true;
  options.includeDraft = values["include-draft"] === true;
  if (typeof values.difficulty === "string") {
    const d = values.difficulty.trim().toLowerCase();
    if (!(DIFFICULTIES as readonly string[]).includes(d)) {
      throw new UsageError(`--difficulty must be one of ${DIFFICULTIES.join(", ")}, got "${values.difficulty}".`);
    }
    options.difficulty = d as Difficulty;
  }
  if (typeof values.rank === "string") {
    const r = values.rank.trim().toLowerCase();
    if (!(RANKS as readonly string[]).includes(r)) {
      throw new UsageError(`--rank must be one of ${RANKS.join(", ")}, got "${values.rank}".`);
    }
    options.rank = r as Rank;
  }
  if (typeof values.tiers === "string") {
    const t = values.tiers.trim().toLowerCase();
    if (!(TIER_SCOPES as readonly string[]).includes(t)) {
      throw new UsageError(`--tiers must be one of ${TIER_SCOPES.join(", ")}, got "${values.tiers}".`);
    }
    options.tiers = t as TierScope;
  }
  if (typeof values.habitat === "string") options.habitat = values.habitat;
  if (typeof values.type === "string") options.type = values.type;
  if (typeof values.cr === "string") options.cr = values.cr;
  if (typeof values.vault === "string") options.vault = values.vault;
  options.json = values.json === true;
  options.full = values.full === true;
  options.brief = values.brief === true;
  options.roles = ((values.role as string[] | undefined) ?? []).map((raw) => {
    const role = parseRole(raw) ?? parseSubrole(raw);
    if (!role) {
      throw new UsageError(`--role must be one of ${MONSTER_ROLES.join(", ")} or one of their subroles, got "${raw}".`);
    }
    return role;
  });
  options.set = ((values.set as string[] | undefined) ?? []).map((raw) => raw.trim());
  if (typeof values.template === "string") options.template = values.template.trim();
  if (typeof values.choose === "string") options.choose = values.choose.trim();
  options.traits = ((values.trait as string[] | undefined) ?? []).map((raw) => raw.trim()).filter(Boolean);
  options.dice = ((values.dice as string[] | undefined) ?? []).map((raw) => raw.trim()).filter(Boolean);
  if (typeof values["upcast-step"] === "string") options.upcastStep = values["upcast-step"].trim();
  options.fixTerms = values["fix-terms"] === true;
  options.write = values.write === true;
  options.features = values.features === true;
  if (typeof values.pick === "string") options.pick = integer("pick", values.pick, 1, "a positive integer");
  options.models = ((values.model as string[] | undefined) ?? []).map((raw) => {
    const m = raw.trim().toLowerCase();
    if (!["single", "double", "boss", "matched", "horde"].includes(m)) {
      throw new UsageError(`--model must be one of single, double, boss, matched, horde, got "${raw}".`);
    }
    return m;
  });
  options.confidences = ((values.confidence as string[] | undefined) ?? []).map((raw) => {
    const c = raw.trim().toLowerCase();
    if (!(CONFIDENCES as readonly string[]).includes(c)) {
      throw new UsageError(`--confidence must be one of ${CONFIDENCES.join(", ")}, got "${raw}".`);
    }
    return c as Confidence;
  });
  if (typeof values.steps === "string") options.steps = integer("steps", values.steps, 0, "a non-negative integer");
  options.sources = ((values.source as string[] | undefined) ?? []).map((raw) => {
    const s = raw.trim().toLowerCase();
    if (!(BALANCE_SOURCE_FILTERS as readonly string[]).includes(s)) {
      throw new UsageError(`--source must be one of ${BALANCE_SOURCE_FILTERS.join(", ")}, got "${raw}".`);
    }
    return s as BalanceSourceFilter;
  });
  options.balanceStatuses = ((values.status as string[] | undefined) ?? []).map((raw) => {
    const s = raw.trim().toLowerCase();
    if (!(BALANCE_STATUSES as readonly string[]).includes(s)) {
      throw new UsageError(`--status must be one of ${BALANCE_STATUSES.join(", ")}, got "${raw}".`);
    }
    return s as BalanceStatus;
  });
  if (typeof values.niche === "string") {
    const n = values.niche.trim().toLowerCase();
    if (!(BALANCE_NICHE_FILTERS as readonly string[]).includes(n)) {
      throw new UsageError(`--niche must be one of ${BALANCE_NICHE_FILTERS.join(", ")}, got "${values.niche}".`);
    }
    options.niche = n as BalanceNicheFilter;
  }

  return { subcommand, help: false, options };
}

/** The flags each `catalog` action takes (besides the common ones); any other flag is a usage error. */
const CATALOG_FLAGS: Record<CatalogAction, readonly string[]> = {
  init: ["party-name", "pc", "difficulty", "every", "reuse-after", "session"],
  draft: ["min-confidence", "accept", "write", "only", "limit"],
  add: ["name", "monster", "tag"],
  confirm: [],
  remove: [],
  tag: ["add-tag", "drop-tag"],
  use: ["session"],
  prepare: [],
  adjust: [
    "state",
    "limit",
    "accept",
    "write",
    "pick",
    "seed",
    "trials",
    "rounds",
    "distance",
    "lair",
    "terrain",
    "cover",
    "high-ground",
    "surprise",
    "morale",
    "resources",
    "pacing",
    "session",
  ],
  session: ["session"],
  check: [
    "session",
    "seed",
    "trials",
    "rounds",
    "distance",
    "lair",
    "terrain",
    "cover",
    "high-ground",
    "surprise",
    "morale",
    "resources",
    "pacing",
    "force",
    "limit",
    "tiers",
  ],
  suggest: [
    "tag",
    "any-tag",
    "state",
    "include-stale",
    "include-draft",
    "limit",
    "refresh",
    "session",
    "seed",
    "trials",
    "rounds",
    "distance",
    "lair",
    "terrain",
    "cover",
    "high-ground",
    "pacing",
    "brief",
    "include-used",
    "tiers",
  ],
  list: ["tag", "any-tag", "state", "review", "limit", "tiers"],
};

const CATALOG_COMMON_FLAGS = ["catalog", "vault", "json", "help"];

function validateCatalog(options: SimOptions): void {
  const action = options.action;
  if (action === undefined) {
    throw new UsageError(`\`catalog\` needs an action: ${CATALOG_ACTIONS.join(", ")}.`);
  }
  if (!(CATALOG_ACTIONS as readonly string[]).includes(action)) {
    throw new UsageError(`Unknown catalog action "${action}" (use ${CATALOG_ACTIONS.join(", ")}).`);
  }
  const known = action as CatalogAction;
  const allowed = new Set([...CATALOG_COMMON_FLAGS, ...CATALOG_FLAGS[known]]);
  for (const flag of options.given) {
    if (!allowed.has(flag)) throw new UsageError(`--${flag} is not a flag of \`catalog ${known}\`.`);
  }
  const takesWords = ["draft", "confirm", "remove", "tag", "use", "prepare", "adjust"].includes(known);
  if (!takesWords && options.args.length > 0) {
    throw new UsageError(`Unexpected argument "${options.args[0]}" for \`catalog ${known}\`.`);
  }
  if (known === "init" && options.partyName === undefined) {
    throw new UsageError('--party-name is required: name the party ("The Ashen Four").');
  }
  if (known === "draft" && options.args.length === 0) {
    throw new UsageError("`catalog draft` needs at least one note or folder of the vault to draft from.");
  }
  if (known === "add") {
    if (options.name === undefined) throw new UsageError('--name is required: name the encounter ("Goblin ambush").');
    if (options.monsters.length === 0) {
      throw new UsageError('--monster is required: name at least one monster note ("Note" or "Note:3").');
    }
  }
  if (known === "draft" && options.only.length > 0 && !options.accept) {
    throw new UsageError("--only goes with --accept: it names the drafts to write.");
  }
  if (known === "tag" && options.addTags.length + options.dropTags.length === 0) {
    throw new UsageError("`catalog tag` needs --add-tag or --drop-tag (or both).");
  }
  if (["confirm", "remove", "tag", "use", "prepare"].includes(known) && options.args.length === 0) {
    throw new UsageError(`\`catalog ${known}\` needs at least one entry id.`);
  }
}

/** The flags `plan` takes; any other is a usage error (it always ranks by outcome, and is always brief). */
const PLAN_FLAGS = [
  "pc",
  "base",
  "difficulty",
  "habitat",
  "type",
  "cr",
  "tag",
  "any-tag",
  "limit",
  "catalog",
  "session",
  "include-used",
  "tiers",
  "seed",
  "trials",
  "rounds",
  "distance",
  "lair",
  "terrain",
  "cover",
  "high-ground",
  "pacing",
  "vault",
  "json",
  "help",
];

const RUN_FLAGS = [
  "pc",
  "monster",
  "map",
  "seed",
  "trials",
  "rounds",
  "distance",
  "lair",
  "terrain",
  "cover",
  "high-ground",
  "surprise",
  "morale",
  "resources",
  "pacing",
  "brief",
  "vault",
  "json",
  "help",
];

const SUGGEST_FLAGS = [
  "pc",
  "monster",
  "base",
  "difficulty",
  "rank",
  "tiers",
  "fit",
  "habitat",
  "type",
  "cr",
  "limit",
  "accept",
  "write",
  "pick",
  "catalog",
  "seed",
  "trials",
  "rounds",
  "distance",
  "lair",
  "terrain",
  "cover",
  "high-ground",
  "surprise",
  "morale",
  "resources",
  "pacing",
  "brief",
  "vault",
  "json",
  "help",
];

const SHOW_FLAGS = ["full", "vault", "json", "help"];
const SPELL_ROLLS_FLAGS = ["write", "limit", "vault", "json", "help"];
const SPELL_ADJUST_FLAGS = ["write", "limit", "dice", "upcast-step", "fix-terms", "vault", "json", "help"];

/** The flags `homebrew` takes. */
const HOMEBREW_FLAGS = [
  "name",
  "role",
  "template",
  "choose",
  "trait",
  "cr",
  "type",
  "habitat",
  "write",
  "brief",
  "vault",
  "json",
  "help",
];

/** The flags `calibrate` takes. */
const CALIBRATE_FLAGS = [
  "seed",
  "trials",
  "rounds",
  "distance",
  "lair",
  "terrain",
  "cover",
  "high-ground",
  "pacing",
  "difficulty",
  "brief",
  "vault",
  "json",
  "help",
];

/** The flags `templates` and `lineages` take. */
const TEMPLATES_FLAGS = ["write", "force", "vault", "json", "help"];

/** The flags `build` takes. */
const BUILD_FLAGS = [
  "pc",
  "catalog",
  "difficulty",
  "habitat",
  "type",
  "model",
  "limit",
  "accept",
  "write",
  "pick",
  "seed",
  "trials",
  "rounds",
  "distance",
  "lair",
  "terrain",
  "cover",
  "high-ground",
  "pacing",
  "brief",
  "vault",
  "json",
  "help",
];

/** The flags `roles` and `equivalents` take. */
const ROLES_FLAGS = [
  "role",
  "write",
  "set",
  "min-confidence",
  "confidence",
  "features",
  "habitat",
  "type",
  "cr",
  "limit",
  "vault",
  "json",
  "help",
];
const EQUIVALENTS_FLAGS = ["role", "steps", "habitat", "type", "limit", "vault", "json", "help"];
const SCALE_FLAGS = ["cr", "name", "role", "type", "habitat", "write", "brief", "vault", "json", "help"];
const BALANCE_FLAGS = [
  "source",
  "status",
  "niche",
  "role",
  "habitat",
  "type",
  "cr",
  "limit",
  "brief",
  "write",
  "force",
  "set",
  "vault",
  "json",
  "help",
];

function validateRoles(subcommand: "roles" | "equivalents", options: SimOptions): void {
  const allowed = subcommand === "roles" ? ROLES_FLAGS : EQUIVALENTS_FLAGS;
  for (const flag of options.given) {
    if (!allowed.includes(flag)) throw new UsageError(`--${flag} is not a flag of \`${subcommand}\`.`);
  }
  if (subcommand === "equivalents") {
    if (options.args.length !== 1)
      throw new UsageError("`equivalents` needs one monster note (quote a name with spaces).");
    if (options.roles.length > 1) throw new UsageError("`equivalents` takes one --role.");
  }
  if (subcommand === "roles" && options.set.length && (options.write || options.args.length)) {
    throw new UsageError("--set writes the roles it names: pass it without --write or notes.");
  }
}

function validatePlan(options: SimOptions): void {
  for (const flag of options.given) {
    if (!PLAN_FLAGS.includes(flag)) throw new UsageError(`--${flag} is not a flag of \`plan\`.`);
  }
  if (options.pc.length > 0 && options.catalog !== undefined) {
    throw new UsageError("--pc and --catalog: a catalog has its own party; pass one or the other.");
  }
}

/**
 * What a subcommand needs before it may run, checked before the vault boots (a usage error exits 1,
 * ahead of any runtime error).
 */
export function validateForSubcommand(subcommand: string, options: SimOptions): void {
  if (subcommand === "run" && options.base.length > 0) {
    throw new UsageError("--base is for `suggest`; use --monster to name the groups of a run.");
  }
  if (subcommand === "run" && options.monsters.length === 0 && !options.map) {
    throw new UsageError('--monster is required: name at least one monster note ("Note" or "Note:3"), or give --map.');
  }
  if (options.map && subcommand !== "run") throw new UsageError("--map is a flag of `run` only.");
  if (subcommand === "run") {
    for (const flag of options.given) {
      if (!RUN_FLAGS.includes(flag)) throw new UsageError(`--${flag} is not a flag of \`run\`.`);
    }
  }
  if (subcommand === "suggest") {
    for (const flag of options.given) {
      if (!SUGGEST_FLAGS.includes(flag)) throw new UsageError(`--${flag} is not a flag of \`suggest\`.`);
    }
  }
  if (subcommand === "show") {
    for (const flag of options.given) {
      if (!SHOW_FLAGS.includes(flag)) throw new UsageError(`--${flag} is not a flag of \`show\`.`);
    }
    if (options.args.length !== 1) throw new UsageError("`show` needs one note (quote a name with spaces).");
  }
  if (subcommand === "catalog") {
    validateCatalog(options);
    return;
  }
  if (subcommand === "plan") validatePlan(options);
  if (subcommand === "roles" || subcommand === "equivalents") validateRoles(subcommand, options);
  if (subcommand === "balance") {
    for (const flag of options.given) {
      if (!BALANCE_FLAGS.includes(flag)) throw new UsageError(`--${flag} is not a flag of \`balance\`.`);
    }
    if (options.set.length && (options.write || options.args.length)) {
      throw new UsageError("--set writes the balance stamps it names: pass it without --write or notes.");
    }
  }
  if (subcommand === "scale") {
    for (const flag of options.given) {
      if (!SCALE_FLAGS.includes(flag)) throw new UsageError(`--${flag} is not a flag of \`scale\`.`);
    }
    if (options.args.length !== 1) {
      throw new UsageError("`scale` needs one monster note to scale (quote a name with spaces).");
    }
    if (options.cr === undefined) {
      throw new UsageError(
        "--cr is required: pass a target CR (e.g. 5 or 1/2) or a signed step shift (e.g. +2 or -2)."
      );
    }
    if (!/^[+-]\d+$/.test(options.cr.trim())) {
      try {
        parseCr(options.cr);
      } catch {
        throw new UsageError(
          `--cr must be a CR (e.g. 1/4, 1/2, 5) or a signed step shift (e.g. +2, -2), got "${options.cr}".`
        );
      }
    }
    if (options.roles.length > 1) throw new UsageError("`scale` takes at most one --role.");
    if (options.write && options.name === undefined) {
      throw new UsageError('--write requires --name "<New Name>" so the base bestiary note is not overwritten.');
    }
  }
  if (subcommand === "homebrew") {
    for (const flag of options.given) {
      if (!HOMEBREW_FLAGS.includes(flag)) throw new UsageError(`--${flag} is not a flag of \`homebrew\`.`);
    }
    if (options.args.length !== 1)
      throw new UsageError("`homebrew` needs one monster note to start from (quote a name with spaces).");
    if (options.name === undefined) throw new UsageError('--name is required: name the new creature ("Ash Wolf").');
    if (options.roles.length > 1) throw new UsageError("`homebrew` takes one --role.");
    if ((options.choose !== undefined || options.traits.length) && options.template === undefined)
      throw new UsageError("--choose and --trait go with --template.");
  }
  if (subcommand === "rolls") {
    for (const flag of options.given) {
      if (!SPELL_ROLLS_FLAGS.includes(flag)) throw new UsageError(`--${flag} is not a flag of \`spell rolls\`.`);
    }
  }
  if (subcommand === "adjust") {
    for (const flag of options.given) {
      if (!SPELL_ADJUST_FLAGS.includes(flag)) throw new UsageError(`--${flag} is not a flag of \`spell adjust\`.`);
    }
  }
  if (subcommand === "spells") {
    for (const flag of options.given) {
      if (![...TEMPLATES_FLAGS, "limit", "dice", "upcast-step", "fix-terms"].includes(flag))
        throw new UsageError(`--${flag} is not a flag of \`spells\`.`);
    }
  }
  if (subcommand === "calibrate") {
    for (const flag of options.given) {
      if (!CALIBRATE_FLAGS.includes(flag)) throw new UsageError(`--${flag} is not a flag of \`calibrate\`.`);
    }
  }
  if (subcommand === "lineages") {
    for (const flag of options.given) {
      if (!TEMPLATES_FLAGS.includes(flag)) throw new UsageError(`--${flag} is not a flag of \`lineages\`.`);
    }
  }
  if (subcommand === "templates") {
    for (const flag of options.given) {
      if (!TEMPLATES_FLAGS.includes(flag)) throw new UsageError(`--${flag} is not a flag of \`templates\`.`);
    }
    if (options.args.length > 1)
      throw new UsageError("`templates` takes at most one monster note to check them against.");
  }
  if (subcommand === "build") {
    for (const flag of options.given) {
      if (!BUILD_FLAGS.includes(flag)) throw new UsageError(`--${flag} is not a flag of \`build\`.`);
    }
    if (options.pc.length > 0 && options.catalog !== undefined) {
      throw new UsageError("--pc and --catalog: a catalog has its own party; pass one or the other.");
    }
  }
  if ((subcommand === "suggest" || subcommand === "plan" || subcommand === "homebrew") && options.cr !== undefined) {
    try {
      parseCr(options.cr);
    } catch {
      throw new UsageError(`--cr must be a whole number or a fraction such as 1/2, got "${options.cr}".`);
    }
  }
}

function show(value: SimFlag["default"]): string {
  if (Array.isArray(value)) return "none";
  if (value === undefined) return "none";
  return String(value);
}

function helpLines(only?: readonly string[]): string {
  const chosen = only ? SIM_FLAGS.filter((f) => only.includes(f.name)) : SIM_FLAGS;
  const left = chosen.map((f) => {
    const short = f.short ? `-${f.short}, ` : "";
    const value = f.kind === "string" ? ` ${f.value ?? "<value>"}` : "";
    return `${short}--${f.name}${value}`;
  });
  const width = Math.max(...left.map((l) => l.length));
  return chosen
    .map((f, i) => {
      // A description that spells out its own default (the stock party, the vault lookup) is not repeated.
      const note = f.name === "help" || f.description.includes("(default") ? "" : ` (default: ${show(f.default)})`;
      return `  ${left[i].padEnd(width)}  ${f.description}${note}`;
    })
    .join("\n");
}

const SIM_HELP_FLAG_NAMES = [
  ...new Set([...RUN_FLAGS, ...SUGGEST_FLAGS, ...PLAN_FLAGS, ...BUILD_FLAGS, ...CALIBRATE_FLAGS]),
];
const STATBLOCK_HELP_FLAG_NAMES = [
  ...new Set([
    ...SHOW_FLAGS,
    ...SCALE_FLAGS,
    ...BALANCE_FLAGS,
    ...ROLES_FLAGS,
    ...EQUIVALENTS_FLAGS,
    ...HOMEBREW_FLAGS,
    ...TEMPLATES_FLAGS,
  ]),
];
const SPELL_HELP_FLAG_NAMES = [...new Set([...SHOW_FLAGS, ...SPELL_ROLLS_FLAGS, ...SPELL_ADJUST_FLAGS])];
const CATALOG_HELP_FLAG_NAMES = [...new Set([...Object.values(CATALOG_FLAGS).flat(), ...CATALOG_COMMON_FLAGS])];

/** Scoped help of `rpg sim`. */
export const SIM_HELP = `rpg sim — run an encounter simulation, plan or sweep encounters, or calibrate against logged fights

Usage:
  rpg sim plan [<theme words>] [--habitat H] [--tag <tag>]... [--tiers same|lower|all] [--difficulty D] [--limit N] [flags]
    (the catalog's fit entries first, then the bestiary swept by outcome: N short options, default 3)
  rpg sim run --monster "<note>[:<count>]" [--pc <note>]... [--map <note>] [--pacing baseline|max] [--brief] [flags]
  rpg sim suggest [<theme words>] [--pc <note>]... [--base "<note>[:<count>]"]... [--rank outcome|cr] [--tiers T] [--fit F]... [--brief] [--write [--pick N]] [flags]
    (theme words match a monster's name, type, family and source book; --write / --accept keeps a candidate in the catalog as a draft)
  rpg sim build [<theme words>] [--model single|double|boss|matched|horde]... [--habitat H] [--type T] [--limit N] [--write [--pick N]] [flags]
    (new encounters from the Monster Vault's encounter models, filled by role and simulated; name them and write the scene)
  rpg sim calibrate [<session note or folder>...] [--seed N] [--trials N] [--rounds N] [--difficulty D]
    (each fight logged in the session notes against the simulator's run of the same fight; read-only)

See also:
  rpg catalog --help     per-party encounter catalog (init, list, suggest, check, draft, add, adjust, prepare, use…)
  rpg statblock --help   statblock scaling, CR balance, Monster Vault roles, homebrew, templates & lineages
  rpg spell --help       spell roll derivation & mechanical balance adjustments

Flags:
${helpLines(SIM_HELP_FLAG_NAMES)}
`;

/** Scoped help of `rpg statblock` (aliases: `stat`, `monster`). */
export const STATBLOCK_HELP = `rpg statblock (aliases: stat, monster) — inspect, scale, audit, role-tag, or template creature statblocks

Usage:
  rpg statblock show "<note>" [--full]
    (reads the statblock note, resolved @[[…]] traits, and CR + role/subrole roleplay baseline)
  rpg statblock scale "<monster note>" --cr <C|+N|-N> [--name "<new name>" [--write]] [--role R] [--type "<type line>"] [--habitat H] [--brief]
    (scales a monster up or down preserving its Niche Archetype: PB, proficient saves, Multiattack swings,
     spell circles, attack bonus, save DC, idiomatic damage dice, and ToV expected HP; --monster "<note> at CR <C>" runs it live in rpg sim run)
  rpg statblock balance [<note>...] [--source official|adapted|wotc|kp5e|third-party|homebrew]... [--status S]... [--niche K]
                        [--role R]... [--habitat H] [--type T] [--cr C] [--limit N] [--brief] [--write [--force]] [--set "<note>=<status>[: <note>]"]...
    (statblock balance against ToV CR benchmarks, role/subrole tolerances, official peers and niche overlap)
  rpg statblock roles [<note>...] [--role R]... [--confidence C]... [--features] [--habitat H] [--type T] [--cr C] [--limit N] [--write [--min-confidence C]]
    (each monster's role, controller|leader|soldier|striker: written in its statblock or guessed, least sure first)
  rpg statblock roles --set "<note>=<role>/<subrole>"...
    (subroles: controller hexer|disabler|zoner|mover; leader commander|healer|warder|summoner;
     soldier rank-and-file|guardian|brute|pinner; striker bruiser|skirmisher|ambusher|artillery|solo)
  rpg statblock homebrew "<base note>" --name "<new name>" [--role R] [--template T [--choose O] [--trait F]...] [--cr C] [--type "<type line>"] [--habitat H] [--write]
    (a new creature from a statblock: reflavoured, a role template, a creature template, a new CR; draft in worldbuilding/bestiary/homebrew/)
  rpg statblock equivalents "<note>" [--role R] [--steps N] [--habitat H] [--type T] [--limit N]
    (monsters of the same role near its CR, another family first)
  rpg statblock templates ["<base note>"] [--write [--force]]
    (creature templates in worldbuilding/bestiary/templates/, what each changes, and which fit a note)
  rpg statblock lineages [--write [--force]]
    (lineages as stat.template blocks for Humanoid (Any Lineage) NPCs and Lineage NPC Traits)

Flags:
${helpLines(STATBLOCK_HELP_FLAG_NAMES)}
`;

/** Scoped help of `rpg spell` (alias: `spells`). */
export const SPELL_HELP = `rpg spell (alias: spells) — inspect spells, derive missing roll blocks, or apply mechanical balance adjustments

Usage:
  rpg spell show "<note>" [--full]
    (reads the spell note's frontmatter, rpg spell block, and prose)
  rpg spell rolls [<spell note or folder>...] [--limit N] [--write]
    (derives a roll: YAML block from prose for each spell note that has none; dry run by default, --write saves)
  rpg spell adjust <spell note or folder>... [--dice <from>=<to>[:occ]]... [--upcast-step 1|2|3] [--fix-terms] [--limit N] [--write]
    (applies damage dice swaps, rebuilds upcast ladders in prose + YAML, or sweeps 5e slot-level/circle terms; dry run by default, --write saves)

Flags:
${helpLines(SPELL_HELP_FLAG_NAMES)}
`;

/** Scoped help of `rpg catalog`. */
export const CATALOG_HELP = `rpg catalog — curate, measure, adjust, and prepare a party's encounter catalog

Usage:
  rpg catalog init --party-name "<name>" [--pc <note>]... [--difficulty D] [--every N] [--reuse-after N] [--session N]
  rpg catalog list [--tag <tag>]... [--any-tag <tag>]... [--review draft|confirmed] [--state <state>]... [--tiers T] [--limit N]
  rpg catalog suggest [--tag <tag>]... [--any-tag <tag>]... [--state <state>]... [--refresh] [--include-used] [--limit N] [--brief]
  rpg catalog check [--session N] [--force] [--tiers T] [--limit N] [--seed N] [--trials N] [--rounds N]
  rpg catalog draft <note-or-folder>... [--min-confidence high|medium|low] [--write [--only <id>]...] [--limit N]
    (dry run lists drafts with scene and reasons; --write / --accept saves them)
  rpg catalog add --name "<name>" --monster "<note>[:<count>]"... [--tag <tag>]...
  rpg catalog adjust [<id>...] [--state too-hard|too-easy]... [--limit N] [--write [--pick N]]
    (tries counts, equivalent swaps, minions, a leader or a group less on entries that do not fit; --write / --accept adds the best as a draft)
  rpg catalog confirm <id>...
  rpg catalog remove <id>...
  rpg catalog tag <id>... [--add-tag <tag>]... [--drop-tag <tag>]...
  rpg catalog use <id>... [--session N]
  rpg catalog prepare <id>...       (appends an [Enc:…|prepared] line in the party's latest session log)
  rpg catalog session [--session N]
    (every catalog action takes --catalog <path|party name>; see docs/encounter-catalog.md)

Flags:
${helpLines(CATALOG_HELP_FLAG_NAMES)}
`;

/**
 * The rules every simulation of the CLI plays by: positions from `--distance`, death saves, a lair with
 * `--lair`, a caught-unready side with `--surprise`, and a party already spent with `--resources`
 * (types.ts `TrialRules`).
 */
export function rulesOf(
  options: Pick<SimOptions, "distance" | "lair"> &
    Partial<Pick<SimOptions, "difficult" | "cover" | "highGround" | "surprise" | "resources" | "morale" | "pacing">>
): TrialRules {
  return {
    distance: options.distance,
    deathSaves: true,
    ...(options.lair ? { lair: true } : {}),
    ...(options.difficult ? { difficult: true } : {}),
    ...(options.cover && Object.keys(options.cover).length ? { cover: options.cover } : {}),
    ...(options.highGround ? { highGround: options.highGround } : {}),
    ...(options.surprise ? { surprised: options.surprise } : {}),
    ...(options.resources !== undefined ? { resources: options.resources } : {}),
    ...(options.morale ? { morale: true } : {}),
    ...(options.pacing === "baseline" ? { pacing: "baseline" } : {}),
  };
}
