/**
 * A journey's roles as Uncharted Journeys gives them ("Roles", the Group Travel Check): the checks each may
 * make, and its Role Ability. The Travel card offers only a role's own skills, says the rest (tools, an
 * instrument) and the ability under the row, and links the rules.
 */

/** The rules notes the Travel card links (and previews on hover). */
export const ROLES_NOTE = "tales-of-the-valiant/compendium/rules/uncharted-journeys/01. Roles";
export const TRAVEL_CHECK_NOTE = "tales-of-the-valiant/topics/journey-rules/03. Stage 3, Make the Journey";

/**
 * One of a role's options for the Group Travel Check, as the book names it ("A Song in Your Heart"), with the
 * checks it allows: a skill (`Performance`), or an ability with a skill or a tool (`CON (Athletics)`,
 * `WIS (Navigator Tools)`), which the character sheet works out (a tool's proficiency bonus when the sheet lists
 * it). The book's tools are Tales of the Valiant's kits: a Cartographer's Tools check is made with Navigator
 * Tools, a Disguise Kit's with Charlatan Tools, and so on.
 */
export interface RoleOption {
  name: string;
  checks: string[];
}

/** One role: the skills it may roll for the Group Travel Check, the other checks it may make, its ability. */
export interface TravelRoleRule {
  role: string;
  /** In the order the rules list them: the first is the role's default. */
  skills: string[];
  /** Checks that aren't skills (tools, an instrument), as the book words them. */
  other: string[];
  /** The book's options for the Group Travel Check, in its order. */
  options: RoleOption[];
  /** The Role Ability, once per Journey. */
  ability: string;
}

export const TRAVEL_ROLE_RULES: TravelRoleRule[] = [
  {
    role: "Leader",
    skills: ["Persuasion", "Insight", "Performance"],
    other: ["a Musical Instrument"],
    options: [
      { name: "Outward Confidence", checks: ["Persuasion"] },
      { name: "Inward Resolve", checks: ["Insight"] },
      { name: "A Song in Your Heart", checks: ["Performance", "CHA (Musical Instrument)"] },
    ],
    ability: "Inspirational Resolve",
  },
  {
    role: "Outrider",
    skills: ["Survival", "Nature"],
    other: ["Cartographer's Tools"],
    options: [
      { name: "Blaze the Trail", checks: ["Survival"] },
      { name: "Leave No Stone Unturned", checks: ["Nature"] },
      { name: "Chart the Course", checks: ["WIS (Navigator Tools)", "INT (Navigator Tools)"] },
    ],
    ability: "Find the Path",
  },
  {
    role: "Quartermaster",
    skills: ["Athletics"],
    other: ["Blacksmith's Tools", "Leatherworker's Tools", "Cook's Utensils", "Brewer's Supplies"],
    options: [
      // "A Strength or Constitution (Athletics) check".
      { name: "Share the Load", checks: ["Athletics", "CON (Athletics)"] },
      { name: "Good As New", checks: ["STR (Smithing Tools)", "DEX (Clothier Tools)"] },
      { name: "A Warm Meal", checks: ["WIS (Provisioner Tools)", "CON (Provisioner Tools)"] },
    ],
    ability: "Well Prepared",
  },
  {
    role: "Sentry",
    skills: ["Perception", "Stealth"],
    other: ["a Disguise Kit"],
    options: [
      { name: "First Watch", checks: ["Perception"] },
      { name: "Slip the Noose", checks: ["Stealth"] },
      { name: "Hide in Plain Sight", checks: ["DEX (Charlatan Tools)", "CHA (Charlatan Tools)"] },
    ],
    ability: "Ever Vigilant",
  },
];

/** The rules for a role by its name (as typed: any case, spaces trimmed); none for a role the rules don't name. */
export function roleRule(role: string): TravelRoleRule | undefined {
  const key = role.trim().toLowerCase();
  return TRAVEL_ROLE_RULES.find((r) => r.role.toLowerCase() === key);
}

/** The checks a role may make (its options' checks, the book's order, each once); undefined for a role the rules
 *  don't name (any skill goes). */
export function checksOf(role: string): string[] | undefined {
  const rule = roleRule(role);
  return rule ? [...new Set(rule.options.flatMap((o) => o.checks))] : undefined;
}

