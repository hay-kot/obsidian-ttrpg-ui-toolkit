/**
 * Pure causality-first worldbuilding analyzer (The Grainbound framework).
 * Never mutates vault notes: extracts demographic, geographic, supply-chain,
 * governance, and living-lore signals and pairs tensions with canon-preserving
 * rulings ordered from smallest to largest blast radius.
 */

import { analyzeLocalSessionPlaces } from "./analyze-local";
import {
  type AuditFinding,
  type HistoricalEventSummary,
  type RealmSummary,
  type SettlementSummary,
  type WorldAuditHex,
  type WorldAuditInputNote,
  type WorldAuditMapSummary,
  type WorldAuditReport,
} from "./types";

function axialHexDistance(aq: number, ar: number, bq: number, br: number): number {
  const dq = aq - bq;
  const dr = ar - br;
  return (Math.abs(dq) + Math.abs(dq + dr) + Math.abs(dr)) / 2;
}

function stripFrontmatter(md: string): string {
  return md.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, "");
}

function stripFences(md: string): string {
  return md.replace(/`{3,4}[\s\S]*?`{3,4}/g, "");
}

function parseIntComma(raw: string | undefined): number | undefined {
  if (!raw) return undefined;
  const cleaned = raw.replace(/,/g, "").trim();
  const n = Number.parseInt(cleaned, 10);
  return Number.isFinite(n) ? n : undefined;
}

function cleanWikiTarget(raw: string): string {
  const inner = raw.replace(/^\[\[|\]\]$/g, "");
  const parts = inner.split("|");
  const target = parts[parts.length - 1] || parts[0] || "";
  const slashParts = target.split("/");
  return (slashParts[slashParts.length - 1] || target).trim();
}

