import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { adjustSpellFenceBody, parseDiceSwap } from "lib/domains/spells/sim-adjust";
import { boot } from "../app";
import { parseSimArgv, validateForSubcommand, UsageError } from "./flags";
import { simSpells } from "./spells";

const fence = (yaml: string[], prose: string[]) => [...yaml, "---", ...prose].join("\n");

/** A save-for-half damage spell in the vault's shape, circle 3, 4d4 fire, step-1 ladder. */
const vortexYaml = [
  "name: Vortex of Steam",
  "circle: 3rd-Circle",
  "school: Elemental",
  "roll:",
  "  form: save",
  "  circle: 3",
  '  save: { ability: STR, on_success: "half damage" }',
  "  damage: { roll: 4d4, type: fire }",
  "  upcast:",
  "    4: { damage: { roll: 5d4, type: fire } }",
  "    5: { damage: { roll: 6d4, type: fire } }",
  "    6: { damage: { roll: 7d4, type: fire } }",
  "    7: { damage: { roll: 8d4, type: fire } }",
  "    8: { damage: { roll: 9d4, type: fire } }",
  "    9: { damage: { roll: 10d4, type: fire } }",
];
const vortexProse = [
  "A burst of scalding steam erupts. Each creature in the area takes 4d4 fire damage on a failed save.",
  "",
  "*At Higher Circles.* When you cast this spell using a slot above the 3rd, the damage increases by 1d4 for each slot above the 3rd.",
];

describe("parseDiceSwap", () => {
  it("reads <from>=<to>[:occ] and refuses non-edits", () => {
    expect(parseDiceSwap("2d6=4d6")).toEqual({ from: "2d6", to: "4d6", occurrence: undefined });
    expect(parseDiceSwap("4d6=8d6:2")).toEqual({ from: "4d6", to: "8d6", occurrence: 2 });
    expect(typeof parseDiceSwap("4d6=4d6")).toBe("string");
    expect(typeof parseDiceSwap("bump it")).toBe("string");
  });
});

describe("adjustSpellFenceBody — dice swaps", () => {
  it("swaps a single occurrence in prose and the roll.damage YAML", () => {
    const body = fence(
      [
        "name: Corrosive Spray",
        "circle: 1st-Circle",
        "roll:",
        "  form: save",
        "  circle: 1",
        "  damage: { roll: 2d4, type: acid }",
      ],
      ["Acid sprays out for 2d4 acid damage."]
    );
    const out = adjustSpellFenceBody(body, { dice: [{ from: "2d4", to: "4d4" }] });
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.text).toContain("damage: { roll: 4d4, type: acid }");
    expect(out.text).toContain("out for 4d4 acid damage");
    expect(out.changes.map((c) => c.where)).toEqual(["prose", "yaml"]);
  });

  it("asks for an occurrence when the prose has several, with contexts", () => {
    const body = fence(
      [
        "name: Bloody Smite",
        "circle: 1st-Circle",
        "roll:",
        "  form: attack",
        "  circle: 1",
        "  damage: { roll: 1d6, type: necrotic }",
      ],
      ["The strike deals 1d6 necrotic damage, and the target bleeds for 1d6 necrotic damage at the start of its turns."]
    );
    const out = adjustSpellFenceBody(body, { dice: [{ from: "1d6", to: "3d6" }] });
    expect(out.ok).toBe(false);
    if (out.ok) return;
    expect(out.error).toContain("#1:");
    expect(out.error).toContain("deals 1d6 necrotic");
    expect(out.error).toContain("#2:");
    expect(out.error).toContain("bleeds for 1d6 necrotic");
  });

  it("targets occurrences independently (initial in YAML, ongoing in prose only)", () => {
    const body = fence(
      [
        "name: Bloody Smite",
        "circle: 1st-Circle",
        "roll:",
        "  form: attack",
        "  circle: 1",
        "  damage: { roll: 1d6, type: necrotic }",
      ],
      ["The strike deals 1d6 necrotic damage, and the target bleeds for 1d6 necrotic damage at the start of its turns."]
    );
    const out = adjustSpellFenceBody(body, {
      dice: [
        { from: "1d6", to: "3d6", occurrence: 1 },
        { from: "1d6", to: "2d6", occurrence: 2 },
      ],
    });
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.text).toContain("damage: { roll: 3d6, type: necrotic }");
    expect(out.text).toContain("deals 3d6 necrotic");
    expect(out.text).toContain("bleeds for 2d6 necrotic");
    expect(out.changes.filter((c) => c.where === "yaml")).toHaveLength(1);
  });

  it("never swaps dice inside the At Higher Circles sentence", () => {
    const body = fence(vortexYaml, vortexProse);
    const out = adjustSpellFenceBody(body, { dice: [{ from: "1d4", to: "1d6" }] });
    expect(out.ok).toBe(false);
    if (!out.ok) expect(out.error).toContain("no 1d4");
  });

  it("refuses an occurrence past the end", () => {
    const body = fence(vortexYaml, vortexProse);
    const out = adjustSpellFenceBody(body, { dice: [{ from: "4d4", to: "6d4", occurrence: 2 }] });
    expect(out.ok).toBe(false);
    if (!out.ok) expect(out.error).toContain("no occurrence #2");
  });
});

