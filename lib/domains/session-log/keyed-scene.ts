/**
 * Keyed Scene — a Mythic GME 2E scene opened directly by a trigger (a Journey
 * Encounter, a countdown, a trap, or any other block), without rolling a
 * Scene Check (`Testing the Expected Scene`) or forcing a Mythic Random Event:
 *
 *   ! [CF+1] Keyed Scene: Encounter · Deadly Fight
 *   => S04 Stones in the Combe
 */

export type KeyedSceneCf = "+1" | "-1" | "";

export interface KeyedSceneOptions {
  /** What triggered the scene (e.g. `Encounter · Deadly Fight`). */
  trigger?: string;
  /** Scene number without a leading `S` (e.g. `"04"`). */
  number: string;
  /** Scene title (e.g. `"Stones in the Combe"`). */
  title: string;
  /** Chaos Factor adjustment (`"+1"`, `"-1"`, or `""` for unchanged). */
  cf?: KeyedSceneCf;
}

/**
 * Next zero-padded scene number after `current` (`"S03"` → `"04"`, `"S9"` → `"10"`,
 * absent → `"01"`). Preserves 2-digit padding when `current` is 1–2 digits.
 */
export function nextSceneNumber(current?: string): string {
  const m = current?.trim().match(/^S?(\d+)$/i);
  if (!m) return "01";
  const next = parseInt(m[1], 10) + 1;
  const width = Math.max(2, m[1].length);
  return String(next).padStart(width, "0");
}

/** Format a Keyed Scene opening block as Lonelog lines. */
export function formatKeyedScene(opts: KeyedSceneOptions): string {
  const cf = opts.cf === "+1" || opts.cf === "-1" ? ` [CF${opts.cf}]` : "";
  const trigger = opts.trigger?.trim();
  const head = trigger ? `!${cf} Keyed Scene: ${trigger}` : `!${cf} Keyed Scene`;
  const num = opts.number.trim().replace(/^S/i, "") || "01";
  const title = opts.title.trim();
  const opens = title ? `=> S${num} ${title}` : `=> S${num}`;
  return `${head}\n${opens}`;
}

/** Append a Keyed Scene opening block to another card's emitted Lonelog text. */
export function appendKeyedScene(body: string, opts: KeyedSceneOptions): string {
  const sceneBlock = formatKeyedScene(opts);
  const trimmed = body.trimEnd();
  return trimmed ? `${trimmed}\n${sceneBlock}` : sceneBlock;
}
