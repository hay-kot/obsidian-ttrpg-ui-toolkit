import { parseFormula } from "./formula";
import { describe, it, expect } from "vitest";
import { parseLonelog } from "lib/domains/lonelog/parser";
import { groupIntoProse } from "./prose-grouper";
import { resolveDialOps } from "lib/domains/lonelog/dial-ops";
import { resolveListOps } from "lib/domains/lonelog/list-ops";
import {
  assembleProse,
  buildSidebarItems,
  coalescePills,
  withActorRefs,
  withActorPages,
  withCombatantRolls,
  reconstructScene,
  applySceneEdits,
  applyTokenEdits,
  dieEditKey,
} from "./prose-model";
import type { ProseScene } from "./prose-model";

function prose(body: string): ProseScene[] {
  return assembleProse(groupIntoProse(parseLonelog(body)));
}

describe("assembleProse", () => {
  it("shows only the => conclusion of an action, hiding the @/d: machinery", () => {
    const scenes = prose(`@(Talon) Checking if the Kobold is lying
d: d20+5=11 vs DC 10 -> Success
=> I watched him. There was no lie in his voice.`);
    expect(scenes).toHaveLength(1);
    expect(scenes[0].head).toBeNull();
    expect(scenes[0].nodes).toHaveLength(1);
    const node = scenes[0].nodes[0];
    expect(node.kind).toBe("paragraph");
    if (node.kind === "paragraph") {
      expect(node.fragments).toHaveLength(1);
      expect(node.fragments[0].text).toBe("I watched him. There was no lie in his voice.");
      expect(node.fragments[0].sourceId).toBe(0); // the action's index
    }
  });

  it("joins two conclusions across ++ into one paragraph, each keeping its dot", () => {
    const scenes = prose(`@(Talon) Checking if the Kobold is lying
d: d20+5=11 vs DC 10 -> Success
=> I watched him. There was no lie in his voice.
++
@(Talon) Received Kowyn's Bag from Kobold.
=> And I began to think of what we might gain by keeping him close.`);
    expect(scenes).toHaveLength(1);
    const nodes = scenes[0].nodes;
    expect(nodes).toHaveLength(1);
    const node = nodes[0];
    if (node.kind === "paragraph") {
      expect(node.fragments.map((f) => f.text)).toEqual([
        "I watched him. There was no lie in his voice.",
        "And I began to think of what we might gain by keeping him close.",
      ]);
      // Distinct provenance ids — two dots, two source actions.
      expect(node.fragments[0].sourceId).toBe(0);
      expect(node.fragments[1].sourceId).toBe(4);
    }
  });

  it("opens a new scene from a => S## conclusion and carries a dot", () => {
    const scenes = prose(`? [CF:5] Does the scene occur?
gen: Testing the Expected Scene
  Alterations: d10=8 vs CF 5 -> Expected Scene
=> S01 After the Landslide

Our final lesson behind us, we were no longer students.`);
    expect(scenes).toHaveLength(1);
    const scene = scenes[0];
    expect(scene.head).not.toBeNull();
    expect(scene.head?.number).toBe("S01");
    expect(scene.head?.context).toBe("After the Landslide");
    expect(scene.head?.fromConsequence).toBe(true);
    expect(scene.head?.sourceId).toBe(0); // the oracle block that yielded the scene
    // Only the narration reaches prose — the oracle / gen / working line do not.
    expect(scene.nodes).toHaveLength(1);
    expect(scene.nodes[0]).toMatchObject({
      kind: "narration",
      text: "Our final lesson behind us, we were no longer students.",
    });
  });

  it("opens a scene from a standalone S## marker without a dot", () => {
    const scenes = prose(`S2 The Crossroads
The road forked beneath a grey sky.`);
    expect(scenes[0].head).toMatchObject({ number: "S2", context: "The Crossroads", fromConsequence: false });
    expect(scenes[0].head?.sourceId).toBeUndefined();
  });

  it("renders dialogue as nodes with speaker and type", () => {
    const scenes = prose(`PC(Lilith): Where in the hells did he come from?
N(Kobold): I snuck in. I had to!
PC(Jacqui): Running from who?`);
    const nodes = scenes[0].nodes;
    expect(nodes).toHaveLength(3);
    expect(nodes[0]).toMatchObject({ kind: "dialogue", speaker: "Lilith", speakerType: "pc" });
    expect(nodes[1]).toMatchObject({ kind: "dialogue", speaker: "Kobold", speakerType: "npc" });
    expect(nodes[2]).toMatchObject({ kind: "dialogue", speaker: "Jacqui", speakerType: "pc" });
  });

  it("drops tag-only consequences from prose", () => {
    const scenes = prose(`[PC:Elara|HP-5]
=> She winces but stays standing.`);
    const nodes = scenes[0].nodes;
    expect(nodes).toHaveLength(1);
    if (nodes[0].kind === "paragraph") {
      expect(nodes[0].fragments[0].text).toBe("She winces but stays standing.");
    }
  });

  it("dialogue breaks paragraph flow so a later ++ does not bleed across it", () => {
    const scenes = prose(`=> First.
PC(Kael): A word between.
=> Second.`);
    const kinds = scenes[0].nodes.map((n) => n.kind);
    expect(kinds).toEqual(["paragraph", "dialogue", "paragraph"]);
  });
});

describe("buildSidebarItems", () => {
  it("lists the mechanical entries and excludes prose (dialogue, narration, scenes)", () => {
    const items = buildSidebarItems(
      groupIntoProse(
        parseLonelog(`S1 Opening
@(Talon) Checks the lock
d: d20+5=11 -> Success
=> The lock clicks open.
? [CF:5] Is anyone watching?
N(Kobold): Hello there.
The wind picks up.`)
      )
    );
    const kinds = items.map((i) => i.kind);
    expect(kinds).toContain("action");
    expect(kinds).toContain("oracle");
    expect(kinds).not.toContain("dialogue");
    expect(kinds).not.toContain("narration");
    // Provenance ids match the segment anchors.
    const action = items.find((i) => i.kind === "action");
    expect(action?.id).toBe(1); // S1 is index 0, action is index 1
    // The actor shows once, in the `@` squircle before the action.
    expect(action?.rows[0].actorPill).toEqual({ label: "Talon" });
    const oracle = items.find((i) => i.kind === "oracle");
    expect(oracle?.rows.some((r) => r.pills.some((p) => p.name === "CF" && p.value === "5"))).toBe(true);
  });

  it("renders each source line of an entry as its own row with an icon", () => {
    const items = buildSidebarItems(
      groupIntoProse(
        parseLonelog(`? [CF:5] Does the scene occur?
gen: Testing the Expected Scene
  Alterations: d10=8 vs CF 5 -> Expected Scene
=> S01 After the Landslide`)
      )
    );
    expect(items).toHaveLength(1);
    const oracle = items[0];
    expect(oracle.kind).toBe("oracle");
    // ? question (with CF pill), gen, the working line, and the => result.
    expect(oracle.rows).toHaveLength(4);
    expect(oracle.rows[0].icon).toEqual({ glyph: "?" });
    expect(oracle.rows[0].pills).toEqual([{ name: "CF", value: "5", kind: "cf" }]);
    expect(oracle.rows[1].icon).toEqual({ lucide: "Sprout" });
    expect(oracle.rows[2].icon).toBeNull(); // the indented working line — no icon, rendered as a bullet
    expect(oracle.rows[2].detail).toBe(true);
    expect(oracle.rows[2].label).toBe("Alterations");
    expect(oracle.rows[2].content).toBe("d10=8 vs CF 5 -> Expected Scene");
    expect(oracle.rows[3].icon).toEqual({ lucide: "CornerDownRight" });
    // A scene-shaped consequence becomes an editable scene row.
    expect(oracle.rows[3].scene).toEqual({
      original: "S01 After the Landslide",
      number: "01",
      name: "After the Landslide",
      hadS: true,
    });
    expect(oracle.rows[3].content).toBe('Start Scene(01): "After the Landslide"');
  });

  it("treats a non-scene consequence as a plain row (no scene inputs)", () => {
    const items = buildSidebarItems(groupIntoProse(parseLonelog("=> The lock clicks open. [N:Door|opened]")));
    expect(items[0].rows[0].scene).toBeUndefined();
    expect(items[0].rows[0].content).toBe("The lock clicks open.");
  });

  it("reconstructs an edited scene's => text", () => {
    expect(reconstructScene("02", "With Kowyn", true)).toBe("S02 With Kowyn");
    expect(reconstructScene("1a", "Flashback", true)).toBe("S1a Flashback");
    expect(reconstructScene("T1-S1", "Meanwhile", false)).toBe("T1-S1 Meanwhile");
  });

  it("attaches indented continuation lines to the preceding entry", () => {
    const items = buildSidebarItems(
      groupIntoProse(
        parseLonelog(`gen: Testing the Expected Scene
  Alterations: d10=8 vs CF 5 -> Expected Scene`)
      )
    );
    const gen = items.find((i) => i.kind === "generator");
    expect(
      gen?.rows.some((r) => r.detail && r.label === "Alterations" && r.content === "d10=8 vs CF 5 -> Expected Scene")
    ).toBe(true);
  });
});

