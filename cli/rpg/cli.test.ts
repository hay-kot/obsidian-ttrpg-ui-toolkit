import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { boot } from "./app";
import { runCli } from "./cli";
import { CHARACTER_HELP, GM_HELP, HANDOFF_HELP, LOG_HELP, MAP_HELP, ROOT_HELP, SESSION_HELP, VTT_HELP } from "./help";
import { CATALOG_HELP, SIM_HELP, SPELL_HELP, STATBLOCK_HELP } from "./sim/flags";

function makeFixtureVault(): string {
  const root = mkdtempSync(join(tmpdir(), "rpg-cli-tree-"));
  const put = (rel: string, text: string) => {
    const full = join(root, rel);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, text, "utf8");
  };

  put("tales-of-the-valiant/config/index.ts", "export default {};\n");
  put(
    "tales-of-the-valiant/compendium/rules/Long Rest.md",
    "# Long Rest\n\n## Regaining Hit Dice\nAt the end of a long rest, a character regains all lost HP and up to half their Hit Dice.\n"
  );
  put(
    "tales-of-the-valiant/worldbuilding/spells/Fire Bolt.md",
    [
      "# Fire Bolt",
      "```rpg spell",
      "circle: Cantrip",
      'range: "120 feet"',
      'duration: "Instantaneous"',
      "---",
      "Make a ranged spell attack against the target. On a hit, the target takes 1d10 fire damage.",
      "```",
      "",
    ].join("\n")
  );
  put(
    "tales-of-the-valiant/worldbuilding/bestiary/families/beasts/Wolf.md",
    [
      "# Wolf",
      "```rpg stat.monster",
      'name: "Wolf"',
      'type: "Medium Beast"',
      'cr: "1/4"',
      "stats:",
      '  ac: "13"',
      '  hp: "11 (2d8 + 2)"',
      '  speed: "40 ft."',
      "abilities: { str: 1, dex: 2, con: 1, int: -4, wis: 1, cha: -2 }",
      "features:",
      '  - name: "Bite"',
      "    type: action",
      '    text: "*Melee Weapon Attack:* +4 to hit, reach 5 ft., one target. *Hit:* 7 (2d4 + 2) piercing damage."',
      "```",
      "",
    ].join("\n")
  );
  put(
    "tales-of-the-valiant/worldbuilding/traits/features/Companion Traits.md",
    [
      "# Companion Traits",
      "```rpg feature.details",
      'id: "Keen Hearing"',
      'name: "Keen Hearing"',
      "---",
      "The companion has advantage on WIS (Perception) checks that rely on hearing.",
      "```",
      "",
    ].join("\n")
  );
  put(
    "tales-of-the-valiant/worldbuilding/bestiary/creatures/companions/Axolotl º.md",
    [
      "# Axolotl",
      "```rpg stat.companion",
      'name: "Axolotl"',
      'type: "Tiny Beast"',
      'hit_dice: "2d4"',
      "companion:",
      '  rarity: "Rare"',
      '  taming: "Easy"',
      "  starting_bond: 8",
      "stats:",
      '  ac: "11"',
      '  hp: "11 (2d4 + 6)"',
      '  speed: "5 ft., swim 25 ft."',
      "scores: { str: 5, dex: 13, con: 16, int: 2, wis: 13, cha: 8 }",
      "abilities: { str: -3, dex: 1, con: 3, int: -4, wis: 1, cha: -1 }",
      "features:",
      '  - ref: "@[[Companion Traits]]#Keen Hearing"',
      '  - name: "Bite"',
      "    type: action",
      '    text: "*Melee Weapon Attack:* +3 to hit, reach 5 ft., one target. *Hit:* 3 (1d4 + 1) piercing damage."',
      "```",
      "",
    ].join("\n")
  );
  put(
    "tales-of-the-valiant/adventuring/companions/Bubbles.md",
    [
      "# Bubbles",
      "```rpg stat.companion",
      'name: "Bubbles"',
      'base: "[[Axolotl º]]"',
      "adopted: true",
      'personality: "Energetic"',
      "bond: 12",
      "boons:",
      '  - "Toughened Hide"',
      "```",
      "",
    ].join("\n")
  );
  put(
    "tales-of-the-valiant/atlas/Woods.md",
    [
      "# Woods",
      "```rpg map",
      "grid: hex",
      "scale: 1 mi",
      "---",
      "100m:",
      "  * t(-3,-51): plains",
      "  * t(0,0): conifer-forest",
      "```",
      "",
    ].join("\n")
  );
  put(
    "tales-of-the-valiant/sessions/01. Two Logs.md",
    [
      "---",
      "pcs: []",
      "---",
      "# Session",
      "",
      "```rpg log",
      "=> S01 First Log Scene [Time: 08:00]",
      "=> Old entry in log one.",
      "```",
      "",
      "```rpg log",
      "=> S02 Active Second Log [Time: 12:00]",
      "@(Scout) Watch the road",
      "d: Scout · Perception | 1d20+4=[15]=19 vs DC 14 -> Success",
      "=> Fresh entry in log two.",
      "(note: Calm weather)",
      "=> A quiet afternoon passes.",
      "```",
      "",
    ].join("\n")
  );
  return root;
}

