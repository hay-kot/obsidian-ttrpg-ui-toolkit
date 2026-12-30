import { describe, expect, it } from "vitest";
import { dieFor, repairTables, rowsFromText } from "./repair";
import type { Block } from "./types";

type TableBlock = Extract<Block, { type: "table" }>;

const table = (rows: string[][], caption?: string, page = 1): TableBlock => ({ type: "table", rows, caption, page });
const para = (text: string, page = 1): Block => ({ type: "para", spans: [{ text, bold: false, italic: false }], page });
const numbers = (b: Block) => (b as TableBlock).rows.slice(1).map((r) => r[0]);

describe("repair", () => {
  it("reads rows set as a paragraph, the number opening them or set against their middle", () => {
    expect(rowsFromText("**4** A cult of the deity has developed.", 4)).toEqual([
      ["4", "A cult of the deity has developed."],
    ]);
    expect(rowsFromText("It was driven here 5 just a moment ago.", 5)).toEqual([
      ["5", "It was driven here just a moment ago."],
    ]);
    expect(rowsFromText("**30** Sudden change **31** Abandoned mine", 30)).toEqual([
      ["30", "Sudden change"],
      ["31", "Abandoned mine"],
    ]);
    // Another table named in the text is not a row's number; a number out of the count is not one either.
    expect(rowsFromText("Deity + Situation. Refer to Tables 7-32 and 7-33: Deity 10 Activity", 10)?.[0][0]).toBe("10");
    expect(rowsFromText("Roll 3 times on it.", 5)).toBeNull();
  });

  it("knows the die from the header, else from the numbers", () => {
    expect(
      dieFor(
        table([
          ["Die Roll", "Mission (d100)"],
          ["01-50", "a"],
          ["51-75", "b"],
        ])
      )
    ).toBe(100);
    expect(
      dieFor(
        table([
          ["#", "Thing"],
          ["1", "a"],
          ["2", "b"],
          ["5", "c"],
        ])
      )
    ).toBe(6);
  });

  it("puts a table's rest back from further on: a table without a caption, and rows read as text", () => {
    const blocks: Block[] = [
      table(
        [
          ["d6", "Activity"],
          ["1", "a"],
          ["2", "b"],
          ["3", "c"],
        ],
        "Table 7-5: Deity Activity",
        1
      ),
      para("Table 7-5: Deity Activity continued", 2),
      para("**4** d", 2),
      table(
        [
          ["d6", "Activity"],
          ["5", "e"],
          ["6", "f"],
        ],
        undefined,
        2
      ),
      table(
        [
          ["d4", "Other"],
          ["1", "x"],
          ["2", "y"],
          ["3", "z"],
        ],
        "Table 7-6: Other",
        2
      ),
    ];
    const report = repairTables(blocks);
    expect(numbers(blocks[0])).toEqual(["1", "2", "3", "4", "5", "6"]);
    expect(blocks.filter((b) => b.type === "table")).toHaveLength(2);
    expect(report.joined).toBe(2);
  });

  it("reads a table's first rows back from short lines above it, and names it by the caption over them", () => {
    const blocks: Block[] = [
      { type: "heading", level: 9, text: "Table 14-19: Iconic Humanoid Species", page: 3, style: "c", caption: true },
      { type: "heading", level: 4, text: "1 Goblin", page: 3, style: "h" },
      para("2 Kobold", 3),
      table(
        [
          ["d4", "Iconic Species"],
          ["3", "Orc"],
          ["4", "Gnoll"],
        ],
        "1 Goblin",
        3
      ),
    ];
    repairTables(blocks);
    const t = blocks.find((b) => b.type === "table") as TableBlock;
    expect(t.rows.slice(1)).toEqual([
      ["1", "Goblin"],
      ["2", "Kobold"],
      ["3", "Orc"],
      ["4", "Gnoll"],
    ]);
    expect(t.caption).toBe("Table 14-19: Iconic Humanoid Species");
    expect(blocks).toHaveLength(2);
  });

  it("folds a wrapped cell's lines back into their row, and widens a row over a number the book skips", () => {
    const t = table([
      ["d10", "Result"],
      ["1-4", "Small dungeon"],
      ["", "found."],
      ["5-8", "Camp"],
      ["10", "Storm"],
    ]);
    const report = repairTables([t]);
    expect(t.rows.slice(1)).toEqual([
      ["1-4", "Small dungeon found."],
      ["5-9", "Camp"],
      ["10", "Storm"],
    ]);
    expect(report).toMatchObject({ joined: 0, folded: 1, widened: 1 });
    expect(report.changes).toEqual([
      expect.objectContaining({ kind: "widened", from: "5-8", to: "5-9", text: expect.stringContaining("no row 9") }),
    ]);
  });
  it("folds a short table whose wrapped lines outnumber its rows, when the numbers run 1..N", () => {
    const t = table([
      ["d4", "Rumor"],
      ["1", "The miller's daughter"],
      ["", "has been seen walking"],
      ["", "the old road at night."],
      ["2", "A merchant sells"],
      ["", "maps that lead nowhere."],
      ["3", "The well water"],
      ["", "tastes of copper"],
      ["", "since the storm."],
      ["4", "Wolves were heard"],
      ["", "inside the walls."],
    ]);
    const report = repairTables([t]);
    expect(t.rows.slice(1)).toEqual([
      ["1", "The miller's daughter has been seen walking the old road at night."],
      ["2", "A merchant sells maps that lead nowhere."],
      ["3", "The well water tastes of copper since the storm."],
      ["4", "Wolves were heard inside the walls."],
    ]);
    expect(report.folded).toBe(6);
  });

  it("leaves a short table with more lines than rows as it is when a line opens it or a number is missing", () => {
    const opens = table([
      ["d4", "Rumor"],
      ["", "Before any row"],
      ["1", "a"],
      ["", "a, on"],
      ["", "a, still on"],
      ["2", "b"],
      ["", "b, on"],
      ["", "b, still on"],
    ]);
    const gap = table([
      ["d4", "Rumor"],
      ["1", "a"],
      ["", "a, on"],
      ["", "a, still on"],
      ["3", "c"],
      ["", "c, on"],
      ["", "c, still on"],
    ]);
    const before = [opens.rows.map((r) => [...r]), gap.rows.map((r) => [...r])];
    expect(repairTables([opens]).folded).toBe(0);
    expect(repairTables([gap]).folded).toBe(0);
    expect([opens.rows, gap.rows]).toEqual(before);
  });
  it("leaves a short table as it is when its cells are set against their middle, lines above the number", () => {
    // Tome of Adventure Design, Table 2-3: the 81-00 row's lines start above its number.
    const t = table([
      ["Die Roll", "Animal Characteristics", "Human Modification"],
      ["01-60", "Roll once on Table 2-2", "Give it a human-like head"],
      ["", "", "Roll again on Table 2-2, using this second roll to"],
      [
        "",
        "Roll twice on Table 2-2, mix up the attributes of those",
        "determine a bunch of weird modifications to the",
      ],
      ["61-00", "two animals, and make the result bipedal", "basic biped you created from the first roll."],
      ["", "", "Go for it."],
    ]);
    const before = t.rows.map((r) => [...r]);
    expect(repairTables([t]).folded).toBe(0);
    expect(t.rows).toEqual(before);
  });
  it("leaves a table with a second die column as it is: its lines are rows of a table within it", () => {
    // Trade Secrets, Random Goods Tables: a d6 of goods under each category.
    const t = table([
      ["d6", "Category", "d6", "Trade Good"],
      ["1-3", "Ingots", "1-2", "Copper"],
      ["", "", "3-4", "Iron"],
      ["", "", "5-6", "Tin"],
      ["4-6", "Spices", "1-3", "Cinnamon"],
      ["", "", "4-6", "Salt"],
    ]);
    const before = t.rows.map((r) => [...r]);
    expect(repairTables([t]).folded).toBe(0);
    expect(t.rows).toEqual(before);
  });
  it("folds a check-result table whose last row is open-ended (26+)", () => {
    // Trade Secrets, Brewing Resolution.
    const t = table([
      ["Check Result", "Resolution"],
      ["1–5", "Disaster. Anyone drinking the resulting brew must"],
      ["", "succeed on a DC 15 CON save or be poisoned for"],
      ["", "1 hour."],
      ["6–10", "The brew is bad and can’t be sold."],
      ["11–20", "The brew is good and can be sold at a base price"],
      ["", "equal to cost × 1.5."],
      ["21–25", "The brew is excellent and can be sold at a base"],
      ["", "price equal to cost × 2."],
      ["26+", "The brew is amazing and can be sold at a base"],
      ["", "price equal to cost × 3."],
    ]);
    expect(repairTables([t]).folded).toBe(5);
    expect(t.rows.slice(1)).toEqual([
      [
        "1–5",
        "Disaster. Anyone drinking the resulting brew must succeed on a DC 15 CON save or be poisoned for 1 hour.",
      ],
      ["6–10", "The brew is bad and can’t be sold."],
      ["11–20", "The brew is good and can be sold at a base price equal to cost × 1.5."],
      ["21–25", "The brew is excellent and can be sold at a base price equal to cost × 2."],
      ["26+", "The brew is amazing and can be sold at a base price equal to cost × 3."],
    ]);
  });

  it("leaves a table as it is when an open-ended row is not its last", () => {
    const t = table([
      ["Check", "Result"],
      ["1-5", "a"],
      ["", "a, on"],
      ["", "a, still on"],
      ["6+", "b"],
      ["", "b, on"],
      ["7", "c"],
      ["", "c, on"],
    ]);
    expect(repairTables([t]).folded).toBe(0);
  });

  it("folds the first row's lines when the table has no header, its first row numbered", () => {
    // Trade Secrets, Fetch Quests: printed without a header row.
    const t = table([
      ["1", "Transporting Goods. A trader needs goods delivered to a port city. The goods are of average value at"],
      ["", "their destination, but worth a small fortune at another port."],
      ["2", "Transporting Raw Materials."],
      ["3", "Transporting Tools."],
      ["4", "Transporting Livestock."],
    ]);
    expect(repairTables([t]).folded).toBe(1);
    expect(t.rows[0][1]).toBe(
      "Transporting Goods. A trader needs goods delivered to a port city. The goods are of average value at their destination, but worth a small fortune at another port."
    );
    expect(t.rows).toHaveLength(4);
  });
  it("leaves a table without a header as it is when its first row's line may belong to the next row", () => {
    // Solo Adventurer's Toolbox, Waterway Table: cells set against their middle, numbers from 51.
    const t = table([
      ["51-55", "Slightly larger river", "Soaked through."],
      ["", "A man-made waterway of", ""],
      ["56-60", "some sort, irrigation channel perhaps?", "Q/A rolls"],
      ["61-65", "Deep but narrow stream.", "Clue 50%"],
    ]);
    const before = t.rows.map((r) => [...r]);
    expect(repairTables([t]).folded).toBe(0);
    expect(t.rows).toEqual(before);
  });

  it("does not absorb non-adjacent prose paragraphs or widen gaps on non-roll CR lookup tables", () => {
    const blocks: Block[] = [
      table(
        [
          ["d8", "Omen"],
          ["1-6", "A raven circles thrice."],
        ],
        "Table 1-1: Omens",
        1
      ),
      para("Normal chapter prose explaining how omens work in the Northlands.", 1),
      para("7 Jarls gather every winter at the hall.", 2),
      para("You may roll up to 7 times during a campaign.", 2),
    ];
    const report = repairTables(blocks);
    expect(report.joined).toBe(0);
    expect((blocks[0] as TableBlock).rows).toHaveLength(2);
    expect(blocks).toHaveLength(4);

    const crTable = table([
      ["Total CR", "Encounter"],
      ["1", "2 Bandits"],
      ["2", "1 Berserker"],
      ["3", "1 Veteran"],
      ["6", "1 Mage"],
    ]);
    expect(repairTables([crTable]).widened).toBe(0);
    expect(crTable.rows.map((r) => r[0])).toEqual(["Total CR", "1", "2", "3", "6"]);
  });
});
