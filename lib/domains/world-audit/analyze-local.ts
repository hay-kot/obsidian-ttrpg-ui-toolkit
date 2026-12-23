/**
 * Local / session-scale (1–5 mi/hex) causality checks (The Grainbound framework).
 * Audits hamlets, villages, mine-holds, mountain shrines, factions, local NPCs,
 * and 1-mile hex terrain (farmland counts, lumber yards, elevation climbs, rain shadows).
 */

import {
  type AuditFinding,
  type AuditImagePrompt,
  type WorldAuditHex,
  type WorldAuditInputNote,
  type WorldAuditMapSummary,
} from "./types";

function axialDist(aq: number, ar: number, bq: number, br: number): number {
  const dq = aq - bq;
  const dr = ar - br;
  return (Math.abs(dq) + Math.abs(dq + dr) + Math.abs(dr)) / 2;
}

function stripFrontmatter(md: string): string {
  return md.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, "");
}

function findMark(name: string, map?: WorldAuditMapSummary): [number, number] | undefined {
  if (!map) return undefined;
  const lower = name.toLowerCase();
  for (const m of map.marks) {
    const linkPart = (m.link ?? "").split("#")[0].split("|")[0].trim().toLowerCase();
    if (linkPart === lower || m.text.toLowerCase().startsWith(`${lower} `)) {
      return [Math.round(m.at[0]), Math.round(m.at[1])];
    }
  }
  return undefined;
}

function hexAt(coords: [number, number] | undefined, map?: WorldAuditMapSummary): WorldAuditHex | undefined {
  if (!coords || !map) return undefined;
  return map.hexes.find((h) => h.q === coords[0] && h.r === coords[1]);
}

function buildNpcImagePrompt(note: WorldAuditInputNote): AuditImagePrompt {
  const firstName = /^name:\s*(.+)$/m.exec(note.content)?.[1]?.trim();
  const surname = /^surname:\s*(.+)$/m.exec(note.content)?.[1]?.trim();
  const fullName = [firstName, surname].filter(Boolean).join(" ") || note.name;
  const age = /^age:\s*(.+)$/m.exec(note.content)?.[1]?.trim();
  const profession = /^profession:\s*(.+)$/m.exec(note.content)?.[1]?.trim();
  const archetype = /^archetype:\s*(.+)$/m.exec(note.content)?.[1]?.trim();
  const descBlock = /^reference_desc:\s*\r?\n((?:\s*-\s*.+\r?\n?)+)/m.exec(note.content)?.[1] ?? "";
  const descLines = descBlock
    .split(/\r?\n/)
    .map((l) => l.replace(/^\s*-\s*/, "").trim())
    .filter(Boolean)
    .join(" ");

  const slugBase =
    `${note.name}${surname && !note.name.toLowerCase().includes(surname.toLowerCase()) ? `-${surname}` : ""}`
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "");
  const targetPath = `pictures/Characters/${slugBase}.webp`;

  const identityBits = [age, profession, archetype].filter(Boolean).join(", ");
  const appearance =
    descLines ||
    "Middle-aged Late-Medieval town dignitary in fine wool-and-linen attire appropriate to a mountain-trailhead settlement.";

  return {
    id: `img-${slugBase}`,
    label: `${note.name} portrait card (${fullName})`,
    targetPath,
    prompt: `Create an image: a 16:9 wide landscape fantasy RPG character portrait card matching an illustrated trading-card series. Outer border: deep cosmic violet nebula with fine starlight flecks, framed by a rounded art-deco double gold line border and a centered bottom dark-indigo ornate nameplate banner edged in gold reading "${fullName}" in bold serif gold letters. Inside the frame, paint a semi-realistic warm-lit fantasy portrait of ${fullName}${identityBits ? ` (${identityBits})` : ""}: ${appearance} Set the scene in a Late-Medieval timber-and-stone interior fitting their station, with natural window light, rich painterly brushwork, no modern elements, and no text anywhere except "${fullName}" on the bottom nameplate.`,
  };
}

