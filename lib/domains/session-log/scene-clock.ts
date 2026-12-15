/**
 * The clock scene by scene: when each scene of a log starts and ends by its
 * `[Time:]` tags, how much they add, and the scenes that never move the
 * clock. For catching a scene whose time was told in the story but not
 * tagged (an hour's walk with no `[Time: +1h]`).
 */

import { parseLonelogLines } from "lib/domains/lonelog/parser";
import { clockText, foldClock, hoursOf, type ClockTime } from "./clock";
import { logBlocksOf } from "./log-blocks";
import { groupIntoProse } from "./prose-grouper";

export interface SceneClock {
  scene: string;
  /** Its first block's id. */
  from: string;
  start: string;
  end: string;
  /** Hours the scene's tags move the clock (a set time counts as its difference). */
  hours: number;
  /** How many `[Time:]` tags it holds. */
  tags: number;
  /** Lines of story told in it (narration and dialogue). */
  told: number;
}

export function sceneClock(body: string, start?: ClockTime): { now: string; scenes: SceneClock[] } {
  const { entries } = parseLonelogLines(body);
  const { at, now } = foldClock(groupIntoProse(entries), start);
  const blocks = logBlocksOf(body);
  const scenes: SceneClock[] = [];
  let before: ClockTime = start ?? { day: 1, hour: 8 };
  let cur: (SceneClock & { startAt: ClockTime; endAt: ClockTime }) | undefined;
  const close = () => {
    if (!cur) return;
    const { startAt, endAt, ...rest } = cur;
    // Before the first scene the log sets its clock (`[Time: Day 1, 15:00]`): that is where it starts, not time passing.
    if (!scenes.length && rest.scene === "(before the first scene)") {
      scenes.push({ ...rest, start: rest.end, hours: 0 });
      return;
    }
    scenes.push({ ...rest, hours: Math.round((hoursOf(endAt) - hoursOf(startAt)) * 100) / 100 });
  };
  for (const b of blocks) {
    const after = at.get(Number(b.id.slice(1))) ?? before;
    const name = b.scene ?? "(before the first scene)";
    if (!cur || cur.scene !== name) {
      close();
      cur = {
        scene: name,
        from: b.id,
        start: clockText(before),
        end: "",
        hours: 0,
        tags: 0,
        told: 0,
        startAt: before,
        endAt: before,
      };
    }
    cur.tags += b.lines.filter((l) => /\[Time:/i.test(l)).length;
    cur.told += b.passages.length;
    cur.endAt = after;
    cur.end = clockText(after);
    before = after;
  }
  close();
  return { now: clockText(now), scenes };
}