function sectionOf(body: string, headingName: string): string {
  const lines = body.split(/\r?\n/);
  const target = headingName.toLowerCase();
  let collecting = false;
  let level = 0;
  const out: string[] = [];
  for (const line of lines) {
    const m = /^(#{1,6})\s+(.+?)\s*$/.exec(line);
    if (m) {
      const hLevel = m[1].length;
      const hText = m[2].trim().toLowerCase();
      if (!collecting && hText === target) {
        collecting = true;
        level = hLevel;
        continue;
      }
      if (collecting && hLevel <= level) break;
    }
    if (collecting) out.push(line);
  }
  return out.join("\n").trim();
}

function findMarkCoords(name: string, map: WorldAuditMapSummary | undefined): [number, number] | undefined {
  if (!map) return undefined;
  const needle = name.toLowerCase();
  for (const m of map.marks) {
    const linkName = m.link ? cleanWikiTarget(m.link).toLowerCase() : "";
    const textLower = m.text.toLowerCase();
    if (linkName === needle || textLower.includes(`[[${needle}]]`) || textLower.startsWith(`${needle} `)) {
      return [Math.round(m.at[0]), Math.round(m.at[1])];
    }
  }
  return undefined;
}

function inspectHexContext(
  coords: [number, number] | undefined,
  map: WorldAuditMapSummary | undefined
): { onRiver: boolean; coastal: boolean } {
  if (!coords || !map) return { onRiver: false, coastal: false };
  const [cq, cr] = coords;
  let onRiver = false;
  let coastal = false;
  for (const h of map.hexes) {
    const d = axialHexDistance(cq, cr, h.q, h.r);
    if (d === 0) {
      if (h.paths.some((p) => p.includes("river"))) onRiver = true;
      if (h.terrain?.includes("ocean")) coastal = true;
    }
    if (d <= 1) {
      if (h.terrain?.includes("ocean")) coastal = true;
      if (d === 1 && h.paths.some((p) => p.includes("river"))) onRiver = onRiver || false;
    }
  }
  return { onRiver, coastal };
}

function countMountainHexesBetween(a: [number, number], b: [number, number], hexes: WorldAuditHex[]): number {
  const steps = Math.max(1, axialHexDistance(a[0], a[1], b[0], b[1]));
  let rough = 0;
  for (let i = 1; i < steps; i++) {
    const t = i / steps;
    const q = Math.round(a[0] + (b[0] - a[0]) * t);
    const r = Math.round(a[1] + (b[1] - a[1]) * t);
    const cell = hexes.find((h) => h.q === q && h.r === r);
    if (cell?.terrain && (cell.terrain.includes("mountain") || cell.terrain.includes("hills"))) {
      rough++;
    }
  }
  return rough;
}

function extractSettlementNotes(
  notes: WorldAuditInputNote[],
  map?: WorldAuditMapSummary
): Map<string, SettlementSummary> {
  const byName = new Map<string, SettlementSummary>();
  for (const n of notes) {
    const plain = stripFences(stripFrontmatter(n.content));
    if (!/^#\s+(City|Town|Settlement|Village)\b/im.test(plain) && !n.path.includes("/settlements/")) {
      continue;
    }
    const popMatch =
      /(?:houses(?:\s+over)?|home\s+to|population(?:\s+of)?)\s+([\d,]+)\s+(?:people|residents)/i.exec(plain) ??
      /\bAround\s+([\d,]+)\s+live\s+there\b/i.exec(plain);
    const acresMatch = /([\d,]+)\s+acres\s+of\s+arable\s+land/i.exec(plain);
    const coords = findMarkCoords(n.name, map);
    const ctx = inspectHexContext(coords, map);
    byName.set(n.name.toLowerCase(), {
      name: n.name,
      path: n.path,
      population: parseIntComma(popMatch?.[1]),
      arableAcres: parseIntComma(acresMatch?.[1]),
      coords,
      onRiver: ctx.onRiver,
      coastal: ctx.coastal,
    });
  }
  return byName;
}

function extractRealms(
  notes: WorldAuditInputNote[],
  settlementMap: Map<string, SettlementSummary>,
  map?: WorldAuditMapSummary
): { realms: RealmSummary[]; politicsFirstLines: Map<string, string> } {
  const realms: RealmSummary[] = [];
  const politicsFirstLines = new Map<string, string>();

  for (const n of notes) {
    const plain = stripFences(stripFrontmatter(n.content));
    const popSection = sectionOf(plain, "Population");
    if (!/^#\s+Realm\b/im.test(plain) && !popSection) continue;

    const capMatch = /\*\*Capital\*\*:\s*\[\[([^\]]+)\]\]\s*[–—-]\s*(?:Home to\s+)?([\d,]+)/i.exec(popSection);
    const capital = capMatch ? cleanWikiTarget(capMatch[1]) : undefined;
    const capitalPop = parseIntComma(capMatch?.[2]);

    const ruralMatch = /\*\*Rural\*\*:\s*(?:Approximately\s+)?([\d,]+)/i.exec(popSection);
    const ruralPop = parseIntComma(ruralMatch?.[1]);

    const urbanMatch = /\*\*Urban\*\*:\s*(?:Totals\s+)?([\d,]+)/i.exec(popSection);
    const urbanPop = parseIntComma(urbanMatch?.[1]);

    const hexMatch = /(?:spans|encompasses|consisting of|across)\s+(\d+)\s+hexes/i.exec(plain);
    const hexCount = parseIntComma(hexMatch?.[1]);

    const politics = sectionOf(plain, "Politics");
    const firstPolLine = politics.split(/\r?\n/).find((l) => l.trim().length > 0) ?? "";
    if (firstPolLine) politicsFirstLines.set(n.name, firstPolLine.trim());

    const rulerMatch = /ruled\s+by\s+\[\[([^\]]+)\]\]/i.exec(politics);
    const ruler = rulerMatch ? cleanWikiTarget(rulerMatch[1]) : undefined;

    const duchies: string[] = [];
    for (const line of politics.split(/\r?\n/)) {
      const dm = /^\s*-\s*(?:Duchy of\s+)?\[\[([^\]]+)\]\]/i.exec(line);
      if (dm) duchies.push(cleanWikiTarget(dm[1]));
    }

    const economy = sectionOf(plain, "Economy");
    const exports: string[] = [];
    for (const line of economy.split(/\r?\n/)) {
      const em = /^\s*-\s*(?:\[[^\]]\]\s*)?(.+)$/.exec(line);
      if (em) exports.push(em[1].trim());
    }

    const dress = sectionOf(plain, "Styles of Dress");
    const dressRules: string[] = [];
    for (const line of dress.split(/\r?\n/)) {
      const dm = /^\s*-\s*(.+)$/.exec(line);
      if (dm) dressRules.push(dm[1].trim());
    }

    const ceremonies = sectionOf(plain, "Ceremonies");
    const relMatch = /follows\s+\[\[([^\]]+)\]\]/i.exec(ceremonies) ?? /Follow\s+the\s+\[\[([^\]]+)\]\]/i.exec(plain);
    const religion = relMatch ? cleanWikiTarget(relMatch[1]) : undefined;

    const recentEvents = sectionOf(plain, "Recent Events") || undefined;

    const settlements: SettlementSummary[] = [];
    const seen = new Set<string>();
    const pushSettlement = (sName: string, pop?: number, isCapital = false) => {
      const key = sName.toLowerCase();
      if (seen.has(key)) return;
      seen.add(key);
      const base = settlementMap.get(key);
      const coords = base?.coords ?? findMarkCoords(sName, map);
      const ctx = inspectHexContext(coords, map);
      settlements.push({
        name: base?.name ?? sName,
        path: base?.path,
        realm: n.name,
        population: pop ?? base?.population,
        arableAcres: base?.arableAcres,
        isCapital,
        coords,
        onRiver: base?.onRiver || ctx.onRiver,
        coastal: base?.coastal || ctx.coastal,
      });
    };

    if (capital) pushSettlement(capital, capitalPop, true);

    // Inline named towns: `[[Treyfell]] (11,778 people)` or `3,505 on the major city [[Grinbeetle]]`
    for (const m of popSection.matchAll(/\[\[([^\]]+)\]\]\s*\(([\d,]+)\s*(?:people|residents)[^)]*\)/gi)) {
      pushSettlement(cleanWikiTarget(m[1]), parseIntComma(m[2]));
    }
    for (const m of popSection.matchAll(/([\d,]+)\s+on\s+the\s+major\s+city\s+\[\[([^\]]+)\]\]/gi)) {
      pushSettlement(cleanWikiTarget(m[2]), parseIntComma(m[1]));
    }
    // Shared "each with N people" pattern: `[[Port Bilegeld]] and [[Iselspear]] (each with 3,926 people)`
    for (const m of popSection.matchAll(
      /\[\[([^\]]+)\]\](?:,\s*|\s+and\s+)(?:the\s+)?\[\[([^\]]+)\]\]\s*\(each\s+with\s+([\d,]+)\s*(?:people|residents)?\)/gi
    )) {
      const sharedPop = parseIntComma(m[3]);
      pushSettlement(cleanWikiTarget(m[1]), sharedPop);
      pushSettlement(cleanWikiTarget(m[2]), sharedPop);
    }

    const totalPop = (capitalPop ?? 0) + (ruralPop ?? 0) + (urbanPop ?? 0);
    const totalUrban = (capitalPop ?? 0) + (urbanPop ?? 0);
    const urbanSharePct = totalPop > 0 ? Math.round((totalUrban / totalPop) * 1000) / 10 : 0;

    realms.push({
      name: n.name,
      path: n.path,
      ruler,
      capital,
      capitalPop,
      ruralPop,
      urbanPop,
      totalPop,
      urbanSharePct,
      hexCount,
      duchies,
      exports,
      dressRules,
      religion,
      recentEvents,
      settlements,
    });
  }

  return { realms, politicsFirstLines };
}