describe("consecutive concat tokens", () => {
  it("handles consecutive concat tokens without crashing", () => {
    const scenes = prose(`=> First.
++
++
=> Second.`);
    expect(scenes).toHaveLength(1);
    const node = scenes[0].nodes[0];
    if (node.kind === "paragraph") {
      expect(node.fragments).toHaveLength(2);
      expect(node.fragments[0].text).toBe("First.");
      expect(node.fragments[1].text).toBe("Second.");
    }
  });

  it("handles concat after dialogue without effect", () => {
    const scenes = prose(`=> First.
PC(Speaker): Some dialogue.
++
=> Second.`);
    const kinds = scenes[0].nodes.map((n) => n.kind);
    expect(kinds).toEqual(["paragraph", "dialogue", "paragraph"]);
  });
});

describe("applySceneEdits", () => {
  it("rewrites a scene line in a header-less rpg log block (note frontmatter intact)", () => {
    const content = [
      "---",
      "title: Journal",
      "---",
      "",
      "# Heading",
      "",
      "```rpg log",
      "=> S01 After the Landslide",
      "",
      "Our final lesson behind us.",
      "=> S02 With Kowyn",
      "```",
      "",
      "Footer prose.",
    ].join("\n");

    const out = applySceneEdits(content, [{ from: "S01 After the Landslide", to: "S01 After the Rockfall" }]);
    expect(out).toContain("=> S01 After the Rockfall");
    expect(out).not.toContain("=> S01 After the Landslide");
    expect(out).toContain("title: Journal");
    expect(out).toContain("=> S02 With Kowyn");
    expect(out).toContain("Our final lesson behind us.");
    expect(out).toContain("Footer prose.");
  });

  it("rewrites a scene line in a block that has a YAML header, preserving indentation", () => {
    const content = ["```rpg log", "state_key: x", "---", "  => S03 The Crossroads", "```"].join("\n");
    const out = applySceneEdits(content, [{ from: "S03 The Crossroads", to: "S03 The Fork" }]);
    expect(out).toContain("  => S03 The Fork");
    expect(out).toContain("state_key: x");
  });

  it("returns content unchanged when nothing matches", () => {
    const content = "```rpg log\n=> S01 Here\n```";
    expect(applySceneEdits(content, [{ from: "S99 Nope", to: "S99 X" }])).toBe(content);
    expect(applySceneEdits(content, [])).toBe(content);
  });
});

describe("applyTokenEdits", () => {
  it("swaps a die token on a matched line, preserving indentation and the rest", () => {
    const content = [
      "```rpg log",
      "? [CF:5] Does it open?",
      "  Alterations: d10=8 vs CF 5 -> Expected Scene",
      "```",
    ].join("\n");
    const out = applyTokenEdits(content, [
      { line: "Alterations: d10=8 vs CF 5 -> Expected Scene", from: "d10=8", to: "d10=9" },
    ]);
    expect(out).toContain("  Alterations: d10=9 vs CF 5 -> Expected Scene");
    expect(out).not.toContain("d10=8");
  });

  it("only replaces the first occurrence and leaves non-matching lines alone", () => {
    const content = ["```rpg log", "  Check: d20=15 -> Pass", "  Other: d20=15 -> Pass", "```"].join("\n");
    const out = applyTokenEdits(content, [{ line: "Check: d20=15 -> Pass", from: "d20=15", to: "d20=18" }]);
    expect(out).toContain("  Check: d20=18 -> Pass");
    expect(out).toContain("  Other: d20=15 -> Pass");
  });

  it("applies several token swaps on the same line (e.g. a die and its threshold)", () => {
    const content = ["```rpg log", "  Roll: d10=8 vs CF 5 -> Expected Scene", "```"].join("\n");
    const out = applyTokenEdits(content, [
      { line: "Roll: d10=8 vs CF 5 -> Expected Scene", from: "d10=8", to: "d10=9" },
      { line: "Roll: d10=8 vs CF 5 -> Expected Scene", from: "CF 5", to: "CF 6" },
    ]);
    expect(out).toContain("  Roll: d10=9 vs CF 6 -> Expected Scene");
  });

  it("returns content unchanged when nothing matches or the edit list is empty", () => {
    const content = "```rpg log\n  Check: d6=4\n```";
    expect(applyTokenEdits(content, [{ line: "Nope: d6=4", from: "d6=4", to: "d6=5" }])).toBe(content);
    expect(applyTokenEdits(content, [])).toBe(content);
  });
});

describe("dieEditKey", () => {
  it("is stable per source line + raw + slot and differs otherwise", () => {
    expect(dieEditKey("Alterations: d10=8", "d10=8", 0)).toBe(dieEditKey("Alterations: d10=8", "d10=8", 0));
    expect(dieEditKey("Alterations: d10=8", "d10=8", 0)).not.toBe(dieEditKey("Alterations: d10=8", "d10=8", 1));
    expect(dieEditKey("Alterations: d10=8", "d10=8", 0)).not.toBe(dieEditKey("Likely: d10=8", "d10=8", 0));
  });
});

