/**
 * Markdown renderer for `rpg world audit`.
 */

import { type WorldAuditReport } from "./types";

const SEVERITY_TAG: Record<string, string> = {
  ok: "[OK]",
  ask: "[ASK]",
  bad: "[CHECK]",
};

export function renderWorldAuditMarkdown(report: WorldAuditReport): string {
  const lines: string[] = [];
  lines.push(`# World Causality Audit (${report.root})`);
  lines.push(
    `Scanned **${report.scannedNotes}** notes${
      report.mapNote ? ` · Map: \`${report.mapNote}\` (${report.scaleMiles ?? 30} mi/hex)` : ""
    } · Total population: **${report.totalPopulation.toLocaleString()}** · Canon files modified: **0**`
  );
  lines.push("");

  if (report.realms.length > 0) {
    lines.push("## Realms");
    lines.push("| Realm | Capital | Rural | Other Urban | Total | Urban Share |");
    lines.push("|---|---|---:|---:|---:|---:|");
    for (const r of report.realms) {
      lines.push(
        `| **${r.name}** | ${r.capital ?? "—"} (${(r.capitalPop ?? 0).toLocaleString()}) | ${(
          r.ruralPop ?? 0
        ).toLocaleString()} | ${(r.urbanPop ?? 0).toLocaleString()} | ${r.totalPop.toLocaleString()} | ${
          r.urbanSharePct
        }% |`
      );
    }
    lines.push("");
  }

  lines.push(`## Findings (${report.findings.length}, smallest to largest blast radius)`);
  lines.push("");

  report.findings.forEach((f, idx) => {
    lines.push(
      `### #${idx + 1} ${SEVERITY_TAG[f.severity] ?? "[ASK]"} ${f.title} *(blast radius ${f.blastRadius}/5 · ${f.domain})*`
    );
    lines.push(`- **Notes:** ${f.notePaths.map((p) => `\`${p}\``).join(", ")}`);
    lines.push(`- **Expected:** ${f.expected}`);
    lines.push(`- **Measured:** ${f.measured}`);
    lines.push(`- **Benchmark:** ${f.benchmark}`);
    lines.push(`- **Recommended call:** ${f.verdict}`);
    lines.push(`- **Impact if changed:** ${f.impactIfChanged}`);
    if (f.imagePrompts && f.imagePrompts.length > 0) {
      for (const ip of f.imagePrompts) {
        lines.push(
          `- **Gemini image prompt (\`${ip.targetPath}\`):** [Open in Gemini](https://gemini.google.com/app?q=${encodeURIComponent(ip.prompt)}) — \`${ip.prompt}\``
        );
      }
    }
    lines.push(`- **Options:**`);
    for (const opt of f.options) {
      const prefix = opt.recommended && !opt.label.includes("(Recommended)") ? "**[Recommended]** " : "";
      lines.push(`  - ${prefix}${opt.label} — ${opt.summary}`);
    }
    lines.push("");
  });

  return lines.join("\n").trimEnd();
}
