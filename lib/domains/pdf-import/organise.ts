/**
 * Where an entity's note goes when the book is imported into a system's
 * folder (the folder that holds `config/`, `compendium/`, `worldbuilding/`),
 * the way that folder is already laid out by hand:
 *
 *   compendium/<book>/                the book's chapters
 *   worldbuilding/spells/<circle>/    cantrips, 1st-circle, 1st-circle-ritual…
 *   worldbuilding/bestiary/creatures/<forms>/  companions: Beasts and Animal-tagged creatures by who can
 *                                              turn into them (druid-forms, shifter-forms, spell-forms)
 *   worldbuilding/bestiary/creatures/steeds/   what the book prices as a mount
 *   worldbuilding/bestiary/families/<types>/   monsters, by creature type (humanoids, fiends…)
 *   worldbuilding/bestiary/npcs/               nonplayer character humanoids (NPC sections and Any Lineage)
 *   worldbuilding/bestiary/<monsters|npcs>/categories/  an entry's lore, which its stat blocks name as `category`
 *   worldbuilding/bestiary/vehicles/<land|water|air>/
 *   worldbuilding/enchantments/<type>/  magic items, by item type (armor, weapon, wondrous, potion…)
 *   worldbuilding/items/weapons/<kind>/, items/armor/<kind>/, items/adventuring-gear/…, items/tools/
 *   worldbuilding/traits/classes|lineages|heritages|backgrounds/
 *   worldbuilding/traits/subclasses/<class>/
 *   worldbuilding/traits/talents/<magic|martial|technical>/
 *   worldbuilding/traits/features/    one traits note a creature type
 */

import { NAMED_SUBCLASS } from "./entities";
import { fileName, slug } from "./structure";

export interface PlaceInfo {
  /** A spell's circle as written in its block: `Cantrip`, `2nd-Circle`, `1st-Circle Ritual`. */
  circle?: string;
  /** An item's kind as its table names it (`Simple Melee Weapons`), a creature's type (`Beast`), a vehicle's (`Large Land Vehicle`). */
  type?: string;
  /** A creature the book prices as a mount. */
  steed?: boolean;
  /** What a creature's type line has in brackets: its tags (`Animal`, `Shapechanger`). */
  tags?: string;
  /** A creature's challenge rating, as written (`1/4`, `5`). */
  cr?: string;
  /** The creature sits where the book lists what a druid may turn into. */
  druid?: boolean;
  /** The creature sits where the book lists its nonplayer characters. */
  npc?: boolean;
  /** The creature has legendary or lair actions, which no druid's form may have. */
  legendary?: boolean;
  /** A subclass's class. */
  parent?: string;
}

export type Placer = (kind: string, title: string, info: PlaceInfo, trail: string[]) => string;

const itemFolder = (type: string): string => {
  const t = type.toLowerCase();
  if (/shield/.test(t)) return "items/armor/shields";
  const armor = t.match(/\b(light|medium|heavy)\b.*armor/);
  if (armor) return `items/armor/${armor[1]}`;
  if (/armor/.test(t)) return "items/armor";
  if (/weapon/.test(t)) return `items/weapons/${slug(t.replace(/\bweapons?\b/g, "")) || "other"}`;
  if (/tool/.test(t)) return "items/tools";
  return `items/adventuring-gear/${slug(t.replace(/\b(adventuring|gear|items?)\b/g, "")) || "general"}`;
};

const rating = (cr: string | undefined): number => {
  const m = (cr ?? "").match(/^(\d+)(?:\/(\d+))?$/);
  return m ? Number(m[1]) / Number(m[2] ?? 1) : NaN;
};

/** `humanoid` → `humanoids`, `monstrosity` → `monstrosities`; `fey` and `undead` stay. */
export function typePlural(type: string): string {
  const t = slug(type.replace(/\(.*\)/g, "").replace(/^swarm of \w+ /i, "swarm "));
  if (!t) return "other";
  if (/^(fey|undead)$/.test(t)) return t;
  if (/^swarm/.test(t)) return "swarms";
  if (/y$/.test(t)) return t.replace(/y$/, "ies");
  return `${t}s`;
}

/**
 * - creatures/steeds: what the book prices as a mount;
 * - creatures/druid-forms: a Beast of CR 2 or lower without legendary or lair actions, which any
 *   druid may take the form of;
 * - creatures/shifter-forms: a Beast or Animal-tagged creature of CR 6 or lower, which only a Shifter
 *   druid may take (Potent Forms);
 * - creatures/spell-forms: a Beast or Animal-tagged creature beyond that, reached only by spells;
 * - creatures/familiars and creatures/chain-pacts: the forms *find familiar* offers, and those only Pact of the
 *   Chain adds;
 * - creatures/summons: what the summoning spells raise or call (Animate Dead, Create Undead, Conjure
 *   Elemental);
 * - families/<types>: every other creature, the book's NPCs included, by its type.
 */
