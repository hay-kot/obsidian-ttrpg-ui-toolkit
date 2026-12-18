import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { logBlocksOf } from "lib/domains/session-log/log-blocks";
import { boot, type Ctx } from "../app";
import { logBody } from "../commands/blocks";
import { forkLine, listLines, packSession, switchLine, unpackSession } from "../session/lines";
import { manifest } from "../session/manifest";
import { appendToFence, setFrontmatter } from "../write";
import { unzip, zip } from "../zip";
import { fightsWithoutXp, gmMode, type GmOptions, gmPlay, gmPrep, gmReveal, gmRoll, gmSay, takenAs } from "./commands";
import { consult } from "./consult";
import { readNotebook } from "./notebook";
import { findCard, playCard, rollDice, slotsOf, withoutPrefix } from "./play";
import { loadScreen, type Screen } from "./screen";

/** A die that always shows the same share of its faces. */
const fixed = (share: number) => () => share;

const OPTIONS: GmOptions = {
  set: [],
  pick: [],
  dry: false,
  nth: 1,
  attach: [],
  hex: [],
  note: [],
  dice: false,
  all: false,
};

function vault(): string {
  const root = mkdtempSync(join(tmpdir(), "rpg-gm-"));
  const put = (path: string, text: string) => {
    mkdirSync(join(root, path, ".."), { recursive: true });
    writeFileSync(join(root, path), text);
  };
  put(
    "game/binder/One.md",
    '---\npcs:\n  - "[[Ana]]"\n---\n# One\n```rpg log\n=> S01 The road\n=> They set out.\n```\n'
  );
  put("game/party/characters/Ana.md", "# Ana\nCarries [[Rope]].\n");
  put("game/party/items/Rope.md", "# Rope\n");
  put("game/party/items/Lamp.md", "# Lamp\n");
  put(
    "game/books/Rules.md",
    "# Rules\n## Falling\nA creature that falls takes 1d6 damage for each 10 feet.\n## Swimming\nWater is wet.\n"
  );
  return root;
}

describe("zip", () => {
  it("reads back what it wrote", () => {
    const files = [
      { path: "vault/a note.md", data: Buffer.from("héllo\n".repeat(200)) },
      { path: "state.json", data: Buffer.from("{}") },
    ];
    const back = unzip(zip(files));
    expect(back.map((f) => f.path)).toEqual(files.map((f) => f.path));
    expect(back[0].data.equals(files[0].data)).toBe(true);
  });
});

describe("writing a note", () => {
  it("adds lines at the end of the nth block, before trailing blanks", () => {
    const text = "x\n```rpg log\na\n```\n```rpg log\nb\n\n```\ny";
    expect(appendToFence(text, "log", 2, ["c"])).toBe("x\n```rpg log\na\n```\n```rpg log\nb\nc\n\n```\ny");
    expect(() => appendToFence(text, "log", 3, ["c"])).toThrow();
  });
  it("sets a frontmatter key", () => {
    expect(setFrontmatter("---\na: 1\n---\nbody", "gm-mode", "open")).toBe("---\na: 1\ngm-mode: open\n---\nbody");
    expect(setFrontmatter("---\ngm-mode: open\n---\nbody", "gm-mode", "secret")).toBe(
      "---\ngm-mode: secret\n---\nbody"
    );
    expect(setFrontmatter("body", "gm-mode", "open")).toBe("---\ngm-mode: open\n---\nbody");
  });
});

