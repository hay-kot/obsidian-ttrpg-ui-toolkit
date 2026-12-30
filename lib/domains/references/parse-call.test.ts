import { describe, expect, it } from "vitest";
import { mergeFileData, pickStringSource } from "./file-data";
import { evaluateFilter, filterExprError, parseFilterExpr } from "./filter-expr";
import { CALL_PATTERN, matchAllCalls, parseArgs, parseCall } from "./parse-call";

describe("parseArgs", () => {
  it("returns empty arrays for empty input", () => {
    expect(parseArgs("")).toEqual({ positional: [], named: {} });
    expect(parseArgs("   ")).toEqual({ positional: [], named: {} });
  });

  it("parses bare identifiers as positional strings", () => {
    expect(parseArgs("name").positional).toEqual(["name"]);
    expect(parseArgs("name, action, content").positional).toEqual(["name", "action", "content"]);
  });

  it("parses double-quoted strings", () => {
    expect(parseArgs('"hello"').positional).toEqual(["hello"]);
    expect(parseArgs('"hello world"').positional).toEqual(["hello world"]);
  });

  it("parses single-quoted strings", () => {
    expect(parseArgs("'hello'").positional).toEqual(["hello"]);
  });

  it("preserves commas inside quoted strings", () => {
    expect(parseArgs('"a, b", c').positional).toEqual(["a, b", "c"]);
  });

  it("parses integers and floats as numbers", () => {
    expect(parseArgs("42").positional).toEqual([42]);
    expect(parseArgs("3.14").positional).toEqual([3.14]);
    expect(parseArgs("-5").positional).toEqual([-5]);
    expect(parseArgs("-0.5").positional).toEqual([-0.5]);
  });

  it("parses booleans and null", () => {
    expect(parseArgs("true, false, null").positional).toEqual([true, false, null]);
  });

  it("tolerates whitespace around commas", () => {
    expect(parseArgs("a , b ,  c").positional).toEqual(["a", "b", "c"]);
  });

  it("handles mixed types", () => {
    expect(parseArgs('grapple, "size 1", 5, true').positional).toEqual(["grapple", "size 1", 5, true]);
  });

  it("treats unterminated quotes by taking the rest of the input", () => {
    expect(parseArgs('"unterminated').positional).toEqual(["unterminated"]);
  });

  it("parses named parameters with quoted values", () => {
    const result = parseArgs('grapple, name: "${name} (${cost})"');
    expect(result.positional).toEqual(["grapple"]);
    expect(result.named).toEqual({ name: "${name} (${cost})" });
  });

  it("parses named parameters with bare values", () => {
    const result = parseArgs("grapple, level: 3");
    expect(result.positional).toEqual(["grapple"]);
    expect(result.named).toEqual({ level: 3 });
  });

  it("parses named parameter with no value (use default)", () => {
    const result = parseArgs("grapple, content:");
    expect(result.positional).toEqual(["grapple"]);
    expect(result.named).toEqual({ content: undefined });
  });

  it("parses multiple named parameters", () => {
    const result = parseArgs('grapple, name: "${name} (${cost})", content: "${content}"');
    expect(result.positional).toEqual(["grapple"]);
    expect(result.named).toEqual({
      name: "${name} (${cost})",
      content: "${content}",
    });
  });

  it("handles named param with empty value followed by another named param", () => {
    const result = parseArgs("content:, name: Custom");
    expect(result.positional).toEqual([]);
    expect(result.named).toEqual({ content: undefined, name: "Custom" });
  });

  it("does not confuse comparison operators with named params", () => {
    const result = parseArgs("rarity == Rare");
    expect(result.positional).toEqual(["rarity == Rare"]);
    expect(result.named).toEqual({});
  });

  it("handles parens inside quoted strings (template expressions)", () => {
    const result = parseArgs('name: "${name} (${cost})"');
    expect(result.named).toEqual({ name: "${name} (${cost})" });
  });
});

