import type { CardFrameSettings, FrameKind } from "lib/services/card-frame-config";
import { THEMES } from "lib/themes";
import type { TerrainOverrides } from "lib/domains/hexmap/terrain";

/**
 * Folder-to-system mapping entry
 */
export interface SystemMapping {
  folderPaths: string[];
  systemFolderPath: string;
  /** Official source strings for this system. A note/spell whose `source:`
   *  frontmatter contains one of these (case-insensitive substring) is
   *  "official"; anything else (or missing) is treated as homebrew. Empty =
   *  feature off (nothing flagged homebrew). */
  officialSources?: string[];
}

/**
 * Per-folder link style. A wikilink whose resolved target sits under
 * any of `folderPaths` (recursive prefix match) gets tagged with the
 * generated CSS class `rpg-folder-link--<id>` so the generated
 * stylesheet can restyle it. `id` is assigned once at entry creation
 * and stays stable so adding or removing paths doesn't invalidate the
 * emitted class name (and any downstream caches keyed on it).
 */
export interface FolderLinkStyle {
  id: string;
  folderPaths: string[];
  label?: string;
  color?: string;
  background?: string;
  borderStyle?: "none" | "solid" | "dashed" | "dotted" | "underline";
  borderColor?: string;
  iconPrefix?: string;
  bold?: boolean;
  italic?: boolean;
}

/**
 * One frontmatter field the plugin auto-renders at the bottom of
 * every reading-view note. Intended for things like `source:` — a
 * citation line the author wants to live *with* the note's data but
 * still reads as a body-level footer. Hidden inside `.markdown-embed`
 * by CSS so a `![[Foo]]` transclusion doesn't drag the footer into
 * the host note.
 */
/** Notes under `folder` show prompts from the note `wordsFile` (one prompt a line) in their margin. */
export interface MarginPromptSet {
  /** Vault folder, e.g. `tales-of-the-valiant/compendium/tables/the-tome-of-adventure-design`. */
  folder: string;
  /** Vault path of the note holding the prompts, one a line. */
  wordsFile: string;
}

export interface PageFooterField {
  /** Frontmatter key to look up (e.g. `"source"`). */
  key: string;
  /** Display label prefix. Defaults to a capitalized `key` when
   *  absent (`source` → `Source:`). Set to an empty string to
   *  suppress the label entirely. */
  label?: string;
}

/** The image studio's links and choices — where it asks for images and prompts. */
export interface ImageStudioSettings {
  /** Base URL of an Anthropic-compatible endpoint (drafts prompts). Empty: off. */
  anthropicUrl: string;
  anthropicKey: string;
  anthropicModel: string;
  /** Base URL of a Gemini-compatible endpoint (makes images). Empty: off. */
  geminiUrl: string;
  geminiKey: string;
  geminiImageModel: string;
  /** Base URL of an Ollama server (makes images with a local model). Empty: off. */
  ollamaUrl: string;
  ollamaImageModel: string;
  /** Which one makes the images. */
  imageProvider: "gemini" | "ollama";
  /** What every prompt starts with — the look all the images share. */
  stylePrompt: string;
  /** Where hotbar icons are saved (a folder named `Icons` is where the hotbar looks). */
  iconFolder: string;
  /** Where portraits and character art are saved; empty: where the vault keeps attachments. */
  portraitFolder: string;
}

export const DEFAULT_IMAGE_STUDIO: ImageStudioSettings = {
  anthropicUrl: "",
  anthropicKey: "",
  anthropicModel: "claude-sonnet-5",
  geminiUrl: "",
  geminiKey: "",
  geminiImageModel: "gemini-2.5-flash-image",
  ollamaUrl: "",
  ollamaImageModel: "",
  imageProvider: "gemini",
  stylePrompt:
    "Baldur's Gate 3 ability icon. A square tile of rough, weathered, cracked stone, clearly tinted {tint} — a medium-dark, " +
    "visibly coloured stone with darker corners — filling the whole image to all four edges, with sharp square corners: " +
    "no rounded tile, no margin, nothing around it. On it, ONE bold symbolic pictogram " +
    "drawn as thick, slightly hand-drawn glowing neon line-art strokes in luminous {glow}, like light etched into the stone, " +
    "filling about 80% of the tile: flat, 2D, minimal, centred, readable at 32 pixels — outlines only, a few strong strokes, " +
    "a soft outer glow. One single symbol, not several stacked. Not a realistic object, not a 3D render, not a scene. " +
    "No text, no letters, no numbers, no words, no frame, no border, no UI.",
  iconFolder: "Icons",
  portraitFolder: "",
};

export interface DndUIToolkitSettings {
  /** The GM link (lib/plugin/gm-link.ts): the link the GM gave, a GitHub token, and each linked session's state. */
  gmLinkEnabled?: boolean;
  gmLink: string;
  gmLinkToken: string;
  gmLinkState: Record<string, import("lib/domains/gm-link/link").LinkState>;
  gmLinkApi?: string;
  statePath: string;
  selectedTheme: string;
  imageStudio: ImageStudioSettings;
  /** Card frames by kind (spell, portrait, item…): a generated image replacing the CSS one, how the name shows, the prompt style. */
  cardFrames?: Partial<Record<FrameKind, CardFrameSettings>>;
  /** Vault folder generated card frames are saved to. */
  cardFramesFolder: string;