describe("dice", () => {
  it("rolls, keeps and compares", () => {
    expect(rollDice("2d6+3", undefined, fixed(0.5))).toBe("d: 2d6+3=[4,4]=11");
    expect(rollDice("2d20kh1+6 vs 13", "Attack", fixed(0.5))).toBe("d: Attack | 2d20kh1+6=[11,11]=17 vs 13 -> Success");
    expect(rollDice("2d6+1d4", undefined, fixed(0.5))).toBe("d: 2d6+1d4=11 (2d6: 4,4)");
    expect(rollDice("d20+5 vs 14", "Attack", fixed(0.5))).toBe("d: Attack | d20+5=16 vs 14 -> Success");
    // A multiplier on the whole roll: hundreds of copper, written as the product.
    expect(rollDice("2d10*100", "Copper", fixed(0.5))).toBe("d: Copper | 2d10*100=[6,6]=1200");
    expect(rollDice("1d10 x 25", undefined, fixed(0.5))).toBe("d: 1d10*25=150");
    expect(rollDice("d20-1 vs DC 15", undefined, fixed(0))).toBe("d: d20-1=0 vs DC 15 -> Failure");
    expect(() => rollDice("a lot", undefined)).toThrow();
    expect(() => rollDice("7", undefined)).toThrow();
    expect(takenAs("d: Piercing damage | 1d8+4=9", "half")).toBe("d: Piercing damage | 1d8+4=9 -> 4 (halved)");
    expect(takenAs("d: Fire damage | 2d6=[4,4]=8", "double")).toBe("d: Fire damage | 2d6=[4,4]=8 -> 16 (doubled)");
    expect(() => takenAs("d: Attack | d20+4=18 vs 13 -> Success", "half")).toThrow();
  });

  it("sets a roll by hand: the faces given, or faces chosen to reach a total, marked in the label", () => {
    expect(rollDice("d20+5 vs DC 14", "Talon · Stealth", fixed(0.5), { total: 17 })).toBe(
      "d: Talon · Stealth (by hand) | d20+5=17 vs DC 14 -> Success"
    );
    expect(rollDice("2d6+3", undefined, fixed(0.5), { faces: [6, 2] })).toBe("d: (by hand) | 2d6+3=[6,2]=11");
    // Kept dice reach the total; a dropped die is no better than them.
    for (let seed = 0; seed < 20; seed++) {
      const rng = fixed(seed / 20);
      const line = rollDice("2d20kh1+6 vs 13", "Attack", rng, { total: 9 });
      expect(line).toMatch(/=\[(3,1|1,3)\]=9 vs 13 -> Failure$/);
      const many = rollDice("3d6+1d4-1", "Damage", rng, { total: 12 });
      expect(many).toMatch(/=12 \(3d6: \d,\d,\d\)$/);
    }
    expect(rollDice("2d20kl1", undefined, fixed(0.2), { total: 4 })).toMatch(/\[(4,20|20,4)\]=4/);
    expect(rollDice("2d10*100", "Copper", fixed(0.5), { total: 1500 })).toMatch(/=1500$/);
    expect(() => rollDice("d20+5", undefined, fixed(0.5), { total: 26 })).toThrow(/rolls 6 to 25/);
    expect(() => rollDice("2d10*100", undefined, fixed(0.5), { total: 150 })).toThrow(/multiplied by 100/);
    expect(() => rollDice("2d6", undefined, fixed(0.5), { faces: [7, 1] })).toThrow(/not a face of a d6/);
    expect(() => rollDice("2d6", undefined, fixed(0.5), { faces: [3] })).toThrow(/rolls 2 dice/);
  });
});