describe("continuation rows — word-pair table refs are hidden", () => {
  const rowsFor = (body: string) =>
    buildSidebarItems(groupIntoProse(parseLonelog(body)))
      .flatMap((i) => i.rows)
      .filter((r) => r.detail);

  it("shows just the die + result, keeping the raw ref in `source`", () => {
    const body = [
      "? A Random Event fires — what is it?",
      "gen: Random Event",
      "  + Actions 1: @[[Actions Meaning]]#action-01 d100=13 -> Betray",
    ].join("\n");
    const [row] = rowsFor(body);
    expect(row.label).toBe("Actions 1");
    expect(row.content).toBe("d100=13 -> Betray"); // ref stripped from display
    expect(row.source).toContain("@[[Actions Meaning]]#action-01"); // ref kept for resolution
  });

  it.each([
    ["Brittonian (Welsh) 1", "Brittonian (Welsh) 1: @[[x]]#a d20= ->"],
    ["Dharc-Metallik 2", "Dharc-Metallik 2: @[[x]]#a d20= ->"],
    ["Masculine name, variant", "Masculine name, variant: @[[x]]#a d20= ->"],
  ])("keeps the label %s (parenthetical or hyphen)", (label, line) => {
    const [row] = rowsFor(["gen: Name Generator", `  + ${line}`].join("\n"));
    expect(row.label).toBe(label);
    expect(row.content).toBe("d20= ->");
  });

  it("marks a row written `& label:` as joined to the one above, keeping its own source", () => {
    const rows = rowsFor(
      ["gen: Name Generator", "  + Start: @[[x]]#a d100= ->", "  + & Ending: @[[y]]#b d20= ->"].join("\n")
    );
    expect(rows.map((r) => [r.label, r.joined ?? false, r.content])).toEqual([
      ["Start", false, "d100= ->"],
      ["Ending", true, "d20= ->"],
    ]);
    expect(rows[1].source).toContain("& Ending:");
  });

  it("keeps the label of a table named with accented letters", () => {
    const body = [
      "gen: Name Generator",
      "  + Nörslik 1: @[[18. Nörslik]]#nrslik-masculine-personal-names-1 d100= ->",
    ].join("\n");
    const [row] = rowsFor(body);
    expect(row.label).toBe("Nörslik 1");
    expect(row.content).toBe("d100= ->");
  });

  it.each([
    ["In stock?", "In stock?: @[[note]]#stock-check d8= ->", "d8= ->"],
    ["Adjective · Attribute · Noun", "Adjective · Attribute · Noun: @[[note]]#name-components d20= ->", "d20= ->"],
    ["Shopping: bargain", "Shopping: bargain: d20= ->", "d20= ->"],
    ["Who? (1st): pick", "Who? (1st): pick: @[[note]]#who d6=4 -> Bo", "d6=4 -> Bo"],
  ])("takes any text up to the last `: ` before the roll as the label (%s)", (label, line, content) => {
    const [row] = rowsFor(["gen: Shop Generator", `  + ${line}`].join("\n"));
    expect(row.label).toBe(label);
    expect(row.content).toBe(content);
    expect(row.source).toBe(`+ ${line}`);
  });

  it("reads the roll after the label, not one in the result (`Alterations: d10=8 -> x: d6`)", () => {
    const [row] = rowsFor(["gen: G", "  + Alterations: d10=8 -> Swap: roll d6 later"].join("\n"));
    expect(row.label).toBe("Alterations");
    expect(row.content).toBe("d10=8 -> Swap: roll d6 later");
  });

  it("joins a `& ` row whose label holds a colon", () => {
    const rows = rowsFor(["gen: G", "  + Start: @[[x]]#a d100= ->", "  + & Ending: last: @[[y]]#b d20= ->"].join("\n"));
    expect(rows[1]).toMatchObject({ label: "Ending: last", joined: true, content: "d20= ->" });
  });

  it("keeps prose with a colon as prose when it rolls nothing", () => {
    const [row] = rowsFor(["gen: G", "  + Note (see p. 3): the shop is shut"].join("\n"));
    expect(row.label).toBeUndefined();
    expect(row.content).toBe("Note (see p. 3): the shop is shut");
  });

  it("hides the ref of a table rolled on a pool (`2d6=`) and rolls it", () => {
    const [row] = rowsFor(["gen: Shop Generator", "  + Scale: @[[note]]#business-scale 2d6= ->"].join("\n"));
    expect(row.label).toBe("Scale");
    expect(row.content).toBe("2d6= ->");
    expect(row.source).toContain("@[[note]]#business-scale");
    expect(parseFormula(row.content)).not.toBeNull();
  });

  it("leaves a line that merely links (no die after the ref) untouched", () => {
    const body = ["gen: G", "  + Generate a Random Event: @[[Random Event]]#random-event (roll it)"].join("\n");
    expect(rowsFor(body)[0].content).toBe("@[[Random Event]]#random-event (roll it)");
  });
});

describe("verbatim-repeated lines are edited by occurrence", () => {
  const line = "? Rolling on the List [Characters@ r1=3 r2=1]";
  const content = ["```rpg log", line, line, "```"].join("\n");

  it("numbers each row against its source text", () => {
    const rows = buildSidebarItems(groupIntoProse(parseLonelog([line, line].join("\n"))))
      .flatMap((i) => i.rows)
      .filter((r) => r.source);
    expect(rows.map((r) => r.sourceNth)).toEqual([0, 1]);
  });

  it("edits ONLY the named occurrence, leaving its twin alone", () => {
    // Without `nth` a text match would rewrite both lines, so the two draws'
    // dice moved in lockstep.
    const out = applyTokenEdits(content, [
      { line, from: "[Characters@ r1=3 r2=1]", to: "[Characters@ r1=9 r2=1]", nth: 1 },
    ]);
    expect(out.split("\n")[1]).toContain("r1=3");
    expect(out.split("\n")[2]).toContain("r1=9");
  });

  it("defaults to the first occurrence when `nth` is omitted", () => {
    const out = applyTokenEdits(content, [{ line, from: "r1=3", to: "r1=9" }]);
    expect(out.split("\n")[1]).toContain("r1=9");
    expect(out.split("\n")[2]).toContain("r1=3");
  });
});

describe("list draw pills — each roll says what it selects", () => {
  const decls = (n: number) => ({
    Threads: { name: "Threads", default: "Any Thread", entries: Array.from({ length: n }, (_, i) => `T${i + 1}`) },
  });
  const dice = (body: string, n: number) => {
    const entries = parseLonelog(body);
    return buildSidebarItems(groupIntoProse(entries), undefined, resolveListOps(entries, decls(n)))
      .flatMap((i) => i.rows)
      .flatMap((r) => r.pills)
      .find((p) => p.dice)?.dice;
  };

  it("labels a lone roll as the ROW, not the section", () => {
    // A list inside one section needs no section roll — mislabelling it "sec"
    // would tell the reader to roll something the sheet never asks for.
    expect(dice("? Rolling [Threads@ r1=3]", 3)).toEqual([{ sides: 10, value: 3, label: "row" }]);
  });

  it("labels a two-roll draw section-then-row", () => {
    expect(dice("? Rolling [Threads@ r1=3 r2=1]", 8)).toEqual([
      { sides: 4, value: 3, label: "sec" },
      { sides: 10, value: 1, label: "row" },
    ]);
  });
});

describe("sidebar row vars — the CF in effect at each line", () => {
  const varsOf = (body: string, seed?: Record<string, number>) =>
    buildSidebarItems(groupIntoProse(parseLonelog(body)), undefined, undefined, seed)
      .flatMap((i) => i.rows)
      .filter((r) => r.detail)
      .map((r) => r.vars);

  it("reads the question's own [CF:n] for its generator lines", () => {
    const body = [
      "? [CF:5] Does the scene occur?",
      "gen: Testing the Expected Scene",
      "  Alterations: d10=8 vs CF -> Expected Scene",
    ].join("\n");
    expect(varsOf(body)).toEqual([{ CF: 5 }]);
  });

  it("falls back to the declared default before the log sets CF", () => {
    const body = ["@ Checking the road", "  Alterations: d10=8 vs CF"].join("\n");
    expect(varsOf(body, { CF: 5 })).toEqual([{ CF: 5 }]);
  });

  it("carries a [CF+1] op's result to the lines after it", () => {
    const body = ["[CF+1]", "@ Checking the road", "  Alterations: d10=8 vs CF"].join("\n");
    const entries = parseLonelog(body);
    const decl = { CF: { key: "CF", min: 1, max: 9, default: 5 } };
    const rows = buildSidebarItems(groupIntoProse(entries), resolveDialOps(entries, decl), undefined, { CF: 5 })
      .flatMap((i) => i.rows)
      .filter((r) => r.detail);
    expect(rows.map((r) => r.vars)).toEqual([{ CF: 6 }]);
  });
});