  // System mappings: folder path → system definition folder path
  // Empty folder path ("") represents the root/default for the entire vault
  systemMappings: SystemMapping[];

  /** Per-folder wikilink styling. Resolved link targets whose path
   *  starts with any entry in `folderPaths` get tagged with
   *  `rpg-folder-link--<id>`; the generated stylesheet drives the
   *  actual appearance. Longest prefix wins across ALL configured
   *  paths (not per-entry) when multiple entries or paths match. */
  folderLinkStyles: FolderLinkStyle[];

  /** Frontmatter keys to auto-render at the bottom of every reading-
   *  view note. Entries render in order. Hidden inside
   *  `.markdown-embed` by CSS so transclusions don't drag the footer
   *  into the host note. */
  pageFooterFields: PageFooterField[];

  /** Creativity prompts in the margin of a reading-view note, by folder: a strip of words from a note
   *  of prompts, as a book of tables prints them down its page edge. The longest folder wins. */
  marginPrompts: MarginPromptSet[];

  /** Total time window (ms) the scroll-restore loop keeps re-applying
   *  the saved scroll position after a YAML-driven block rerender.
   *  `block-language-rpg` post-processors mount React asynchronously,
   *  growing scrollHeight after the initial paint — the loop ticks
   *  every animation frame inside this window, re-applying the saved
   *  scrollTop whenever the browser caps it short. Increase if button
   *  toggles still jump near the top of long sheets. */
  scrollRestoreDelayMs: number;

  /** Frontmatter field name for the page banner image. Any note with
   *  this field gets a behind-title banner. Supports vault paths and
   *  external URLs. */
  bannerField: string;

  /** Banner height in pixels (fixed across all notes). */
  bannerHeight: number;

  /** Vault folder holding hex map texture packs, one subfolder per pack
   *  (`<folder>/<pack>/{terrain,path,stack}/…` plus `pack.yml`). */
  hexPacksFolder: string;
  /** Vault folder battle map token pictures are saved to (right-click a token). */
  battleTokenFolder: string;
  /** Pack a hex map uses when its head names none (`flat` = plain colours). */
  hexDefaultPack: string;
  /** Outline every hex on hex maps. */
  hexGridLines: boolean;
  /** Monster role chips for roles a statblock does not write: every guess, the fairly sure ones, or none. */
  statblockRoleGuesses: "all" | "sure" | "none";
  /** ToV statblock balance readout on the CR header: every monster, flagged ones, written `balance:` only, or off. */
  statblockBalance: "all" | "flagged" | "written" | "none";
  /** Hide a note's title (its `# heading` and the inline title) when the note is only one `rpg` block. */
  hideSingleBlockTitle: boolean;
  /** Links to vocabulary notes read as plain text and show their card on a long hover or a tap. */
  vocabularyTerms: boolean;
  /** How long the pointer rests on a vocabulary term before its card shows, in ms. */
  vocabularyHoverDelay: number;
  /** Hex coordinates when a map's head doesn't say: off, in the hover tooltip, or always drawn. */
  hexCoords: "off" | "hover" | "always";
  /** Multiplier on hex map place and region label size. */
  hexLabelScale: number;
  /** Tallest a hex map gets in a note, in % of the window height. */
  hexMapMaxHeight: number;
  /** Changes to the terrain types' travel rules (difficult, pace, DCs), over the books'. */
  hexTerrainRules: TerrainOverrides;

  // Color variables
  colorBgPrimary: string;
  colorBgSecondary: string;
  colorBgTertiary: string;
  colorBgHover: string;
  colorBgDarker: string;
  colorBgGroup: string;
  colorBgProficient: string;

  colorTextPrimary: string;
  colorTextSecondary: string;
  colorTextSublabel: string;
  colorTextBright: string;
  colorTextMuted: string;
  colorTextGroup: string;

  colorBorderPrimary: string;
  colorBorderActive: string;
  colorBorderFocus: string;

  colorAccentTeal: string;
  colorAccentRed: string;
  colorAccentPurple: string;
}

export const DEFAULT_SETTINGS: DndUIToolkitSettings = {
  gmLinkEnabled: false,
  gmLink: "",
  gmLinkToken: "",
  gmLinkState: {},
  statePath: ".dnd-ui-toolkit-state.json",
  selectedTheme: "default",
  imageStudio: DEFAULT_IMAGE_STUDIO,
  systemMappings: [],
  folderLinkStyles: [],
  pageFooterFields: [],
  marginPrompts: [],
  scrollRestoreDelayMs: 600,
  bannerField: "banner",
  bannerHeight: 200,
  hexPacksFolder: "ui-elements/Hex Packs",
  cardFramesFolder: "Frames",
  battleTokenFolder: "z54. Tokens",
  hexDefaultPack: "basic",
  hexGridLines: false,
  statblockRoleGuesses: "sure",
  statblockBalance: "all",
  hideSingleBlockTitle: true,
  vocabularyTerms: true,
  vocabularyHoverDelay: 1200,
  hexCoords: "hover",
  hexLabelScale: 1,
  hexMapMaxHeight: 75,
  hexTerrainRules: {},

  ...THEMES.default.colors,
};