const FAMILIARS = new Set([
  "bat",
  "cat",
  "crab",
  "frog",
  "toad",
  "hawk",
  "lizard",
  "octopus",
  "owl",
  "poisonous snake",
  "quipper",
  "rat",
  "raven",
  "seahorse",
  "spider",
  "weasel",
]);
const PACT_FAMILIARS = new Set(["blink dog", "imp", "pseudodragon", "quasit"]);
const SUMMONS = new Set([
  "skeleton",
  "zombie",
  "ghoul",
  "air elemental",
  "earth elemental",
  "fire elemental",
  "water elemental",
]);

/** The names a creature goes by: `Snake, Poisonous` is also `poisonous snake`, `Devil, Imp` also `imp`. */
function namesOf(title: string): string[] {
  const t = title
    .toLowerCase()
    .replace(/\s*\([^)]*\)/g, "")
    .trim();
  const m = t.match(/^([^,]+),\s*(.+)$/);
  return m ? [t, m[2], `${m[2]} ${m[1]}`] : [t];
}

const creatureFolder = (info: PlaceInfo, title: string): string => {
  const type = (info.type ?? "").toLowerCase();
  if (info.steed) return "bestiary/creatures/steeds";
  if (/\bhumanoid\b/.test(type) && (info.npc || /\bany\s+(?:lineage|race)\b/i.test(info.tags ?? ""))) {
    return "bestiary/npcs";
  }
  const names = namesOf(title);
  if (!info.legendary) {
    if (names.some((n) => PACT_FAMILIARS.has(n))) return "bestiary/creatures/chain-pacts";
    if (/\bbeast\b/.test(type) && names.some((n) => FAMILIARS.has(n))) return "bestiary/creatures/familiars";
    if (names.some((n) => SUMMONS.has(n))) return "bestiary/creatures/summons";
  }
  const beast = /\bbeasts?\b/.test(type);
  const animal = beast || /\banimal\b/i.test(info.tags ?? "");
  if (animal) {
    const cr = rating(info.cr);
    if (beast && !info.legendary && !(cr > 2)) return "bestiary/creatures/druid-forms";
    if (!info.legendary && !(cr > 6)) return "bestiary/creatures/shifter-forms";
    return "bestiary/creatures/spell-forms";
  }
  return `bestiary/families/${typePlural(type)}`;
};

/** A magic item's folder, by the kind its line names (`Wondrous Item`, `Armor (Plate)`, `Ring`, `Rune (Abyssal)`). */
const magicFolder = (type: string): string => {
  const t = type.toLowerCase();
  if (/\brunes?\b/.test(t)) return "rune";
  if (/armor|shield/.test(t)) return "armor";
  if (/weapon|ammunition/.test(t)) return "weapon";
  if (/potion|oil|philter|elixir/.test(t)) return "potion";
  if (/\bring\b/.test(t)) return "ring";
  if (/\b(rod|staff|wand)\b/.test(t)) return "rod-staff-wand";
  if (/scroll/.test(t)) return "scroll";
  return "wondrous";
};

const WIZARD_SCHOOL_AGENTS: Record<string, string> = {
  abjuration: "Abjurer",
  biomancy: "Biomancer",
  conjuration: "Conjurer",
  divination: "Diviner",
  enchantment: "Enchanter",
  evocation: "Evoker",
  illusion: "Illusionist",
  necromancy: "Necromancer",
  transmutation: "Transmuter",
};

/**
 * Normalize a subclass title to Tales of the Valiant naming style:
 * strips 5e framing prefixes/suffixes on core classes (`Path of …`,
 * `College of …`, `Circle of …`, `Way of …` / `Warrior of …`, `Oath of …`,
 * `… Sorcery` / `… Bloodline`, `… Patron` / leading `The `, `Coven of …`,
 * `School of …`), keeps `Domain` on Cleric domains, preserves third-party
 * standalone class naming (`Dragon Banner`, `Calibarons' Guild`, `Burden of …`,
 * `House of …`), and drops any trailing `(<Parent>)` since the note already
 * lives in `subclasses/<class>/`.
 */
