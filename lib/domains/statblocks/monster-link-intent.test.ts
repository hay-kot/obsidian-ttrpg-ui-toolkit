import { afterEach, describe, expect, it } from "vitest";
import { mapMonster } from "./monster-fields";
import {
  clearMonsterLinkHints,
  recordMonsterClickHint,
  recordMonsterHoverHint,
  resolveContextualMonsterVariant,
} from "./monster-link-intent";

function fakeElement(ancestors: Record<string, { attrs?: Record<string, string> }>): HTMLElement {
  return {
    closest: (selector: string) => {
      for (const part of selector.split(",").map((s) => s.trim())) {
        if (part in ancestors) {
          const entry = ancestors[part];
          return {
            getAttribute: (name: string) => entry.attrs?.[name] ?? null,
          } as unknown as Element;
        }
      }
      return null;
    },
  } as unknown as HTMLElement;
}

describe("resolveContextualMonsterVariant", () => {
  afterEach(() => {
    clearMonsterLinkHints();
  });

  const mage = mapMonster({
    name: "Mage",
    theme_label: "Arcane",
    type: "Medium Humanoid",
    cr: "6",
    stats: { ac: "12", hp: "90" },
    abilities: { str: 0, dex: 2, con: 1, int: 6, wis: 1, cha: 0 },
    ranks: {
      "1": { name: "Mage Apprentice", label: "Apprentice" },
      "6": { name: "Mage", label: "Mage" },
      "12": { name: "Archmage", label: "Archmage" },
    },
    themes: {
      Frost: {
        name: "Frost Mage",
        cr: "7",
        stats: { ac: "16", hp: "152" },
        abilities: { str: 0, dex: 2, con: 2, int: 7, wis: 4, cha: 0 },
      },
    },
  });

  it("matches native ![[Archmage]] and ![[Mage|Frost Mage]] embeds", () => {
    const archEl = fakeElement({
      ".internal-embed": { attrs: { src: "Archmage", alt: "Archmage" } },
    });
    expect(
      resolveContextualMonsterVariant(archEl, {
        baseName: mage.name,
        mainCr: mage.mainCr,
        ranks: mage.ranks,
        themes: mage.themes,
      })
    ).toEqual({ themeKey: "Arcane", cr: "12" });

    const frostEl = fakeElement({
      ".internal-embed": {
        attrs: { src: "tales-of-the-valiant/worldbuilding/bestiary/npcs/Mage", alt: "Frost Mage ᴷ" },
      },
    });
    expect(
      resolveContextualMonsterVariant(frostEl, {
        baseName: mage.name,
        mainCr: mage.mainCr,
        ranks: mage.ranks,
        themes: mage.themes,
      })
    ).toEqual({ themeKey: "Frost", cr: "7" });
  });

  it("matches hover popover and one-shot link click hints", () => {
    recordMonsterHoverHint({
      href: "Archmage",
      label: "Archmage",
      resolvedPath: "bestiary/npcs/Mage.md",
      at: Date.now(),
    });
    const popEl = fakeElement({ ".hover-popover": {} });
    expect(
      resolveContextualMonsterVariant(popEl, {
        sourcePath: "bestiary/npcs/Mage.md",
        baseName: mage.name,
        mainCr: mage.mainCr,
        ranks: mage.ranks,
        themes: mage.themes,
      })
    ).toEqual({ themeKey: "Arcane", cr: "12" });

    recordMonsterClickHint({
      href: "Frost Mage",
      label: "Frost Mage",
      resolvedPath: "bestiary/npcs/Mage.md",
      at: Date.now(),
    });
    const paneEl = fakeElement({});
    expect(
      resolveContextualMonsterVariant(paneEl, {
        sourcePath: "bestiary/npcs/Mage.md",
        baseName: mage.name,
        mainCr: mage.mainCr,
        ranks: mage.ranks,
        themes: mage.themes,
      })
    ).toEqual({ themeKey: "Frost", cr: "7" });

    // Consumed once: subsequent direct open stays null (main CR)
    expect(
      resolveContextualMonsterVariant(paneEl, {
        sourcePath: "bestiary/npcs/Mage.md",
        baseName: mage.name,
        mainCr: mage.mainCr,
        ranks: mage.ranks,
        themes: mage.themes,
      })
    ).toBeNull();
  });
});