describe("a card played", () => {
  const screen: Screen = {
    note: "GM.md",
    features: [],
    ctx: {} as Screen["ctx"],
    cards: [
      {
        name: "Wander",
        stack: "Table",
        template: "? What crosses the road? ({{where:Forest|Hills}})\ntbl: Wandering d20=\n=> {{result?}}",
      },
      { name: "Mark", stack: "Scene", template: "=> Focus: {{thread}}" },
      { name: "Move", stack: "Scene", template: "? [CF{{cf:+1|-1}}] Next?" },
      { name: "Open", stack: "Scene", template: "=> S{{n}} {{title}}" },
    ],
  };
  it("takes a scene number with or without its S", () => {
    expect(playCard(screen, findCard(screen, "Open"), "", { n: "S22", title: "On" }, []).lines).toEqual(["=> S22 On"]);
    expect(playCard(screen, findCard(screen, "Open"), "", { n: "22", title: "On" }, []).lines).toEqual(["=> S22 On"]);
    expect(withoutPrefix("=> S{{n}} {{title}}", "title", "Sunrise")).toBe("Sunrise");
    expect(withoutPrefix("=> S{{n}} {{title}}", "n", "s7a")).toBe("7a");
  });
  it("keeps a signed option's sign", () => {
    expect(playCard(screen, findCard(screen, "Move"), "", { cf: "-1" }, []).lines).toEqual(["? [CF-1] Next?"]);
    expect(playCard(screen, findCard(screen, "Move"), "", { cf: "+1" }, []).lines).toEqual(["? [CF+1] Next?"]);
  });
  it("takes a slot's option by its beginning and rolls the dice itself", () => {
    const played = playCard(screen, findCard(screen, "wander"), "", { where: "for" }, [], fixed(0.5));
    expect(played.lines).toEqual(["? What crosses the road? (Forest)", "tbl: Wandering d20=11"]);
  });
  it("holds back what the rolls come to", () => {
    const played = playCard(screen, findCard(screen, "Wander"), "", { where: "Hills" }, []);
    expect(played.conclusions).toEqual(["=> <result>"]);
  });
  it("asks for what it needs", () => {
    expect(() => playCard(screen, findCard(screen, "Wander"), "", {}, [])).toThrow(/--set where=<Forest\|Hills>/);
    expect(() => playCard(screen, findCard(screen, "Mark"), "", {}, [])).toThrow(/--set thread/);
    expect(() => playCard(screen, findCard(screen, "Wander"), "", { where: "Sea" }, [])).toThrow(/not one of/);
    expect(() => findCard(screen, "Nothing")).toThrow();
    expect(slotsOf(findCard(screen, "Wander")).map((s) => s.name)).toEqual(["where", "result"]);
  });
});