export function tovSubclassName(rawTitle: string, parentClass: string): string {
  let core = rawTitle.trim();
  const cls = parentClass.trim();
  if (cls) {
    const escaped = cls.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    core = core.replace(new RegExp(`\\s*\\(${escaped}\\)`, "i"), "").trim();
  }
  let glyph = "";
  const gm = core.match(/\s+([ᴷᴰº])$/);
  if (gm) {
    glyph = ` ${gm[1]}`;
    core = core.slice(0, gm.index).trim();
  }
  const lowerCls = cls.toLowerCase();
  if (lowerCls === "barbarian") {
    core = core.replace(/^Path of (?:the )?/i, "");
  } else if (lowerCls === "bard") {
    core = core.replace(/^College of (?:the )?/i, "").replace(/\s+College$/i, "");
  } else if (lowerCls === "druid") {
    core = core.replace(/^Circle of (?:the )?/i, "").replace(/^The\s+/i, "");
  } else if (lowerCls === "monk") {
    core = core.replace(/^Way of (?:the )?/i, "").replace(/^Warrior of /i, "");
  } else if (lowerCls === "paladin") {
    core = core.replace(/^Oath of (?:the )?/i, "");
  } else if (lowerCls === "sorcerer") {
    core = core.replace(/\s+(?:Sorcery|Bloodline)$/i, "");
  } else if (lowerCls === "warlock") {
    core = core.replace(/\s+Patron$/i, "").replace(/^The\s+/i, "");
  } else if (lowerCls === "witch") {
    core = core.replace(/^Coven of (?:the )?/i, "");
  } else if (lowerCls === "wizard") {
    const schoolMatch = core.match(/^School of (?:the )?(.+)$/i);
    if (schoolMatch) {
      const rest = schoolMatch[1].trim();
      core = WIZARD_SCHOOL_AGENTS[rest.toLowerCase()] ?? rest;
    }
  }
  return `${core.trim()}${glyph}`;
}

/** The note path (no `.md`), from the vault's root, for an entity of a book imported into `system`. */
export function placer(system: string, book: string, marker = ""): Placer {
  const world = `${system.replace(/\/+$/, "")}/worldbuilding`;
  const mark = marker.trim() ? ` ${marker.trim()}` : "";
  return (kind, title, info, trail) => {
    const name = `${fileName(title)}${mark}`;
    switch (kind) {
      case "spell": {
        const circle = (info.circle ?? "").toLowerCase();
        const folder = /cantrip/.test(circle) ? "cantrips" : slug(circle) || "other";
        return `${world}/spells/${folder}/${name}`;
      }
      case "creature":
        return `${world}/${creatureFolder(info, title)}/${name}`;
      case "creature category":
        // An entry's lore, named as the book names the entry, with no mark: its stat blocks link to it.
        return `${world}/bestiary/${info.npc ? "npcs" : "monsters"}/categories/${fileName(title)}`;
      case "vehicle": {
        const medium = (info.type ?? "").toLowerCase().match(/\b(land|water|air|space)\b/)?.[1] ?? "other";
        return `${world}/bestiary/vehicles/${medium}/${name}`;
      }
      case "creature traits":
        // One note a creature type, named for the book so it never meets one written by hand.
        return `${world}/traits/features/${fileName(`${book} ${title} Traits`)}${mark}`;
      case "magic item": {
        const folder = magicFolder(info.type ?? "");
        const itemName =
          folder === "rune" && !/\brune$/i.test(title.trim()) ? `${fileName(`${title} Rune`)}${mark}` : name;
        return `${world}/enchantments/${folder}/${itemName}`;
      }
      case "item":
        return `${world}/${itemFolder(info.type ?? "")}/${name}`;
      case "class":
        return `${world}/traits/classes/${name}`;
      case "subclass": {
        // Grouped by parent class (`subclasses/<class>/<Name>`) using ToV naming style.
        // "Sorcerer Subclass: Umbral" is `subclasses/sorcerer/Umbral`.
        const own = title.match(NAMED_SUBCLASS);
        if (own) title = own[2];
        const parent = (info.parent ?? own?.[1] ?? "").replace(/^\d+\.\s*/, "").trim();
        const classSlug = slug(parent);
        const clean = tovSubclassName(title, parent);
        return `${world}/traits/subclasses/${classSlug ? `${classSlug}/` : ""}${fileName(clean)}${mark}`;
      }
      case "lineage":
        return `${world}/traits/lineages/${name}`;
      case "heritage":
        return `${world}/traits/heritages/${fileName(title.replace(/\s+heritage$/i, ""))}${mark}`;
      case "background":
        return `${world}/traits/backgrounds/${name}`;
      case "talent": {
        // "Magic Talent: Teleporting Harrier" or "Feat: Cartomancer" names its kind; else the heading above it does ("Martial Talents", "Origin Feats").
        const own = title.match(/^(?:(magic|martial|technical)\s+talent|feat)\s*:\s*(.+)$/i);
        const group = own?.[1] ?? [...trail].reverse().find((t) => /(?:talents|feats)$/i.test(t)) ?? "";
        const folder = slug(group.replace(/\s*(?:talents|feats)$/i, ""));
        const talentName = own ? `${fileName(own[2])}${mark}` : name;
        return `${world}/traits/talents/${folder ? `${folder}/` : ""}${talentName}`;
      }
      default:
        return `${world}/${slug(kind)}/${name}`;
    }
  };
}