describe("adjustSpellFenceBody — upcast ladders", () => {
  it("rebuilds the ladder at a flatter cadence and rephrases the prose", () => {
    const body = fence(vortexYaml, vortexProse);
    const out = adjustSpellFenceBody(body, { dice: [], upcastStep: 2 });
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.text).toContain("    4: { damage: { roll: 4d4, type: fire } }");
    expect(out.text).toContain("    5: { damage: { roll: 5d4, type: fire } }");
    expect(out.text).toContain("    9: { damage: { roll: 7d4, type: fire } }");
    expect(out.text).toContain("for every two slots above the 3rd");
    expect(out.text).toContain("circle: 3rd-Circle");
  });

  it("grows a ladder where there was none, prose sentence included", () => {
    const body = fence(
      [
        "name: Moonshards",
        "circle: 2nd-Circle",
        "roll:",
        "  form: save",
        "  circle: 2",
        "  damage: { roll: 3d8, type: radiant }",
      ],
      ["Shredding light for 3d8 radiant damage, half on a save."]
    );
    const out = adjustSpellFenceBody(body, { dice: [], upcastStep: 1 });
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.text).toContain("  upcast:\n    3: { damage: { roll: 4d8, type: radiant } }");
    expect(out.text).toContain("    9: { damage: { roll: 10d8, type: radiant } }");
    expect(out.text).toContain(
      "*At Higher Circles.* When cast using a slot above the 2nd, the damage increases by 1d8 each slot above the 2nd."
    );
    // The new upcast rows sit inside the roll block, after the damage line:
    expect(out.text.indexOf("  damage: { roll: 3d8, type: radiant }")).toBeLessThan(out.text.indexOf("  upcast:"));
  });

  it("keeps a damage bonus on the ladder (2d6 + 2 rolls forward)", () => {
    const body = fence(
      [
        "name: Halo",
        "circle: 1st-Circle",
        "roll:",
        "  form: save",
        "  circle: 1",
        "  damage: { roll: '2d6 + 2', type: radiant }",
      ],
      [
        "Light for 2d6 + 2 radiant damage.",
        "",
        "*At Higher Circles.* The damage increases by 1d6 for each slot above the 1st.",
      ]
    );
    const out = adjustSpellFenceBody(body, { dice: [], upcastStep: 1 });
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.text).toContain("    2: { damage: { roll: 3d6 + 2, type: radiant } }");
    expect(out.text).toContain("by 1d6 for each slot above the 1st");
  });

  it("refuses a bespoke (array) damage for a ladder rebuild", () => {
    const body = fence(
      [
        "name: Lunarbolt",
        "circle: 2nd-Circle",
        "roll:",
        "  form: attack",
        "  circle: 2",
        "  damage:",
        "    - { roll: 2d10, type: cold }",
        "    - { roll: 1d4, type: radiant }",
      ],
      ["Bolted by moonlight."]
    );
    const out = adjustSpellFenceBody(body, { dice: [], upcastStep: 2 });
    expect(out.ok).toBe(false);
    if (!out.ok) expect(out.error).toContain("list of parts");
  });

  it("refuses a === theme: fence for hand editing", () => {
    const body = "=== theme: Venomous\nname: Serpent Spit\n---\nSpit for 2d6 poison damage.";
    const out = adjustSpellFenceBody(body, { dice: [{ from: "2d6", to: "4d6" }] });
    expect(out.ok).toBe(false);
    if (!out.ok) expect(out.error).toContain("=== theme:");
  });
});