export function analyzeLocalSessionPlaces(notes: WorldAuditInputNote[], map?: WorldAuditMapSummary): AuditFinding[] {
  const findings: AuditFinding[] = [];
  const level = map?.level ?? 2;
  const noteNamesLower = new Set(notes.map((n) => n.name.toLowerCase()));
  const fullPlain = notes.map((n) => stripFrontmatter(n.content)).join("\n");

  // 1. Local NPC portrait/statblock reuse, typos & unlinked placeholder toponyms (Blast Radius 1)
  const npcImages = new Map<string, WorldAuditInputNote[]>();
  const secularPriestNpcs: WorldAuditInputNote[] = [];
  const typoNotes: Array<{ note: WorldAuditInputNote; snippet: string }> = [];
  const orphanToponyms: Array<{ note: WorldAuditInputNote; place: string }> = [];

  for (const n of notes) {
    const imgMatch = /^reference_img:\s*"?!\[\[([^\]|]+)(?:\|[^\]]*)?\]\]"?/m.exec(n.content);
    if (imgMatch) {
      const key = imgMatch[1].trim();
      const list = npcImages.get(key) ?? [];
      list.push(n);
      npcImages.set(key, list);
    }
    const profMatch = /^profession:\s*(.+)$/m.exec(n.content);
    const archMatch = /^archetype:\s*(.+)$/m.exec(n.content);
    const roleHints = `${n.name} ${profMatch?.[1] ?? ""} ${archMatch?.[1] ?? ""}`;
    if (
      profMatch &&
      !/cleric|priest|monk|acolyte|oracle|druid|shaman|crypt|saint/i.test(roleHints) &&
      /!\[\[Priest(?:\|[^\]]*)?\]\]/.test(n.content)
    ) {
      secularPriestNpcs.push(n);
    }
    if (/\bmailed\s+by\s+it\b/i.test(n.content)) {
      typoNotes.push({ note: n, snippet: `"mailed by it" / "we was sheltered" / "againt" typos` });
    }
    if (/^(?:flaws|wants):\s*To be defined\s*$/im.test(n.content)) {
      typoNotes.push({
        note: n,
        snippet: `placeholder \`To be defined\` flaws/wants & typos ("main concert", "noble deads")`,
      });
    }
    const cavernsMatch = /hidden\s+caverns\s+of\s+([A-Z][a-zA-Z’'-]+)/.exec(n.content);
    if (cavernsMatch && !/\brocky\s+hill\b/i.test(n.content)) {
      const place = cavernsMatch[1];
      if (!noteNamesLower.has(place.toLowerCase()) && !fullPlain.includes(`[[${place}`)) {
        orphanToponyms.push({ note: n, place });
      }
    }
    if (/\bperformers\s+from\s+Ludenhurst\b/i.test(n.content)) {
      orphanToponyms.push({ note: n, place: `Ludenhurst (tavern belongs in Brambleford)` });
    }
  }

  const sharedPortraits = [...npcImages.entries()].filter(([, list]) => list.length > 1);
  const missingPortraitNpcs = notes.filter(
    (n) => /^\.npc:/m.test(n.content) && !/^reference_img:\s*"?!\[\[[^\]]+\]\]"?/m.test(n.content)
  );
  if (
    sharedPortraits.length > 0 ||
    missingPortraitNpcs.length > 0 ||
    secularPriestNpcs.length > 0 ||
    typoNotes.length > 0 ||
    orphanToponyms.length > 0
  ) {
    const parts: string[] = [];
    const touched = new Set<string>();
    const promptTargets = new Map<string, WorldAuditInputNote>();
    for (const [img, list] of sharedPortraits) {
      parts.push(`${list.map((x) => x.name).join(" & ")} share \`${img}\``);
      const imgStem = img.replace(/\.[^.]+$/, "").toLowerCase();
      for (const x of list) {
        touched.add(x.path);
        const nameWords = x.name.toLowerCase().split(/\W+/).filter(Boolean);
        if (!nameWords.some((w) => w.length > 3 && imgStem.includes(w))) {
          promptTargets.set(x.path, x);
        }
      }
    }
    for (const m of missingPortraitNpcs) {
      parts.push(`${m.name} has no \`reference_img\` portrait`);
      touched.add(m.path);
      promptTargets.set(m.path, m);
    }
    for (const s of secularPriestNpcs) {
      parts.push(`${s.name} (secular mayor/baron) embeds \`![[Priest|clean no-t]]\``);
      touched.add(s.path);
    }
    for (const t of typoNotes) {
      parts.push(`${t.note.name}: ${t.snippet}`);
      touched.add(t.note.path);
    }
    for (const o of orphanToponyms) {
      parts.push(`${o.note.name} names "${o.place}" (not found elsewhere in vault)`);
      touched.add(o.note.path);
    }

    const imagePrompts = [...promptTargets.values()].map(buildNpcImagePrompt);

    findings.push({
      id: "local-npc-and-orphan-slips",
      blastRadius: 1,
      domain: "prose",
      severity: "bad",
      title: `Session NPC carry-overs, Brambleford's Silver Demon tavern & Ludenhurst rocky hill`,
      notePaths: [...touched],
      expected: `Active-session quest-givers, taverns, and faction seats should have distinct portraits/statblocks, clean dialogue prompts, and place names tied to the Pointy Woods map.`,
      measured: parts.join(" · "),
      benchmark: `Internal session-prep consistency check before anchoring local politics and factions.`,
      verdict: `Wire \`mayor-thorne-bramble.webp\` + \`Noble\` statblock + baron flaws/wants into \`Mayor Thorne.md\`, fix typos in \`Mayor Thorne.md\` and \`Cleric Harold.md\`, anchor \`The Silver Demon\` as Brambleford's tavern (replacing its stray "Ludenhurst" mention), and define **Ludenhurst** in \`Lurker’s Hall.md\` as the small cave-riddled rocky hill on and inside which Lurker's Hall is built and runs its utilities.`,
      impactIfChanged: `Touches \`Mayor Thorne.md\`, \`Cleric Harold.md\`, \`The Silver Demon.md\`, \`Brambleford.md\`, and \`Lurker’s Hall.md\`; zero session log edits.`,
      visual: map
        ? {
            key: "session-brambleford-crop",
            caption: `Brambleford (48,-106), Hushwood, and the start of Wisdom's Path (1 mi/hex)`,
            mapNote: map.note,
            level,
            around: [47, -104],
            radius: 5,
            marks: [],
            filename: "session-brambleford.png",
          }
        : undefined,
      imagePrompts: imagePrompts.length > 0 ? imagePrompts : undefined,
      options: [
        {
          id: "fix-noble-mauled-ludenhurst",
          label: `Thorne portrait/Noble + Silver Demon in Brambleford + Ludenhurst rocky hill (Recommended)`,
          summary: `Wires mayor-thorne-bramble.webp & Noble statblock, fixes NPC typos, places The Silver Demon tavern in Brambleford, and defines Ludenhurst as the cave-networked rocky hill beneath Lurker's Hall.`,
          recommended: true,
        },
        {
          id: "drop-ludenhurst",
          label: `Same NPC & Silver Demon fix, but retire the name "Ludenhurst" completely`,
          summary: `Updates Mayor Thorne, Cleric Harold, and The Silver Demon, and replaces Ludenhurst in Lurker's Hall with Lurking Woods.`,
        },
      ],
    });
  }

  // 2. Foreign Pantheon Carry-Over ("Eldath" vs. The Emberbond / Aderyn) (Blast Radius 2)
  const eldathNotes = notes.filter((n) => /\bEldath\b/.test(n.content));
  const hasEmberbond = notes.some((n) => n.name === "The Emberbond" || /\[\[Aderyn,\s*the\s*Fuel/.test(n.content));
  if (eldathNotes.length > 0 && hasEmberbond) {
    const groundedCatacomb = eldathNotes.every((n) =>
      /\bcatacomb|founding\s+patron|old\s+name|Muleann|Aderyn\b/i.test(n.content)
    );
    findings.push({
      id: "local-pantheon-drift",
      blastRadius: 2,
      domain: "lore",
      severity: groundedCatacomb ? "ok" : "bad",
      title: `Brambleford & Cleric Harold name Forgotten Realms "Eldath" instead of The Emberbond`,
      notePaths: eldathNotes.map((n) => n.path),
      expected: `Pilgrims climbing Wisdom's Path to Elken Temple should worship within Caulkin's Emberbond pantheon—or explicitly reflect an older founding shrine beneath the current temple.`,
      measured: `${eldathNotes.map((n) => n.name).join(" & ")} refer to "Eldath temple on Mt. Aleldath" and "Eldath faith", whereas \`Wisdom’s Path.md\`, \`Elken.md\`, and \`Elken Temple.md\` dedicate the summit pyre to \`[[Aderyn, the Fuel]]\`.`,
      benchmark: `Grainbound Ch. 06 (Six-Rung God-Ladder: new state cults never evict lower village stream/ancestor rungs) + \`The Emberbond.md\` ("when a community transitions to a new patron god, a secret shrine is built underground in the catacombs").`,
      verdict: `Align the Mt. Aleldath summit pilgrimage to \`[[Aderyn, the Fuel]]\`, and use \`The Emberbond\`'s own sacred-history rule so Brambleford's conjoined crypt preserves \`[[Muleann, the Morning Dew]]\` (keeping Harold's green-and-blue grave vestments and druidic berry festivals 100% canon!).`,
      impactIfChanged: `Harmonizes \`Brambleford.md\` and \`Cleric Harold.md\` with \`Elken Temple.md\` and \`The Emberbond.md\` without changing Harold's look or crypt role.`,
      visual: map
        ? {
            key: "session-wisdoms-path",
            caption: `Wisdom's Path pilgrimage from Brambleford (100 m) past Oakkeep (1,100 m) to Elken (1,600 m)`,
            mapNote: map.note,
            level,
            around: [58, -98],
            radius: 13,
            marks: [],
            filename: "session-wisdoms-path.png",
          }
        : undefined,
      options: [
        {
          id: "aderyn-summit-muleann-crypt",
          label: `Summit = Aderyn; Brambleford crypt = founding Muleann shrine (Recommended)`,
          summary: `Pilgrims climb to Aderyn's summit pyre at Elken, while Harold tends Brambleford's older founding water-and-dew patron (Muleann) in the conjoined crypt—keeping his blue-green robes and druidic rites intact.`,
          recommended: true,
        },
        {
          id: "pure-aderyn-replacement",
          label: `Replace "Eldath" directly with Aderyn everywhere`,
          summary: `Makes both Brambleford's shrine and the Elken summit pure Aderyn worship.`,
        },
      ],
    });
  }

  // 3. Summit Pyre Fuel & Calorie Ceiling at Elken (1,600 m) (Blast Radius 2)
  const elkenCoords = findMark("Elken", map);
  const elkenHex = hexAt(elkenCoords, map);
  const elkenNotes = notes.filter((n) => n.name === "Elken" || n.name === "Elken Temple");
  if (elkenNotes.length > 0 && (elkenHex?.height ?? 1600) >= 1200) {
    const elkenText = elkenNotes.map((n) => n.content).join("\n");
    const pyreGrounded = /\bWarkam|coal\s+vent|smokeless\s+seam|billet|hot\s+springs?|greenhouses?\b/i.test(elkenText);
    const farmHexesNearElken = map
      ? map.hexes.filter(
          (h) =>
            elkenCoords &&
            axialDist(elkenCoords[0], elkenCoords[1], h.q, h.r) <= 15 &&
            (h.terrain ?? "").includes("farm")
        ).length
      : 0;

    findings.push({
      id: "local-elken-summit-pyre",
      blastRadius: 2,
      domain: "supply",
      severity: pyreGrounded ? "ok" : "ask",
      title: `Elken's peninsula-visible summit pyre & monk village at ${elkenHex?.height ?? 1600} m elevation`,
      notePaths: elkenNotes.map((n) => n.path),
      expected: `An alpine shrine at 1,600 m with zero local grain fields cannot haul bulk firewood or wheat 51 miles up 1,500 m of mountain trail by cart.`,
      measured: `Elken sits at \`(${elkenCoords?.[0] ?? 70},${elkenCoords?.[1] ?? -110})\` (${elkenHex?.height ?? 1600} m, surrounded by 1,800 m peaks, ${farmHexesNearElken} farm hexes within 15 mi), burning a flame seen across Rindelbran.`,
      benchmark: `Grainbound Ch. 01, 03 & 06: wood bonfires devour cords of timber rapidly above treeline; costly-signaling pilgrimage corvée + mineral/Warkam fuel vents sustain high sanctuaries.`,
      verdict: `Ground Elken in a geothermal hot-springs basin (driving bathhouse trade and heated mountain greenhouses), sunlit Warkam-enriched mushroom/flora caves, a Warkam/coal vent + pilgrim pine-billet rite for the pyre, and mule-packed tribute—keeping the upper switchback road network flagged as work in progress.`,
      impactIfChanged: `Gives travellers on Wisdom's Path a concrete pilgrim custom (carrying a pine billet for Aderyn) and explains how Elken survives winter snows.`,
      visual: map
        ? {
            key: "session-elken-summit",
            caption: `Elken Temple (70,-110) at 1,600 m surrounded by 1,700–1,800 m Mt. Aleldath peaks`,
            mapNote: map.note,
            level,
            around: [67, -107],
            radius: 6,
            marks: [],
            filename: "session-elken.png",
          }
        : undefined,
      options: [
        {
          id: "warkam-vent-pilgrim-billet",
          label: `Warkam seam + pilgrim pine-billet rite + mule-packed tribute (Recommended)`,
          summary: `A Warkam/coal vent keeps the smokeless beacon burning; every pilgrim carries one split pine log from the treeline as an offering, and mules pack cheese, smoked fish, and honey.`,
          recommended: true,
        },
        {
          id: "pure-miracle-summer-shrine",
          label: `Pure divine flame + skeleton winter watch`,
          summary: `Aderyn's flame burns without fuel; most monks descend to Brambleford in winter, leaving only the Oracle's inner circle snowed in.`,
        },
      ],
    });
  }

  // 4. Brambleford's 8 Mapped Farm Hexes vs. 330 Residents & Tunnel Chokepoint Toll (Blast Radius 2)
  const brambleNote = notes.find((n) => n.name === "Brambleford");
  const brambleCoords = findMark("Brambleford", map);
  if (brambleNote && map && brambleCoords) {
    const nearbyFarms = map.hexes.filter(
      (h) => axialDist(brambleCoords[0], brambleCoords[1], h.q, h.r) <= 4 && (h.terrain ?? "").includes("farm")
    ).length;
    const tunnelDist = axialDist(brambleCoords[0], brambleCoords[1], 23, -86);
    const fodderGrounded = /\bfodder|pack-mules?|trail\s+rations|oat\b/i.test(brambleNote.content);

    if (nearbyFarms >= 6) {
      findings.push({
        id: "local-brambleford-trailhead-surplus",
        blastRadius: 2,
        domain: "calories",
        severity: fodderGrounded ? "ok" : "ask",
        title: `Brambleford (330 folk) works ${nearbyFarms} 1-mile farm hexes below the tolled Tunnel road`,
        notePaths: [brambleNote.path],
        expected: `330 villagers need under 1.5 sq mi of grain for themselves; 8 mapped farm hexes point to a commercial fodder-and-provisioning surplus tied to the mountain trailhead.`,
        measured: `\`Brambleford.md\` lists ~330 residents and "four fields of grain", while \`Pointy Woods\` level 2 maps ${nearbyFarms} 1-mi farm hexes around \`(48,-106)\` and places the Lord of the Wall's tolled Tunnel ${tunnelDist} mi west at \`(23,-86)\`.`,
        benchmark: `Grainbound Ch. 01: Break-of-Bulk trailheads prosper by selling high-margin oats, hay, and pack rations to climbers—and clash with upstream Chokepoint Barons who skim tolls first.`,
        verdict: `Keep all ${nearbyFarms} mapped farm hexes and 330 residents: read 4 hexes as the village's four grain fields (plus the count's demesne) and the other 4 as commercial oat-and-hay meadows feeding pilgrim pack-mules bound 51 miles up to Elken—explaining why the Wall lord's tunnel toll directly squeezes Mayor Thorne's town.`,
        impactIfChanged: `Explains Brambleford's visible wealth, mule stables, and political friction with the Lord of the Wall without altering map tiles or population.`,
        visual: {
          key: "session-wall-to-brambleford",
          caption: `The Wall & Tunnel (23,-86) chokepoint road leading 25 mi east into Brambleford's 8 farm hexes`,
          mapNote: map.note,
          level,
          around: [35, -96],
          radius: 14,
          marks: ["23,-86=Tolled Tunnel@gold"],
          filename: "session-tunnel-trailhead.png",
        },
        options: [
          {
            id: "trailhead-mule-fodder-hub",
            label: `Trailhead mule-fodder & pilgrim ration surplus (Recommended)`,
            summary: `Extra farm/meadow hexes feed pack-mules and outfit climbers bound for Wisdom's Path; every coin taken at the Tunnel gate reduces what pilgrims spend in Brambleford.`,
            recommended: true,
          },
          {
            id: "iselspear-ducal-rent-farms",
            label: `Surplus fields ship rent-grain north to Iselspear`,
            summary: `Four fields feed Brambleford while four manor fields send annual tax grain north to the young duke's house in Iselspear.`,
          },
        ],
      });
    }
  }

  // 5. Lurker's Hall, Carnsperbourne & Safe Passage: "Live by the Hunt" Prose vs. 11 Farm + 2 Sawmill Hexes (Blast Radius 3)
  const carnsNote = notes.find((n) => n.name === "Carnsperbourne");
  const safeNote = notes.find((n) => n.name === "Safe Passage");
  const hallNote = notes.find((n) => n.name === "Lurker’s Hall" || n.name === "Lurker's Hall");
  const oakCoords = findMark("Oakkeep Ruins", map);
  const safeCoords = findMark("Safe Passage", map);

  if ((carnsNote || safeNote || hallNote) && map) {
    const lurkingFarms = map.hexes.filter(
      (h) => h.q >= 35 && h.q <= 52 && h.r >= -58 && h.r <= -52 && (h.terrain ?? "").includes("farm")
    ).length;
    const lurkingSawmills = map.hexes.filter(
      (h) => h.q >= 35 && h.q <= 52 && h.r >= -58 && h.r <= -52 && (h.terrain ?? "").includes("lumber")
    ).length;
    const passMiles =
      oakCoords && safeCoords ? axialDist(safeCoords[0], safeCoords[1], oakCoords[0], oakCoords[1]) : 32;
    const combinedText = [carnsNote?.content ?? "", safeNote?.content ?? "", hallNote?.content ?? ""].join("\n");
    const hallFrontGrounded = /\bsawmill|lumber\s+front|barley|way-caches\b/i.test(combinedText);

    if (lurkingFarms >= 6) {
      findings.push({
        id: "local-lurkers-hall-farms-and-pass",
        blastRadius: 3,
        domain: "calories",
        severity: hallFrontGrounded ? "ok" : "ask",
        title: `Lurking Woods maps ${lurkingFarms} farm & ${lurkingSawmills} sawmill hexes despite "small need for agriculture" prose`,
        notePaths: [carnsNote?.path, safeNote?.path, hallNote?.path].filter((p): p is string => Boolean(p)),
        expected: `Wild game alone (10× land per calorie) cannot sustain two villages plus a secret hunter academy, and a 32–38 mi mountain climb needs trail caches.`,
        measured: `\`Carnsperbourne.md\` says locals "live by the hunt, and have a small need for agriculture", while \`Pointy Woods\` level 2 draws ${lurkingFarms} farmland hexes and ${lurkingSawmills} lumber-yard hexes around Safe Passage, Carnsperbourne, and Lurker's Hall—plus ${passMiles} straight hexes (~38 road mi, +700 m) with 0 settlements up to Oakkeep Ruins.`,
        benchmark: `Grainbound Ch. 01, 03 & 05: obligate game diets require 10× acreage; water-powered sawmills + upland barley/mushroom calories make a covert highland enclave self-feeding.`,
        verdict: `Keep every mapped hex! Frame the ${lurkingSawmills} water-powered lumber yards and ${lurkingFarms} upland barley/rye hexes (plus the Hall's cave mushrooms) as Lurker's Hall's legal timber-and-farming cover under the Duke of Balestream, while "living by the hunt" means high-value monster pelts/reagents and stocked way-caches along the 38-mile climb to Oakkeep.`,
        impactIfChanged: `Reconciles the 1-mile map tiles with \`Carnsperbourne.md\`, \`Safe Passage.md\`, and \`Lurker’s Hall.md\` and sets realistic 2.5–3 day travel prep on the Safe Passage road.`,
        visual: {
          key: "session-lurking-woods",
          caption: `Safe Passage (37,-54), Carnsperbourne (42,-55), and Lurker's Hall (48,-53) with 11 farm & 2 lumber-yard hexes`,
          mapNote: map.note,
          level,
          around: [44, -54],
          radius: 8,
          marks: ["44,-55=Sawmill@green", "51,-56=Sawmill@green"],
          filename: "session-lurking-woods.png",
        },
        options: [
          {
            id: "timber-cover-barley-and-caches",
            label: `Sawmill & barley cover front + monster-pelt hunting + pass caches (Recommended)`,
            summary: `Sawmills and upland barley/mushroom farms feed the enclave and give Lurker's Hall legitimate timber business downriver; hunters bring monster reagents and keep hidden caches on the 38-mi Oakkeep climb.`,
            recommended: true,
          },
          {
            id: "half-fallow-pioneer-clearings",
            label: `Treat mapped farm hexes as half-abandoned clearings`,
            summary: `Most cleared plots lie fallow meadow for attracting deer and mountain game, keeping the villages small and winter-lean.`,
          },
        ],
      });
    }
  }

  // 6. Deepdoor's Treeless Mine-Props & Smelting Charcoal Lifeline (Blast Radius 3)
  const deepdoorNote = notes.find((n) => n.name === "Deepdoor");
  const combsNote = notes.find((n) => n.name === "The Combs");
  if (deepdoorNote && combsNote) {
    const combined = `${deepdoorNote.content}\n${combsNote.content}`;
    const isTreeless = /no\s+forest\s+grows\s+here|Trees\s+stop\s+at\s+the\s+river/i.test(combined);
    const hasMines = /\bmines?|ore-stamps|bellows\b/i.test(combined);
    const timberGrounded = /\bpit-props?|charcoal|coppice|woodlot|pocket\s+wood|timber.*Pointy Woods|rafted\b/i.test(
      combined
    );

    if (isTreeless && hasMines) {
      findings.push({
        id: "local-deepdoor-mine-timber",
        blastRadius: 3,
        domain: "supply",
        severity: timberGrounded ? "ok" : "ask",
        title: `Deepdoor runs deep Warkam mines & bellows-forges in rain-shadow Combs`,
        notePaths: [deepdoorNote.path, combsNote.path],
        expected: `Underground shaft mining and ore-smelting devour timber pit-props and charcoal (5–7 tons wood per ton of charcoal); a hold in grassy hills needs a protected woodlot or timber artery.`,
        measured: `\`The Combs.md\` establishes rain-shadow grassland ("Trees stop at the river", 5 mi east at Bellwater Falls), while \`Deepdoor.md\` runs Warkam mines, water-wheel ore-stamps, and bellows-forges.`,
        benchmark: `Grainbound Ch. 03: mines and smelters either tend a walled, irrigated coppice woodlot or depend on an external timber/charcoal lifeline.`,
        verdict: `Place Deepdoor on the one sheltered Comb tunnel where a pocket forest survives, expanded and coppiced by the dwarves behind their combe wall and cliff-stream race for mine pit-props and charcoal.`,
        impactIfChanged: `Sustains Deepdoor's Warkam mines and bellows-forges locally while preserving the open sightlines across the rest of the Combs.`,
        visual: map
          ? {
              key: "session-deepdoor-combs",
              caption: `Treeless Combs around Deepdoor (19,-52) meeting Pointy Woods at Bellwater Falls (24.5,-50.2)`,
              mapNote: map.note,
              level,
              around: [24, -52],
              radius: 7,
              marks: [],
              filename: "session-deepdoor-combs.png",
            }
          : undefined,
        options: [
          {
            id: "dwarven-combe-coppice-woodlot",
            label: `Sheltered Comb tunnel pocket forest + dwarven-planted woodlot (Recommended)`,
            summary: `Deepdoor stands on the one Comb cleft with a natural pocket wood, which the dwarves wall off from grazers and irrigate to grow pit-props and charcoal.`,
            recommended: true,
          },
          {
            id: "pointy-woods-timber-charcoal-pact",
            label: `Raft pit-props & charcoal from Pointy Woods across the Bellwater`,
            summary: `Deepdoor hauls timber and charcoal from the east bank of the Bellwater river, binding Count Kelxis and Lurker's Hall in shared logistics.`,
          },
        ],
      });
    }
  }

  findings.sort((a, b) => a.blastRadius - b.blastRadius || a.id.localeCompare(b.id));
  return findings;
}
