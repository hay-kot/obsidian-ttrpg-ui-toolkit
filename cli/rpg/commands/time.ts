/**
 * `rpg time <note>` — a session log's clock, scene by scene: when each scene
 * starts and ends by its `[Time:]` tags, and the scenes that tell some story
 * but never move the clock. A tag missing is fixed with
 * `rpg block <note> <id> --tag "Time: +10m"`.
 */

import { sceneClock, type SceneClock } from "lib/domains/session-log/scene-clock";
import type { Ctx } from "../app";
import { logBody } from "./blocks";

export interface TimeView {
  note: string;
  log: number;
  now: string;
  scenes: SceneClock[];
  /** Scenes that tell at least a few lines but hold no `[Time:]` tag. */
  untimed: string[];
}

export function timeState(ctx: Ctx, ref: string, nth?: number): TimeView {
  const lb = logBody(ctx, ref, nth);
  const { now, scenes } = sceneClock(lb.body);
  return {
    note: lb.path,
    log: lb.nth,
    now,
    scenes,
    untimed: scenes.filter((s) => s.tags === 0 && s.told >= 3).map((s) => s.scene),
  };
}

const span = (h: number) => {
  const m = Math.round(h * 60);
  return m >= 60 ? `${Math.floor(m / 60)}h${m % 60 ? ` ${m % 60}m` : ""}` : `${m}m`;
};

export function renderTime(v: TimeView): string {
  const out = [`# Clock of ${v.note}, log ${v.log}: ${v.now}`, ""];
  const width = Math.max(...v.scenes.map((s) => s.scene.length), 10);
  for (const s of v.scenes)
    out.push(
      `${s.scene.padEnd(width)}  ${s.start} → ${s.end}  (+${span(s.hours)}, ${s.tags} tag${s.tags === 1 ? "" : "s"}, ${s.told} line${s.told === 1 ? "" : "s"} told; from ${s.from})`
    );
  if (v.untimed.length)
    out.push(
      "",
      `No [Time:] tag in: ${v.untimed.join("; ")}.`,
      'If time passed there, tag the block where it did: rpg log edit <note> <id> --tag "Time: +10m".'
    );
  return out.join("\n");
}
