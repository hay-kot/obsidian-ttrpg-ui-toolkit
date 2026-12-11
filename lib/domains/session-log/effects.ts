/**
 * Standing effects of a session log: a bonus that outlives the line that
 * gave it (a sharpened glaive that crits on 19-20 "in the next combat", Bless
 * until the concentration ends, advantage "until the next Long Rest"). The log
 * holds them as two kinds of GM line:
 *
 *   (effect: Lilith · Maintenance Rituals · glaive crits on 19-20 · until the next combat)
 *   (effect-end: Maintenance Rituals)
 *
 * An effect is open from its `(effect:` line until an `(effect-end:` with its
 * name. `rpg gm brief`, `gm roll` and `gm play` list the open ones, and flag
 * an attack d20 that lands in an open critical range.
 */

export interface StandingEffect {
  who: string;
  name: string;
  text: string;
  until: string;
  /** Lowest natural d20 that is a critical hit under this effect, if it says "crits on 19-20". */
  critFrom?: number;
}

const OPEN = /^\(effect:\s*(.+)\)\s*$/i;
const END = /^\(effect-end:\s*(.+)\)\s*$/i;

function critFrom(text: string): number | undefined {
  const m = text.match(/crit\w*\b[^.;]*?\b(\d{1,2})\s*(?:-|–|to|or)\s*20\b/i);
  return m ? parseInt(m[1], 10) : undefined;
}

/** The effects still open after the log's lines, oldest first. */
export function openEffects(body: string): StandingEffect[] {
  const open: StandingEffect[] = [];
  for (const raw of body.split("\n")) {
    const line = raw.trim();
    const o = line.match(OPEN);
    if (o) {
      const [who = "", name = "", text = "", until = ""] = o[1].split(/\s+[·|]\s+/).map((p) => p.trim());
      if (!name) continue;
      const i = open.findIndex((e) => e.name.toLowerCase() === name.toLowerCase() && e.who === who);
      if (i >= 0) open.splice(i, 1);
      open.push({ who, name, text, until, critFrom: critFrom(text) });
      continue;
    }
    const e = line.match(END);
    if (e) {
      const name = e[1].trim().toLowerCase();
      for (let i = open.length - 1; i >= 0; i--) if (open[i].name.toLowerCase() === name) open.splice(i, 1);
    }
  }
  return open;
}

export function effectLine(e: StandingEffect): string {
  return `${e.who ? `${e.who}: ` : ""}${e.name}${e.text ? ` (${e.text})` : ""}${e.until ? `, ${e.until}` : ""}`;
}

/**
 * Warnings for lines just rolled: an attack's d20 whose natural result (the
 * total less its modifier) falls inside an open effect's critical range.
 */
export function effectWarnings(effects: StandingEffect[], lines: string[]): string[] {
  const out: string[] = [];
  const crits = effects.filter((e) => e.critFrom !== undefined);
  if (!crits.length) return out;
  for (const l of lines) {
    const m = l.match(/^d(?:\([^)]*\))?:\s*(.*?)\|\s*(?:1)?d20([+-]\d+)?=(\d+)/i);
    if (!m || !/attack/i.test(m[1])) continue;
    const natural = parseInt(m[3], 10) - parseInt(m[2] ?? "0", 10);
    for (const e of crits)
      if (natural >= (e.critFrom as number))
        out.push(
          `Natural ${natural} on "${m[1].trim()}": ${e.who ? `${e.who}'s ` : ""}${e.name} is open (${e.text}). If this is that attack, it is a CRITICAL HIT: roll the extra dice.`
        );
  }
  return out;
}
