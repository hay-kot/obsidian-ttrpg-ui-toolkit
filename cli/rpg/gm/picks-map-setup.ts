/**
 * What the map picks page needs from the vault and the log: the map's levels
 * with a token for everyone in the fight (where the log's `[Mv:]` lines last put
 * them, `--token` for the rest or to move one), the initiative order with each
 * side, and the squares Fit shows (`--focus P15:AE28`, else around the tokens).
 */

import { parseSquare } from "lib/domains/battlemap/square-map";
import type { VttArtifactLevel, VttArtifactToken } from "lib/domains/battlemap/vtt-artifact";
import type { Ctx } from "../app";
import { logState } from "../commands/log";
import { parseArtifactToken, vttArtifactLevels } from "../commands/vtt";
import { plainName } from "./picks";
import type { PicksMapOrder } from "./picks-map";

const firstWord = (s: string) => s.toLowerCase().trim().split(/\s+/)[0];
const sameName = (a: string, b: string) => a.toLowerCase() === b.toLowerCase() || firstWord(a) === firstWord(b);

export function parseFocus(spec: string): { c0: number; r0: number; c1: number; r1: number } {
  const [a, b] = spec.split(/[:-]/).map((x) => parseSquare(x.trim()));
  if (!a || !b) throw new Error(`--focus is two corner squares, as "P15:AE28" (got "${spec}").`);
  return {
    c0: Math.min(a.col, b.col),
    r0: Math.min(a.row, b.row),
    c1: Math.max(a.col, b.col),
    r1: Math.max(a.row, b.row),
  };
}

export async function picksMapSetup(
  ctx: Ctx,
  ref: string,
  map: string,
  o: { tokens?: string[]; focus?: string } = {}
): Promise<{
  levels: VttArtifactLevel[];
  order: PicksMapOrder[];
  fitRegion?: { c0: number; r0: number; c1: number; r1: number };
}> {
  const state = await logState(ctx, ref, Number.MAX_SAFE_INTEGER);
  const party = state.party.map((p) => plainName(p.name));
  const sideOf = (name: string): "pc" | "foe" => (party.some((p) => sameName(p, name)) ? "pc" : "foe");
  const tokens: VttArtifactToken[] = [];
  for (const p of state.combat?.placements ?? []) {
    const sq = parseSquare(p.at);
    const name = plainName(p.name);
    if (sq) tokens.push({ name, col: sq.col, row: sq.row, side: sideOf(name) });
  }
  for (const spec of o.tokens ?? []) {
    const t = parseArtifactToken(spec);
    // Without pc: or foe:, the side is the log's.
    if (!/^(pc|foe):/i.test(spec.trim())) t.side = sideOf(t.name);
    const i = tokens.findIndex((x) => x.name.toLowerCase() === t.name.toLowerCase());
    if (i >= 0) tokens[i] = t;
    else tokens.push(t);
  }
  const { levels } = vttArtifactLevels(ctx.root, map, tokens);
  const order: PicksMapOrder[] = (state.combat?.order ?? []).map((x) => {
    const name = plainName(x.name);
    return { name, init: x.init, side: sideOf(name) };
  });
  return { levels, order, fitRegion: o.focus ? parseFocus(o.focus) : undefined };
}