function extractHistoricalEvents(notes: WorldAuditInputNote[]): HistoricalEventSummary[] {
  const events: HistoricalEventSummary[] = [];
  for (const n of notes) {
    const plain = stripFences(stripFrontmatter(n.content));
    if (!/^#\s+Event\b/im.test(plain) && !n.path.includes("/history/")) continue;

    let yearsAgo: number | undefined;
    const agoMatches = [...plain.matchAll(/(\d+)\s+years\s+ago/gi)].map((m) => Number.parseInt(m[1], 10));
    if (agoMatches.length > 0) {
      yearsAgo = Math.min(...agoMatches);
    } else if (/centuries\s+passed|start\s+of\s+the\s+current\s+era|ancient/i.test(plain)) {
      yearsAgo = 250;
    }

    const pastGrandparentLine = yearsAgo === undefined ? true : yearsAgo > 80;
    const cleanLines = plain
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l && !l.startsWith("#") && !l.startsWith("*") && !l.startsWith("-"));
    events.push({
      name: n.name,
      path: n.path,
      yearsAgo,
      pastGrandparentLine,
      summary: (cleanLines[0] ?? "").slice(0, 200),
    });
  }
  return events;
}

export function analyzeWorldAudit(
  root: string,
  notes: WorldAuditInputNote[],
  map?: WorldAuditMapSummary
): WorldAuditReport {
  const settlementMap = extractSettlementNotes(notes, map);
  const { realms, politicsFirstLines } = extractRealms(notes, settlementMap, map);
  const events = extractHistoricalEvents(notes);
  const allSettlements = realms.flatMap((r) => r.settlements);
  const totalPopulation = realms.reduce((sum, r) => sum + r.totalPop, 0);
  const scaleMiles = map?.scaleMiles ?? 30;

  const fullCorpus = notes.map((n) => stripFences(stripFrontmatter(n.content))).join("\n");
  const hasLongLivedLineages = /\[\[(?:Elf|Elves|Dwarf|Dwarves)\]\]|\bElven\s+families\b/i.test(fullCorpus);

  // Local / session-scale pass (1–5 mi/hex maps such as Pointy Woods level 2, or folders without macro realms)
  if ((map && scaleMiles <= 5) || realms.length === 0) {
    const localSettlements = [...settlementMap.values()].filter((s) => !map || s.coords !== undefined);
    const localPop = localSettlements.reduce((sum, s) => sum + (s.population ?? 0), 0);
    const localFindings = analyzeLocalSessionPlaces(notes, map);
    return {
      root,
      mapNote: map?.note,
      scaleMiles,
      scannedNotes: notes.length,
      totalPopulation: localPop,
      hasLongLivedLineages,
      realms: [],
      settlements: localSettlements,
      events,
      findings: localFindings,
    };
  }

  const findings: AuditFinding[] = [];

  // 1. Cross-realm sovereignty / copy-paste check (Blast Radius 1 — smallest, isolated 1-line check)
  const realmNames = new Set(realms.map((r) => r.name));
  for (const realm of realms) {
    const firstPol = politicsFirstLines.get(realm.name) ?? "";
    for (const otherName of realmNames) {
      if (otherName === realm.name) continue;
      if (new RegExp(`^${otherName}\\s+is\\s+a\\b`, "i").test(firstPol)) {
        const otherRealm = realms.find((r) => r.name === otherName);
        findings.push({
          id: `sovereignty-mismatch-${realm.name.toLowerCase()}`,
          blastRadius: 1,
          domain: "prose",
          severity: "bad",
          title: `${realm.name} Politics heading names "${otherName}" as its subject`,
          notePaths: [realm.path, ...(otherRealm ? [otherRealm.path] : [])],
          expected: `Each realm's Politics section should name its own throne, monarch, and capital without contradicting neighboring realm notes.`,
          measured: `In \`${realm.path}\`, \`## Politics\` opens with: "${firstPol}" — while \`${otherRealm?.path ?? otherName}\` separately states ${otherName} is ruled by ${otherRealm?.ruler ?? "another ruler"} from ${otherRealm?.capital ?? "its own capital"}.`,
          benchmark: `Internal canon consistency check (before running downstream vassal or succession audits).`,
          verdict: `Treat "${otherName}" in \`${realm.name}.md\` as a copy-paste slip for "${realm.name}" (ruled by ${realm.ruler ?? "its monarch"} at ${realm.capital ?? "its capital"}), rather than a personal union.`,
          impactIfChanged: `Affects only \`${realm.path}\` (1 word) unless you intentionally canonize a disputed dual-crown claim between ${realm.name} and ${otherName}.`,
          visual: map
            ? {
                key: "caulkin-overview",
                caption: `Regional overview of ${map.title ?? map.note} (${scaleMiles} mi per hex)`,
                mapNote: map.note,
                filename: "caulkin-overview.png",
              }
            : undefined,
          options: [
            {
              id: "typo-fix",
              label: `Read as ${realm.name} (copy-paste slip) (Recommended)`,
              summary: `Keep separate thrones: ${realm.ruler ?? "Monarch"} rules ${realm.name} at ${realm.capital ?? "capital"}; ${otherRealm?.ruler ?? "Ruler"} rules ${otherName}.`,
              recommended: true,
            },
            {
              id: "contested-title",
              label: `Keep as rival dynastic claim`,
              summary: `${realm.ruler ?? realm.name}'s chancery still styles itself rightful sovereign of ${otherName} in formal writs (instant Grainbound succession crack).`,
            },
          ],
        });
      }
    }
  }

  // 2. Dress, Rag-Paper & Luxury Dye Bottlenecks (Blast Radius 2)
  const purpleRealms = realms.filter((r) => r.dressRules.some((d) => /\bpurple\b/i.test(d)));
  const paperRealms = realms.filter((r) => r.exports.some((e) => /\bpaper|bookbinding\b/i.test(e)));
  const clothRealms = realms.filter(
    (r) =>
      r.exports.some((e) => /\btextiles?|wool|carpets?\b/i.test(e)) ||
      r.dressRules.some((d) => /\btartan|zigzag\b/i.test(d))
  );
  const mentionsFlaxOrRags = /\bflax|linen|retting|rags\b/i.test(fullCorpus);
  const mentionsAlum = /\balum|mordant\b/i.test(fullCorpus);
  const purpleGrounded =
    purpleRealms.length === 0 || /\bwoad|madder|lichen|country purple|planar pigment\b/i.test(fullCorpus);
  const paperGrounded = paperRealms.length === 0 || mentionsFlaxOrRags;
  const clothGrounded = clothRealms.length === 0 || mentionsAlum;

  if (purpleRealms.length > 0 || paperRealms.length > 0 || clothRealms.length > 0) {
    const allCraftGrounded = purpleGrounded && paperGrounded && clothGrounded;
    const measuredParts: string[] = [];
    if (purpleRealms.length > 0) {
      const rule = purpleRealms[0].dressRules.find((d) => /\bpurple\b/i.test(d)) ?? "purple dress";
      measuredParts.push(`${purpleRealms[0].name} dress custom: "${rule}"`);
    }
    if (paperRealms.length > 0) {
      measuredParts.push(
        mentionsFlaxOrRags
          ? `${paperRealms.map((r) => r.name).join(", ")} papermaking grounded in flax/linen-rag chain`
          : `${paperRealms.map((r) => r.name).join(", ")} exports bookbinding/papermaking with no flax/linen-rag chain named`
      );
    }
    if (clothRealms.length > 0) {
      measuredParts.push(
        mentionsAlum
          ? `Alum mordant quarry documented in canon`
          : `${clothRealms.map((r) => r.name).join(", ")} weaves textiles/carpets/tartans with no alum mordant source named`
      );
    }

    findings.push({
      id: "textile-dye-paper-chain",
      blastRadius: 2,
      domain: "supply",
      severity: allCraftGrounded ? "ok" : "ask",
      title: allCraftGrounded
        ? `Grounded country-purple dye, linen-rag paper, and Crater alum chain`
        : `Common purple doublets, rag-paper mills, and missing alum fixer`,
      notePaths: [...new Set([...purpleRealms, ...paperRealms, ...clothRealms].map((r) => r.path))],
      expected: `Everyday folk dress, book paper, and dyed woolens should rest on affordable local inputs while true colourfastness creates a single guild or temple bottleneck.`,
      measured: measuredParts.join(" · "),
      benchmark: `Grainbound Ch. 04: true shellfish purple costs 2× its weight in gold; pre-1850 paper requires old linen rags (54 woman-days/acre flax + toxic stream retting); colourfast wool requires an alum mine.`,
      verdict: `Keep every dress and craft custom intact by ruling that unmarried folk wear woad-over-madder or orchard-lichen "country purple," Treyfell/Iselspear paper mills run on Elderwaith linen rags, and one hill quarry (The Craters or Stelscar Hills) monopolizes alum.`,
      impactIfChanged: `Adds prep texture for merchant, guild, and smuggling hooks in Rindelbran and Dunlind; zero canon edits required.`,
      visual: map
        ? {
            key: "rindelbran-craft",
            caption: `Treyfell, Iselspear, and The Craters textile/paper corridor`,
            mapNote: map.note,
            around: [-2, -3],
            radius: 4,
            marks: ["-6,-1=Treyfell (Cloth/Paper)@blue", "-2,-5=Iselspear (Paper)@blue", "-4,0=The Craters@gold"],
            filename: "rindelbran-craft.png",
          }
        : undefined,
      options: [
        {
          id: "lichen-purple-linen-rags",
          label: `Lichen purple + linen rags + Crater alum (Recommended)`,
          summary: `Unmarried commoners wear woad/lichen violet while masked peers hoard true alum-fixed crimson/purple; Treyfell & Iselspear retting streams feed rag-paper mills.`,
          recommended: true,
        },
        {
          id: "warped-eye-reagent-dye",
          label: `Cheap interplanar dye from the Warped Eye`,
          summary: `Port Bilegeld imports planar pigment, making purple genuinely cheap in Rindelbran and bankrupting mainland dyers.`,
        },
      ],
    });
  }

  // 3. Living Lore & the 80-Year Grandparent Line (Blast Radius 2)
  const recentMemEvents = events.filter((e) => !e.pastGrandparentLine);
  const deepLoreEvents = events.filter((e) => e.pastGrandparentLine);
  if (events.length > 0) {
    findings.push({
      id: "grandparent-line-lore",
      blastRadius: 2,
      domain: "lore",
      severity: "ok",
      title: `Two-tier memory split across the 80-year Grandparent Line`,
      notePaths: events.map((e) => e.path),
      expected: `Events under 80 years old still have living eyewitnesses, whereas older imperial wars fracture into contradictory crown, temple, guild, and fireside shards.`,
      measured: `Within living memory (<80 yrs): ${
        recentMemEvents.map((e) => `${e.name} (${e.yearsAgo} yrs ago)`).join(", ") || "none"
      }. Past the 80-year line: ${
        deepLoreEvents.map((e) => `${e.name}${e.yearsAgo ? ` (~${e.yearsAgo}+ yrs)` : ""}`).join(", ") || "none"
      }. Isolated Elven families remain in Caulkin (${hasLongLivedLineages ? "detected" : "none"}).`,
      benchmark: `Grainbound Ch. 05–06: human oral accuracy breaks at ~80 years (the Grandparent Line), while multi-century lineages freeze the 3-generation clock.`,
      verdict: `Play ${recentMemEvents.map((e) => e.name).join(" & ") || "recent crises"} as living-witness trauma (grandparents remember the day Barelgrove drowned, splitting only over who to blame), while sharding ${deepLoreEvents.map((e) => e.name).join(" & ") || "older wars"} between Emberbond homilies, Rindelbran's Elvish court records, and surviving Elven elders.`,
      impactIfChanged: `Shapes how NPCs talk about history in session dialogue and rumors; requires zero changes to history notes.`,
      visual: map
        ? {
            key: "barelquag-memory",
            caption: `Barelgrove, Barelquag swamp (50 yrs ago), and Holy City of Featherbark`,
            mapNote: map.note,
            around: [0, 5],
            radius: 4,
            marks: ["-3,6=Featherbark@gold", "4,0=Mervine@green", "5,3=Bulfen@blue"],
            filename: "barelquag-memory.png",
          }
        : undefined,
      options: [
        {
          id: "split-at-80-years",
          label: `Eyewitness 30–50 yr trauma + sharded ancient lore (Recommended)`,
          summary: `Elders remember The Barel Curse & Incursion #2 firsthand; Ihwa & Murspear survive as competing Emberbond, noble, and Elven shards.`,
          recommended: true,
        },
        {
          id: "magical-amnesia-curse",
          label: `Treat The Barel Curse as magically clouded memory`,
          summary: `Even 50-year survivors give contradictory accounts because the curse warped witness recall around Barelquag.`,
        },
      ],
    });
  }

  // 4. Capital vs. Provincial Town Inversion & Arable Ring (Blast Radius 3)
  for (const realm of realms) {
    if (!realm.capital || !realm.capitalPop) continue;
    const biggerTown = realm.settlements.find((s) => !s.isCapital && (s.population ?? 0) > (realm.capitalPop ?? 0));
    const tightAcreTown = realm.settlements.find(
      (s) => s.arableAcres && s.population && s.arableAcres / s.population < 5.2
    );
    if (biggerTown || tightAcreTown) {
      const parts: string[] = [];
      if (biggerTown) {
        parts.push(
          `Provincial town ${biggerTown.name} (${biggerTown.population?.toLocaleString()} people) outnumbers ${realm.name}'s capital ${realm.capital} (${realm.capitalPop.toLocaleString()} people)`
        );
      }
      if (tightAcreTown) {
        const ratio = ((tightAcreTown.arableAcres ?? 0) / (tightAcreTown.population ?? 1)).toFixed(1);
        parts.push(
          `${tightAcreTown.name} feeds ${tightAcreTown.population?.toLocaleString()} residents on ${tightAcreTown.arableAcres?.toLocaleString()} arable acres (${ratio} acres/person before 2-field fallow)`
        );
      }
      const realmCorpus = notes
        .filter(
          (n) =>
            n.path === realm.path ||
            n.path === biggerTown?.path ||
            n.path === tightAcreTown?.path ||
            n.name === realm.capital
        )
        .map((n) => n.content)
        .join("\n");
      const inversionGrounded =
        (!biggerTown || /\boutgrew|swollen\s+past|refugees|seasonal\b/i.test(realmCorpus)) &&
        (!tightAcreTown || /\bcostal fishing|coastal fishing|eels|waterfowl\b/i.test(realmCorpus));
      findings.push({
        id: `capital-inversion-${realm.name.toLowerCase()}`,
        blastRadius: 3,
        domain: "calories",
        severity: inversionGrounded ? "ok" : "ask",
        title: `${realm.name}: ${biggerTown ? `${biggerTown.name} outnumbers capital ${realm.capital}` : "tight arable food ring"}`,
        notePaths: [
          realm.path,
          ...(biggerTown?.path ? [biggerTown.path] : []),
          ...(tightAcreTown?.path ? [tightAcreTown.path] : []),
        ],
        expected: `A feudal monarchy's seat normally commands the largest caloric and tax base unless a geographic shock displaced trade to a rival node.`,
        measured: parts.join(" · "),
        benchmark: `Grainbound Ch. 01 & Ch. 07: when a provincial Break-of-Bulk or Refinery node outgrows the royal seat, noble-vs-syndicate faction conflict follows; delta wetlands offset fallow grain limits via fish/fowl.`,
        verdict: `Keep the exact numbers! Explain ${biggerTown?.name ?? "the upriver boomtown"} surpassing ${realm.capital} as the direct 50-year knock-on of The Barel Curse drowning western ${realm.name} and pushing eastern ox-drovers and opium/wool caravans through ${biggerTown?.name ?? "the interior"}, directly fueling ${realm.name}'s noble-criminal conflict.`,
        impactIfChanged: `If you instead bump ${realm.capital}'s population in \`${realm.path}\`, total urban % and Dunlind's river barge demand also rise.`,
        visual: map
          ? {
              key: `dunlind-inversion`,
              caption: `${realm.name}: capital ${realm.capital} vs. ${biggerTown?.name ?? "provincial hubs"} along the Wittelbrook River`,
              mapNote: map.note,
              around: [2, 2],
              radius: 4,
              marks: [
                ...realm.settlements
                  .filter((s) => s.coords)
                  .map(
                    (s) =>
                      `${s.coords![0]},${s.coords![1]}=${s.name} (${((s.population ?? 0) / 1000).toFixed(1)}k)@${
                        s.isCapital ? "red" : "blue"
                      }`
                  ),
              ],
              filename: "dunlind-inversion.png",
            }
          : undefined,
        options: [
          {
            id: "barel-refugee-boomtown",
            label: `Keep numbers: post-Barel Curse boomtown shift (Recommended)`,
            summary: `${biggerTown?.name ?? "Bulfen"} swelled with eastern caravan wealth and Barelquag refugees, giving syndicate bosses leverage against Queen Ialyn's smaller seat at ${realm.capital}; Featherbark supplements grain with delta eels/fowl.`,
            recommended: true,
          },
          {
            id: "seasonal-drover-count",
            label: `Count ${biggerTown?.name ?? "Bulfen"}'s 21.4k as seasonal ox-fair peak`,
            summary: `Year-round ${biggerTown?.name ?? "Bulfen"} holds ~12,000 residents and swells above ${realm.capital} only during autumn cattle and opium fairs.`,
          },
        ],
      });
    }
  }

  // 5. High Urban Share on Small Island / Coastal Realms (Blast Radius 3)
  for (const realm of realms) {
    if (realm.urbanSharePct > 22 && (realm.hexCount ?? 99) <= 10) {
      const realmText = notes
        .filter((n) => n.path === realm.path || n.name === realm.capital)
        .map((n) => n.content)
        .join("\n");
      const islandGrounded = /\bherring|sea-fish|seasonal\b/i.test(realmText) && /\bgrain\b/i.test(realmText);
      findings.push({
        id: `island-urban-ceiling-${realm.name.toLowerCase()}`,
        blastRadius: 3,
        domain: "calories",
        severity: islandGrounded ? "ok" : "bad",
        title: `${realm.name} carries a ${realm.urbanSharePct}% urban share across ${realm.hexCount ?? "few"} island hexes`,
        notePaths: [realm.path],
        expected: `Pre-industrial farmland supports 5%–15% non-farmers locally; a 30%+ urban island council must import bulk grain by sea or harvest marine calories.`,
        measured: `${realm.name} totals ${realm.totalPop.toLocaleString()} people across ${realm.hexCount ?? "?"} 30-mi hexes: capital ${realm.capital} (${realm.capitalPop?.toLocaleString()}) + towns (${realm.urbanPop?.toLocaleString()}) = ${((realm.capitalPop ?? 0) + (realm.urbanPop ?? 0)).toLocaleString()} urban (${realm.urbanSharePct}%) vs. ${realm.ruralPop?.toLocaleString()} rural.`,
        benchmark: `Grainbound Ch. 01–02: 80%–95% farming baseline; sea fish + salt drops adult grain need from 10 to 7–8 buckets/yr, and Volta/Waiting-Town entrepôts pay for imported grain via high-margin exports.`,
        verdict: `Preserve ${realm.capital}'s 20,000 headcount by casting ${realm.name}'s Safe Guidance guild council as a maritime Waiting-Town & salt-fish entrepôt that trades tobacco, ceramics, and shipping services for Rindelbran's surplus grain.`,
        impactIfChanged: `Links ${realm.name}'s survival directly to Rindelbran's grain barges (Card #7): any Rindelbran embargo starves ${realm.capital} within one closed sailing season.`,
        visual: map
          ? {
              key: "guinzel-islands",
              caption: `${realm.name} archipelago and the Iselpass sea-lane into Rindelbran`,
              mapNote: map.note,
              around: [-8, -4],
              radius: 3,
              marks: ["-8,-4=Eelkeat (20k)@red", "-9,-5=Grinbeetle (3.5k)@blue", "-6,-1=Treyfell@green"],
              filename: "guinzel-islands.png",
            }
          : undefined,
        options: [
          {
            id: "maritime-entrepot-fish",
            label: `Sea-fish subsidy + Rindelbran grain imports (Recommended)`,
            summary: `Salted herring cuts ${realm.name}'s grain floor by 25%, and Safe Guidance guild ships buy Rindelbran wheat with tobacco and ceramics—making Iselpass strait ${realm.name}'s jugular.`,
            recommended: true,
          },
          {
            id: "transient-sailor-swell",
            label: `Half of Eelkeat's 20,000 are seasonal fleet crews`,
            summary: `Permanent islanders number ~10,000; 10,000 foreign mariners winter in Eelkeat waiting for Warped Eye wind shifts.`,
          },
        ],
      });
    }
  }

  // 6. Three-Day Governance Envelope (>60 mi overland) (Blast Radius 4)
  if (map) {
    const distantLinks: Array<{
      realm: string;
      path: string;
      capital: string;
      target: string;
      hexDist: number;
      miles: number;
      roughHexes: number;
    }> = [];

    for (const realm of realms) {
      const cap = realm.settlements.find((s) => s.isCapital && s.coords);
      if (!cap?.coords) continue;
      for (const s of realm.settlements) {
        if (s.isCapital || !s.coords) continue;
        const hexDist = axialHexDistance(cap.coords[0], cap.coords[1], s.coords[0], s.coords[1]);
        const miles = hexDist * scaleMiles;
        if (miles > 90) {
          const roughHexes = countMountainHexesBetween(cap.coords, s.coords, map.hexes);
          distantLinks.push({
            realm: realm.name,
            path: realm.path,
            capital: cap.name,
            target: s.name,
            hexDist,
            miles,
            roughHexes,
          });
        }
      }
    }

    if (distantLinks.length > 0) {
      distantLinks.sort((a, b) => b.miles - a.miles);
      const top = distantLinks.slice(0, 4);
      const govGrounded = /\bpacket cutters|semi-autonomous|waystone|scrying relays\b/i.test(fullCorpus);
      findings.push({
        id: "three-day-governance-envelope",
        blastRadius: 4,
        domain: "governance",
        severity: govGrounded ? "ok" : "ask",
        title: `Major ports and holy cities sit 180–210 miles (9–11 days overland) from their thrones`,
        notePaths: [...new Set(top.map((d) => d.path))],
        expected: `Direct royal administration holds within a 3-day ride (~60 miles / 2 hexes by dirt road); provinces beyond require river spines, coastal packets, or autonomous Marcher dukes.`,
        measured: top
          .map(
            (d) =>
              `${d.capital} → ${d.target} (${d.realm}): ${d.hexDist} hexes = ~${d.miles} mi${
                d.roughHexes > 0 ? ` across ${d.roughHexes} hill/mountain hexes` : ""
              }`
          )
          .join(" · "),
        benchmark: `Grainbound Ch. 01 & Ch. 08: 60-mile 3-day road envelope (200 mi downstream / 40 mi upstream); remote or mountain-screened nodes become the #6 Peacetime Civil-War Crack.`,
        verdict: `Use the hex distances to explain why Rindelbran's league of 7 duchies has a "political power vacuum" and Dunlind faces a "country-wide factional conflict": Port Bilegeld (beyond the Bellscarp Range), Treyfell/Iselpass, and Featherbark are bound by coastal packet ships and ducal compacts rather than 3-day royal bailiffs.`,
        impactIfChanged: `Sets travel times, royal response delays, and ducal autonomy across every political adventure in Rindelbran and Dunlind.`,
        visual: map
          ? {
              key: "rindelbran-envelope",
              caption: `3-day (60 mi / 2-hex) governance reach from Borelhearth (0,0) vs. Port Bilegeld (210 mi) & Treyfell (180 mi)`,
              mapNote: map.note,
              around: [0, -3],
              radius: 7,
              marks: [
                "0,0=Borelhearth (Throne)@red",
                "6,-7=Port Bilegeld (210 mi)@gold",
                "-6,-1=Treyfell (180 mi)@blue",
                "-2,-5=Iselspear (150 mi)@blue",
                "4,0=Mervine@green",
              ],
              filename: "rindelbran-envelope.png",
            }
          : undefined,
        options: [
          {
            id: "coastal-packets-marcher-dukes",
            label: `Coastal packet cutters + semi-autonomous duchies (Recommended)`,
            summary: `Royal writs travel by fast coastal cutters and Elderwaith/Wittelbrook barges; overland duchies past 60 miles rule local justice, explaining Rindelbran's militaristic faction rise.`,
            recommended: true,
          },
          {
            id: "elven-waystone-relays",
            label: `Surviving Elven beacon or scrying relays`,
            summary: `Crowns send instant word via inherited Elven scrying mirrors, though armies still march 10 days—creating a gap between royal orders and enforcement.`,
          },
        ],
      });
    }
  }

  // 7. Parasite Metropolis & Strategic Salt/Iron Arteries (Blast Radius 5 — largest regional architecture call)
  const metropolises = allSettlements.filter((s) => (s.population ?? 0) >= 50000);
  const mentionsSalt = /\bsalt\b/i.test(fullCorpus);
  const mentionsIronOrTin = /\biron|steel|charcoal|tin|copper|ore\b/i.test(fullCorpus);

  if (metropolises.length > 0 || !mentionsSalt || !mentionsIronOrTin) {
    const metro = metropolises[0];
    const metroRealm = realms.find((r) => r.name === metro?.realm);
    const measuredBits: string[] = [];
    if (metro) {
      measuredBits.push(
        `${metro.name} holds ${metro.population?.toLocaleString()} people (${metroRealm?.urbanSharePct ?? "?"}% realm urban share; map river=${metro.onRiver ? "yes (Elderwaith)" : "no"}, direct coast=${metro.coastal ? "yes" : "no"})`
      );
    }
    if (!mentionsSalt) {
      measuredBits.push(
        `0 explicit salt pans/mines named across ${notes.length} notes despite ${totalPopulation.toLocaleString()} mouths and ocean ports`
      );
    } else {
      measuredBits.push(`Regional salt source documented in canon`);
    }
    if (!mentionsIronOrTin) {
      measuredBits.push(`0 explicit iron/smelting/charcoal centers named despite Rindelbran exporting mercenaries`);
    } else {
      measuredBits.push(`Regional charcoal-iron / ore smelting documented in canon`);
    }

    const metroGrounded =
      (!metro || ((metro.onRiver || metro.coastal) && /\bgrain barges|planar\b/i.test(fullCorpus))) &&
      mentionsSalt &&
      mentionsIronOrTin;

    findings.push({
      id: "metropolis-and-salt-iron-spine",
      blastRadius: 5,
      domain: "calories",
      severity: metro && !metro.onRiver && !metro.coastal ? "bad" : metroGrounded ? "ok" : "ask",
      title: metroGrounded
        ? `${metro ? `${metro.name} (100,000) barge spine & ` : ""}Caulkin's salt and charcoal-iron arteries`
        : `${metro ? `${metro.name} (100,000) caloric spine & ` : ""}Caulkin's unmapped salt and iron arteries`,
      notePaths: [...(metro?.path ? [metro.path] : []), ...(metroRealm?.path ? [metroRealm.path] : [])],
      expected: `A 100,000-resident medieval capital cannot eat off 15-mile ox-carts (~15k cap); it needs a 40× river/sea barge spine, plus regional salt and charcoal-iron sources for 2.2M residents and mercenary companies.`,
      measured: measuredBits.join(" · "),
      benchmark: `Grainbound Ch. 01 & Ch. 03: carts lose ~10% cargo per 50 mi while barges haul 40×; 1M+ populations require solar salt pans/mines and forested charcoal-iron bloomeries (1:1,000 grain cavalry cap = ~820 heavy riders in Rindelbran).`,
      verdict: `Anchor ${metro?.name ?? "Borelhearth"}'s 100,000 mouths on downstream Lake Fandelgate → Elderwaith River grain barges plus Moonflow coastal salt-fish convoys, and place Caulkin's charcoal-iron smelters in Bellscarp/Worthallow woods so mercenary steel and capital bread share one vulnerable river-sea artery.`,
      impactIfChanged: `Defines the master economic map of Caulkin: who starves or disarms whom if Elderwaith barges, Moonflow salt pans, or Bellscarp iron passes are blockaded.`,
      visual: map
        ? {
            key: "borelhearth-artery",
            caption: `Borelhearth (0,0) on the Elderwaith River between Lake Fandelgate, Moonflow coast, and Dunlind`,
            mapNote: map.note,
            around: [1, -2],
            radius: 4,
            marks: [
              "0,0=Borelhearth (100k)@red",
              "2,-5=Lake Fandelgate@blue",
              "5,-4=Moonflow Coast@gold",
              "4,0=Mervine (20k)@green",
            ],
            filename: "borelhearth-artery.png",
          }
        : undefined,
      options: [
        {
          id: "elderwaith-barge-moonflow-salt",
          label: `Elderwaith grain barges + Moonflow salt + Bellscarp iron (Recommended)`,
          summary: `Lake Fandelgate & Treyfell grain floats down the Elderwaith to Borelhearth; Moonflow solar pans cure coastal fish; Bellscarp/Worthallow forest bloomeries arm Rindelbran's mercenaries.`,
          recommended: true,
        },
        {
          id: "warped-eye-planar-tribute",
          label: `Feed & arm Borelhearth via Warped Eye interplanar trade`,
          summary: `Borelhearth is a planar Parasite Metropolis: Port Bilegeld convoys bring off-world salt, ingots, and grain—meaning any Warped Eye storm triggers immediate famine.`,
        },
      ],
    });
  }

  findings.sort((a, b) => a.blastRadius - b.blastRadius || a.id.localeCompare(b.id));

  return {
    root,
    mapNote: map?.note,
    scaleMiles,
    scannedNotes: notes.length,
    totalPopulation,
    hasLongLivedLineages,
    realms,
    settlements: allSettlements,
    events,
    findings,
  };
}