describe("parseCall", () => {
  it("parses a zero-arg call", () => {
    expect(parseCall("@[[rules/luck]].view()")).toEqual({
      target: "rules/luck",
      fn: "view",
      args: [],
      params: {},
      chain: [],
      source: "@[[rules/luck]].view()",
    });
  });

  it("parses a single-arg call", () => {
    expect(parseCall("@[[rules/combat]].view(grapple)")).toEqual({
      target: "rules/combat",
      fn: "view",
      args: ["grapple"],
      params: {},
      chain: [],
      source: "@[[rules/combat]].view(grapple)",
    });
  });

  it("parses a multi-arg call with mixed types", () => {
    expect(parseCall('@[[rules/grappling]].row(name, "1 action", 5)')).toEqual({
      target: "rules/grappling",
      fn: "row",
      args: ["name", "1 action", 5],
      params: {},
      chain: [],
      source: '@[[rules/grappling]].row(name, "1 action", 5)',
    });
  });

  it("trims whitespace inside the wikilink target", () => {
    expect(parseCall("@[[ rules/luck ]].view()")?.target).toBe("rules/luck");
  });

  it("extracts #section from the target", () => {
    const result = parseCall("@[[rules/combat#Grappling]].view()");
    expect(result?.target).toBe("rules/combat");
    expect(result?.section).toBe("Grappling");
    expect(result?.fn).toBe("view");
  });

  it("handles section with spaces", () => {
    const result = parseCall("@[[06. Playing the Game#Ability Checks]].view()");
    expect(result?.target).toBe("06. Playing the Game");
    expect(result?.section).toBe("Ability Checks");
  });

  it("leaves section undefined when no # present", () => {
    const result = parseCall("@[[rules/luck]].view()");
    expect(result?.section).toBeUndefined();
  });

  it("returns null for property-path form (no parens)", () => {
    expect(parseCall("@[[rules/luck]].max")).toBeNull();
    expect(parseCall("@[[character]].stats.dex")).toBeNull();
  });

  it("returns null for malformed input", () => {
    expect(parseCall("not a call")).toBeNull();
    expect(parseCall("@[[file]]")).toBeNull();
    expect(parseCall("@[[file]].fn")).toBeNull();
    expect(parseCall("@[[file]].fn(")).toBeNull();
    expect(parseCall("@[[file]].fn)")).toBeNull();
  });

  it("supports function names with hyphens and underscores", () => {
    expect(parseCall("@[[file]].my_view()")?.fn).toBe("my_view");
    expect(parseCall("@[[file]].with-dash()")?.fn).toBe("with-dash");
  });

  it("parses a folder target (trailing slash) with .magic() terminal", () => {
    expect(parseCall("@[[items/weapons/]].magic()")).toEqual({
      target: "items/weapons/",
      fn: "magic",
      args: [],
      params: {},
      chain: [],
      source: "@[[items/weapons/]].magic()",
    });
  });

  it("parses chained calls with .highlight() and terminal", () => {
    expect(parseCall("@[[rules/combat]].highlight().view()")).toEqual({
      target: "rules/combat",
      fn: "view",
      args: [],
      params: {},
      chain: [{ fn: "highlight", args: [], params: {} }],
      source: "@[[rules/combat]].highlight().view()",
    });
  });

  it("parses .highlight() with label and color args", () => {
    expect(parseCall("@[[rules/luck]].highlight(Homebrew, red).view()")).toEqual({
      target: "rules/luck",
      fn: "view",
      args: [],
      params: {},
      chain: [{ fn: "highlight", args: ["Homebrew", "red"], params: {} }],
      source: "@[[rules/luck]].highlight(Homebrew, red).view()",
    });
  });

  it("parses a full folder chain: filter + block + magic terminal", () => {
    const result = parseCall("@[[items/]].filter(rarity == Rare).block(item.magic).magic()");
    expect(result).toEqual({
      target: "items/",
      fn: "magic",
      args: [],
      params: {},
      chain: [
        { fn: "filter", args: ["rarity == Rare"], params: {} },
        { fn: "block", args: ["item.magic"], params: {} },
      ],
      source: "@[[items/]].filter(rarity == Rare).block(item.magic).magic()",
    });
  });

  it("parses chained .highlight() on a folder .row() call", () => {
    const result = parseCall("@[[weapons/]].highlight().row(link, damage, weight)");
    expect(result).toEqual({
      target: "weapons/",
      fn: "row",
      args: ["link", "damage", "weight"],
      params: {},
      chain: [{ fn: "highlight", args: [], params: {} }],
      source: "@[[weapons/]].highlight().row(link, damage, weight)",
    });
  });

  it("parses named parameters in the terminal call", () => {
    const result = parseCall('@[[rules/combat]].p(grapple, name: "${name} (${cost})")');
    expect(result).toEqual({
      target: "rules/combat",
      fn: "p",
      args: ["grapple"],
      params: { name: "${name} (${cost})" },
      chain: [],
      source: '@[[rules/combat]].p(grapple, name: "${name} (${cost})")',
    });
  });

  it("parses named param with no value", () => {
    const result = parseCall("@[[rules/combat]].p(grapple, content:)");
    expect(result).toEqual({
      target: "rules/combat",
      fn: "p",
      args: ["grapple"],
      params: { content: undefined },
      chain: [],
      source: "@[[rules/combat]].p(grapple, content:)",
    });
  });

  it("handles parens inside quoted template strings", () => {
    const result = parseCall('@[[spells/fireball]].p(name: "${name} (${level})")');
    expect(result).toEqual({
      target: "spells/fireball",
      fn: "p",
      args: [],
      params: { name: "${name} (${level})" },
      chain: [],
      source: '@[[spells/fireball]].p(name: "${name} (${level})")',
    });
  });
});

