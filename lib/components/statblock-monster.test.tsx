import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("./markdown", () => ({ Markdown: () => null }));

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
  });
});
