import { describe, expect, it } from "vitest";
import {
  buildReview,
  ranges,
  renderReview,
  reviewBlocks,
  reviewCounts,
  tableReviews,
  type ReviewInput,
} from "./review";
import type { Block, OutFile } from "./types";

const note = (path: string, ...tables: string[]): OutFile => ({ path, text: `# ${path}\n\n${tables.join("\n\n")}\n` });
const table = (id: string, rows: string[], caption?: string) =>
  ["```rpg table." + id, rows[0], "|---|---|", ...rows.slice(1), ...(caption ? [`[${caption}]`] : []), "```"].join(
    "\n"
  );

const input = (files: OutFile[], more: Partial<ReviewInput> = {}): ReviewInput => ({
  files,
  root: "Book",
  tablePages: new Map([
    ["monsters", 12],
    ["piece", 13],
  ]),
  textItems: [],
  contentsMissing: [],
  ocrPages: [],
  kept: [],
  chapters: { count: 3, from: "bookmarks", pages: 100 },
  ...more,
});

describe("review", () => {
  it("writes runs of numbers short", () => {
    expect(ranges([1, 2, 3, 5, 8, 9])).toBe("1–3, 5, 8–9");
  });

  it("writes into a table what keeps it from being rolled, and a piece of one", () => {
    const gaps = tableReviews(
      [
        ["d6", "Monster"],
        ["1", "Orc"],
        ["2", "Ogre"],
        ["3", "Troll"],
        ["5", "Hag"],
        ["6", "Lich"],
      ],
      12,
      "Table 2-1: Monsters"
    );
    // Rolling stays on (the table re-rolls the gap); the problem and page come first, what to do after.
    expect(gaps).toEqual([expect.objectContaining({ severity: "fix", kind: "table-numbers", off: [] })]);
    expect(gaps[0].message).toMatch(
      /^No row for 4 of the d6 \(p\. 12\): a roll on those is rolled again\. What to do: /
    );
    const piece = tableReviews(
      [
        ["4", "Goblin"],
        ["5", "Kobold"],
      ],
      13
    );
    expect(piece).toEqual([expect.objectContaining({ severity: "fix", kind: "table-fragment" })]);
    expect(
      tableReviews(
        [
          ["d4", "M"],
          ["1", "a"],
          ["2", "b"],
          ["3", "c"],
          ["4", "d"],
        ],
        1
      )
    ).toEqual([]);
  });

  it("gathers the review from the lines in the blocks, with their note, table and page", () => {
    const files = [
      note(
        "01. Monsters.md",
        table(
          "monsters",
          ["# @review fix/table-numbers roll: No row for 4 of the d6.", "|d6*|Monster|", "|1|Orc|"],
          "Table 2-1: Monsters"
        ),
        "```rpg stat.monster\n# @review fix/entity-incomplete: The ability scores could not be read.\nname: Orc\n```"
      ),
    ];
    const items = buildReview(input(files));
    expect(items.map((i) => [i.kind, i.severity, i.note, i.table ?? i.block, i.page])).toEqual([
      ["table-numbers", "fix", "Book/01. Monsters", "monsters", 12],
      ["entity-incomplete", "fix", "Book/01. Monsters", "stat.monster", undefined],
    ]);
  });

  it("lists contents not found, OCR pages and a book with no chapters, worst first", () => {
    const files = [
      note(
        "01. Monsters.md",
        table(
          "monsters",
          ["# @review check/row-widened: Row 2 was widened to 2-3.", "|d4*|Monster|", "|1|Orc|"],
          "Table 2-1: Monsters"
        )
      ),
    ];
    const items = buildReview(
      input(files, {
        contentsMissing: [{ title: "Lost Section", page: 40 }],
        ocrPages: [3, 4, 5, 9],
        chapters: { count: 1, from: "one", pages: 300 },
      })
    );
    expect(items[0]).toMatchObject({ kind: "chapters", severity: "fix" });
    expect(items.find((i) => i.kind === "row-widened")).toMatchObject({
      note: "Book/01. Monsters",
      table: "monsters",
      page: 12,
    });
    expect(items.find((i) => i.kind === "ocr-page")?.message).toContain("3–5, 9");
    expect(reviewCounts(items)).toMatchObject({ fix: 1, check: 3 });
    const md = renderReview(items, "Book", "From **Book**.");
    expect(md).toContain("- [ ] [[Book/01. Monsters|01. Monsters]] · p. 12:");
    expect(md).toContain("## Contents entries not found (1)");
  });

  it("finds text that counts up like a table, and a heading that opens with a number", () => {
    const para = (text: string): Block => ({ type: "para", spans: [{ text, bold: false, italic: false }], page: 7 });
    const blocks: Block[] = [
      para("1 Orc"),
      para("2 Ogre"),
      para("3 Troll"),
      { type: "heading", level: 3, text: "4 Goblin chief", page: 7, style: "h" },
    ];
    expect(reviewBlocks(blocks, "Monsters").map((i) => i.kind)).toEqual(["text-like-table", "row-as-heading"]);
  });

  it("finds no missing numbers in a table looked up by a check's result, 26+ last", () => {
    const rows = [
      ["Check Result", "Resolution"],
      ["1–5", "a"],
      ["6–10", "b"],
      ["11–25", "c"],
      ["26+", "d"],
    ];
    expect(tableReviews(rows, 3).filter((r) => r.kind === "table-numbers")).toEqual([]);
    // An open-ended row before the last is no lookup: the gap after it is still found.
    const odd = [
      ["d10", "Result"],
      ["1–5", "a"],
      ["6+", "b"],
      ["8–10", "c"],
    ];
    expect(tableReviews(odd, 3).some((r) => r.kind === "table-numbers")).toBe(true);
  });

  it("finds no missing row 1 in a table rolled on 2d6 (2 to 12), but does in one headed d12", () => {
    const pool = [
      ["2d6", "Scale"],
      ["2", "a"],
      ["3–5", "b"],
      ["6–8", "c"],
      ["9–11", "d"],
      ["12", "e"],
    ];
    expect(tableReviews(pool, 3).filter((r) => r.kind === "table-numbers")).toEqual([]);
    const lost = [
      ["d12", "Scale"],
      ["2", "a"],
      ["3–5", "b"],
      ["6–8", "c"],
      ["9–11", "d"],
      ["12", "e"],
    ];
    expect(tableReviews(lost, 3).some((r) => r.kind === "table-numbers")).toBe(true);
  });

  it("skips roll-number warnings on domain headers and signed scores, fixes Column 7 wording, and collapses multi-column sparse warnings", () => {
    expect(
      tableReviews(
        [
          ["Total CR", "Monsters"],
          ["1", "Orc"],
          ["3", "Ogre"],
          ["5", "Troll"],
        ],
        4
      )
    ).toEqual([]);
    expect(
      tableReviews(
        [
          ["Score", "Standing"],
          ["5", "Revered"],
          ["0", "Neutral"],
          ["–5", "Hunted"],
        ],
        5
      )
    ).toEqual([]);

    // Single sparse 7th column: "Column 7", never "Column 7 column".
    const col7 = [
      ["Name", "A", "B", "C", "D", "E", "Extra"],
      ["r1", "1", "1", "1", "1", "1", "stray"],
      ...Array.from({ length: 12 }, (_, i) => [`r${i + 2}`, "1", "1", "1", "1", "1", ""]),
    ];
    const single = tableReviews(col7, 9).filter((r) => r.kind === "table-column");
    expect(single).toHaveLength(1);
    expect(single[0].message).toContain("Column 7 (“Extra”)");
    expect(single[0].message).not.toContain("Column 7 column");

    // Multiple sparse columns collapse into one summary review line per table.
    const grid = [
      ["Name", "A", "S1", "S2", "S3"],
      ["r1", "1", "x", "", ""],
      ["r2", "1", "", "y", ""],
      ["r3", "1", "", "", "z"],
      ...Array.from({ length: 12 }, (_, i) => [`r${i + 4}`, "1", "", "", ""]),
    ];
    const multi = tableReviews(grid, 10).filter((r) => r.kind === "table-column");
    expect(multi).toHaveLength(1);
    expect(multi[0].message).toContain("Columns 3–5 are nearly empty");
  });
});