describe("matchAllCalls", () => {
  it("returns empty array when text has no calls", () => {
    expect(matchAllCalls("just some prose")).toEqual([]);
  });

  it("yields calls in document order with offsets", () => {
    const text = "Before @[[a]].view() between @[[b]].row(x, 2) end.";
    const calls = matchAllCalls(text);
    expect(calls).toHaveLength(2);
    expect(calls[0].target).toBe("a");
    expect(calls[0].fn).toBe("view");
    expect(calls[0].args).toEqual([]);
    expect(text.slice(calls[0].start, calls[0].end)).toBe("@[[a]].view()");
    expect(calls[1].target).toBe("b");
    expect(calls[1].fn).toBe("row");
    expect(calls[1].args).toEqual(["x", 2]);
    expect(text.slice(calls[1].start, calls[1].end)).toBe("@[[b]].row(x, 2)");
  });

  it("ignores property-path references mixed in with calls", () => {
    const text = "Path: @[[a]].path  Call: @[[b]].view(x)";
    const calls = matchAllCalls(text);
    expect(calls).toHaveLength(1);
    expect(calls[0].fn).toBe("view");
  });

  it("CALL_PATTERN is a global-flag regex (caller-resettable)", () => {
    expect(CALL_PATTERN.flags).toContain("g");
  });

  it("extracts section from # in targets", () => {
    const text = "See @[[rules/combat#Grappling]].view() for details.";
    const calls = matchAllCalls(text);
    expect(calls).toHaveLength(1);
    expect(calls[0].target).toBe("rules/combat");
    expect(calls[0].section).toBe("Grappling");
  });

  it("parses folder .magic() call with highlight chain", () => {
    const text = "Render: @[[items/]].highlight().magic()";
    const calls = matchAllCalls(text);
    expect(calls).toHaveLength(1);
    expect(calls[0].target).toBe("items/");
    expect(calls[0].fn).toBe("magic");
    expect(calls[0].chain).toEqual([{ fn: "highlight", args: [], params: {} }]);
    expect(text.slice(calls[0].start, calls[0].end)).toBe("@[[items/]].highlight().magic()");
  });

  it("parses multiple chained folder calls in one text block", () => {
    const text = "@[[weapons/]].filter(rarity == Rare).row(link, damage) and @[[armor/]].highlight().magic()";
    const calls = matchAllCalls(text);
    expect(calls).toHaveLength(2);
    expect(calls[0].target).toBe("weapons/");
    expect(calls[0].fn).toBe("row");
    expect(calls[0].chain).toEqual([{ fn: "filter", args: ["rarity == Rare"], params: {} }]);
    expect(calls[1].target).toBe("armor/");
    expect(calls[1].fn).toBe("magic");
    expect(calls[1].chain).toEqual([{ fn: "highlight", args: [], params: {} }]);
  });

  it("matches calls with template params containing parens", () => {
    const text = '@[[spells/fireball]].p(name: "${name} (${level})")';
    const calls = matchAllCalls(text);
    expect(calls).toHaveLength(1);
    expect(calls[0].params).toEqual({ name: "${name} (${level})" });
    expect(text.slice(calls[0].start, calls[0].end)).toBe(text);
  });

  it("takes option steps written after the view as chain steps", () => {
    const call = parseCall("@[[steeds/]].stat().paginate(4)")!;
    expect(call.fn).toBe("stat");
    expect(call.chain).toEqual([{ fn: "paginate", args: [4], params: {} }]);
    const [m] = matchAllCalls("@[[items/]].filter(rarity == Rare).magic().facets(type).highlight()");
    expect(m.fn).toBe("magic");
    expect(m.chain.map((c) => c.fn)).toEqual(["filter", "facets", "highlight"]);
    // An option alone is still the call's function.
    expect(parseCall("@[[note]].highlight()")!.fn).toBe("highlight");
  });
});

