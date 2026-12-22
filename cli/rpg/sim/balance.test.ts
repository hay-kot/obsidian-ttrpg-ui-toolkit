import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { boot } from "../app";
import { lookupNote, renderLookup } from "../commands/lookup";
import { simBalance, withBalanceYaml } from "./balance";
import { statblockMain } from "../statblock";
import { parseSimArgv, validateForSubcommand } from "./flags";

const BESTIARY = "tales-of-the-valiant/worldbuilding/bestiary";

const TRAITS = [
  "# Traits",
  "```rpg feature.details",
  'name: "Multiattack"',
  "type: action",
  "---",
  "The creature makes two Claw attacks.",
  "```",
  "```rpg feature.details",
  'name: "Claw"',
  "type: action",
  "---",
  "*Melee Weapon Attack:* +4 to hit, reach 5 ft., one target. *Hit:* 7 (1d8 + 3) slashing damage.",
  "```",
  "```rpg feature.details",
  'name: "Weak Scratch"',
  "type: action",
  "---",
  "*Melee Weapon Attack:* +3 to hit, reach 5 ft., one target. *Hit:* 4 (1d4 + 2) slashing damage.",
  "```",
  "",
].join("\n");

function monsterNote(args: {
  name: string;
  source: string;
  cr: string;
  hp: number;
  ac: number;
  refs: string[];
}): string {
  return [
    "---",
    `source: '${args.source}'`,
    "---",
    `# ${args.name}`,
    "```rpg stat.monster",
    `name: "${args.name}"`,
    'type: "Medium Beast"',
    `cr: "${args.cr}"`,
    'role: "soldier"',
    'subrole: "brute"',
    "stats:",
    `  ac: "${args.ac}"`,
    `  hp: "${args.hp}"`,
    '  speed: "30 ft."',
    "abilities:",
    "  str: 2",
    "  dex: 2",
    "  con: 2",
    "  int: -4",
    "  wis: 1",
    "  cha: -3",
    "features:",
    ...args.refs.map((r) => `  - ref: "@[[Traits]]#${r}"`),
    "```",
    "",
  ].join("\n");
}

function makeVault() {
  const root = mkdtempSync(join(tmpdir(), "rpg-sim-balance-"));
  const put = (path: string, text: string) => {
    mkdirSync(join(root, path, ".."), { recursive: true });
    writeFileSync(join(root, path), text);
  };
  put("Traits.md", TRAITS);
  put(
    `${BESTIARY}/families/beasts/Dire Wolf.md`,
    monsterNote({
      name: "Dire Wolf",
      source: 'From **Tales of the Valiant** "Monster Vault" by **Kobold Press**.',
      cr: "1",
      hp: 40,
      ac: 14,
      refs: ["Multiattack", "Claw"],
    })
  );
  put(
    `${BESTIARY}/families/beasts/Cave Bear.md`,
    monsterNote({
      name: "Cave Bear",
      source: 'From **Tales of the Valiant** "Monster Vault" by **Kobold Press**.',
      cr: "1",
      hp: 42,
      ac: 13,
      refs: ["Multiattack", "Claw"],
    })
  );
  put(
    `${BESTIARY}/families/beasts/Dire Wolf ᴰ.md`,
    monsterNote({
      name: "Dire Wolf",
      source: 'Adapted to **Tales of the Valiant** from **D&D 5e** "Test".',
      cr: "1",
      hp: 20,
      ac: 13,
      refs: ["Weak Scratch"],
    })
  );
  return { root, ctx: boot(root) };
}

function opts(...tokens: string[]) {
  const { subcommand, options } = parseSimArgv(tokens);
  validateForSubcommand(subcommand!, options);
  return options;
}

