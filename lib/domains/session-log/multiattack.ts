/**
 * A Multiattack — one action holding several attacks — as the log writes it:
 * an opener line, then each attack an entry of its own (its own target, so its
 * AC, hit, damage and map arrow stay its own), and one outcome for them all:
 *
 *   @(Kobold, Tinkerer) @[[Kobold, Tinkerer]].action("Multiattack")
 *   @(Kobold, Tinkerer) @[[Kobold, Tinkerer]].action("Parts-Filled Sling") → Jacqui
 *   d: Attack | d20+4= vs AC ->
 *   d: Damage | 1d4+2=
 *   @(Kobold, Tinkerer) @[[Kobold, Tinkerer]].action("Parts-Filled Sling") → Talon
 *   d: Attack | d20+4= vs AC ->
 *   d: Damage | 1d4+2=
 *   => The tinkerer hurled a tin canister of jagged scrap…
 *
 * How many attacks, and which, the statblock says: "makes two Tinkerer's
 * Hammer or Parts-Filled Sling attacks".
 */

/** What a Multiattack allows: its attacks' count, and the attacks it may make. */
export interface MultiattackSpec {
  count: number;
  attacks: string[];
  /**
   * The fixed mix, when the first wording counts every attack one by one ("makes two Spiked Club
   * attacks and one Shield Smash attack"): each attack with its count, adding up to `count`. Absent
   * for a free mix ("two Scimitar or Shortbow attacks" may be picked in any share).
   */
  picks?: Array<{ name: string; count: number }>;
}

const NUMBERS: Record<string, number> = {
  a: 1,
  an: 1,
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
};

function cleanAttackName(raw: string): string {
  return raw
    .replace(/^(?:any\s+combination\s+of\s+)?/i, "")
    .replace(/^(?:with\s+)?(?:its|their|his|her|a|an)\s+/i, "")
    .trim();
}

/**
 * A Multiattack's text read for its attacks: `makes two Rapier attacks`,
 * `makes two Tinkerer's Hammer or Parts-Filled Sling attacks`, `makes one Bite
 * attack and two Claw attacks` (three, of either), or Northlands' `makes three
 * attacks, using Longsword or Javelin in any combination`. Undefined when it names none.
 */
export function parseMultiattack(text: string): MultiattackSpec | undefined {
  const whole = text.match(/\b(?:can\s+)?makes?\s+([^.]+)/i)?.[1];
  if (!whole) return undefined;

  // Northlands phrasing: "makes three attacks, using Battleaxe or Longbow in any combination"
  const usingCombo = whole.match(
    /^(one|two|three|four|five|six|seven|eight|\d+)\s+(?:melee\s+|ranged\s+)?attacks?,?\s+using\s+(.+?)(?:\s+in\s+any\s+combination)?$/i
  );
  if (usingCombo) {
    const count = NUMBERS[usingCombo[1].toLowerCase()] ?? parseInt(usingCombo[1], 10);
    const attacks = usingCombo[2]
      .split(/\s*,\s*(?:(?:or|and)\s+)?|\s+(?:or|and)\s+/i)
      .map(cleanAttackName)
      .filter(Boolean);
    if (count > 0 && attacks.length > 0) {
      return {
        count,
        attacks,
        ...(attacks.length === 1 ? { picks: [{ name: attacks[0], count }] } : {}),
      };
    }
  }

  // Normalize "any combination of two Bite, Claw, or Sword attacks" -> "two Bite, Claw, or Sword attacks"
  const normalized = whole.replace(/^any\s+combination\s+of\s+/i, "");

  // Split mutually exclusive branches:
  // - ", or it makes four Javelin attacks"
  // - "four Rapier attacks or three Quip attacks"
  // - "two Bite or three Claw attacks" (rewritten so the first half keeps "attacks")
  const expandedTwoCounts = normalized.replace(
    /\b(one|two|three|four|five|six|seven|eight|\d+)\s+([A-Za-z\u2019' -]+?)\s+or\s+(?=(?:one|two|three|four|five|six|seven|eight|\d+)\s+[A-Za-z\u2019' -]+?\s+attacks?\b)/gi,
    "$1 $2 attacks or "
  );
  const branches = expandedTwoCounts.split(
    /,?\s+or\s+(?:(?:it|they|he|she|the [\w\u2019' -]+?|[A-Z][\w\u2019'-]*)\s+(?:can\s+)?makes?\s+|(?=(?:one|two|three|four|five|six|seven|eight|a|an|\d+)\s+[A-Za-z\u2019' -]+?\s+attacks?\b))/i
  );
  const [first, ...others] = branches;

  let count = 0;
  const attacks: string[] = [];
  const picks: Array<{ name: string; count: number }> = [];
  let fixed = true;
  for (const rawBody of [first, ...others]) {
    const counted = rawBody === first;
    // Expand "a Bite and two Claw attacks" -> "a Bite attack and two Claw attacks"
    const body = rawBody.replace(
      /\b(a|an|one|two|three|four|five|six|\d+)\s+([A-Za-z\u2019' -]+?)\s+and\s+(?=(?:a|an|one|two|three|four|five|six|\d+)\s+[A-Za-z\u2019' -]+?\s+attacks?\b)/gi,
      "$1 $2 attack and "
    );
    for (const m of body.matchAll(/\b(one|two|three|four|five|six|seven|eight|a|an|\d+)\s+(.+?)\s+attacks?\b/gi)) {
      const word = m[1].toLowerCase();
      // Only treat "a"/"an" as a count when it starts a clause (not inside an attack name).
      if ((word === "a" || word === "an") && m.index !== undefined && m.index > 0) {
        const before = body.slice(0, m.index).trimEnd();
        if (before && !/\b(?:and|or|,)$/i.test(before)) continue;
      }
      const n = (NUMBERS[word] ?? parseInt(m[1], 10)) as number;
      if (counted) count += n;
      const names = m[2].split(/\s*,\s*(?:or\s+)?|\s+or\s+/i);
      // A clause naming a choice ("two Scimitar or Shortbow attacks") makes the mix free.
      if (counted && names.length > 1) fixed = false;
      if (counted && names.length === 1) {
        picks.push({ name: cleanAttackName(names[0]), count: n });
      }
      for (const name of names) {
        const cleaned = cleanAttackName(name);
        if (cleaned && !attacks.some((a) => a.toLowerCase() === cleaned.toLowerCase())) attacks.push(cleaned);
      }
    }
  }
  if (count === 0 || attacks.length === 0) return undefined;
  const fixedMix =
    fixed && picks.length > 0 && picks.every((p) => p.name) && picks.reduce((s, p) => s + p.count, 0) === count;
  return { count, attacks, ...(fixedMix ? { picks } : {}) };
}

/** One attack of a Multiattack, as picked: its card's template, and at whom. */
export interface Strike {
  template: string;
  target: string;
}

/**
 * The Multiattack's lines: its opener, each attack's own entry aimed at its
 * target (a bare `vs AC` — the Log reads the target's), then the opener's
 * outcome line, shared by them all.
 */
export function composeMultiattack(template: string, strikes: Strike[]): string {
  const lines = template.split("\n");
  const at = lines.findIndex((l) => /^\s*=>/.test(l));
  const head = at < 0 ? lines : lines.slice(0, at);
  const tail = at < 0 ? [] : lines.slice(at);
  const blocks = strikes
    .filter((s) => s.target.trim())
    .map((s) => s.template.replace(/\{\{target\}\}/g, s.target.trim()).replace(/\s*\{\{target_ac\??\}\}/g, ""));
  return [...head, ...blocks, ...tail].join("\n");
}
