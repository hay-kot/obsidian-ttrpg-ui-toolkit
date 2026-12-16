import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { performance } from "node:perf_hooks";
import { describe, expect, it } from "vitest";
import { boot } from "../../../cli/rpg/app";
import { findCard, playCard } from "../../../cli/rpg/gm/play";
import { appListSource } from "../lists/app-source";
import { findAllFences, type ListFile, type ListSource } from "../lists/resolve-entries";
import { buildGMStacksFromFeatures } from "../session-log/gm-cards";
import { GMLoader } from "../../services/gm-loader";
import { parseTableBlock } from "./parse-table-block";
import { resolveTableCalls } from "./resolve-table-calls";
import { rollOnce } from "./roll";
import { resolveTableRoll } from "../gm/steps";

function memorySource(files: Record<string, string>): ListSource {
  const entries: ListFile[] = Object.keys(files)
    .sort()
    .map((path) => ({
      path,
      basename: path.split("/").pop()!.replace(/\.md$/, ""),
    }));
  return {
    listFolderFiles(folderTarget: string): ListFile[] {
      const clean = folderTarget.replace(/^\/+|\/+$/g, "");
      return entries
        .filter((f) => f.path.startsWith(`${clean}/`) || f.path.includes(`/${clean}/`))
        .sort((a, b) => a.basename.localeCompare(b.basename));
    },
    resolveFile(target: string): ListFile | null {
      const clean = target.replace(/\.md$/, "");
      return entries.find((f) => f.path === `${clean}.md` || f.basename === clean) ?? null;
    },
    async read(path: string): Promise<string | null> {
      return files[path] ?? null;
    },
    frontmatter(): Record<string, unknown> | undefined {
      return undefined;
    },
    async fences(path: string) {
      const raw = files[path];
      return raw ? findAllFences(raw) : null;
    },
  };
}