describe("the notebook and the log", () => {
  it("keeps prep hidden until revealed, and moves with the mode", async () => {
    const root = vault();
    let ctx: Ctx = boot(root);
    await gmPrep(ctx, "One", "Bandits at the ford", {
      ...OPTIONS,
      note: ["They want the toll."],
      when: "the party reaches the river",
    });
    await gmRoll(ctx, "One", "d20+2 vs 12", { ...OPTIONS, into: "Bandits at the ford", label: "Lookout" });
    const hidden = join(root, "game/binder/.gm/One.md");
    expect(readFileSync(hidden, "utf8")).toMatch(
      /\(note: They want the toll\.\)\nd: Lookout \| d20\+2=\d+ vs 12 -> (Success|Failure)/
    );
    expect(readNotebook(ctx, ctx.note("One")).prep[0]).toMatchObject({
      title: "Bandits at the ford",
      status: "idea",
      when: "the party reaches the river",
    });
    // Obsidian (and the vault the CLI reads) does not see the hidden notebook.
    expect(ctx.vault.getFileByPath("game/binder/.gm/One.md")).toBeNull();

    await gmReveal(ctx, "One", "Bandits at the ford", OPTIONS);
    expect(readFileSync(join(root, "game/binder/One (GM).md"), "utf8")).toContain("### Bandits at the ford");
    expect(readNotebook(ctx, ctx.note("One")).prep).toHaveLength(0);

    await gmPrep(ctx, "One", "A storm", { ...OPTIONS, status: "ready" });
    await gmMode(ctx, "One", "open");
    ctx = boot(root);
    expect(existsSync(hidden)).toBe(false);
    expect(readNotebook(ctx, ctx.note("One")).prep.map((p) => p.title)).toEqual(["Bandits at the ford", "A storm"]);
  });

  it("writes lines to the log, and refuses a roll typed by hand", async () => {
    const root = vault();
    const ctx = boot(root);
    await expect(gmSay(ctx, "One", "d: Attack | d20+5=19", OPTIONS)).rejects.toThrow(/holds a roll/);
    await expect(gmRoll(ctx, "One", "d20", OPTIONS)).rejects.toThrow(/--into/);
    await gmSay(ctx, "One", "=> Rain began.", OPTIONS);
    await gmRoll(boot(root), "One", "d20", { ...OPTIONS, into: "log" });
    const text = readFileSync(join(root, "game/binder/One.md"), "utf8");
    expect(text).toMatch(/=> They set out\.\n=> Rain began\.\nd: d20=\d+\n```/);
    expect(existsSync(join(root, ".rpg-backups/cli"))).toBe(true);
  });

  it("puts a roll with its action's rolls, before the outcome already written", async () => {
    const root = vault();
    await gmSay(boot(root), "One", "@(Ana) Climbs the wall\n=> She went up.\n@(Bo) Waits\n=> He waited.", OPTIONS);
    await gmRoll(boot(root), "One", "d20+2 vs 12", { ...OPTIONS, label: "Ana · Athletics", after: "@Ana" });
    await gmRoll(boot(root), "One", "d20", { ...OPTIONS, label: "Ana · second", after: "@Ana" });
    await gmRoll(boot(root), "One", "d20", { ...OPTIONS, label: "Bo · last action", after: "@" });
    const text = readFileSync(join(root, "game/binder/One.md"), "utf8");
    expect(text).toMatch(
      /@\(Ana\) Climbs the wall\nd: Ana · Athletics \| [^\n]+\nd: Ana · second \| [^\n]+\n=> She went up\.\n@\(Bo\) Waits\nd: Bo · last action \| [^\n]+\n=> He waited\./
    );
    await expect(gmRoll(boot(root), "One", "d20", { ...OPTIONS, after: "@Cy" })).rejects.toThrow(/No action of Cy/);
  });

  it("say --dry writes nothing; say --after puts the lines after that block or line", async () => {
    const root = vault();
    const note = () => readFileSync(join(root, "game/binder/One.md"), "utf8");
    await gmSay(boot(root), "One", "@(Ana) Climbs the wall\n=> She went up.\n=> The top was bare.", OPTIONS);
    const before = note();
    const dry = await gmSay(boot(root), "One", "=> Not this.", { ...OPTIONS, dry: true, after: "b2.2" });
    expect(dry.text).toMatch(/Not written \(--dry\); they would go after b2\.2/);
    expect(note()).toBe(before);
    const climb = logBlocksOf(logBody(boot(root), "game/binder/One.md").body).find((b) => /Climbs/.test(b.lines[0]));
    expect(climb).toBeTruthy();
    await gmSay(boot(root), "One", "=> Halfway, a stone gave.", { ...OPTIONS, after: `${climb!.id}.2` });
    expect(note()).toMatch(/=> She went up\.\n=> Halfway, a stone gave\.\n=> The top was bare\./);
  });
});

describe("consulting the books", () => {
  it("finds the passage under its heading", () => {
    const found = consult(boot(vault()), "falling damage");
    expect(found[0]).toMatchObject({ note: "game/books/Rules.md", heading: "Falling" });
    expect(consult(boot(vault()), "falling", { under: ["party"] })).toEqual([]);
  });
});

describe("a session's lines", () => {
  it("names what play changes: the session and everything under the party's folder", () => {
    const m = manifest(boot(vault()), "One");
    expect(m.play).toEqual([
      "game/binder/One.md",
      "game/party/characters/Ana.md",
      "game/party/items/Lamp.md",
      "game/party/items/Rope.md",
    ]);
  });

  it("forks, switches back and forth, and packs", async () => {
    const root = vault();
    const original = readFileSync(join(root, "game/binder/One.md"), "utf8");
    forkLine(boot(root), "One", "Trial run");
    await gmSay(boot(root), "One", "=> A different road.", OPTIONS);
    await gmPrep(boot(root), "One", "Ambush", OPTIONS);
    writeFileSync(join(root, "game/party/characters/Ana.md"), "# Ana\nLevel 2.\n");

    switchLine(boot(root), "One", "main");
    expect(readFileSync(join(root, "game/binder/One.md"), "utf8")).toBe(original);
    expect(readFileSync(join(root, "game/party/characters/Ana.md"), "utf8")).toContain("Carries");
    expect(existsSync(join(root, "game/binder/.gm/One.md"))).toBe(false);

    switchLine(boot(root), "One", "trial-run");
    expect(readFileSync(join(root, "game/binder/One.md"), "utf8")).toContain("A different road.");
    expect(readFileSync(join(root, "game/party/characters/Ana.md"), "utf8")).toContain("Level 2");
    expect(existsSync(join(root, "game/binder/.gm/One.md"))).toBe(true);
    expect(listLines(boot(root), "One")).toMatch(/\*\*trial-run\*\* \(in the vault\)/);
    expect(() => forkLine(boot(root), "One", "trial run")).toThrow(/already/);

    const out = join(root, "pack.zip");
    packSession(boot(root), "One", { out });
    switchLine(boot(root), "One", "main");
    expect(() => unpackSession(boot(root), out, false)).toThrow(/differ/);
    unpackSession(boot(root), out, true);
    expect(readFileSync(join(root, "game/binder/One.md"), "utf8")).toContain("A different road.");
  });
});

// The real GM Screen, when the testing vault is beside the plugin (as in CI).
const VAULT = process.env.RPG_VAULT_ROOT ?? resolve(__dirname, "../../../../testing-vault");
const SESSION = "tales-of-the-valiant/binder/01. Journey to Wisdom's Path.md";

describe.skipIf(!existsSync(join(VAULT, SESSION)))("the vault's GM Screen", () => {
  it("plays its cards with what they roll read out", async () => {
    const ctx = boot(VAULT);
    const screen = (await loadScreen(ctx, ctx.note(SESSION)))!;
    expect(screen.cards.length).toBeGreaterThan(20);
    const name = playCard(
      screen,
      findCard(screen, "Name Generator"),
      "",
      { subject: "the guide", style: "Dwarven", kind: "Masculine name" },
      []
    );
    expect(name.lines.join("\n")).toMatch(/\+ Name: @pick\(Start=1\+Ending=2\) -> \S+/);
    expect(name.conclusions).toEqual(["=> the guide is named <result>"]);
    const event = playCard(screen, findCard(screen, "Random Event"), "", { focus: "Roll" }, ["Actions"]);
    expect(event.lines.join("\n")).toMatch(/\+ Event Focus: d100=\d+ -> \S+/);
    expect(event.waiting).toEqual([]);
    const meaning = playCard(screen, findCard(screen, "Discover Meaning"), "", { question: "Why?" }, []);
    expect(meaning.waiting[0].options).toContain("Actions");
  });

  it("tests a new scene against the log's Chaos Factor, the card's own move included", async () => {
    const ctx = boot(VAULT);
    const screen = (await loadScreen(ctx, ctx.note(SESSION)))!;
    // The log stands at CF 3; the card moves it to 2; a d10 of 3 is over it: an Expected Scene.
    const played = playCard(
      screen,
      findCard(screen, "New Scene"),
      "=> S01 Start [CF-2]",
      { cf: "-1", scene: "the party walks on", n: "2", title: "On" },
      [],
      fixed(0.25)
    );
    expect(played.lines.join("\n")).toMatch(/Alterations: d10=3 vs CF -> .*Expected Scene/);
  });

  // An earlier scene test that came to an Interrupt Scene, with the Random Event it spawned. Read again at
  // the Chaos Factor of 1 the card lowers it to, that roll (d10=2) would be an Expected Scene and lose its lines.
  const INTERRUPTED = [
    "=> S01 Start [CF-3]",
    '? [CF+1] Does the "a" scene happen as expected?',
    "gen: Testing the Expected Scene",
    "  Alterations: d10=2 vs CF -> Interrupt Scene ...",
    "  Random Event: Event and Meaning tables",
    "  + Event Focus: d100=14 -> New NPC",
    "    + Characters: Any Character",
    "  + Event Meaning: [Actions/Descriptions/Elements - Actions]",
    "  + Actions 1: @[[Actions Meaning]]#action-01 d100=44 -> Fight",
    "  + Actions 2: @[[Actions Meaning]]#action-02 d100=89 -> Technology",
    "=> S02 Bram's Stretch",
    '? [CF-1] Does the "b" scene happen as expected?',
    "gen: Testing the Expected Scene",
    "  Alterations: d10=9 vs CF -> Expected Scene",
    "=> S03 Quiet",
  ].join("\n");

  it("writes a new scene when the Chaos Factor it lowers to would re-read an earlier roll differently", async () => {
    const ctx = boot(VAULT);
    const screen = (await loadScreen(ctx, ctx.note(SESSION)))!;
    // CF 2 before the card; the card moves it to 1.
    const set = { cf: "-1", scene: "x", n: "4", title: "On" };
    const played = playCard(screen, findCard(screen, "New Scene"), INTERRUPTED, set, [], fixed(0.5));
    expect(played.lines).toEqual([
      '? [CF-1] Does the "x" scene happen as expected?',
      "gen: Testing the Expected Scene",
      "  Alterations: d10=6 vs CF -> Expected Scene",
      "=> S4 On",
    ]);
  });

  it("keeps the dropdown pick of an Altered Scene when the card's lines are read again", async () => {
    const ctx = boot(VAULT);
    const screen = (await loadScreen(ctx, ctx.note(SESSION)))!;
    const set = { cf: "-1", scene: "x", n: "4", title: "On" };
    // d10=1 is at or under CF 1 and odd: an Altered Scene, which waits for its pick.
    const waiting = playCard(screen, findCard(screen, "New Scene"), INTERRUPTED, set, [], fixed(0.01));
    expect(waiting.waiting).toHaveLength(1);
    const picked = playCard(screen, findCard(screen, "New Scene"), INTERRUPTED, set, ["Scene Adjustment"], fixed(0.01));
    expect(picked.waiting).toEqual([]);
    expect(picked.lines.join("\n")).toMatch(
      /Altered Scene \[[^\]]* - Scene Adjustment\]\n {2}\+ Scene Adjustment: d10=1 -> /
    );
  });

  it("answers a Fate Question at the log's Chaos Factor, in a copy of the session", async () => {
    const root = mkdtempSync(join(tmpdir(), "rpg-gm-real-"));
    mkdirSync(join(root, "binder"));
    writeFileSync(join(root, "binder/S.md"), `---\ngm: "[[GM]]"\n---\n\`\`\`rpg log\n=> S01 Start [CF-2]\n\`\`\`\n`);
    const tools = join(VAULT, "tales-of-the-valiant/gm-tools");
    writeFileSync(join(root, "binder/GM.md"), '---\ngm-tools:\n  - "[[Chaos Factor]]"\n  - "[[Fate Chart]]"\n---\n');
    writeFileSync(join(root, "binder/Chaos Factor.md"), readFileSync(join(tools, "dials/Chaos Factor.md")));
    writeFileSync(join(root, "binder/Fate Chart.md"), readFileSync(join(tools, "oracle/Fate Chart.md")));
    const r = await gmPlay(boot(root), "S", "Fate Question", {
      ...OPTIONS,
      set: ["question=Is it raining?", "odds=likely"],
      into: "The weather",
    });
    const value = r.value as { lines: string[]; reads: string[] };
    expect(value.lines[0]).toBe("? [CF:3] Is it raining?");
    expect(value.lines[1]).toMatch(/^o: Fate Chart \(Likely\) d100=\d+ -> (Yes|No)/);
    expect(value.reads[0]).toMatch(/against 35 \(Likely, Chaos Factor 3\)/);
  });
});