async function execCli(argv: string[], vault?: string) {
  let out = "";
  let err = "";
  const fullArgv = vault ? ["--vault", vault, ...argv] : argv;
  const code = await runCli(
    fullArgv,
    {
      out: (s) => (out += s),
      err: (s) => (err += s),
    },
    vault ? boot(vault) : undefined
  );
  return { code, out, err };
}

describe("rpg CLI command tree & scoped help", () => {
  it("prints scoped --help for root and every command group without booting a vault", async () => {
    expect((await execCli(["--help"])).out).toBe(ROOT_HELP);
    expect((await execCli(["statblock", "--help"])).out).toBe(STATBLOCK_HELP);
    expect((await execCli(["monster", "-h"])).out).toBe(STATBLOCK_HELP);
    expect((await execCli(["spell", "--help"])).out).toBe(SPELL_HELP);
    expect((await execCli(["sim", "--help"])).out).toBe(SIM_HELP);
    expect((await execCli(["catalog", "--help"])).out).toBe(CATALOG_HELP);
    expect((await execCli(["log", "--help"])).out).toBe(LOG_HELP);
    expect((await execCli(["map", "--help"])).out).toBe(MAP_HELP);
    expect((await execCli(["map", "vtt", "--help"])).out).toBe(VTT_HELP);
    expect((await execCli(["vtt", "--help"])).out).toBe(VTT_HELP);
    expect((await execCli(["gm", "--help"])).out).toBe(GM_HELP);
    expect((await execCli(["session", "--help"])).out).toBe(SESSION_HELP);
    expect((await execCli(["handoff", "--help"])).out).toBe(HANDOFF_HELP);
    expect((await execCli(["table", "--help"])).out).toBe(HANDOFF_HELP);
    expect((await execCli(["character", "--help"])).out).toBe(CHARACTER_HELP);
    expect((await execCli(["gm", "guide"])).out).toContain("# Running a session as its Game Master");
  });

  it("emits 1-line Moved-to redirects for relocated top-level and sim commands", async () => {
    for (const [args, target] of [
      [["blocks", "Note"], "rpg log blocks"],
      [["block", "Note", "b1"], "rpg log block|edit|move|explain"],
      [["time", "Note"], "rpg log time"],
      [["sim", "scale", "Wolf", "--cr", "2"], "rpg statblock scale"],
      [["sim", "balance", "Wolf"], "rpg statblock balance"],
      [["sim", "roles"], "rpg statblock roles"],
      [["sim", "spells"], "rpg spell rolls"],
      [["sim", "catalog", "list"], "rpg catalog"],
    ] as const) {
      const res = await execCli([...args]);
      expect(res.code).toBe(1);
      expect(res.err).toContain(target);
    }
  });

  it("rejects unknown or misplaced flags strictly with scoped help", async () => {
    const root = makeFixtureVault();
    const badChar = await execCli(["character", "Talon", "--prose"], root);
    expect(badChar.code).toBe(1);
    expect(badChar.err).toContain("--prose is not a flag of `rpg character`");
    expect(badChar.err).toContain(CHARACTER_HELP);

    const oldMapRender = await execCli(["map", "Woods", "--render", "out.svg"], root);
    expect(oldMapRender.code).toBe(1);
    expect(oldMapRender.err).toContain("rpg map render");
  });

  it("promotes consult and shelf to top-level while keeping gm aliases", async () => {
    const root = makeFixtureVault();
    const hit = await execCli(["consult", "Hit Dice", "--in", "compendium"], root);
    expect(hit.code, hit.err).toBe(0);
    expect(hit.out).toContain("Long Rest.md");

    const shelfAuto = await execCli(["shelf"], root);
    expect(shelfAuto.code, shelfAuto.err).toBe(0);
    expect(shelfAuto.out).toContain("tales-of-the-valiant/");

    const gmAlias = await execCli(["gm", "consult", "Hit Dice"], root);
    expect(gmAlias.code, gmAlias.err).toBe(0);
    expect(gmAlias.out).toContain("Long Rest.md");
  });

  it("defaults rpg log to the last log block (--log 1 selects the first) and runs log subcommands", async () => {
    const root = makeFixtureVault();
    const latest = await execCli(["log", "01. Two Logs"], root);
    expect(latest.code, latest.err).toBe(0);
    expect(latest.out).toContain("Active Second Log");
    expect(latest.out).not.toContain("First Log Scene");

    const first = await execCli(["log", "01. Two Logs", "--log", "1"], root);
    expect(first.code, first.err).toBe(0);
    expect(first.out).toContain("First Log Scene");

    const blocks = await execCli(["log", "blocks", "01. Two Logs", "--json"], root);
    expect(blocks.code, blocks.err).toBe(0);
    const parsedBlocks = JSON.parse(blocks.out) as { log: number; blocks: Array<{ id: string; kind: string }> };
    expect(parsedBlocks.log).toBe(2);
    expect(parsedBlocks.blocks.length).toBeGreaterThanOrEqual(3);
    const actionBlock = parsedBlocks.blocks.find((b) => b.kind === "action-group") ?? parsedBlocks.blocks[0];
    const lastBlock = parsedBlocks.blocks[parsedBlocks.blocks.length - 1];

    const explain = await execCli(["log", "explain", "01. Two Logs", actionBlock.id], root);
    expect(explain.code, explain.err).toBe(0);
    expect(explain.out).toContain("natural d20: 15");

    const edit = await execCli(["log", "edit", "01. Two Logs", lastBlock.id, "--tag", "Time: +30m"], root);
    expect(edit.code, edit.err).toBe(0);
    expect(readFileSync(join(root, "tales-of-the-valiant/sessions/01. Two Logs.md"), "utf8")).toContain("[Time: +30m]");

    const time = await execCli(["log", "time", "01. Two Logs"], root);
    expect(time.code, time.err).toBe(0);
    expect(time.out).toContain("12:30");
  });

  it("handles negative axial coordinates in rpg map --around under strict parseArgs", async () => {
    const root = makeFixtureVault();
    const mapRes = await execCli(["map", "Woods", "--around", "-3,-51", "--radius", "1"], root);
    expect(mapRes.code, mapRes.err).toBe(0);
    expect(mapRes.out).toContain("-3,-51");
  });

  it("runs rpg statblock and rpg spell with Markdown default and --json option", async () => {
    const root = makeFixtureVault();
    const scaledMd = await execCli(["statblock", "scale", "Wolf", "--cr", "2"], root);
    expect(scaledMd.code, scaledMd.err).toBe(0);
    expect(scaledMd.out).toContain("# Scale: Wolf (CR 1/4 → CR 2)");
    expect(scaledMd.out).toContain("```rpg stat.monster");

    const aliasJson = await execCli(["monster", "scale", "Wolf", "--cr", "+1", "--brief", "--json"], root);
    expect(aliasJson.code, aliasJson.err).toBe(0);
    expect(JSON.parse(aliasJson.out).base).toBe("Wolf");

    const spellMd = await execCli(["spell", "rolls", "tales-of-the-valiant/worldbuilding/spells"], root);
    expect(spellMd.code, spellMd.err).toBe(0);
    expect(spellMd.out).toContain("# Spell Rolls (1 scanned)");
    expect(spellMd.out).toContain("Fire Bolt");

    // Lookup evaluates both species and adopted stat.companion notes, resolving @[[...]]#Trait refs and Bond progression
    const speciesLookup = await execCli(["lookup", "Axolotl º", "--json"], root);
    expect(speciesLookup.code, speciesLookup.err).toBe(0);
    const speciesJson = JSON.parse(speciesLookup.out);
    expect(speciesJson.evaluatedCompanion.bond).toBe(8);
    expect(speciesJson.resolvedFeatures.some((f: { name: string }) => f.name === "Keen Hearing")).toBe(true);

    const adoptedLookup = await execCli(["lookup", "Bubbles"], root);
    expect(adoptedLookup.code, adoptedLookup.err).toBe(0);
    expect(adoptedLookup.out).toContain("## Evaluated Companion");
    expect(adoptedLookup.out).toContain("**Bubbles** (Tiny Beast) — Bond 12");
    expect(adoptedLookup.out).toContain("Active Bond Boons**: Toughened Hide");
    expect(adoptedLookup.out).toContain("+4 to hit");
  });

  it("writes to process.stdout by default even while muting console.log", async () => {
    const chunks: string[] = [];
    const origWrite = process.stdout.write.bind(process.stdout);
    process.stdout.write = ((chunk: string | Uint8Array) => {
      chunks.push(typeof chunk === "string" ? chunk : Buffer.from(chunk).toString("utf8"));
      return true;
    }) as typeof process.stdout.write;
    try {
      const code = await runCli(["--help"]);
      expect(code).toBe(0);
      expect(chunks.join("")).toContain("rpg — headless CLI over your RPG vault");
    } finally {
      process.stdout.write = origWrite;
    }
  });
});
