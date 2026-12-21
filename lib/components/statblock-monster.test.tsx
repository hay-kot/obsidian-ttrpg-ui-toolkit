import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("./markdown", () => ({
  Markdown: ({ source }: { source?: string }) => React.createElement("div", { "data-md": source ?? "" }),
}));

import { mapMonster } from "../domains/statblocks/monster-fields";
import type { ResolvedStatFeature } from "../domains/statblocks/types";
import { settingsStore } from "../services/settings-store";
import { StatblockMonster } from "./statblock-monster";

describe("StatblockMonster balance readout", () => {
  it("renders an interactive CR button with a badge when flagged", () => {
    settingsStore.setSettings({ statblockBalance: "all", statblockRoleGuesses: "sure" } as never);
    const html = renderToStaticMarkup(
      React.createElement(StatblockMonster, {
        name: "Weak Giant º",
        type: "Huge Giant",
        cr: "8",
        source: 'Adapted to **Tales of the Valiant** from **D&D 5e** "Test".',
        stats: { ac: "14", hp: "90", speed: "40 ft." },
        abilities: { str: 5, dex: 0, con: 4, int: -1, wis: 0, cha: 0 },
        features: [
          {
            name: "Club",
            type: "action",
            text: "*Melee Weapon Attack:* +8 to hit, reach 10 ft., one target. *Hit:* 18 (3d8 + 5) bludgeoning damage.",
          },
        ],
      })
    );
    expect(html).toContain("rpg-statblock-cr-btn");
    expect(html).toContain("is-flagged");
    expect(html).toContain("rpg-statblock-cr-badge");
    expect(html).toContain("↓");
  });

  it("renders static CR text when statblockBalance is none", () => {
    settingsStore.setSettings({ statblockBalance: "none", statblockRoleGuesses: "sure" } as never);
    const html = renderToStaticMarkup(
      React.createElement(StatblockMonster, {
        name: "Weak Giant º",
        type: "Huge Giant",
        cr: "8",
        stats: { ac: "14", hp: "90", speed: "40 ft." },
        abilities: { str: 5, dex: 0, con: 4, int: -1, wis: 0, cha: 0 },
        features: [
          {
            name: "Club",
            type: "action",
            text: "*Melee Weapon Attack:* +8 to hit, reach 10 ft., one target. *Hit:* 18 (3d8 + 5) bludgeoning damage.",
          },
        ],
      })
    );
    expect(html).not.toContain("rpg-statblock-cr-btn");
    expect(html).toContain(">CR 8<");
    expect(html).not.toContain("rpg-statblock-progression");
  });

  it("keeps plain single-CR monsters clean at rest while rendering theme tabs, rank pills, and CR stepper on merged monsters", () => {
    settingsStore.setSettings({ statblockBalance: "all", statblockRoleGuesses: "sure" } as never);
    const plainHtml = renderToStaticMarkup(
      React.createElement(StatblockMonster, {
        name: "Goblin",
        type: "Small Humanoid",
        cr: "1/4",
        stats: { ac: "14", hp: "12", speed: "30 ft." },
        abilities: { str: -1, dex: 2, con: 0, int: 0, wis: -1, cha: -1 },
        features: [
          {
            name: "Scimitar",
            type: "action",
            text: "*Melee Weapon Attack:* +4 to hit, reach 5 ft., one target. *Hit:* 5 (1d6 + 2) slashing damage.",
          },
        ],
      })
    );
    expect(plainHtml).not.toContain("rpg-statblock-progression");

    const mergedRaw = {
      name: "Mage",
      theme_label: "Arcane",
      type: "Medium Humanoid (Any Lineage)",
      cr: "6",
      role: "striker",
      subrole: "artillery",
      stats: { ac: "12 (15 with mage armor)", hp: "81", speed: "30 ft." },
      abilities: { str: -1, dex: 2, con: 1, int: 6, wis: 4, cha: 1 },
      lore: "Arcane scholars.",
      ranks: {
        "1": { name: "Mage Apprentice", stats: { hp: "27" } },
        "6": { name: "Mage" },
        "12": { name: "Archmage", stats: { hp: "155" } },
      },
      shared_features: [
        { name: "Magic Resistance", type: "trait", min_cr: 10, text: "Advantage on saves vs. spells." },
      ],
      features: [
        { name: "Multiattack", type: "action", min_cr: 2, text: "The mage makes three Arcane Burst attacks." },
        {
          name: "Arcane Burst",
          type: "action",
          text: "*Ranged Spell Attack:* +6 to hit, range 120 ft., one target. *Hit:* 13 (2d10 + 2) force damage.",
        },
      ],
      themes: {
        Frost: {
          name: "Frost Mage ᴷ",
          cr: "7",
          stats: { ac: "16", hp: "152", resistant: "cold" },
          lore: "Winter scholars.",
          features: [
            {
              name: "Ice Shard",
              type: "action",
              text: "*Ranged Spell Attack:* +7 to hit, range 120 ft., one target. *Hit:* 18 (4d8) cold damage.",
            },
          ],
        },
      },
    };

    const mappedMain = mapMonster(mergedRaw);
    const mainHtml = renderToStaticMarkup(
      React.createElement(StatblockMonster, {
        name: mappedMain.name,
        type: mappedMain.type,
        cr: mappedMain.cr,
        mainCr: mappedMain.mainCr,
        stats: mappedMain.stats,
        abilities: mappedMain.abilities,
        features: mappedMain.features as ResolvedStatFeature[],
        allFeatures: mappedMain.allFeatures,
        ranks: mappedMain.ranks,
        themes: mappedMain.themes,
        activeTheme: mappedMain.activeTheme,
        body: mappedMain.text,
      })
    );
    expect(mainHtml).toContain("rpg-statblock-progression");
    expect(mainHtml).toContain("rpg-statblock-themes");
    expect(mainHtml).toContain(">Arcane<");
    expect(mainHtml).toContain(">Frost<");
    expect(mainHtml).toContain("Apprentice · 1");
    expect(mainHtml).toContain("Archmage · 12");
    expect(mainHtml).toContain('data-md="Arcane scholars."');
    expect(mainHtml).not.toContain("Winter scholars.");

    // Call-site override to Apprentice (CR 1): scales down from CR 6, sheds Multiattack, pins Apprentice name & HP
    const mappedApprentice = mapMonster({ ...mergedRaw, _callArgs: ["cr=1"] });
    const appHtml = renderToStaticMarkup(
      React.createElement(StatblockMonster, {
        name: mappedApprentice.name,
        type: mappedApprentice.type,
        cr: mappedApprentice.cr,
        mainCr: mappedApprentice.mainCr,
        stats: mappedApprentice.stats,
        abilities: mappedApprentice.abilities,
        features: mappedApprentice.features as ResolvedStatFeature[],
        allFeatures: mappedApprentice.allFeatures,
        ranks: mappedApprentice.ranks,
        themes: mappedApprentice.themes,
        activeTheme: mappedApprentice.activeTheme,
        body: mappedApprentice.text,
      })
    );
    expect(appHtml).toContain("Mage Apprentice");
    expect(appHtml).not.toContain("↺ CR 6");
    expect(appHtml).not.toContain("Multiattack");

    // Upscale above maxAuthoredCr (CR 15 > CR 12): shows Stats scaled tag and reset button
    const mappedUpscaled = mapMonster({ ...mergedRaw, _callArgs: ["cr=15"] });
    const upHtml = renderToStaticMarkup(
      React.createElement(StatblockMonster, {
        name: mappedUpscaled.name,
        type: mappedUpscaled.type,
        cr: mappedUpscaled.cr,
        mainCr: mappedUpscaled.mainCr,
        stats: mappedUpscaled.stats,
        abilities: mappedUpscaled.abilities,
        features: mappedUpscaled.features as ResolvedStatFeature[],
        allFeatures: mappedUpscaled.allFeatures,
        ranks: mappedUpscaled.ranks,
        themes: mappedUpscaled.themes,
        activeTheme: mappedUpscaled.activeTheme,
        body: mappedUpscaled.text,
      })
    );
    expect(upHtml).toContain("↺ CR 6");
    expect(upHtml).toContain("Stats scaled (&gt; CR 12)");
    expect(upHtml).toContain("Magic Resistance");

    // Cross-source provenance badges on pills/tabs and header (`ᴰ` / `ᴷ`)
    const withSources = mapMonster({
      ...mergedRaw,
      source: 'From **Tales of the Valiant** "Monster Vault" by **Kobold Press**.',
      ranks: {
        ...mergedRaw.ranks,
        "12": {
          name: "Archmage",
          label: "Archmage",
          source:
            'Adapted to **Tales of the Valiant** from **D&D 5e (2024)** "Monster Manual" by **Wizards of the Coast**.',
        },
      },
      themes: {
        Frost: {
          ...mergedRaw.themes.Frost,
          source: 'From **D&D 5e** "Deep Magic Volume 2" by **Kobold Press** and adapted to **Tales of the Valiant**.',
        },
      },
      _callArgs: ["Archmage"],
    });
    const badgeHtml = renderToStaticMarkup(
      React.createElement(StatblockMonster, {
        name: withSources.name,
        type: withSources.type,
        cr: withSources.cr,
        mainCr: withSources.mainCr,
        stats: withSources.stats,
        abilities: withSources.abilities,
        features: withSources.features as ResolvedStatFeature[],
        allFeatures: withSources.allFeatures,
        ranks: withSources.ranks,
        themes: withSources.themes,
        activeTheme: withSources.activeTheme,
        source: withSources.source,
        hostSource: withSources.hostSource,
      })
    );
    expect(badgeHtml).toContain("rpg-statblock-source-glyph");
    expect(badgeHtml).toContain(">ᴰ<");
    expect(badgeHtml).toContain(">ᴷ<");
  });
});
