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
});