describe("withActorRefs — a roll's [[Name]] reads its actor's modifier", () => {
  const body = [
    "@(Talon) Checking if the Kobold is lying",
    "d: d20+[[Insight]]=11 vs DC 10 -> Success",
    "=> I watched him.",
  ].join("\n");

  it("tags the action's rows with its actor", () => {
    const rows = buildSidebarItems(groupIntoProse(parseLonelog(body))).flatMap((i) => i.rows);
    expect(rows.map((r) => r.actor)).toEqual(["Talon", "Talon", "Talon"]);
  });

  it("fills the roll row's refs from the resolver", () => {
    const calls: string[] = [];
    const items = withActorRefs(buildSidebarItems(groupIntoProse(parseLonelog(body))), (actor, name) => {
      calls.push(`${actor}:${name}`);
      return name === "Insight" ? 3 : undefined;
    });
    const roll = items.flatMap((i) => i.rows).find((r) => r.content.includes("[[Insight]]"));
    expect(roll?.refs).toEqual({ Insight: 3 });
    expect(calls).toEqual(["Talon:Insight"]);
  });

  it("lets a roll's own d(Name): actor win over the entry's", () => {
    const party = ["@(Talon) We search the room", "d(Kowyn): d20+[[Investigation]]=9"].join("\n");
    const roll = buildSidebarItems(groupIntoProse(parseLonelog(party)))
      .flatMap((i) => i.rows)
      .find((r) => r.content.includes("Investigation"));
    expect(roll?.actor).toBe("Kowyn");
  });
});

describe("Chaos Factor — move the dial with [CF±1], the rest follows", () => {
  const decl = { CF: { key: "CF", min: 1, max: 9, default: 5 } };
  const build = (lines: string[]) => {
    const entries = parseLonelog(lines.join("\n"));
    return buildSidebarItems(groupIntoProse(entries), resolveDialOps(entries, decl), undefined, { CF: 5 });
  };
  const cfPill = (item: { rows: { pills: { name: string; value?: string }[] }[] }) =>
    item.rows.flatMap((r) => r.pills).find((p) => p.name === "CF")?.value;

  const detailCF = (item: { rows: { detail?: boolean; vars?: Record<string, number> }[] }) =>
    item.rows.find((r) => r.detail)?.vars?.CF;

  it("counts an op on a line grouped under an action", () => {
    const items = build(["@(Talon) Walk", "=> Fine", "[CF-1]", "? Does S02 occur?", "  Alterations: d10=8 vs CF"]);
    expect(cfPill(items[0])).toBe("5 → 4");
    expect(detailCF(items[1])).toBe(4);
  });

  it("continues from a question's stated [CF:n]", () => {
    const items = build([
      "? [CF:3] Does S01 occur?",
      "=> S01 Start",
      "[CF+1]",
      "? Does S02 occur?",
      "  Alterations: d10=8 vs CF",
    ]);
    expect(detailCF(items[items.length - 1])).toBe(4);
  });

  it("shows no CF pill on a question that writes none", () => {
    const items = build(["[CF-1]", "? Does the scene occur?"]);
    expect(cfPill(items.find((i) => i.kind === "oracle")!)).toBeUndefined();
  });

  it("still runs a question without [CF:n] on the current value", () => {
    const items = build([
      "[CF-1]",
      "? Does the scene occur?",
      "gen: Testing the Expected Scene",
      "  Alterations: d10=8 vs CF -> Expected Scene",
    ]);
    const oracle = items.find((i) => i.kind === "oracle")!;
    expect(oracle.rows.find((r) => r.detail)?.vars).toEqual({ CF: 4 });
  });
});

describe("Chaos Factor — an op on the question moves the dial before it is asked", () => {
  it("runs the question and its `vs CF` on the moved value, with one CF pill", () => {
    const entries = parseLonelog(
      [
        "? [CF-1] Does the scene occur?",
        "gen: Testing the Expected Scene",
        "  Alterations: d10=8 vs CF -> Expected Scene",
      ].join("\n")
    );
    const decl = { CF: { key: "CF", name: "Chaos Factor", min: 1, max: 9, default: 5 } };
    const [oracle] = buildSidebarItems(groupIntoProse(entries), resolveDialOps(entries, decl), undefined, { CF: 5 });
    const pills = oracle.rows.flatMap((r) => r.pills).map((p) => `${p.name}:${p.value}`);
    expect(pills).toEqual(["Chaos Factor:5 → 4"]);
    expect(oracle.rows.find((r) => r.detail)?.vars).toEqual({ CF: 4 });
  });
});

describe("initiative in the Log", () => {
  const rows = (lines: string[]) =>
    buildSidebarItems(groupIntoProse(parseLonelog(lines.join("\n")))).map((i) => ({
      kind: i.kind,
      rows: i.rows.map((r) => (r.label ? `${r.label} ` : "") + r.content),
      pills: i.rows.flatMap((r) => r.pills.map((p) => p.name)),
    }));

  it("lists a bare [Init:] line as the order, and each R# as a round", () => {
    const items = rows(["[COMBAT]", "[Init: Lilith 9; Talon 17]", "R1"]);
    expect(items).toEqual([
      { kind: "initiative", rows: ["Initiative", "17 Talon", "9 Lilith"], pills: [] },
      { kind: "round", rows: ["Turn 1"], pills: [] },
    ]);
  });

  it("says who joins or leaves under the entry, then the new order", () => {
    const items = rows([
      "[Init: Talon 17]",
      "@(Talon) Shoot",
      "[Init:- Talon]",
      "=> Reinforcements! [Init:+ Archer 14]",
    ]);
    expect(items[1].rows).toEqual(["Shoot", "Initiative — Talon leaves", "Reinforcements!", "14 Archer"]);
  });

  it("marks an action taken out of turn", () => {
    const items = rows(["[COMBAT]", "[Init: Talon 17; Lilith 9]", "R1", "@(Lilith) Charge", "@(Talon) Shoot"]);
    expect(items.filter((i) => i.kind === "action").map((i) => i.pills)).toEqual([[], ["out of turn"]]);
  });
});

describe("withCombatantRolls — initiative rolls read from their totals", () => {
  const order = (line: string, resolve: (c: string, n: string) => number | undefined) =>
    withCombatantRolls(buildSidebarItems(groupIntoProse(parseLonelog(line))), resolve)[0].rows.slice(1);

  it("gives each roll its combatant's modifier, so the total reads its die", () => {
    const rows = order(
      "[Init: [[Talon Pallton]] d20+[[Initiative]]=14; [[Kobold, Elite]] d20+[[Initiative]]=20]",
      (c) => (c.includes("Talon") ? 4 : 3)
    );
    expect(rows.map((r) => [r.label, r.content, r.refs])).toEqual([
      ["Kobold, Elite", "d20+[[Initiative]]=20", { Initiative: 3 }],
      ["Talon Pallton", "d20+[[Initiative]]=14", { Initiative: 4 }],
    ]);
    // Talon's 14 with Initiative +4 rolled a 10.
    const f = parseFormula(rows[1].content, { refs: rows[1].refs });
    expect(f?.check.kind === "single" && f.check.term).toMatchObject({ value: 10, total: 14 });
  });

  it("counts plain numeric modifiers too", () => {
    const [row] = order("[Init: Goblin d20+2=12]", () => undefined);
    expect(row.content).toBe("d20+2=12");
    const f = parseFormula(row.content);
    expect(f?.check.kind === "single" && f.check.term).toMatchObject({ value: 10, total: 12 });
  });

  it("leaves the die unrolled when a modifier is unknown", () => {
    const [row] = order("[Init: Marcel d20+[[Initiative]]=9]", () => undefined);
    expect(row.content).toBe("d20+[[Initiative]]= → 9");
  });
});