describe("a session with several logs", () => {
  it("is read and written at its last log unless --log names another", async () => {
    const root = mkdtempSync(join(tmpdir(), "rpg-gm-logs-"));
    mkdirSync(join(root, "binder"));
    const fence = (line: string) => `\`\`\`rpg log\n${line}\n\`\`\`\n`;
    writeFileSync(join(root, "binder/S.md"), `# S\n${fence("=> First day.")}\n${fence("=> Second day.")}`);
    await gmSay(boot(root), "S", "=> Later.", { ...OPTIONS, nth: 0 });
    await gmSay(boot(root), "S", "=> Back then.", OPTIONS);
    const text = readFileSync(join(root, "binder/S.md"), "utf8");
    expect(text).toContain("=> Second day.\n=> Later.");
    expect(text).toContain("=> First day.\n=> Back then.");
  });
});

describe("the GM's end of the GM link", () => {
  it("prints the link, reads the player's turn after a pull, and gives the turn back", async () => {
    const { execFileSync } = await import("node:child_process");
    const { giveTurn, tableLink, takeTurn } = await import("../session/table");
    const { parseGmLink, tablePath } = await import("lib/domains/gm-link/link");
    const root = vault();
    const git = (...args: string[]) =>
      execFileSync(
        "git",
        ["-C", root, "-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", ...args],
        { encoding: "utf8" }
      ).trim();
    git("init", "-q", "-b", "play");
    git("remote", "add", "origin", "https://github.com/someone/vault.git");
    git("add", "-A");
    git("commit", "-q", "-m", "start");
    const base = git("rev-parse", "HEAD");

    const link = parseGmLink((tableLink(boot(root), "One", 7).value as { link: string }).link);
    expect(link).toEqual({ repo: "someone/vault", branch: "play", session: "game/binder/One.md", pr: 7 });
    expect(takeTurn(boot(root), "One").text).toMatch(/No turn has been handed over/);

    // The player's hand-over, as the plugin commits it.
    const note = join(root, "game/binder/One.md");
    writeFileSync(
      note,
      readFileSync(note, "utf8").replace(
        "=> They set out.",
        "=> They set out.\n@(Ana) Climbs the ridge\nd: Athletics | d20+3=17"
      )
    );
    mkdirSync(join(root, tablePath("game/binder/One.md"), ".."), { recursive: true });
    writeFileSync(
      join(root, tablePath("game/binder/One.md")),
      JSON.stringify({ rev: 0, turn: "gm", message: "Up we go.", base })
    );
    const taken = takeTurn(boot(root), "One").value as { added: string[]; message: string };
    expect(taken.message).toBe("Up we go.");
    expect(taken.added).toEqual(["@(Ana) Climbs the ridge", "d: Athletics | d20+3=17"]);

    expect(() => giveTurn(boot(root), "One", "")).toThrow(/what the player reads/);
    expect(giveTurn(boot(root), "One", "The ridge holds.").value).toMatchObject({
      rev: 1,
      turn: "player",
      gm: "The ridge holds.",
    });
    expect(() => giveTurn(boot(root), "One", "Again.")).toThrow(/player's already/);
    expect(takeTurn(boot(root), "One").text).toMatch(/player's turn \(rev 1\)/);
  });
});

describe("seededRng", () => {
  it("gives the same dice for the same seed", async () => {
    const { seededRng } = await import("./commands");
    const a = seededRng(42);
    const b = seededRng(42);
    expect([a(), a(), a()]).toEqual([b(), b(), b()]);
    expect(rollDice("1d10", undefined, seededRng(7))).toBe(rollDice("1d10", undefined, seededRng(7)));
  });
});

describe("fightsWithoutXp", () => {
  it("names each closed fight with no XP tag before the next fight or scene", () => {
    const text = [
      "```rpg log",
      "[COMBAT: Ford]",
      "@(Ana) Hits",
      "[/COMBAT]",
      "=> Done. [Ana/XP+50]",
      "=> S02 Road",
      "[COMBAT: Bridge]",
      "[/COMBAT]",
      "=> Quiet.",
      "=> S03 Hill",
      "=> Later. [Ana/XP+25]",
      "[COMBAT: Still going]",
      "```",
    ].join("\n");
    expect(fightsWithoutXp(text)).toEqual(["Bridge"]);
  });
});
