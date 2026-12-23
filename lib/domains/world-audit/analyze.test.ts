import { describe, expect, it } from "vitest";
import { analyzeWorldAudit } from "./analyze";
import { renderWorldAuditFeedbackHtml } from "./render-html";
import { renderWorldAuditMarkdown } from "./render-md";
import { type WorldAuditInputNote, type WorldAuditMapSummary } from "./types";

const SAMPLE_NOTES: WorldAuditInputNote[] = [
  {
    path: "atlas/caulkin/Caulkin.md",
    name: "Caulkin",
    content: `# Cultural Basin\nOriginally dominated by [[Elf|Elves]]. Isolated Elven families remain now.\nFollow the [[The Emberbond]] religion.`,
  },
  {
    path: "atlas/caulkin/realms/Rindelbran.md",
    name: "Rindelbran",
    content: [
      "# Realm",
      "Rindelbran spans 52 hexes.",
      "## Population",
      "- [I] **Capital**: [[Borelhearth]] – Home to 100,000 people.",
      "- [I] **Rural**: 654,360 people",
      "- [I] **Urban**: 65,436 people",
      "\t- [+] The three largest towns are [[Treyfell]] (11,778 people), [[Port Bilegeld]] and [[Iselspear]] (each with 3,926 people).",
      "## Politics",
      "Dunlind is a hereditary monarchy, currently ruled by [[King Arawyn]] at [[Borelhearth]].",
      "- Duchy of [[Iselpass]]",
      "## Economy",
      "- [r] Mercenaries",
      "- [r] Textiles",
      "- [r] Bookbinding and papermaking expertise",
      "# Customs",
      "## Styles of Dress",
      "- **Unmarried Individuals**: Wears a purple doublet.",
      "## Ceremonies",
      "Rindelbran follows [[The Emberbond]] religion.",
    ].join("\n"),
  },
  {
    path: "atlas/caulkin/realms/Dunlind.md",
    name: "Dunlind",
    content: [
      "# Realm",
      "Dunlind encompasses 46 hexes inland.",
      "## Population",
      "- [I] **Capital**: [[Mervine]] – Home to 20,000 residents.",
      "- [I] **Rural**: Approximately 1,187,975 people",
      "- [I] **Urban**: Totals 118,797 people",
      "\t- [+] The three largest towns are [[Bulfen]] (21,383 people), [[Skalsooth]], and the [[Holy City of Featherbark]] (each with 7,127 people).",
      "## Politics",
      "Dunlind is a hereditary monarchy, currently ruled by [[Queen Ialyn]] from [[Mervine]].",
      "## Economy",
      "- [r] High-quality wool",
    ].join("\n"),
  },
  {
    path: "atlas/caulkin/realms/Guinzel.md",
    name: "Guinzel",
    content: [
      "# Realm",
      "Guinzel is a small island realm consisting of 3 hexes.",
      "## Population",
      "- [I] **Capital**: [[Eelkeat]] – 20,000 people.",
      "- [I] **Rural**: 58,425 people across 3 hexes.",
      "- [I] **Urban**: 5,842 people",
      "\t- [+] 3,505 on the major city [[Grinbeetle]]",
      "## Politics",
      "Guinzel is governed by the [[Safe Guidance Group]].",
    ].join("\n"),
  },
  {
    path: "atlas/caulkin/settlements/Holy City of Featherbark.md",
    name: "Holy City of Featherbark",
    content: `# City\nHouses over 7,127 people, fed by 35,000 acres of arable land.`,
  },
  {
    path: "atlas/caulkin/history/The Barel Curse.md",
    name: "The Barel Curse",
    content: `# Event\n50 years ago, the [[Barelgrove]] was leveled with water.`,
  },
  {
    path: "atlas/caulkin/history/Grand Revolt on Ihwa Empire.md",
    name: "Grand Revolt on Ihwa Empire",
    content: `# Event\nMarks start of the current era after centuries passed.`,
  },
];