/** A skill the role may roll: the one given when the role allows it (or the rules don't name the role),
 *  else the role's first. */
export function fitSkill(role: string, skill: string): string {
  const allowed = checksOf(role);
  return !allowed || allowed.includes(skill) ? skill : allowed[0];
}

/** "a, b or c". */
const list = (items: string[]) =>
  items.length <= 1 ? (items[0] ?? "") : `${items.slice(0, -1).join(", ")} or ${items[items.length - 1]}`;

/** How a check reads in a hint: `Performance`, `CON (Athletics)`, `Navigator Tools`. */
const checkWords = (check: string) => check.match(/^[A-Z]{3} \((.+ Tools|Musical Instrument)\)$/)?.[1] ?? check;

/** The line under a role's row: `Options: Outward Confidence (Persuasion), Inward Resolve (Insight) or A Song in
 *  Your Heart (Performance or Musical Instrument). Ability: Inspirational Resolve.` */
export function checksHint(rule: TravelRoleRule): string {
  const options = rule.options.map((o) => `${o.name} (${list([...new Set(o.checks.map(checkWords))])})`);
  return `Options: ${list(options)}. Ability: ${rule.ability}.`;
}

/**
 * A role's section of the Roles note: what follows its heading (any level, any case: the note has
 * `### sentry`), up to the next heading of the same level or higher, or the end of the block it sits in.
 * The note keeps its roles inside an `rpg rule.tab` fence, where Obsidian indexes no headings, so a
 * `#Leader` link can't reach them; this reads the text itself. Undefined when the note has no such heading.
 */
export function roleSection(text: string, role: string): string | undefined {
  const lines = text.split("\n");
  const key = role.trim().toLowerCase();
  const at = lines.findIndex((l) => {
    const h = l.match(/^(#{1,6})\s+(.+?)\s*#*\s*$/);
    return !!h && h[2].trim().toLowerCase() === key;
  });
  if (at < 0) return undefined;
  const level = lines[at].match(/^#+/)![0].length;
  const out: string[] = [];
  for (const line of lines.slice(at + 1)) {
    const h = line.match(/^(#{1,6})\s/);
    if (h && h[1].length <= level) break;
    if (/^`{3,}\s*$/.test(line)) break;
    out.push(line);
  }
  const body = out.join("\n").trim();
  return body || undefined;
}

/** A role's option and check as one pick: `A Song in Your Heart · Performance`. */
export const OPTION_SEPARATOR = " · ";
export const optionPick = (option: string, check: string) => `${option}${OPTION_SEPARATOR}${check}`;

/** Every option of a role with each check it allows, as picks (`Blaze the Trail · Survival`); none for a role the
 *  rules don't name. */
export function optionPicks(role: string): string[] | undefined {
  return roleRule(role)?.options.flatMap((o) => o.checks.map((c) => optionPick(o.name, c)));
}

/** The option a check falls under for a role (the first that allows it), or none. */
export function optionOf(role: string, check: string): string | undefined {
  return roleRule(role)?.options.find((o) => o.checks.includes(check))?.name;
}

/** A pick taken apart: the option and the check. */
export function splitPick(pick: string): { option?: string; check: string } {
  const at = pick.indexOf(OPTION_SEPARATOR);
  return at < 0 ? { check: pick } : { option: pick.slice(0, at), check: pick.slice(at + OPTION_SEPARATOR.length) };
}

/**
 * The member's best pick for a role: the check with the highest modifier on their sheet among every option's
 * checks (the book's order breaks a tie, and stands when no sheet answers). `modifierOf` reads a sheet.
 */
export function bestOption(
  role: string,
  who: string,
  modifierOf?: (actor: string, name: string) => number | undefined
): { option?: string; check: string } | undefined {
  const rule = roleRule(role);
  if (!rule) return undefined;
  let best: { option: string; check: string; mod: number } | undefined;
  for (const o of rule.options)
    for (const c of o.checks) {
      const mod = who && modifierOf ? modifierOf(who, c) : undefined;
      const value = mod ?? Number.NEGATIVE_INFINITY;
      if (!best || value > best.mod) best = { option: o.name, check: c, mod: value };
    }
  return best ? { option: best.option, check: best.check } : undefined;
}