describe("entry headers — tags that are bookkeeping, not headings", () => {
  const pills = (line: string) =>
    buildSidebarItems(groupIntoProse(parseLonelog(line)))
      .flatMap((i) => i.rows)
      .flatMap((r) => r.pills.map((p) => p.name));

  it("drops an [Inv:] pill from a line that already says what happened", () => {
    expect(pills("@(Talon) Take it\n=> I keep the bag. [Inv:[[Kowyn's Bag]]+1]")).toEqual([]);
  });

  it("keeps the pill on a bare [Inv:] line", () => {
    expect(pills("[Inv:Torch-1]")).toEqual(["Torch"]);
  });

  it("lists foes as rows under the entry's first line, never as pills", () => {
    const [item] = buildSidebarItems(groupIntoProse(parseLonelog("? Combat begins. [F:[[Kobold, Elite]]|HP 26]")));
    expect(item.rows.map((r) => [r.content, r.foe])).toEqual([
      ["Combat begins.", undefined],
      ["[[Kobold, Elite]]", { current: 26, max: 26, state: undefined }],
    ]);
  });
});

describe("what an action leaves on its target", () => {
  const items = (lines: string[]) => buildSidebarItems(groupIntoProse(parseLonelog(lines.join("\n"))));

  it("puts it on the attack row, not on a row of the target's own", () => {
    const [, item] = items([
      "? Fight. [F:[[Kobold, Tinkerer]]|HP 25]",
      '@(Kowyn) @[[Kowyn]].action("Icicle Javelin º") → Kobold, Tinkerer',
      "d: Attack | d20+6=17 vs AC 13",
      "d: Cold damage | 3d8=15",
      "=> [F:Kobold, Tinkerer|+pinned([[Icicle Javelin º]])]",
    ]);
    expect(item.rows.some((r) => r.foe)).toBe(false);
    const attack = item.rows.find((r) => r.content.startsWith("Attack"));
    expect(attack?.inflicts).toEqual([{ add: true, condition: "pinned", from: "Icicle Javelin º" }]);
  });

  it("still lists the other foes the entry mentions", () => {
    const [, item] = items([
      "? Fight. [F:[[Kobold, Tinkerer]]|HP 25] [F:[[Kobold, Elite]]|HP 26]",
      "@(Kowyn) Javelin → Kobold, Tinkerer",
      "=> [F:Kobold, Tinkerer|+pinned] [F:Kobold, Elite|+frightened]",
    ]);
    expect(item.rows.filter((r) => r.foe).map((r) => r.content)).toEqual(["[[Kobold, Elite]]"]);
    expect(item.rows[0].inflicts).toEqual([{ add: true, condition: "pinned" }]);
  });
});

describe("a condition a failed save brings on", () => {
  it("is drawn on the save, not the attack", () => {
    const [, item] = buildSidebarItems(
      groupIntoProse(
        parseLonelog(
          [
            "? Fight. [F:[[Kobold, Elite]]|HP 26]",
            '@(Kowyn) @[[Kowyn]].action("Magnetobolt º") → Kobold, Elite',
            "d: Attack | d20+6=21 vs AC 14",
            "d: STR save | d20=2 vs DC 14",
            "d: Force damage | 1d6=4",
            "=> [F:Kobold, Elite|+prone([[Magnetobolt º]])]",
          ].join("\n")
        )
      )
    );
    const save = item.rows.find((r) => r.content.startsWith("STR save"));
    const attack = item.rows.find((r) => r.content.startsWith("Attack"));
    expect([save?.inflicts?.[0]?.condition, attack?.inflicts]).toEqual(["prone", undefined]);
  });
});

describe("a foe the entry only lifts a condition from", () => {
  it("gets no row — Mystic Mark leaving Fat Kobold, A for its new target", () => {
    const [, item] = buildSidebarItems(
      groupIntoProse(
        parseLonelog(
          [
            "? Fight. [F:Fat [[Kobold, A]]|HP 9] [F:[[Kobold, Tinkerer]]|HP 25]",
            '@(Talon) @[[Talon Pallton|Talon]].action("Longbow") → Kobold, Tinkerer with @[[Talon Pallton|Talon]].action("Mystic Mark")',
            "d: Attack | d20+6=14 vs AC 13",
            "=> [F:Fat Kobold, A|-marked] [F:Kobold, Tinkerer|+marked] [Talon/Mystic Mark-1]",
          ].join("\n")
        )
      )
    );
    expect(item.rows.filter((r) => r.foe).map((r) => r.content)).toEqual([]);
  });
});

describe("an action's actor, once", () => {
  it("leaves a call's actor to the call, and links a pill to the actor's page", () => {
    const [called] = buildSidebarItems(
      groupIntoProse(parseLonelog('@(Talon) @[[Talon Pallton|Talon]].action("Dash")'))
    );
    expect(called.rows[0].actorPill).toBeUndefined();
    const [plain] = withActorPages(buildSidebarItems(groupIntoProse(parseLonelog("@(Talon) Checks the lock"))), (a) =>
      a === "Talon" ? "Talon Pallton" : undefined
    );
    expect(plain.rows[0].actorPill).toEqual({ label: "Talon", page: "Talon Pallton" });
  });
});

describe("stowed items with implicit actor ownership", () => {
  it("renders an action's tag-only [Inv:] line once as a stowed Package row for the actor", () => {
    const body = "@(Talon) Received [[Kowyn's Bag]] from Kobold.\n=> And I began to think.\n=> [Inv:[[Kowyn's Bag]]+1]";
    const [item] = buildSidebarItems(groupIntoProse(parseLonelog(body)));
    expect(item.rows.map((r) => r.content)).toEqual([
      "Received [[Kowyn's Bag]] from Kobold.",
      "And I began to think.",
      "+1 [[Kowyn's Bag]]",
    ]);
    expect(item.rows[2]).toMatchObject({ detail: true, label: "Talon", icon: { lucide: "Package" } });
    expect(item.rows.flatMap((r) => r.pills)).toEqual([]);
    expect(item.rows[0].actorPill).toEqual({ label: "Talon" });
  });
});

describe("rule callouts vs narrative notes", () => {
  it("renders (rule: ...) as kind rule with BookOpen and (note: ...) as kind meta with Note label", () => {
    const body = [
      "(rule: Half cover: +2 to AC against ranged attacks.)",
      "(note: Lilith keeps her reaction for Disarming Parry.)",
    ].join("\n");
    const [ruleItem, noteItem] = buildSidebarItems(groupIntoProse(parseLonelog(body)));
    expect(ruleItem.kind).toBe("rule");
    expect(ruleItem.rows[0]).toMatchObject({
      icon: { lucide: "BookOpen" },
      label: "Rule",
      content: "Half cover: +2 to AC against ranged attacks.",
    });
    expect(noteItem.kind).toBe("meta");
    expect(noteItem.rows[0]).toMatchObject({
      icon: { glyph: "※" },
      label: "Note",
      content: "Lilith keeps her reaction for Disarming Parry.",
    });
  });
});

