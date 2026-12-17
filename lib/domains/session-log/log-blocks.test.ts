import { describe, expect, it } from "vitest";
import {
  actionRollSpot,
  blockProse,
  editBlock,
  findBlock,
  holdsDice,
  logBlocksOf,
  moveBlock,
  parseBlockId,
} from "./log-blocks";

const BODY = [
  "? [CF-1] Does the scene happen as expected?",
  "gen: Testing the Expected Scene",
  "  Alterations: d10=7 vs CF -> Expected Scene",
  "=> S18 The Crypt Door",
  "=> The bell rang while we were still in the street.",
  "[Time: +5m]",
  "N(Harold): Mind the third step. It's worn hollow.",
  "@(Jacqui) Persuades the [[Sergeant|sergeant]]",
  "d: Jacqui · Persuasion | d20+2=20 vs DC 15 -> Success",
  "=> He heard her out. [Time: +5m] [Jacqui/Guidance-1]",
  "",
  "=> He pulled three bullseyes from the row.",
].join("\n");

describe("logBlocksOf", () => {
  it("cuts the log as the prose view groups it, with ids, lines and scenes", () => {
    const blocks = logBlocksOf(BODY);
    expect(blocks.map((b) => [b.id, b.kind, b.start, b.lines.length])).toEqual([
      ["b0", "oracle", 0, 4],
      ["b4", "standalone-consequence", 4, 1],
      ["b5", "standalone-consequence", 5, 1],
      ["b6", "dialogue", 6, 1],
      // An action keeps the outcomes after it, a blank line between or not, as the prose view does.
      ["b7", "action-group", 7, 5],
    ]);
    expect(blocks[0].scene).toBe("S18 The Crypt Door");
    expect(blocks.every((b) => b.scene === "S18 The Crypt Door")).toBe(true);
  });

  it("tells a block as prose: scene heads, narration with links as words, dialogue", () => {
    const blocks = logBlocksOf(BODY);
    expect(blockProse(blocks[0])).toEqual(["## S18 The Crypt Door"]);
    expect(blockProse(blocks[2])).toEqual([]);
    expect(blockProse(blocks[3])).toEqual(["Harold: “Mind the third step. It's worn hollow.”"]);
    expect(blockProse(blocks[4])).toEqual(["He heard her out.", "He pulled three bullseyes from the row."]);
  });
});

describe("block ids", () => {
  it("reads b12 and b12.3, and refuses other things", () => {
    expect(parseBlockId("b12")).toEqual({ block: "b12" });
    expect(parseBlockId("B12.3")).toEqual({ block: "b12", line: 3 });
    expect(() => parseBlockId("e12")).toThrow(/not a block id/);
  });

  it("says when a block or a line is not there", () => {
    const blocks = logBlocksOf(BODY);
    expect(() => findBlock(blocks, "b99")).toThrow(/No block b99/);
    expect(() => findBlock(blocks, "b7.6")).toThrow(/has 5 lines/);
  });
});

