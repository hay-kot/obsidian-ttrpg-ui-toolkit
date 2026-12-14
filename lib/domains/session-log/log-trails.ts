/**
 * The Log mixed into the prose: which entries go under which passage.
 *
 * With no margin beside the prose for the Log, its entries are drawn in the prose instead, each
 * run of them under the passage it led to: a passage's own entries (the roll whose `=>` it tells)
 * and those after it, up to the next passage. Entries before the first passage go at the top.
 * In a fight, each turn and each action is a place of its own (an action's run right under it), and
 * what comes before the first turn goes under the fight's header. Pure: ProseView asks for each
 * place's run by its key.
 */

import { coalescePills, type ProseNode, type ProseScene, type SidebarItem, type SidebarPill } from "./prose-model";

/** Format a single pill concisely for an inline trail summary (`+2 characters`, `Time +10m`). */
function summarizePill(p: SidebarPill): string {
  if (p.kind === "list" && p.listOp && p.items?.length) {
    const count = p.items.length;
    const noun = count === 1 ? p.name.toLowerCase().replace(/s$/, "") : p.name.toLowerCase();
    return `${p.listOp}${count} ${noun}`;
  }
  return p.value ? `${p.name} ${p.value}` : p.name;
}

/** Trim plain words cleanly without leaving dangling quotes, parens, or articles. */
function trimWords(raw: string, maxWords = 4): string {
  const cleaned = raw
    .replace(/\[\[([^\]|]*\|)?([^\]]*)\]\]/g, "$2")
    .replace(/@?[^@"()]*?\.\w+\("([^"]+)"\)/g, "$1")
    .replace(/@\(([^)]*)\)\s*/g, "")
    .replace(/\[[^\]]*\]\s*/g, "")
    .replace(/[*_`~#>@]/g, "")
    .replace(/[""]/g, '"')
    .replace(/\s+/g, " ")
    .trim();
  if (!cleaned) return "";
  const words = cleaned.split(" ").slice(0, maxWords);
  while (words.length > 1 && /^(?:the|a|an|of|to|in|on|at|for|with|and|or|"|')$/i.test(words[words.length - 1])) {
    words.pop();
  }
  return words.join(" ").replace(/^["'(]+|["'(,:;]+$/g, "");
}

/** A compact, meaningful summary for one Log entry in stacked/mobile trails. */
export function entryWords(item: SidebarItem): string {
  // 1. Scene-start card: prefer `Expected Scene` / `Altered Scene` / `Interrupt Scene`, else `Scene N`.
  const sceneRow = item.rows.find((r) => r.scene);
  if (sceneRow?.scene) {
    for (const r of item.rows) {
      const m = r.content.match(/(?:->|→)\s*((?:Expected|Altered|Interrupt)\s+Scene)\b/i);
      if (m) return m[1];
    }
    return `Scene ${sceneRow.scene.number}`;
  }

  // 2. Oracle card: pair a short topic with the oracle answer (`Yes`, `No`, etc.) when present.
  if (item.kind === "oracle") {
    const answerRow = item.rows.find(
      (r) => r.icon && "lucide" in r.icon && (r.icon.lucide === "Dices" || r.icon.lucide === "ArrowRight")
    );
    const rawAns = answerRow?.content.includes("→")
      ? answerRow.content.split("→").pop()?.trim()
      : answerRow?.icon && "lucide" in answerRow.icon && answerRow.icon.lucide === "ArrowRight"
        ? answerRow.content.trim()
        : undefined;
    const ans = rawAns?.replace(/\s*\([^)]*\)\s*$/, "").trim();
    const qRow = item.rows.find((r) => r.content);
    const topic = qRow ? trimWords(qRow.content.replace(/\?+$/, ""), ans ? 3 : 4) : "";
    if (ans && topic) return `${topic} → ${ans}`;
    if (ans) return `Oracle → ${ans}`;
    if (topic) return topic;
  }

  // 3. Standalone roll / check card: `Label → Outcome` (e.g. `Stealth → Success`, `Common Gemstones ×7`).
  if (item.kind === "roll") {
    const r0 = item.rows.find((r) => r.content);
    if (r0) {
      const bar = r0.content.indexOf("|");
      const label = bar > 0 ? trimWords(r0.content.slice(0, bar), 4) : "";
      const outcome = r0.content.match(/(?:->|→)\s*([^;]+)$/)?.[1]?.trim();
      const shortOutcome = outcome && outcome.split(/\s+/).length <= 2 ? outcome : undefined;
      if (label && shortOutcome && !r0.content.includes(";")) return `${label} → ${shortOutcome}`;
      if (label) return label;
    }
  }

  // 4. Action / turn / general content row.
  const row = item.rows.find((r) => r.content);
  if (row) {
    const base = row.content.includes("|") ? row.content.split("|")[0] : row.content;
    const actor = row.actorPill?.label;
    const words = trimWords(base, actor ? 3 : 4);
    if (actor && words && !words.toLowerCase().startsWith(actor.toLowerCase())) {
      return `${actor} · ${words}`;
    }
    if (words) return words;
  }

  // 5. Tag-only / pill-only bookkeeping card (`+2 characters`, `Time +10m`, `Chaos Factor 4 → 3`).
  const pills = coalescePills(item.rows.flatMap((r) => r.pills));
  if (pills.length > 0) {
    return pills.slice(0, 2).map(summarizePill).join(" · ");
  }

  return "";
}

/** Where a run of entries goes: before everything, after a scene's heading, or after a passage. */
export const TRAIL_START = "start";
export const headTrailKey = (scene: number) => `head:${scene}`;
export const nodeTrailKey = (scene: number, node: number) => `node:${scene}:${node}`;
/** In a fight (the scene's node `node`), at its inner node `inner` (a turn, an action). */
export const combatTrailKey = (scene: number, node: number, inner: number) => `combat:${scene}:${node}:${inner}`;

/** The source lines a passage tells (a fight: every one in it), lowest first. */
export function nodeSourceIds(node: ProseNode): number[] {
  switch (node.kind) {
    case "paragraph":
    case "beat":
      return node.fragments.map((f) => f.sourceId);
    case "combat":
      return [node.sourceId, ...node.nodes.flatMap(nodeSourceIds)];
    default:
      return "sourceId" in node && typeof node.sourceId === "number" ? [node.sourceId] : [];
  }
}

/**
 * The entries in runs by where they go. Each place starts at the lowest source line it tells, in
 * reading order; an entry goes to the last place that starts at or before it.
 */
export function logTrails(scenes: ProseScene[], items: SidebarItem[]): Map<string, SidebarItem[]> {
  const places: Array<{ key: string; start: number }> = [];
  scenes.forEach((scene, si) => {
    if (scene.head?.sourceId != null) places.push({ key: headTrailKey(si), start: scene.head.sourceId });
    scene.nodes.forEach((node, ni) => {
      if (node.kind === "combat") {
        // The fight's own line opens it (its run under the header), then a place per turn and action.
        places.push({ key: nodeTrailKey(si, ni), start: node.sourceId });
        node.nodes.forEach((inner, k) => {
          const ids = nodeSourceIds(inner);
          if (ids.length > 0) places.push({ key: combatTrailKey(si, ni, k), start: Math.min(...ids) });
        });
        return;
      }
      const ids = nodeSourceIds(node);
      if (ids.length > 0) places.push({ key: nodeTrailKey(si, ni), start: Math.min(...ids) });
    });
  });
  // a place can't start before the one it follows (a later passage telling an early roll)
  let floor = -Infinity;
  for (const p of places) {
    p.start = Math.max(p.start, floor);
    floor = p.start;
  }
  const out = new Map<string, SidebarItem[]>();
  for (const item of items) {
    let at = TRAIL_START;
    for (const p of places) {
      if (p.start <= item.id) at = p.key;
      else break;
    }
    const run = out.get(at);
    if (run) run.push(item);
    else out.set(at, [item]);
  }
  return out;
}