describe("merged same-line list ops across multiple consequence lines", () => {
  it("matches resolved list ops by name and drops empty trailing consequence rows", () => {
    const body = [
      "@(Party) Loots the fallen",
      "=> From the bodies we salvaged supplies.",
      "=> [Threads+ Shelter Kowyn; Learn about the devices]",
      "=> [Characters+ Kowyn's kobold cult]",
    ].join("\n");
    const entries = parseLonelog(body);
    const decls = {
      Threads: { name: "Threads", default: "New Thread", entries: [] },
      Characters: { name: "Characters", default: "New Character", entries: [] },
    };
    const [item] = buildSidebarItems(groupIntoProse(entries), undefined, resolveListOps(entries, decls));
    const listPills = item.rows.flatMap((r) => r.pills);
    expect(listPills.map((p) => [p.name, p.value])).toEqual([
      ["Threads", "+Shelter Kowyn, Learn about the devices (2)"],
      ["Characters", "+Kowyn's kobold cult (1)"],
    ]);
    // Every remaining row either carries content or pills — never an orphaned empty row.
    expect(item.rows.every((r) => r.content || r.pills.length > 0 || r.detail)).toBe(true);
  });
});

describe("mergeSidebarItems", () => {
  it("merges adjacent Group setup and Pos placement lines into one block", () => {
    const body = ["[Group: Party = Talon, Lilith, Jacqui]", "[Pos: Party (33,-51)]"].join("\n");
    const items = buildSidebarItems(groupIntoProse(parseLonelog(body)));
    expect(items).toHaveLength(1);
    expect(items[0].rows.flatMap((r) => r.pills)).toEqual([
      { name: "Party", value: "Talon, Lilith, Jacqui", kind: "group" },
    ]);
    expect(items[0].rows.find((r) => r.content)?.content).toBe("Placed Party at (33,-51)");
    // Absorbed pills-only row clears its icon so no stray arrow sits above the map icon.
    expect(items[0].rows[0].icon).toBeNull();
  });

  it("merges leading carryover list bookkeeping into the opening Start Scene block", () => {
    const body = [
      "=> [Threads+ Hunt the beast; Shelter Kowyn]",
      "=> [Characters+ Kowyn's kobold cult; Marcel]",
      '? [CF-1] Does the "The kobolds reach the party." scene occurs?',
      "gen: Testing the Expected Scene",
      "  Alterations: d10=8 vs CF -> Expected Scene",
      "=> S02 With Kowyn",
    ].join("\n");
    const entries = parseLonelog(body);
    const dialDecl = { CF: { key: "CF", name: "Chaos Factor", default: 5, min: 1, max: 9 } };
    const listDecls = {
      Threads: { name: "Threads", default: "New Thread", entries: [] },
      Characters: { name: "Characters", default: "New Character", entries: [] },
    };
    const items = buildSidebarItems(
      groupIntoProse(entries),
      resolveDialOps(entries, dialDecl),
      resolveListOps(entries, listDecls),
      { CF: 5 }
    );
    expect(items).toHaveLength(1);
    expect(items[0].kind).toBe("oracle");
    expect(items[0].rows.flatMap((r) => r.pills).map((p) => [p.name, p.value])).toEqual([
      ["Threads", "+Hunt the beast, Shelter Kowyn (2)"],
      ["Characters", "+Kowyn's kobold cult, Marcel (2)"],
      ["Chaos Factor", "5 → 4"],
    ]);
    const [threadsPill] = items[0].rows.flatMap((r) => r.pills);
    expect(threadsPill).toMatchObject({
      items: ["Hunt the beast", "Shelter Kowyn"],
      listOp: "+",
      listCount: 2,
    });
    expect(items[0].rows.some((r) => r.scene?.number === "02")).toBe(true);
  });

  it("joins a scene-test oracle split from Start Scene by a note into one scene-opener card", () => {
    const body = [
      "=> [Characters+ Egil Hawthorne; Pip]",
      '? [CF+1] Does the "A night at Egil\'s hut" scene happen as expected?',
      "(note: Not rolled: the party followed Egil to his hut.)",
      "=> S05 Egil's Hut",
    ].join("\n");
    const entries = parseLonelog(body);
    const dialDecl = { CF: { key: "CF", name: "Chaos Factor", default: 5, min: 1, max: 9 } };
    const listDecls = {
      Characters: { name: "Characters", default: "New Character", entries: [] },
    };
    const items = buildSidebarItems(
      groupIntoProse(entries),
      resolveDialOps(entries, dialDecl),
      resolveListOps(entries, listDecls),
      { CF: 5 }
    );
    expect(items).toHaveLength(1);
    expect(items[0].kind).toBe("oracle");
    expect(items[0].rows.flatMap((r) => r.pills).map((p) => p.name)).toEqual(["Characters", "Chaos Factor"]);
    expect(items[0].rows.some((r) => r.scene?.number === "05")).toBe(true);
  });

  it("coalesces consecutive mid-scene bookkeeping lines into one block", () => {
    const body = ["=> [Characters+ Doon]", "=> [Characters+ Gilta]"].join("\n");
    const entries = parseLonelog(body);
    const listDecls = {
      Characters: { name: "Characters", default: "New Character", entries: [] },
    };
    const items = buildSidebarItems(groupIntoProse(entries), undefined, resolveListOps(entries, listDecls));
    expect(items).toHaveLength(1);
    expect(items[0].rows.flatMap((r) => r.pills).map((p) => p.value)).toEqual(["+Doon (1)", "+Gilta (2)"]);
  });

  it("absorbs legacy Group Travel Check and Preparations rule lines into pill qualifiers with no RULE rows", () => {
    const body = [
      "@(Party) Travels to Wisdom's Path — 70 miles, hills, normal pace",
      "d(Jacqui): Leader | d20+[[Performance]]=11 vs DC 18 -> Failure",
      "d(Talon): Outrider | d20+[[Survival]]=19 vs DC 18 -> Success",
      "d(Lilith): Quartermaster | d20+[[Athletics]]=24 vs DC 18 -> Success",
      "d(Kowyn): Sentry | d20+[[Perception]]=11 vs DC 18 -> Failure",
      "=> We set out along the ridge. [Time: +23h] [JD=13] [JE=2]",
      "(rule: Preparations · Chart Course −5 · Journey Difficulty 18 → 13)",
      "(rule: Group Travel Check · Short journey · 2 of 4 succeeded, half or more of the party failed: 1 +1 = 2 encounters)",
    ].join("\n");
    const entries = parseLonelog(body);
    const decls = {
      JD: { key: "JD", name: "Journey Difficulty", default: 0, min: 0, max: 40 },
      JE: { key: "JE", name: "Encounters left", default: 0, min: 0, max: 6 },
    };
    const items = buildSidebarItems(groupIntoProse(entries), resolveDialOps(entries, decls));
    expect(items).toHaveLength(1);
    expect(items[0].kind).toBe("action");
    expect(items[0].rows.some((r) => r.rule)).toBe(false);
    const pills = items[0].rows.flatMap((r) => r.pills);
    expect(pills.find((p) => p.dialKey === "JD")).toMatchObject({ value: "18 → 13", detail: "Chart Course −5" });
    expect(pills.find((p) => p.dialKey === "JE")).toMatchObject({ value: "2", detail: "2/4 passed · base 1 + 1" });
  });

  it("derives Group Travel Check pill breakdown natively even when no (rule:) line is written", () => {
    const body = [
      "@(Party) Travels to Wisdom's Path — 70 miles, hills, normal pace",
      "d(Jacqui): Leader | d20+[[Performance]]=11 vs DC 18 -> Failure",
      "d(Talon): Outrider | d20+[[Survival]]=19 vs DC 18 -> Success",
      "d(Lilith): Quartermaster | d20+[[Athletics]]=24 vs DC 18 -> Success",
      "d(Kowyn): Sentry | d20+[[Perception]]=11 vs DC 18 -> Failure",
      "=> We set out along the ridge. [Time: +23h] [JD=18] [JE=2]",
    ].join("\n");
    const entries = parseLonelog(body);
    const decls = {
      JD: { key: "JD", name: "Journey Difficulty", default: 0, min: 0, max: 40 },
      JE: { key: "JE", name: "Encounters left", default: 0, min: 0, max: 6 },
    };
    const items = buildSidebarItems(groupIntoProse(entries), resolveDialOps(entries, decls));
    expect(items).toHaveLength(1);
    const je = items[0].rows.flatMap((r) => r.pills).find((p) => p.dialKey === "JE");
    expect(je).toMatchObject({ value: "2", detail: "2/4 passed · base 1 + 1" });
  });

  it("does not misclassify Preparations with an 'until journey's end' effect as Journey's End", () => {
    const body = [
      "@(Party) Preparations before the road",
      "d(Talon): Prepare · Study the Maps | d20+[[Survival]]=20 vs DC 18 -> Success",
      "d(Lilith): Prepare · Make Camp | d20+[[Athletics]]=21 vs DC 18 -> Success",
      "(effect: Party · Make Camp · short rests on the road do not raise Encounters · until journey's end)",
      "=> We studied the passes and packed tight. [JD=16]",
    ].join("\n");
    const entries = parseLonelog(body);
    const decls = { JD: { key: "JD", name: "Journey Difficulty", default: 18, min: 10, max: 40 } };
    const items = buildSidebarItems(groupIntoProse(entries), resolveDialOps(entries, decls));
    expect(items).toHaveLength(1);
    expect(items[0].rows.some((r) => r.verdict)).toBe(false);
    expect(items[0].rows.some((r) => r.effect?.name === "Make Camp")).toBe(true);
  });

  it("folds mid-beat manual (rule:) and (note:) into the action card and preserves trailing => consequences", () => {
    const body = [
      "@(Talon) Fires through the arrow slit",
      "d: Attack | d20+6=17 vs AC 15 -> Success",
      "(rule: Half cover: +2 AC from the stone embrasure.)",
      "=> The arrow threads the slit cleanly.",
      "",
      "@ Roll initiative",
      "d: d20+4=15",
      "(note: Remember to add DEX modifier)",
      "",
      'N(Stranger): "Meet me at the old mill."',
      "(note: Actually Lord Vane in disguise.)",
    ].join("\n");
    const items = buildSidebarItems(groupIntoProse(parseLonelog(body)));
    expect(items).toHaveLength(3);
    // 1. Mid-beat rule folded into Talon's beat + trailing => reunited
    expect(items[0].kind).toBe("action");
    expect(items[0].rows.some((r) => r.rule && r.content.includes("Half cover"))).toBe(true);
    expect(items[0].rows.some((r) => r.content === "The arrow threads the slit cleanly.")).toBe(true);
    // 2. Unresolved roll beat absorbs trailing note
    expect(items[1].kind).toBe("action");
    expect(items[1].rows.some((r) => r.metaKind === "note" && r.content === "Remember to add DEX modifier")).toBe(true);
    // 3. Post-dialogue note stays standalone
    expect(items[2].kind).toBe("meta");
    expect(items[2].rows[0]).toMatchObject({ metaKind: "note", content: "Actually Lord Vane in disguise." });
  });

  it("renders an Encounter lead check's outcome as a semantic verdict row (with or without a legacy rule line)", () => {
    const legacy = [
      "@(Party) Encounter · Deadly Fight: the Sentry's check",
      "d(Kowyn): Sentry check | d20+[[Perception]]=11 vs DC 18 -> Failure",
      "(rule: Encounter · Deadly Fight · lead · failure: ambushed: combat begins at once and the party is surprised)",
    ].join("\n");
    const modern = [
      "@(Party) Encounter · Deadly Fight: the Sentry's check",
      "d(Kowyn): Sentry check | d20+[[Perception]]=11 vs DC 18 -> Failure",
    ].join("\n");
    for (const body of [legacy, modern]) {
      const items = buildSidebarItems(groupIntoProse(parseLonelog(body)));
      expect(items).toHaveLength(1);
      expect(items[0].kind).toBe("action");
      expect(items[0].rows.some((r) => r.rule)).toBe(false);
      expect(items[0].rows[items[0].rows.length - 1]).toMatchObject({
        verdict: "bad",
        content: "Ambushed: combat begins at once and the party is surprised",
      });
    }
  });

  it("renders an Encounter group check's tally, stand-in, and tier verdict cleanly", () => {
    const body = [
      "@(Party) Encounter · Danger Afoot: the group check (the Sentry, Jacqui, may stand in)",
      "d(Lilith): Insight | d20+[[Insight]]=10 vs DC 15 -> Failure (Sentry stands in)",
      "d(Talon): Perception | d20+[[Perception]]=9 vs DC 15 -> Failure",
      "d(Kowyn): Stealth | d20+[[Stealth]]=16 vs DC 15 -> Success",
      "d(Jacqui): Perception | d20+[[Perception]]=18 vs DC 15 -> Success",
      "=> We spotted the ambush.",
    ].join("\n");
    const items = buildSidebarItems(groupIntoProse(parseLonelog(body)));
    expect(items).toHaveLength(1);
    expect(items[0].rows[items[0].rows.length - 1]).toMatchObject({
      verdict: "good",
      content: "3/4 succeeded · Sentry stood in for Lilith · The threat is spotted: neither side is surprised",
    });
  });

  it("absorbs a Journey's End rule summary into a verdict row while leaving unrelated manual rules standalone", () => {
    const body = [
      "@(Party) Arrives at the journey's end",
      "=> Safe at the gate.",
      "(rule: Journey's End · arrive · 4 of 4 succeeded)",
      "(rule: Half cover: +2 to AC against ranged attacks.)",
    ].join("\n");
    const items = buildSidebarItems(groupIntoProse(parseLonelog(body)));
    expect(items).toHaveLength(2);
    expect(items[0].rows.some((r) => r.rule)).toBe(false);
    expect(items[0].rows.some((r) => r.verdict === "neutral" && r.content === "4 of 4 succeeded")).toBe(true);
    expect(items[1].kind).toBe("rule");
  });

  it("folds legacy and modern Short rest on the road into the Short rest card and parses (effect:) badges", () => {
    const legacy = [
      "@(Party) Short rest",
      "=> Patched up by the road. [Time: +1h] [JE+1]",
      "(rule: Short rest on the road · once a journey: one more encounter)",
    ].join("\n");
    const entries = parseLonelog(legacy);
    const decls = { JE: { key: "JE", name: "Encounters left", default: 1, min: 0, max: 6 } };
    const items = buildSidebarItems(groupIntoProse(entries), resolveDialOps(entries, decls));
    expect(items).toHaveLength(1);
    expect(items[0].rows.some((r) => r.rule)).toBe(false);
    expect(items[0].rows.flatMap((r) => r.pills).find((p) => p.dialKey === "JE")).toMatchObject({
      detail: "road rest",
    });

    const withEffect = [
      "@(Lilith) Sharpens the glaive",
      "=> Worked every nick out.",
      "(effect: Lilith · Maintenance Rituals · glaive crits on 19-20 · until the next combat)",
      "(effect-end: Maintenance Rituals)",
    ].join("\n");
    const effItems = buildSidebarItems(groupIntoProse(parseLonelog(withEffect)));
    expect(effItems).toHaveLength(1);
    const effects = effItems[0].rows.filter((r) => r.effect).map((r) => r.effect);
    expect(effects).toEqual([
      {
        active: true,
        who: "Lilith",
        name: "Maintenance Rituals",
        detail: "glaive crits on 19-20",
        until: "until the next combat",
      },
      { active: false, name: "Maintenance Rituals" },
    ]);
  });

  it("renders a Keyed Scene world event with resolved CF pill, clean content, scene row, and absorbed bookkeeping", () => {
    const body = [
      "=> [Characters+ Stenar]",
      "! [CF+1] Keyed Scene: Encounter · Deadly Fight",
      "=> S04 Stones in the Combe",
    ].join("\n");
    const entries = parseLonelog(body);
    const dialDecl = { CF: { key: "CF", name: "Chaos Factor", default: 5, min: 1, max: 9 } };
    const listDecls = { Characters: { name: "Characters", default: "New Character", entries: [] } };
    const segs = groupIntoProse(entries);
    const prose = assembleProse(segs);
    expect(prose).toHaveLength(1);
    expect(prose[0].head).toMatchObject({ number: "S04", context: "Stones in the Combe", fromConsequence: true });

    const items = buildSidebarItems(segs, resolveDialOps(entries, dialDecl), resolveListOps(entries, listDecls), {
      CF: 5,
    });
    expect(items).toHaveLength(1);
    expect(items[0].kind).toBe("world-event");
    expect(items[0].rows.flatMap((r) => r.pills).map((p) => [p.name, p.value])).toEqual([
      ["Characters", "+Stenar (1)"],
      ["Chaos Factor", "5 → 6"],
    ]);
    expect(items[0].rows.some((r) => r.content === "Keyed Scene: Encounter · Deadly Fight")).toBe(true);
    expect(items[0].rows.some((r) => r.scene?.number === "04" && r.scene?.name === "Stones in the Combe")).toBe(true);
  });

  it("keeps end-of-scene list updates off the next scene's card, prevents cross-actor hijacking, and batches numbered loot rolls", () => {
    const body = [
      "@(Lilith) Pays Wenna 24 sp",
      "=> Lilith paid at the stairs. [Lilith/SP-17] [Lilith/GP-1] [Lilith/SP+3]",
      "=> Kowyn shifted into an owl. [Kowyn/Wild Shape-1]",
      "=> [Threads+ Give Egil's message]",
      '? [CF-1] Does the "Next morning" scene happen as expected?',
      "gen: Testing the Expected Scene",
      "  Alterations: d10=8 vs CF -> Expected Scene",
      "=> S02 Next Morning",
      "d: Common gemstone 1 (Common Gemstones table) | 1d10=10",
      "d: Common gemstone 2 (Common Gemstones table) | 1d10=9",
      "d: Common gemstone 3 (Common Gemstones table) | 1d10=7",
      "=> Harold named three gemstones out of his palm.",
      "=> He paused and rubbed his hands.",
    ].join("\n");
    const entries = parseLonelog(body);
    const dialDecl = { CF: { key: "CF", name: "Chaos Factor", default: 5, min: 1, max: 9 } };
    const listDecls = { Threads: { name: "Threads", default: "New Thread", entries: [] } };
    const items = buildSidebarItems(
      groupIntoProse(entries),
      resolveDialOps(entries, dialDecl),
      resolveListOps(entries, listDecls),
      { CF: 5 }
    );
    // 1) Lilith's payment sums SP (-17 + 3 = -14) and does NOT hijack Kowyn's Wild Shape.
    expect(items[0].rows.flatMap((r) => r.pills).map((p) => [p.name, p.value])).toEqual([
      ["Lilith · SP", "−14"],
      ["Lilith · GP", "−1"],
    ]);
    // 2) End-of-scene Threads folds into the footer of Kowyn's card in S01 rather than hoisting onto S02.
    expect(items[1].rows.flatMap((r) => r.pills).map((p) => [p.name, p.value])).toEqual([
      ["Kowyn · Wild Shape", "−1"],
      ["Threads", "+Give Egil's message (1)"],
    ]);
    expect(items[2].kind).toBe("oracle");
    expect(items[2].rows.flatMap((r) => r.pills).map((p) => [p.name, p.value])).toEqual([["Chaos Factor", "5 → 4"]]);
    // 3) 3 numbered gemstone rolls + summary outcome collapse into 1 haul card, and pure prose `=> He paused...` is omitted.
    expect(items).toHaveLength(4);
    expect(items[3].kind).toBe("roll");
    expect(items[3].rows.map((r) => r.content)).toEqual([
      "Common Gemstones table ×3 | 1d10=10; 1d10=9; 1d10=7",
      "Harold named three gemstones out of his palm.",
    ]);
  });

  it("sums relative TIME advances, omits clamped no-op [CF-1], batches 2+ result rolls, joins prompts with oracles, and omits zero-mechanic @ cards", () => {
    const body = [
      "S01 Inn",
      "@(Kowyn) Slips into the bag without a word",
      "=> Only the open bag lay by Lilith's feet.",
      "@(Party) Rest at the inn",
      "=> Bread and stew. [Time: +1h]",
      "=> Slept past noon. [Time: +4h]",
      "N(Wenna): Morning.",
      "[CF=1]",
      "N(Wenna): Safe travels.",
      "=> [CF-1]",
      "@(Party) Ask Harold if they can speak with Bram",
      "? Is Bram fit to talk?",
      "o: Fate Chart (Likely) d100=24 -> Yes",
      "=> Harold eased a little.",
      "N(Harold): Offering. Nell, the box.",
      "d: Common art object 1 (Common Art Objects) | 1d10=8 -> Carnelian earrings",
      "d: Common art object 2 (Common Art Objects) | 1d10=3 -> Embroidered silk scarf",
      "=> A pair of earrings and a scarf.",
      '@(Talon) @[[Talon Pallton|Talon]].action("Longbow") → Kobold, Tinkerer',
      "d: Attack | d20+6=14 vs AC 12 -> Hit",
      "=> The arrow struck true. [F:Fat Kobold, A|-marked] [F:Kobold, Tinkerer|+marked]",
    ].join("\n");
    const entries = parseLonelog(body);
    const dialDecl = { CF: { key: "CF", name: "Chaos Factor", default: 5, min: 1, max: 9 } };
    const items = buildSidebarItems(groupIntoProse(entries), resolveDialOps(entries, dialDecl), undefined, { CF: 5 });

    // Zero-mechanic `@(Kowyn) Slips...` and clamped no-op `=> [CF-1]` are omitted!
    expect(items).toHaveLength(5);
    // 1) Rest at the inn coalesces +1h + +4h -> +5h
    expect(coalescePills(items[0].rows.flatMap((r) => r.pills))).toEqual([
      { name: "Time", value: "+5h", kind: "time" },
    ]);
    // 2) Explicit `[CF=1]` stays while clamped `[CF-1]` disappears
    expect(items[1].rows.flatMap((r) => r.pills).map((p) => [p.name, p.value])).toEqual([["Chaos Factor", "1"]]);
    // 3) `@(Party) Ask Harold...` joins with `? Is Bram fit to talk?`
    expect(items[2].kind).toBe("oracle");
    expect(items[2].rows[0].content).toContain("Ask Harold");
    expect(items[2].rows.some((r) => r.content.includes("Is Bram fit to talk?"))).toBe(true);
    // 4) 2+ numbered subtable rolls with `-> Result` collapse into one batch row
    expect(items[3].rows[0].content).toBe(
      "Common Art Objects ×2 | 1d10=8 → Carnelian earrings; 1d10=3 → Embroidered silk scarf"
    );
    // 5) Off-target `-marked` goes to pills while target `+marked` attaches as an inflict
    expect(items[4].rows.flatMap((r) => r.inflicts ?? [])).toEqual([{ add: true, condition: "marked" }]);
    expect(items[4].rows.flatMap((r) => r.pills)).toContainEqual({
      name: "Fat Kobold, A",
      value: "−marked",
      kind: "foe",
    });
  });
});
