/**
 * A roll line read back: what its dice showed, what was kept, what the
 * modifiers add, whether the total and the outcome agree with them, and the
 * natural d20 where one can be told. For checking a roll in the log, by eye
 * or by a GM model, before ruling on it.
 */

export interface RollExplained {
  label: string;
  formula: string;
  total: number;
  /** Each pool of dice: its term, the faces shown (when the line gives them), and which were kept. */
  pools: Array<{ term: string; sides: number; count: number; faces?: number[]; kept?: number[] }>;
  /** The flat numbers added (`+5`, `-1`), summed. */
  modifier: number;
  multiplier: number;
  /** The total its faces come to, when every die's face is known. */
  fromFaces?: number;
  /** The natural d20, when the roll has one d20 kept and the rest is known. */
  natural?: number;
  /** What the natural d20 can have been, when other dice beside it are not shown. */
  naturalRange?: [number, number];
  versus?: { against: string; threshold: number; outcome?: string; expected: "Success" | "Failure" };
  /** What does not add up. */
  problems: string[];
}

const ROLL = /^d(?:\([^)]*\))?:\s*(?:(.*?)\s*\|\s*)?([\dd+\-khl*]+)=(?:\[([\d,\s]+)\]=)?(-?\d+)(.*)$/i;

export function explainRoll(line: string): RollExplained | null {
  const m = line.trim().match(ROLL);
  if (!m) return null;
  const [, label = "", whole, listed, totalText, rest] = m;
  const mult = whole.match(/^(.+?)\*(\d+)$/);
  const formula = mult ? mult[1] : whole;
  const multiplier = mult ? parseInt(mult[2], 10) : 1;
  const total = parseInt(totalText, 10);
  const problems: string[] = [];
  // Faces of several pools are written after the line: ` (2d6: 4,4; 2d20kh1: 3,17)`.
  const after = new Map<string, number[]>();
  for (const g of rest.matchAll(/(\d*d\d+(?:k[hl]\d+)?):\s*([\d,]+)/gi))
    after.set(g[1].toLowerCase(), g[2].split(",").map(Number));

  let modifier = 0;
  const pools: RollExplained["pools"] = [];
  const signs: number[] = [];
  for (const term of formula.match(/[+-]?[^+-]+/g) ?? []) {
    const sign = term.startsWith("-") ? -1 : 1;
    const t = term.replace(/^[+-]/, "");
    const d = t.match(/^(\d*)d(\d+)(?:k([hl])(\d+))?$/i);
    if (!d) {
      modifier += sign * (parseInt(t, 10) || 0);
      continue;
    }
    const count = Math.max(1, parseInt(d[1] || "1", 10));
    const sides = parseInt(d[2], 10);
    const pool: RollExplained["pools"][number] = { term: t, sides, count };
    const faces = after.get(t.toLowerCase());
    if (faces) pool.faces = faces;
    pools.push(pool);
    signs.push(sign);
  }
  if (listed && pools.length === 1) pools[0].faces = listed.split(",").map((f) => parseInt(f, 10));

  for (const p of pools) {
    if (!p.faces) continue;
    if (p.faces.length !== p.count) problems.push(`${p.term} shows ${p.faces.length} faces for ${p.count} dice.`);
    const bad = p.faces.filter((f) => f < 1 || f > p.sides);
    if (bad.length) problems.push(`${p.term} shows ${bad.join(", ")}, not faces of a d${p.sides}.`);
    const k = p.term.match(/k([hl])(\d+)$/i);
    const sorted = [...p.faces].sort((a, b) => (k?.[1].toLowerCase() === "l" ? a - b : b - a));
    p.kept = k ? sorted.slice(0, parseInt(k[2], 10)) : [...p.faces];
  }

  // A single die with no faces listed: its face is what the total leaves.
  const unknown = pools.filter((p) => !p.kept);
  const keptCount = (p: RollExplained["pools"][number]) =>
    p.term.match(/k[hl](\d+)$/i) ? parseInt(p.term.match(/k[hl](\d+)$/i)![1], 10) : p.count;
  let fromFaces: number | undefined;
  if (unknown.length === 0) {
    fromFaces =
      (pools.reduce((a, p, i) => a + signs[i] * p.kept!.reduce((x, y) => x + y, 0), 0) + modifier) * multiplier;
    if (fromFaces !== total) problems.push(`The faces come to ${fromFaces}, but the line says ${total}.`);
  } else if (unknown.length === 1 && keptCount(unknown[0]) === 1 && total % multiplier === 0) {
    const i = pools.indexOf(unknown[0]);
    const known = pools.reduce((a, p, j) => (j === i ? a : a + signs[j] * p.kept!.reduce((x, y) => x + y, 0)), 0);
    const face = signs[i] * (total / multiplier - modifier - known);
    unknown[0].kept = [face];
    if (unknown[0].count === 1) unknown[0].faces = [face];
    if (face < 1 || face > unknown[0].sides)
      problems.push(`${unknown[0].term} would have shown ${face}: no d${unknown[0].sides} does.`);
  }

  const d20s = pools.filter((p) => p.sides === 20 && keptCount(p) === 1);
  const natural = d20s.length === 1 && d20s[0].kept?.length === 1 ? d20s[0].kept[0] : undefined;

  // One d20 among other dice not shown: the d20 is what the total leaves, less what they can have shown.
  let naturalRange: [number, number] | undefined;
  if (natural === undefined && d20s.length === 1 && !d20s[0].kept && total % multiplier === 0) {
    const others = pools.filter((p) => p !== d20s[0]);
    let lo = 0;
    let hi = 0;
    others.forEach((p) => {
      const i = pools.indexOf(p);
      const k = keptCount(p);
      const least = p.kept ? p.kept.reduce((x, y) => x + y, 0) : k;
      const most = p.kept ? least : k * p.sides;
      lo += signs[i] > 0 ? least : -most;
      hi += signs[i] > 0 ? most : -least;
    });
    const rest = total / multiplier - modifier;
    const a = Math.max(1, rest - hi);
    const b = Math.min(20, rest - lo);
    if (a <= b) naturalRange = a === b ? undefined : [a, b];
    if (a === b) d20s[0].kept = [a];
  }

  let versus: RollExplained["versus"];
  const vs = rest.match(/\bvs\s+(.+?)(?:\s*->\s*([A-Za-z ]+?))?(?:\s*\(|$)/i);
  if (vs) {
    const threshold = parseInt(vs[1].replace(/\D+/g, ""), 10);
    if (Number.isFinite(threshold)) {
      const expected = total >= threshold ? "Success" : "Failure";
      versus = { against: vs[1].trim(), threshold, ...(vs[2] ? { outcome: vs[2].trim() } : {}), expected };
      const said = vs[2]?.trim().toLowerCase();
      if (said && ["success", "failure", "hit", "miss"].includes(said)) {
        const good = said === "success" || said === "hit";
        if (good !== (expected === "Success"))
          problems.push(`${total} vs ${threshold} is a ${expected.toLowerCase()}, but the line says ${vs[2].trim()}.`);
      }
    }
  }
  return {
    label: label.trim(),
    formula: whole,
    total,
    pools,
    modifier,
    multiplier,
    ...(fromFaces !== undefined ? { fromFaces } : {}),
    ...(natural !== undefined ? { natural } : {}),
    ...(naturalRange ? { naturalRange } : {}),
    ...(versus ? { versus } : {}),
    problems,
  };
}