describe("filter-expr", () => {
  it("strips surrounding quotes in filter values", () => {
    const expr = parseFilterExpr('source contains "The Old Margreve"')!;
    expect(expr).toEqual({ type: "contains", field: "source", value: "The Old Margreve" });
    expect(
      evaluateFilter(expr, { source: 'From **Tales of the Valiant** "The Old Margreve" by **Kobold Press**.' })
    ).toBe(true);
    expect(evaluateFilter(expr, { source: 'From **Tales of the Valiant** "Night Hunters" by **Kobold Press**.' })).toBe(
      false
    );
  });

  it("resolves leading-dot frontmatter keys like .SUBCLASS.parent_class", () => {
    const expr = parseFilterExpr(".SUBCLASS.parent_class == Druid")!;
    expect(evaluateFilter(expr, { ".SUBCLASS": { parent_class: "Druid" } })).toBe(true);
    expect(evaluateFilter(expr, { ".SUBCLASS": { parent_class: "Cleric" } })).toBe(false);
  });

  it("rejects malformed or fused operators and bad regexes with descriptive errors", () => {
    expect(parseFilterExpr("Bprefix name")).toBeNull();
    expect(filterExprError("Bprefix name")).toContain("Invalid .filter(Bprefix name)");

    expect(parseFilterExpr("Asuffix basename")).toBeNull();
    expect(parseFilterExpr("sourcecontains Deep Magic")).toBeNull();
    expect(parseFilterExpr("B prefixname")).toBeNull();
    expect(parseFilterExpr("prefix name")).toBeNull();
    expect(parseFilterExpr("A prefix")).toBeNull();

    expect(parseFilterExpr("name like /[unclosed/")).toBeNull();
    expect(filterExprError("name like /[unclosed/")).toContain("Invalid regex");

    expect(parseFilterExpr("name like Arcane")).toBeNull();
    expect(filterExprError("name like Arcane")).toContain('"like" requires a /pattern/');

    expect(parseFilterExpr("rarity = Rare")).toBeNull();
    expect(filterExprError("rarity = Rare")).toContain('use "==" instead of "="');

    expect(parseFilterExpr("cr >= 2")).toBeNull();
    expect(filterExprError("cr >= 2")).toContain("Unsupported comparison operator");

    expect(filterExprError("B prefix basename")).toBeNull();
    expect(parseFilterExpr("B prefix basename")).toEqual({ type: "prefix", field: "basename", value: "B" });
  });
});

describe("mergeFileData", () => {
  it("preserves string book source when fence source is a spell tradition array and exposes fm.* / block.* / tradition", () => {
    const merged = mergeFileData(
      { source: 'From **Tales of the Valiant** "Deep Magic" by **Kobold Press**.' },
      { circle: "1st-Circle", source: ["[[Arcane]]", "[[Divine]]"], school: "Evocation" },
      { basename: "Burning Hands" }
    );
    expect(merged.source).toBe('From **Tales of the Valiant** "Deep Magic" by **Kobold Press**.');
    expect(merged.tradition).toEqual(["[[Arcane]]", "[[Divine]]"]);
    expect(evaluateFilter(parseFilterExpr('source contains "Deep Magic"')!, merged)).toBe(true);
    expect(evaluateFilter(parseFilterExpr('fm.source contains "Deep Magic"')!, merged)).toBe(true);
    expect(evaluateFilter(parseFilterExpr("block.source like /Arcane/")!, merged)).toBe(true);
    expect(evaluateFilter(parseFilterExpr("tradition like /Divine/")!, merged)).toBe(true);
  });

  it("allows string fence source to override frontmatter source and supports preferBlockSource for .block(0)", () => {
    const monster = mergeFileData(
      { source: "Monster Vault" },
      { name: "Frost Mage", source: "Deep Magic Volume 2" },
      { basename: "Mage" }
    );
    expect(monster.source).toBe("Deep Magic Volume 2");
    expect(evaluateFilter(parseFilterExpr('fm.source == "Monster Vault"')!, monster)).toBe(true);
    expect(evaluateFilter(parseFilterExpr('block.source == "Deep Magic Volume 2"')!, monster)).toBe(true);

    const listSpell = mergeFileData(
      { source: 'From **Tales of the Valiant** "Player\'s Guide"' },
      { source: ["[[Arcane]]"], school: "Abjuration" },
      { preferBlockSource: true }
    );
    expect(listSpell.source).toEqual(["[[Arcane]]"]);
    expect(evaluateFilter(parseFilterExpr("source like /Arcane/")!, listSpell)).toBe(true);
    expect(evaluateFilter(parseFilterExpr('fm.source contains "Player\'s Guide"')!, listSpell)).toBe(true);
    expect(pickStringSource(listSpell.source, (listSpell.fm as Record<string, unknown>).source)).toBe(
      'From **Tales of the Valiant** "Player\'s Guide"'
    );
  });
});