describe("resolveTableCalls", () => {
  const vaultFiles: Record<string, string> = {
    "sys/worldbuilding/enchantments/weapon/Flame Tongue.md": [
      "# Flame Tongue",
      "```rpg item.magic",
      'name: "Flame Tongue"',
      'type: "Weapon (Any Sword)"',
      "rarity: Rare",
      "tier: 2",
      "themes: [armaments]",
      'cost: "7,000 gp"',
      "---",
      "Fiery sword.",
      "```",
    ].join("\n"),
    "sys/worldbuilding/enchantments/staff/Staff of Healing.md": [
      "# Staff of Healing",
      "```rpg item.magic",
      'name: "Staff of Healing"',
      'type: "Staff"',
      "rarity: Rare",
      "tier: 2",
      "themes: [implements, relics]",
      'cost: "13,000 gp"',
      "---",
      "Heals allies.",
      "```",
    ].join("\n"),
    "sys/worldbuilding/enchantments/wondrous/Belt of Giant Strength.md": [
      "# Belt of Giant Strength",
      "```rpg item.magic",
      'name: "Belt of Giant Strength"',
      'type: "Wondrous Item"',
      "rarity: Rarity Varies",
      'tier: "2–4"',
      "themes: [armaments]",
      "rarities:",
      '  - { variant: "Hill giant", rarity: Rare, tier: 2, cost: "10,000 gp" }',
      '  - { variant: "Cloud giant", rarity: Legendary, tier: 4, cost: "60,000 gp" }',
      "---",
      "Giant belt.",
      "```",
    ].join("\n"),
    "sys/worldbuilding/enchantments/weapon/Weapon, +1, +2 or +3.md": [
      "# Weapon, +1, +2 or +3",
      "```rpg item.magic",
      "name: Weapon, +1, +2 or +3",
      "rarity: Rarity Varies",
      "themes: [armaments]",
      "applies_to:",
      "  kinds: [weapon]",
      "variants:",
      "  columns: [bonus, rarity, price]",
      "  rows:",
      '    - { bonus: "+1", rarity: Uncommon, tier: 1, price: "1,000 gp + base" }',
      '    - { bonus: "+2", rarity: Rare, tier: 2, price: "5,000 gp + base" }',
      "---",
      "Magic weapon.",
      "```",
    ].join("\n"),
    "sys/worldbuilding/enchantments/wondrous/Orb of Dragonkind ᴰ.md": [
      "# Orb of Dragonkind ᴰ",
      "```rpg item.magic",
      'name: "Orb of Dragonkind"',
      'type: "Wondrous Item"',
      "rarity: Artifact",
      "tier: 4",
      "themes: [arcana, relics]",
      "---",
      "Artifact.",
      "```",
    ].join("\n"),
  };

  it("parses @call directives, expands Rarity Varies entries, sorts, and updates d* header", async () => {
    const raw = [
      "@call @[[worldbuilding/enchantments/]].filter(themes contains armaments).filter(rarity == Rare).block(item.magic) | ${link} | ${type} | ${tier_label} | ${cost} |",
      "|d*|Item|Type|Tier|Cost|",
      "|---|---|---|---|---|",
      "|= {{ roll }} =|",
      "|= {{ paginate 15 pages }} =|",
      "[ARMAMENTS RARE]",
    ].join("\n");

    const parsed = parseTableBlock("armaments-rare", raw);
    expect(parsed.calls).toHaveLength(1);
    expect(parsed.rows).toHaveLength(0);

    const resolved = await resolveTableCalls(parsed, "sys/compendium/07.md", memorySource(vaultFiles));
    // Immutable: original parsed TableDef stays untouched
    expect(parsed.rows).toHaveLength(0);

    expect(resolved.columnLabels[0]).toBe("d3");
    expect(resolved.columns[0]).toBe("d3");
    expect(resolved.keyColumn).toBe("d3");
    expect(resolved.rows.map((r) => r.cells.map((c) => c.value))).toEqual([
      ["1", "[[Belt of Giant Strength]] (Hill giant)", "Wondrous Item", "Tier 2", "10,000 gp"],
      ["2", "[[Flame Tongue]]", "Weapon (Any Sword)", "Tier 2", "7,000 gp"],
      ["3", "[[Weapon, +1, +2 or +3]] (+2)", "Weapon", "Tier 2", "5,000 gp + base"],
    ]);

    // Footer roll and GM Screen table roll both resolve against the dynamic rows
    const outcome = rollOnce(resolved, ["item"], undefined, () => 0.5);
    expect(outcome).toEqual({
      kind: "hit",
      rolled: 2,
      values: ["[[Flame Tongue]]"],
    });
    expect(resolveTableRoll("@[[07]]#armaments-rare d3=1 ->", resolved)).toBe(
      "@[[07]]#armaments-rare d3=1 -> Item: [[Belt of Giant Strength]] (Hill giant) · Type: Wondrous Item · Tier: Tier 2 · Cost: 10,000 gp"
    );
  });

  const realVault = resolve(__dirname, "../../../../../..");
  const hasRealVault = existsSync(resolve(realVault, "tales-of-the-valiant/gm-tools/solo-play/Treasure by Rarity.md"));

  it.skipIf(!hasRealVault)("resolves all 24 themed tables and rolls Treasure by Rarity against the vault", async () => {
    const ctx = boot(realVault);
    const toolNote = ctx.note("tales-of-the-valiant/gm-tools/solo-play/Treasure by Rarity.md");
    const loader = new GMLoader({
      resolve: (r: string) => {
        const f = ctx.vault.resolveLink(
          r
            .replace(/^@?\[\[|\]\]$/g, "")
            .split("|")[0]
            .split("#")[0]
            .trim(),
          toolNote.path
        );
        return f ? { name: f.basename, path: f.path, file: f } : null;
      },
      read: async (n) => ctx.vault.readSync(n.file),
      frontmatter: (n) => ctx.metadataCache.frontmatterOf(n.file) ?? undefined,
      listSource: appListSource(ctx.app as unknown as import("obsidian").App),
    });

    const t0 = performance.now();
    const features = await loader.loadGMFeatures({ name: toolNote.basename, path: toolNote.path, file: toolNote });
    const stepCtx = await loader.loadStepCtx(features);
    const coldMs = performance.now() - t0;

    const t1 = performance.now();
    await loader.loadStepCtx(features);
    const warmMs = performance.now() - t1;

    const themedRefs = Object.keys(stepCtx.tables ?? {}).filter((k) =>
      /#(arcana|armaments|implements|relics)-/.test(k)
    );
    expect(themedRefs).toHaveLength(24);
    for (const ref of themedRefs) {
      const tbl = stepCtx.tables![ref];
      expect(tbl.rows.length).toBeGreaterThanOrEqual(10);
      expect(tbl.columnLabels[0]).toBe(`d${tbl.rows.length}`);
    }

    const cards = buildGMStacksFromFeatures(features).flatMap((st) =>
      st.cards.map((c) => ({ name: c.name, stack: String(st.label ?? ""), template: c.logTemplate }))
    );
    const screen = { note: toolNote.path, features, ctx: stepCtx, cards };
    const card = findCard(screen, "Treasure by Rarity");
    for (const [kind, rar] of [
      ["Arcana magic item ᴰ", "Rare"],
      ["Armaments magic item ᴰ", "Fabled"],
      ["Implements magic item ᴰ", "Common"],
      ["Relics magic item ᴰ", "Legendary"],
    ]) {
      const played = playCard(screen, card, "", { treasure_by_rarity: kind }, [rar]);
      const joined = played.lines.join("\n");
      expect(joined).toMatch(/-> Item: \[\[[^\]]+\]\](?:\s+\([^)]+\))? · Type: .+/);
      if (rar !== "Fabled") {
        expect(joined).toMatch(/· Cost: .+/);
      }
    }
    console.info(
      `[bench] 24 dynamic tables over 1,454 items: cold=${coldMs.toFixed(1)}ms, warm=${warmMs.toFixed(1)}ms`
    );
  });
});