describe("adjustSpellFenceBody — term hygiene", () => {
  it("sweeps 5e slot/level wording to circle phrasing", () => {
    const body = fence(
      ["name: Ward", "circle: 2nd-Circle"],
      [
        "When you cast this spell using a spell slot of 3rd level or higher, the ward holds.",
        "",
        "*At Higher Circles.* The duration doubles for each slot level above 2nd.",
      ]
    );
    const out = adjustSpellFenceBody(body, { dice: [], fixTerms: true });
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.text).toContain("using a slot of the 3rd circle or higher");
    expect(out.text).toContain("for each slot above 2nd");
  });

  it("says so when nothing matched", () => {
    const body = fence(["name: Ward", "circle: 2nd-Circle"], ["Perfectly tov worded already."]);
    const out = adjustSpellFenceBody(body, { dice: [], fixTerms: true });
    expect(out.ok).toBe(false);
    if (!out.ok) expect(out.error).toContain("nothing to adjust");
  });
});

describe("sim spells adjust (handler)", () => {
  function makeSpellVault() {
    const root = mkdtempSync(join(tmpdir(), "rpg-sim-spell-adjust-"));
    const dir = join(root, "tales-of-the-valiant/worldbuilding/spells/3rd-circle");
    mkdirSync(dir, { recursive: true });
    writeFileSync(
      join(dir, "Vortex of Steam.md"),
      ["# Vortex of Steam", "```rpg spell", fence(vortexYaml, vortexProse), "```", ""].join("\n")
    );
    return root;
  }

  it("dry-runs the changes and --write commits them", async () => {
    const root = makeSpellVault();
    const ctx = boot(root);
    const parsed = parseSimArgv([
      "spells",
      "adjust",
      "tales-of-the-valiant/worldbuilding/spells/3rd-circle/Vortex of Steam.md",
      "--dice",
      "4d4=6d4",
      "--upcast-step",
      "2",
    ]);
    validateForSubcommand(parsed.subcommand!, parsed.options);
    const dry = await simSpells(ctx, parsed.options);
    const doc = dry.doc as { dryRun: boolean; adjusted: Array<{ note: string; changes: unknown[] }> };
    expect(doc.dryRun).toBe(true);
    expect(doc.adjusted).toHaveLength(1);
    expect(doc.adjusted[0].changes.length).toBeGreaterThan(4);
    expect(readFileSync(join(root, doc.adjusted[0].note), "utf8")).toContain("4d4 fire damage");

    const wet = await simSpells(ctx, { ...parsed.options, write: true });
    expect((wet.doc as { dryRun: boolean }).dryRun).toBe(false);
    const written = readFileSync(join(root, doc.adjusted[0].note), "utf8");
    expect(written).toContain("6d4 fire damage");
    expect(written).toContain("    5: { damage: { roll: 7d4, type: fire } }");
    expect(written).toContain("for every two slots above the 3rd");
  });

  it("refuses unknown flags to `spells`", () => {
    const parsed = parseSimArgv(["spells", "adjust", "Fireball", "--template", "Zombie"]);
    expect(() => validateForSubcommand(parsed.subcommand!, parsed.options)).toThrow(UsageError);
  });

  it("wants at least one adjustment", async () => {
    const root = makeSpellVault();
    const ctx = boot(root);
    const parsed = parseSimArgv([
      "spells",
      "adjust",
      "tales-of-the-valiant/worldbuilding/spells/3rd-circle/Vortex of Steam.md",
    ]);
    await expect(simSpells(ctx, parsed.options)).rejects.toThrow(UsageError);
  });
});