const SAMPLE_MAP: WorldAuditMapSummary = {
  note: "atlas/caulkin/Caulkin.md",
  title: "The Caulkins",
  scaleMiles: 30,
  hexes: [
    { q: 0, r: 0, terrain: "basic[lush]", paths: ["rivers"], regions: ["Rindelbran", "Borelhearth"] },
    { q: 2, r: -5, terrain: "mountain[lush][medium]", paths: [], regions: ["Rindelbran"] },
    { q: 6, r: -7, terrain: "basic[lush]", paths: [], regions: ["Rindelbran"] },
    { q: -6, r: -1, terrain: "basic[lush]", paths: [], regions: ["Rindelbran"] },
    { q: 4, r: 0, terrain: "basic[lush]", paths: ["rivers"], regions: ["Dunlind"] },
    { q: -3, r: 6, terrain: "basic[lush]", paths: [], regions: ["Dunlind"] },
  ],
  marks: [
    { at: [0, 0], text: "Borelhearth icon[star] [[Borelhearth]]", link: "Borelhearth" },
    { at: [6, -7], text: "Port Bilegeld pin[white] [[Port Bilegeld]]", link: "Port Bilegeld" },
    { at: [-6, -1], text: "Treyfell pin[white] [[Treyfell]]", link: "Treyfell" },
    { at: [4, 0], text: "Mervine icon[star] [[Mervine]]", link: "Mervine" },
    { at: [5, 3], text: "Bulfen pin[white] [[Bulfen]]", link: "Bulfen" },
    { at: [-3, 6], text: "Holy City of Featherbark [[Holy City of Featherbark]]", link: "Holy City of Featherbark" },
    { at: [-8, -4], text: "Eelkeat icon[star] [[Eelkeat]]", link: "Eelkeat" },
  ],
};

describe("analyzeWorldAudit", () => {
  it("extracts realm demographics, catches sovereignty slips, and sorts findings by blast radius", () => {
    const report = analyzeWorldAudit("atlas/caulkin", SAMPLE_NOTES, SAMPLE_MAP);
    expect(report.scannedNotes).toBe(7);
    expect(report.realms).toHaveLength(3);
    expect(report.hasLongLivedLineages).toBe(true);

    const guinzel = report.realms.find((r) => r.name === "Guinzel");
    expect(guinzel?.urbanSharePct).toBeCloseTo(30.7, 1);

    // Blast radii must be non-decreasing
    for (let i = 1; i < report.findings.length; i++) {
      expect(report.findings[i].blastRadius).toBeGreaterThanOrEqual(report.findings[i - 1].blastRadius);
    }

    const ids = report.findings.map((f) => f.id);
    expect(ids[0]).toBe("sovereignty-mismatch-rindelbran");
    expect(ids).toContain("textile-dye-paper-chain");
    expect(ids).toContain("grandparent-line-lore");
    expect(ids).toContain("capital-inversion-dunlind");
    expect(ids).toContain("island-urban-ceiling-guinzel");
    expect(ids).toContain("three-day-governance-envelope");
    expect(ids).toContain("metropolis-and-salt-iron-spine");
  });

  it("renders Markdown and mobile-first phone-feedback HTML with relative images and Pause chips", () => {
    const report = analyzeWorldAudit("atlas/caulkin", SAMPLE_NOTES, SAMPLE_MAP);
    const md = renderWorldAuditMarkdown(report);
    expect(md).toContain("# World Causality Audit (atlas/caulkin)");
    expect(md).toContain("Canon files modified: **0**");

    const html = renderWorldAuditFeedbackHtml(report, {
      renderedImages: new Set(["caulkin-overview.png", "rindelbran-envelope.png"]),
    });
    expect(html).toContain("container-type: inline-size");
    expect(html).toContain("Pause — let&#39;s talk");
    expect(html).toContain('src="caulkin-overview.png"');
    expect(html).not.toContain('src="guinzel-islands.png"');
    expect(html).toContain("FEEDBACK");
  });

  it("transitions all findings to ok once canon-preserving rulings are documented", () => {
    const grounded: WorldAuditInputNote[] = SAMPLE_NOTES.map((n) => {
      if (n.name === "Rindelbran") {
        return {
          ...n,
          content: n.content
            .replace("Dunlind is a hereditary monarchy", "Rindelbran is a hereditary monarchy")
            .replace(
              "## Politics",
              "## Politics\nCoastal packet cutters and semi-autonomous duchies govern beyond 60 miles."
            )
            .replace(
              "Wears a purple doublet.",
              'Wears a purple doublet dyed in woad and lichen "country purple"; linen rags and alum fixers supply Treyfell.'
            )
            .concat("\nFed by Elderwaith grain barges, Moonflow sea salt, and Bellscarp charcoal-iron."),
        };
      }
      if (n.name === "Dunlind") {
        return {
          ...n,
          content: n.content.replace(
            "[[Bulfen]] (21,383 people)",
            "[[Bulfen]] (21,383 people—swollen past Mervine by post-curse refugees)"
          ),
        };
      }
      if (n.name === "Holy City of Featherbark") {
        return {
          ...n,
          content: `${n.content} Supplemented by delta eels and waterfowl.`,
        };
      }
      if (n.name === "Guinzel") {
        return {
          ...n,
          content: `${n.content}\nSustained by salted herring and Rindelbran grain imports.`,
        };
      }
      return n;
    });

    const report = analyzeWorldAudit("atlas/caulkin", grounded, SAMPLE_MAP);
    expect(report.findings.some((f) => f.id.startsWith("sovereignty-mismatch"))).toBe(false);
    expect(report.findings.every((f) => f.severity === "ok")).toBe(true);
  });
});
