import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { runCli } from "../cli";

describe("rpg world CLI", () => {
  it("prints scoped help for `rpg world --help`", async () => {
    const out: string[] = [];
    const err: string[] = [];
    const code = await runCli(["world", "--help"], {
      out: (s) => out.push(s),
      err: (s) => err.push(s),
    });
    expect(code).toBe(0);
    expect(err).toHaveLength(0);
    expect(out.join("\n")).toContain("rpg world");
  });

  it("audits a temporary vault read-only in Markdown, JSON, and HTML modes", async () => {
    const vaultDir = mkdtempSync(join(tmpdir(), "rpg-world-test-"));
    try {
      const realmDir = join(vaultDir, "atlas", "sample", "realms");
      mkdirSync(realmDir, { recursive: true });
      writeFileSync(
        join(realmDir, "Aldmark.md"),
        [
          "# Realm",
          "Aldmark spans 4 hexes.",
          "## Population",
          "- [I] **Capital**: [[Highford]] – 25,000 people.",
          "- [I] **Rural**: 40,000 people",
          "- [I] **Urban**: 5,000 people",
          "## Politics",
          "Aldmark is ruled by [[Duke Corin]].",
        ].join("\n"),
        "utf8"
      );

      const outJson: string[] = [];
      const errJson: string[] = [];
      const htmlPath = join(vaultDir, "audit-out", "index.html");
      const code = await runCli(["--vault", vaultDir, "world", "audit", "atlas/sample", "--json", "--html", htmlPath], {
        out: (s) => outJson.push(s),
        err: (s) => errJson.push(s),
      });
      expect(code).toBe(0);
      expect(errJson).toHaveLength(0);
      const parsed = JSON.parse(outJson.join("\n")) as { scannedNotes: number; findings: Array<{ id: string }> };
      expect(parsed.scannedNotes).toBe(1);
      expect(parsed.findings.some((f) => f.id === "island-urban-ceiling-aldmark")).toBe(true);
    } finally {
      rmSync(vaultDir, { recursive: true, force: true });
    }
  });

  it("supports --level for 1-mile local maps, scans companion folders, and skips .gm dot-folders", async () => {
    const vaultDir = mkdtempSync(join(tmpdir(), "rpg-world-local-"));
    try {
      const settlementsDir = join(vaultDir, "sys", "atlas", "slitters", "caulkin", "settlements");
      const regionsDir = join(vaultDir, "sys", "atlas", "slitters", "caulkin", "regions");
      const peopleDir = join(vaultDir, "sys", "atlas", "slitters", "people");
      const secretGmDir = join(vaultDir, "sys", "atlas", "slitters", "caulkin", ".gm");
      const pantheonDir = join(vaultDir, "sys", "worldbuilding", "pantheon", "slitters");
      mkdirSync(settlementsDir, { recursive: true });
      mkdirSync(regionsDir, { recursive: true });
      mkdirSync(peopleDir, { recursive: true });
      mkdirSync(secretGmDir, { recursive: true });
      mkdirSync(pantheonDir, { recursive: true });

      writeFileSync(
        join(regionsDir, "Pointy Woods.md"),
        [
          "```rpg map",
          "grid: hex",
          "title: Pointy Woods",
          "scale: 30 mi",
          "view: { level: 2, at: [48, -106], zoom: 2 }",
          "---",
          "level 2:",
          "100m:",
          "  * t(48,-106): farm[lush]",
          "  * m(48,-106): pin[red] (Brambleford) [[Brambleford]]",
          "```",
        ].join("\n"),
        "utf8"
      );
      writeFileSync(
        join(settlementsDir, "Brambleford.md"),
        "# A Hamlet\nAround 330 live there. Pilgrims climb to Eldath temple.\n",
        "utf8"
      );
      writeFileSync(join(peopleDir, "Cleric Harold.md"), "Tends graves; his sister was mailed by it.\n", "utf8");
      writeFileSync(join(pantheonDir, "The Emberbond.md"), "Worships [[Aderyn, the Fuel]].\n", "utf8");
      writeFileSync(
        join(secretGmDir, "Secret Notebook.md"),
        "Eldath secret prep that must never be scanned.\n",
        "utf8"
      );

      const outJson: string[] = [];
      const errJson: string[] = [];
      const code = await runCli(
        [
          "--vault",
          vaultDir,
          "world",
          "audit",
          "sys/atlas/slitters/caulkin",
          "--map",
          "Pointy Woods",
          "--level",
          "2",
          "--json",
        ],
        {
          out: (s) => outJson.push(s),
          err: (s) => errJson.push(s),
        }
      );
      expect(code).toBe(0);
      expect(errJson).toHaveLength(0);
      const parsed = JSON.parse(outJson.join("\n")) as {
        scaleMiles: number;
        scannedNotes: number;
        findings: Array<{ id: string; notePaths: string[] }>;
      };
      expect(parsed.scaleMiles).toBe(1);
      expect(parsed.scannedNotes).toBe(4);
      expect(parsed.findings.some((f) => f.id === "local-pantheon-drift")).toBe(true);
      expect(parsed.findings.some((f) => f.id === "local-npc-and-orphan-slips")).toBe(true);
      for (const f of parsed.findings) {
        expect(f.notePaths.every((p) => !p.includes("/.gm/"))).toBe(true);
      }
    } finally {
      rmSync(vaultDir, { recursive: true, force: true });
    }
  });
});
