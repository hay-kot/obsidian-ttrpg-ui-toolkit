import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { boot } from "../app";
import { parseSimArgv, validateForSubcommand } from "./flags";
import { loadMonster } from "./monsters";
import { simScale } from "./scale";

const BESTIARY = "tales-of-the-valiant/worldbuilding/bestiary";

function makeVault() {
  const root = mkdtempSync(join(tmpdir(), "rpg-sim-scale-"));
  mkdirSync(join(root, BESTIARY, "families/beasts"), { recursive: true });
  mkdirSync(join(root, "tales-of-the-valiant/worldbuilding/traits/features"), { recursive: true });
  mkdirSync(join(root, "tales-of-the-valiant/worldbuilding/spells/3rd-circle"), { recursive: true });
  mkdirSync(join(root, "tales-of-the-valiant/worldbuilding/spells/6th-circle"), { recursive: true });

  writeFileSync(
    join(root, "tales-of-the-valiant/worldbuilding/traits/features/Beast Traits.md"),
    [
      "# Beast Traits",
      "```rpg feature.details",
      'name: "Multiattack"',
      "type: action",
      "---",
      "The wolf makes two Bite attacks.",
      "```",
      "```rpg feature.details",
      'name: "Bite"',
      "type: action",
      "---",
      "*Melee Weapon Attack:* +4 to hit, reach 5 ft., one target. *Hit:* 7 (1d8 + 3) piercing damage.",
      "```",
      "",
    ].join("\n")
  );

  writeFileSync(
    join(root, BESTIARY, "families/beasts/Dire Wolf.md"),
    [
      "---",
      'source: From **Tales of the Valiant** "Monster Vault" by **Kobold Press**.',
      "---",
      "# Dire Wolf",
      "```rpg stat.monster",
      'name: "Dire Wolf"',
      'type: "Large Beast"',
      'cr: "1"',
      'role: "soldier"',
      'subrole: "pinner"',
      "stats:",
      '  ac: "14 (natural armor)"',
      '  hp: "40"',
      '  speed: "50 ft."',
      "  pas_perception: 13",
      "  pas_stealth: 14",
      "abilities:",
      "  str: 3",
      "  dex: 2",
      "  con: 2",
      "  int: -4",
      "  wis: 1",
      "  cha: -2",
      "features:",
      '  - ref: "@[[tales-of-the-valiant/worldbuilding/traits/features/Beast Traits]]#Multiattack"',
      '  - ref: "@[[tales-of-the-valiant/worldbuilding/traits/features/Beast Traits]]#Bite"',
      "```",
      "",
    ].join("\n")
  );

  return { root, ctx: boot(root) };
}

function opts(...tokens: string[]) {
  const { subcommand, options } = parseSimArgv(tokens);
  validateForSubcommand(subcommand!, options);
  return options;
}

describe("rpg sim scale", () => {
  it("scales a vault monster up or down by absolute CR or signed step shift and writes homebrew on --write", async () => {
    const { root, ctx } = makeVault();

    const up = (await simScale(ctx, opts("scale", "Dire Wolf", "--cr", "5", "--brief"))).doc as {
      changes: { fromCr: string; toCr: string; pb: { from: number; to: number } };
      balance: { status: string; cr: { effective: string } };
      statblock: string;
    };
    expect(up.changes.fromCr).toBe("1");
    expect(up.changes.toCr).toBe("5");
    expect(up.changes.pb).toEqual({ from: 2, to: 3 });
    expect(up.balance.status).toBe("balanced");
    expect(up.balance.cr.effective).toBe("5");
    expect(up.statblock).toContain('cr: "5"');

    const down = (await simScale(ctx, opts("scale", "Dire Wolf", "--cr", "-2", "--brief"))).doc as {
      changes: { fromCr: string; toCr: string; shedFeatures: string[] };
      balance: { status: string; cr: { effective: string } };
    };
    expect(down.changes.toCr).toBe("1/4");
    expect(down.changes.shedFeatures).toContain("Multiattack");
    expect(down.balance.status).toBe("balanced");
    expect(down.balance.cr.effective).toBe("1/4");

    const written = (
      await simScale(ctx, opts("scale", "Dire Wolf", "--cr", "4", "--name", "Elder Dire Wolf", "--write"))
    ).doc as { note: string; written: boolean };
    expect(written.written).toBe(true);
    expect(written.note).toBe("tales-of-the-valiant/worldbuilding/bestiary/homebrew/Elder Dire Wolf.md");
    const saved = readFileSync(join(root, written.note), "utf8");
    expect(saved).toContain("name: Elder Dire Wolf");
    expect(saved).toContain("homebrew: draft");
  });

  it("supports live CR scaling directly inside loadMonster ('at CR <N>' and '@cr=<N>')", async () => {
    const { ctx } = makeVault();
    const base = await loadMonster(ctx, "Dire Wolf");
    const harder = await loadMonster(ctx, "Dire Wolf at CR 6");
    const easier = await loadMonster(ctx, "Dire Wolf@cr=-2");

    expect(harder.cr).toBe("6");
    expect(harder.name).toBe("Dire Wolf (CR 6)");
    expect(harder.actor.maxHp).toBeGreaterThan(base.actor.maxHp);
    expect(harder.actor.armorClass).toBeGreaterThanOrEqual(base.actor.armorClass);

    expect(easier.cr).toBe("1/4");
    expect(easier.name).toBe("Dire Wolf (CR 1/4)");
    expect(easier.actor.maxHp).toBeLessThan(base.actor.maxHp);
  });

  it("rejects --write without --name so base bestiary notes are protected", () => {
    expect(() => opts("scale", "Dire Wolf", "--cr", "3", "--write")).toThrow(/--name/);
  });
});
