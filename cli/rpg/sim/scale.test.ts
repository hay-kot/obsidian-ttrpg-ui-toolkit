import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { boot } from "../app";
import { lookupNote } from "../commands/lookup";
import { noteRef } from "./brief";
import { parseSimArgv, validateForSubcommand } from "./flags";
import { bestiaryVariantSpecs, loadMonster, readMonsterNote } from "./monsters";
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

  it("resolves merged multi-rank and multi-theme monster notes across loadMonster, bestiaryVariantSpecs, and lookupNote", async () => {
    const { root } = makeVault();
    mkdirSync(join(root, BESTIARY, "npcs"), { recursive: true });
    writeFileSync(
      join(root, BESTIARY, "npcs/Mage.md"),
      [
        "---",
        "aliases:",
        '  - "Mage Apprentice"',
        '  - "Archmage"',
        '  - "Frost Mage ᴷ"',
        "---",
        "# Mage",
        "```rpg stat.monster",
        'name: "Mage"',
        'theme_label: "Arcane"',
        'type: "Medium Humanoid (Any Lineage)"',
        'cr: "6"',
        'role: "striker"',
        'subrole: "artillery"',
        'lore: "Arcane academy lore."',
        "stats:",
        '  ac: "12 (15 with mage armor)"',
        '  hp: "81"',
        '  speed: "30 ft."',
        "abilities:",
        "  str: -1",
        "  dex: 2",
        "  con: 1",
        "  int: 6",
        "  wis: 4",
        "  cha: 1",
        "ranks:",
        '  "1":',
        '    name: "Mage Apprentice"',
        "    stats:",
        '      hp: "27"',
        '  "6": "Mage"',
        '  "12":',
        '    name: "Archmage"',
        "    stats:",
        '      hp: "155"',
        "shared_features:",
        '  - name: "Magic Resistance"',
        "    type: trait",
        "    min_cr: 10",
        '    text: "Advantage on saving throws against spells."',
        "features:",
        '  - name: "Multiattack"',
        "    type: action",
        "    min_cr: 2",
        '    text: "The mage makes three Arcane Burst attacks."',
        '  - name: "Arcane Burst"',
        "    type: action",
        '    text: "*Ranged Spell Attack:* +6 to hit, range 120 ft., one target. *Hit:* 13 (2d10 + 2) force damage."',
        "themes:",
        "  Frost:",
        '    name: "Frost Mage ᴷ"',
        '    cr: "7"',
        '    role: "controller"',
        '    subrole: "zoner"',
        '    lore: "Boreal winter lore."',
        "    stats:",
        '      ac: "16 (Mantle of Rime)"',
        '      hp: "152"',
        '      resistant: "cold"',
        "    abilities:",
        "      str: 0",
        "      dex: 2",
        "      con: 2",
        "      int: 7",
        "      wis: 4",
        "      cha: 0",
        "    features:",
        '      - name: "Ice Shard"',
        "        type: action",
        '        text: "*Ranged Spell Attack:* +7 to hit, range 120 ft., one target. *Hit:* 18 (4d8) cold damage."',
        "```",
        "",
      ].join("\n")
    );

    const ctx = boot(root);
    const state = readMonsterNote(ctx, `${BESTIARY}/npcs/Mage.md`);
    expect(state.kind).toBe("monster");
    if (state.kind === "monster") {
      expect(bestiaryVariantSpecs(state).map((v) => `${v.data.name}@${v.data.cr}`)).toEqual([
        "Mage Apprentice@1",
        "Mage@6",
        "Archmage@12",
        "Frost Mage ᴷ@7",
      ]);
    }

    const main = await loadMonster(ctx, "Mage");
    expect(main.cr).toBe("6");
    expect(main.actor.maxHp).toBe(81);

    const apprentice = await loadMonster(ctx, "Mage Apprentice");
    expect(apprentice.cr).toBe("1");
    expect(apprentice.name).toBe("Mage Apprentice");
    expect(apprentice.actor.maxHp).toBe(27);
    expect(noteRef(ctx, apprentice.note)).toBe("Mage Apprentice");

    const frost = await loadMonster(ctx, "Frost Mage");
    expect(frost.cr).toBe("7");
    expect(frost.name).toBe("Frost Mage ᴷ");
    expect(frost.actor.maxHp).toBe(152);
    expect(noteRef(ctx, frost.note)).toBe("Frost Mage ᴷ");

    const frostScaled = await loadMonster(ctx, "Mage@theme=Frost,cr=2");
    expect(frostScaled.cr).toBe("2");
    expect(frostScaled.actor.maxHp).toBeLessThan(152);

    const lookedUpFrost = await lookupNote(ctx, "Frost Mage ᴷ");
    expect(lookedUpFrost.prose).toBe("Boreal winter lore.");
    expect(lookedUpFrost.resolvedFeatures?.map((f) => f.name)).toEqual(["Ice Shard"]);
  });
});