describe("editBlock", () => {
  const line = (body: string, n: number) => body.split("\n")[n];

  it("changes a passage's words and keeps its lead and tags", () => {
    const r = editBlock(BODY, "b7.3", { kind: "words", text: "He heard her out, pen in hand." });
    expect(line(r.body, 9)).toBe("=> He heard her out, pen in hand. [Time: +5m] [Jacqui/Guidance-1]");
  });

  it("asks for a line when a block holds no single passage", () => {
    expect(() => editBlock(BODY, "b0", { kind: "words", text: "x" })).toThrow(/no prose/);
  });

  it("refuses words that slip in a tag or lose a link", () => {
    expect(() => editBlock(BODY, "b6", { kind: "words", text: "Mind the step. [Time: +1m]" })).toThrow(/tag/);
  });

  it("replaces a piece of text found once, and refuses one found twice or not at all", () => {
    const r = editBlock(BODY, "b4", { kind: "replace", from: "still in", to: "out in" });
    expect(line(r.body, 4)).toBe("=> The bell rang while we were out in the street.");
    expect(() => editBlock(BODY, "b7", { kind: "replace", from: "zzz", to: "y" })).toThrow(/is not in b7/);
  });

  it("sets a tag: one of the same key is replaced, else added at the block's last line", () => {
    expect(line(editBlock(BODY, "b7.3", { kind: "tag", tag: "Time: +10m" }).body, 9)).toBe(
      "=> He heard her out. [Time: +10m] [Jacqui/Guidance-1]"
    );
    expect(line(editBlock(BODY, "b7", { kind: "tag", tag: "[Time: +1m]" }).body, 11)).toBe(
      "=> He pulled three bullseyes from the row. [Time: +1m]"
    );
  });

  it("takes tags off by key, and drops a line left empty", () => {
    expect(line(editBlock(BODY, "b7.3", { kind: "untag", key: "Jacqui/Guidance" }).body, 9)).toBe(
      "=> He heard her out. [Time: +5m]"
    );
    const r = editBlock(BODY, "b5", { kind: "untag", key: "Time" });
    expect(r.body.split("\n")).toHaveLength(BODY.split("\n").length - 1);
    expect(() => editBlock(BODY, "b6", { kind: "untag", key: "Time" })).toThrow(/No \[Time/);
  });

  it("puts lines after a block, and says where", () => {
    const r = editBlock(BODY, "b6", { kind: "after", lines: ["PC(Lilith): We will."] });
    expect(line(r.body, 7)).toBe("PC(Lilith): We will.");
    expect(r.inserted).toEqual({ at: 7, count: 1 });
  });

  it("deletes a line of prose, but never a line with dice unless the player rolled them", () => {
    expect(editBlock(BODY, "b4", { kind: "delete" }).body).not.toContain("The bell rang");
    expect(() => editBlock(BODY, "b7", { kind: "delete" })).toThrow(/dice/);
    expect(() => editBlock(BODY, "b0.3", { kind: "text", lines: ["  Alterations: d10=2 vs CF -> Altered"] })).toThrow(
      /dice/
    );
    expect(() => editBlock(BODY, "b4", { kind: "after", lines: ["d: Lilith · Perception | d20=15"] })).toThrow(/dice/);
    expect(editBlock(BODY, "b7", { kind: "delete" }, { dice: true }).body).not.toContain("Persuasion");
  });

  it("keeps the log block closed", () => {
    expect(() => editBlock(BODY, "b4", { kind: "text", lines: ["```"] })).toThrow(/close the log block/);
  });

  it("knows a line with dice", () => {
    expect(holdsDice("d: Talon · Stealth | d20+5=12")).toBe(true);
    expect(holdsDice("  Alterations: d10=7 vs CF -> Expected Scene")).toBe(true);
    expect(holdsDice("=> He rolled the d20 across the table.")).toBe(false);
  });
});

describe("moveBlock", () => {
  it("moves a block after or before another, dice and all, and says where it went", () => {
    const after = moveBlock(BODY, "b5", "b6", "after");
    expect(after.body.split("\n").slice(5, 7)).toEqual([
      "N(Harold): Mind the third step. It's worn hollow.",
      "[Time: +5m]",
    ]);
    expect(after.inserted).toEqual({ at: 6, count: 1 });
    const before = moveBlock(BODY, "b7", "b4", "before");
    expect(before.body.split("\n")[4]).toBe("@(Jacqui) Persuades the [[Sergeant|sergeant]]");
    expect(before.body.split("\n").sort()).toEqual(BODY.split("\n").sort());
  });

  it("moves one line, and refuses a block into itself", () => {
    const r = moveBlock(BODY, "b7.3", "b4", "after");
    expect(r.body.split("\n")[5]).toBe("=> He heard her out. [Time: +5m] [Jacqui/Guidance-1]");
    expect(() => moveBlock(BODY, "b7", "b7.2", "after")).toThrow(/itself/);
  });
});

describe("actionRollSpot", () => {
  it("finds the last action, or the last of an actor, and the place before its outcome", () => {
    expect(actionRollSpot(BODY)).toEqual({
      id: "b7.3",
      where: "before",
      action: "@(Jacqui) Persuades the [[Sergeant|sergeant]]",
    });
    expect(actionRollSpot(BODY, "Jacqui").id).toBe("b7.3");
    const open = "@(Talon) Aim, Longbow → Zombie\nd: Talon · Longbow | d20+8=20 vs AC 8 -> Success";
    expect(actionRollSpot(open, "talon")).toMatchObject({ id: "b0.2", where: "after" });
    expect(actionRollSpot("@[[Talon Pallton|Talon]] Shoots\n=> It flew.", "Talon")).toMatchObject({
      id: "b0.2",
      where: "before",
    });
    expect(() => actionRollSpot(BODY, "Lilith")).toThrow(/No action of Lilith/);
  });
});