describe("withBalanceYaml", () => {
  it("inserts and replaces balance: cleanly after subrole:/role:/cr:", () => {
    const base = [
      "# Wolf",
      "```rpg stat.monster",
      'name: "Wolf"',
      'cr: "1"',
      'role: "soldier"',
      "stats:",
      '  ac: "14"',
      "```",
    ].join("\n");
    const step1 = withBalanceYaml(base, "reviewed: custom boss")!;
    expect(step1).toContain('role: "soldier"\nbalance: "reviewed: custom boss"\nstats:');
    const step2 = withBalanceYaml(step1, { status: "undertuned", effective_cr: "1/2", dpr: 9 })!;
    expect(step2).not.toContain("custom boss");
    expect(step2).toContain("balance:\n  status: undertuned\n  effective_cr: 1/2\n  dpr: 9\nstats:");
  });
});

describe("rpg sim balance", () => {
  it("evaluates official and adapted monsters, cohorts, and duplicate niches", async () => {
    const { ctx } = makeVault();
    const res = (await simBalance(ctx, opts("balance"))).doc as {
      monsters: number;
      byStatus: Record<string, number>;
      byNiche: Record<string, number>;
      list: Array<{ monster: string; status: string; officialCohort?: { peerCount: number } }>;
    };
    expect(res.monsters).toBe(3);
    expect(res.byStatus).toEqual({ undertuned: 1, balanced: 2 });
    expect(res.byNiche).toEqual({ "duplicate-official": 1 });
    expect(res.list[0].monster).toBe("Dire Wolf ᴰ");
    expect(res.list[0].status).toBe("undertuned");
    expect(res.list[0].officialCohort?.peerCount).toBe(2);
  });

  it("filters by --source, --status, --niche and --brief", async () => {
    const { ctx } = makeVault();
    const adapted = (await simBalance(ctx, opts("balance", "--source", "adapted", "--brief"))).doc as {
      monsters: number;
      list: Array<{ monster: string; status: string }>;
    };
    expect(adapted.monsters).toBe(1);
    expect(adapted.list[0].monster).toBe("Dire Wolf ᴰ");

    const dups = (await simBalance(ctx, opts("balance", "--niche", "duplicate"))).doc as { monsters: number };
    expect(dups.monsters).toBe(1);
  });

  it("persists balance via --set and --write, respecting reviewed stamps unless --force", async () => {
    const { root } = makeVault();
    await simBalance(boot(root), opts("balance", "--set", "Dire Wolf ᴰ=reviewed: keep light"));
    const afterSet = readFileSync(join(root, `${BESTIARY}/families/beasts/Dire Wolf ᴰ.md`), "utf8");
    expect(afterSet).toContain('balance: "reviewed: keep light"');

    // --write skips reviewed notes without --force
    const write1 = (await simBalance(boot(root), opts("balance", "--source", "adapted", "--write"))).doc as {
      written: number;
    };
    expect(write1.written).toBe(0);

    // --write --force overwrites reviewed
    const write2 = (await simBalance(boot(root), opts("balance", "--source", "adapted", "--write", "--force"))).doc as {
      written: number;
    };
    expect(write2.written).toBe(1);
    const afterForce = readFileSync(join(root, `${BESTIARY}/families/beasts/Dire Wolf ᴰ.md`), "utf8");
    expect(afterForce).toContain("status: undertuned");
  });

  it("dispatches through statblockMain (Markdown default, --json for JSON) and rejects invalid flags", async () => {
    const { root } = makeVault();
    const out: string[] = [];
    const err: string[] = [];
    const code = await statblockMain(
      ["balance", "Dire Wolf", "--brief", "--json"],
      { out: (s) => out.push(s), err: (s) => err.push(s) },
      {
        context: () => boot(root),
        balance: simBalance,
      }
    );
    expect(code).toBe(0);
    expect(JSON.parse(out[0]).monsters).toBe(1);

    const mdOut: string[] = [];
    const mdCode = await statblockMain(
      ["balance", "Dire Wolf", "--brief"],
      { out: (s) => mdOut.push(s), err: (s) => err.push(s) },
      {
        context: () => boot(root),
        balance: simBalance,
      }
    );
    expect(mdCode).toBe(0);
    expect(mdOut[0]).toContain("# Statblock Balance (1 creature)");

    const bad = await statblockMain(
      ["balance", "--trials", "10"],
      { out: (s) => out.push(s), err: (s) => err.push(s) },
      {
        context: () => boot(root),
        balance: simBalance,
      }
    );
    expect(bad).toBe(1);
    expect(err[0]).toContain("--trials is not a flag of `balance`");
  });

  it("exposes CR action guidance in both rpg sim balance and rpg lookup", async () => {
    const { ctx } = makeVault();
    const full = (await simBalance(ctx, opts("balance", "Dire Wolf"))).doc as {
      list: Array<{ actionGuidance?: { baseline: { cr: string }; rotation: { rounds: string[] } } }>;
    };
    expect(full.list[0].actionGuidance?.baseline.cr).toBe("1");
    expect(full.list[0].actionGuidance?.rotation.rounds).toHaveLength(3);

    const lookedUp = await lookupNote(ctx, `${BESTIARY}/families/beasts/Dire Wolf.md`);
    expect(lookedUp.resolvedFeatures?.map((f) => f.name)).toEqual(["Multiattack", "Claw"]);
    expect(lookedUp.roleplayBaseline?.baseline.cr).toBe("1");
    const rendered = renderLookup(lookedUp);
    expect(rendered).toContain("## Resolved Features");
    expect(rendered).toContain("## Roleplay & CR Baseline");
    expect(rendered).toContain("Recommended 3-Round Rotation");
  });

  it("audits every authored rank and theme on consolidated stat.monster notes with per-variant source", async () => {
    const { root } = makeVault();
    const mageNote = [
      "---",
      "aliases:",
      '  - "Mage Apprentice"',
      '  - "Frost Mage"',
      'source: From **Tales of the Valiant** "Monster Vault" by **Kobold Press**.',
      "---",
      "# Mage",
      "```rpg stat.monster",
      'name: "Mage"',
      'type: "Medium Humanoid"',
      'cr: "1"',
      'role: "soldier"',
      "stats:",
      '  ac: "14"',
      '  hp: "39"',
      '  speed: "30 ft."',
      "abilities:",
      "  str: 2",
      "  dex: 2",
      "  con: 2",
      "  int: 0",
      "  wis: 0",
      "  cha: 0",
      "ranks:",
      '  "1":',
      '    name: "Mage"',
      '    label: "Mage"',
      '  "2":',
      '    name: "Mage Apprentice"',
      '    label: "Senior"',
      "    stats:",
      '      ac: "14"',
      '      hp: "20"',
      '      speed: "30 ft."',
      "features:",
      '  - ref: "@[[Traits]]#Multiattack"',
      '  - ref: "@[[Traits]]#Claw"',
      "themes:",
      "  Frost:",
      '    name: "Frost Mage"',
      '    cr: "1"',
      "    source: 'From **D&D 5e** \"Deep Magic\" by **Kobold Press** and adapted to **Tales of the Valiant**.'",
      "    stats:",
      '      ac: "13"',
      '      hp: "20"',
      '      speed: "30 ft."',
      "    features:",
      '      - ref: "@[[Traits]]#Weak Scratch"',
      "```",
    ].join("\n");
    const magePath = join(root, `${BESTIARY}/npcs/Mage.md`);
    mkdirSync(join(root, `${BESTIARY}/npcs`), { recursive: true });
    writeFileSync(magePath, mageNote, "utf8");

    const ctx = boot(root);
    const all = (await simBalance(ctx, opts("balance", "Mage", "--brief"))).doc as {
      monsters: number;
      list: Array<{ monster: string; cr: string; source: string; status: string }>;
    };
    expect(all.monsters).toBe(3);
    expect(all.list.map((x) => x.monster).sort()).toEqual(["Frost Mage", "Mage", "Mage Apprentice"]);
    expect(all.list.find((x) => x.monster === "Frost Mage")?.source).toBe("kobold-5e");

    const single = (await simBalance(ctx, opts("balance", "Frost Mage", "--brief"))).doc as {
      monsters: number;
      list: Array<{ monster: string }>;
    };
    expect(single.monsters).toBe(1);
    expect(single.list[0].monster).toBe("Frost Mage");
  });
});
