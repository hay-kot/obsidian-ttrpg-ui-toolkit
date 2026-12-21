import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { resolveStatFeatures } from "./resolve-features";

/** Wrap a feature.details body in its fence + a host doc. */
function featureDoc(body: string): string {
  return "```rpg feature.details\n" + body + "\n```";
}

const VOLLEY = `name: Volley
type: action
auto: "abilities.dex"
tiers:
  0: { hit: 5, damage: "16 (3d10)" }
  2: { hit: 7, damage: "20 (4d10)" }
---
+{{hit}} hit, {{damage}} damage.`;

describe("resolveStatFeatures — auto tier selection", () => {
  const files: Record<string, string> = {};

  beforeEach(() => {
    (globalThis as unknown as { app: unknown }).app = {
      metadataCache: {
        getFirstLinkpathDest: (stem: string) => (files[stem] ? { path: `${stem}.md` } : null),
      },
      vault: {
        cachedRead: async (f: { path: string }) => files[f.path.replace(/\.md$/, "")] ?? "",
      },
    };
  });

  afterEach(() => {
    delete (globalThis as unknown as { app?: unknown }).app;
    for (const k of Object.keys(files)) delete files[k];
  });

  it("reads the `auto` path from the statblock to pick the tier", async () => {
    files["Volley"] = featureDoc(VOLLEY);
    const out = await resolveStatFeatures([{ ref: "[[Volley]]" }], "src.md", {
      abilities: { dex: 2 },
    });
    expect(out[0].text).toContain("+7 hit");
    expect(out[0].text).toContain("20 (4d10)");
  });

  it("an explicit ref.tier overrides `auto`", async () => {
    files["Volley"] = featureDoc(VOLLEY);
    const out = await resolveStatFeatures([{ ref: "[[Volley]]", tier: 0 }], "src.md", {
      abilities: { dex: 2 },
    });
    expect(out[0].text).toContain("+5 hit");
  });

  it("falls back to the first tier when `auto` resolves to an unknown tier", async () => {
    files["Volley"] = featureDoc(VOLLEY);
    const out = await resolveStatFeatures([{ ref: "[[Volley]]" }], "src.md", {
      abilities: { dex: 9 },
    });
    expect(out[0].text).toContain("+5 hit"); // first tier (0)
  });

  it("falls back to the first tier when there is no `auto` and no ref.tier", async () => {
    files["Bite"] = featureDoc(`name: Bite
type: action
tiers:
  0: { hit: 3 }
  1: { hit: 6 }
---
+{{hit}} hit.`);
    const out = await resolveStatFeatures([{ ref: "[[Bite]]" }], "src.md", {});
    expect(out[0].text).toContain("+3 hit");
  });
});

describe("resolveStatFeatures — expression evaluation in text", () => {
  const files: Record<string, string> = {};

  beforeEach(() => {
    (globalThis as unknown as { app: unknown }).app = {
      metadataCache: {
        getFirstLinkpathDest: (stem: string) => (files[stem] ? { path: `${stem}.md` } : null),
      },
      vault: {
        cachedRead: async (f: { path: string }) => files[f.path.replace(/\.md$/, "")] ?? "",
      },
    };
  });

  afterEach(() => {
    delete (globalThis as unknown as { app?: unknown }).app;
    for (const k of Object.keys(files)) delete files[k];
  });

  it("evaluates ternary with truthy comparison", async () => {
    files["Intro"] = featureDoc(`name: Intro
type: action
tiers:
  1: { actions: "one action" }
---
Take {{actions}}. {{ self.stats.crew > 3 ? "Reduced if fewer than half." }}`);
    const out = await resolveStatFeatures([{ ref: "[[Intro]]" }], "src.md", {
      stats: { crew: 5 },
    });
    expect(out[0].text).toContain("one action");
    expect(out[0].text).toContain("Reduced if fewer than half.");
  });

  it("evaluates ternary with falsy comparison (omits text)", async () => {
    files["Intro"] = featureDoc(`name: Intro
type: action
tiers:
  1: { actions: "one action" }
---
Take {{actions}}. {{ self.stats.crew > 3 ? "Reduced if fewer than half." }}`);
    const out = await resolveStatFeatures([{ ref: "[[Intro]]" }], "src.md", {
      stats: { crew: 2 },
    });
    expect(out[0].text).toContain("one action");
    expect(out[0].text).not.toContain("Reduced");
  });

  it("evaluates full ternary with else branch", async () => {
    files["Intro"] = featureDoc(`name: Intro
type: action
---
{{ self.stats.crew > 20 ? "Can't move if < 3 crew" : "Can't act if < 2 crew." }}`);
    const out = await resolveStatFeatures([{ ref: "[[Intro]]" }], "src.md", {
      stats: { crew: 3 },
    });
    expect(out[0].text).toContain("Can't act if < 2 crew.");
  });

  it("evaluates math (division)", async () => {
    files["Intro"] = featureDoc(`name: Intro
type: action
---
fewer than {{ self.stats.crew / 2 }} crew`);
    const out = await resolveStatFeatures([{ ref: "[[Intro]]" }], "src.md", {
      stats: { crew: 6 },
    });
    expect(out[0].text).toContain("fewer than 3 crew");
  });

  it("evaluates nested {{ }} inside ternary string", async () => {
    files["Intro"] = featureDoc(`name: Intro
type: action
---
{{ self.stats.crew > 3 ? "fewer than {{ self.stats.crew / 2 }}" }}`);
    const out = await resolveStatFeatures([{ ref: "[[Intro]]" }], "src.md", {
      stats: { crew: 8 },
    });
    expect(out[0].text).toContain("fewer than 4");
  });

  it("resolves self.name from selfProps", async () => {
    files["Intro"] = featureDoc(`name: Intro
type: action
---
the {{self.name}} acts.`);
    const out = await resolveStatFeatures([{ ref: "[[Intro]]" }], "src.md", {
      name: "keelboat",
    });
    expect(out[0].text).toContain("the keelboat acts.");
  });
});

describe("resolveStatFeatures — string concatenation with `+`", () => {
  const files: Record<string, string> = {};

  beforeEach(() => {
    (globalThis as unknown as { app: unknown }).app = {
      metadataCache: {
        getFirstLinkpathDest: (stem: string) => (files[stem] ? { path: `${stem}.md` } : null),
      },
      vault: {
        cachedRead: async (f: { path: string }) => files[f.path.replace(/\.md$/, "")] ?? "",
      },
    };
  });

  afterEach(() => {
    delete (globalThis as unknown as { app?: unknown }).app;
    for (const k of Object.keys(files)) delete files[k];
  });

  // The spellcasting "At will:" pattern: a ternary whose truthy branch
  // concatenates a multi-line string literal with a tier value.
  it("concatenates a multi-line string literal with a tier value", async () => {
    files["Spell"] = featureDoc(`name: Spellcasting
type: action
tiers:
  druid: { attr: "WIS", dc: 13, at_will: "druidcraft, speak with animals" }
---
The {{self.name}} casts spells, using {{attr}} (DC {{dc}}).{{ at_will ? '
At will: ' + at_will }}`);
    const out = await resolveStatFeatures([{ ref: "[[Spell]]", tier: "druid" }], "src.md", {
      name: "druid",
    });
    expect(out[0].text).toContain("using WIS (DC 13)");
    expect(out[0].text).toContain("At will: druidcraft, speak with animals");
  });

  it("omits the concatenated clause when the operand is falsy", async () => {
    files["Spell"] = featureDoc(`name: Spellcasting
type: action
tiers:
  druid: { at_will: "x" }
---
Casts.{{ 3_day ? '
3/day each: ' + 3_day }}`);
    const out = await resolveStatFeatures([{ ref: "[[Spell]]", tier: "druid" }], "src.md", {});
    expect(out[0].text).toBe("Casts.");
  });

  it("concatenates a string literal with a numeric value", async () => {
    files["Save"] = featureDoc(`name: Save
type: action
tiers:
  1: { dc: 13 }
---
{{ 'spell save DC ' + dc }}`);
    const out = await resolveStatFeatures([{ ref: "[[Save]]", tier: 1 }], "src.md", {});
    expect(out[0].text).toContain("spell save DC 13");
  });

  it("still performs numeric addition when both operands are numbers", async () => {
    files["Atk"] = featureDoc(`name: Strike
type: action
tiers:
  1: { bonus: 5 }
---
+{{ bonus + 2 }} to hit`);
    const out = await resolveStatFeatures([{ ref: "[[Atk]]", tier: 1 }], "src.md", {});
    expect(out[0].text).toContain("+7 to hit");
  });
});

describe("resolveStatFeatures — inline features", () => {
  const files: Record<string, string> = {};

  beforeEach(() => {
    (globalThis as unknown as { app: unknown }).app = {
      metadataCache: {
        getFirstLinkpathDest: (stem: string) => (files[stem] ? { path: `${stem}.md` } : null),
      },
      vault: {
        cachedRead: async (f: { path: string }) => files[f.path.replace(/\.md$/, "")] ?? "",
      },
    };
  });

  afterEach(() => {
    delete (globalThis as unknown as { app?: unknown }).app;
    for (const k of Object.keys(files)) delete files[k];
  });

  it("resolves inline features alongside refs in the order written", async () => {
    files["Traits"] = [
      featureDoc(`name: Keen Smell\ntype: trait\n---\nAdvantage on Perception.`),
      featureDoc(`name: Claws\ntype: action\n---\n*Melee Weapon Attack:* +5 to hit.`),
    ].join("\n");

    const out = await resolveStatFeatures(
      [
        { ref: "@[[Traits]]#Keen Smell" },
        { name: "Bound Guardian", type: "trait", text: "Called down from **Nyx**." },
        { ref: "@[[Traits]]#Claws" },
        { name: "Beak", type: "action", text: "*Melee Weapon Attack:* +3 to hit, *Hit:* 1 piercing damage." },
        { name: "Flutter", type: "Bonus Action", text: "Moves 10 ft." },
        { name: "Snap", type: "reaction", text: "Pecks an attacker." },
      ],
      "src.md",
      { name: "nyxborn tiger" }
    );

    expect(out.map((f) => ({ name: f.name, type: f.type, text: f.text }))).toEqual([
      { name: "Keen Smell", type: "trait", text: "Advantage on Perception." },
      { name: "Bound Guardian", type: "trait", text: "Called down from **Nyx**." },
      { name: "Claws", type: "action", text: "*Melee Weapon Attack:* +5 to hit." },
      { name: "Beak", type: "action", text: "*Melee Weapon Attack:* +3 to hit, *Hit:* 1 piercing damage." },
      { name: "Flutter", type: "bonus", text: "Moves 10 ft." },
      { name: "Snap", type: "reaction", text: "Pecks an attacker." },
    ]);
  });

  it("evaluates {{ }} expressions in inline features when present", async () => {
    const out = await resolveStatFeatures(
      [{ name: "Call", type: "trait", text: "The {{self.name}} answers the seals." }],
      "src.md",
      { name: "tiger" }
    );
    expect(out).toEqual([{ name: "Call", type: "trait", text: "The tiger answers the seals." }]);
  });

  it("resolves inline-only features even when app is not present", async () => {
    delete (globalThis as unknown as { app?: unknown }).app;
    const out = await resolveStatFeatures(
      [
        { name: "Skilled", type: "trait", text: "Proficient in *Stealth*." },
        { name: "Beak", type: "action", text: "*Melee Weapon Attack:* +3 to hit." },
      ],
      "src.md",
      {}
    );
    expect(out).toEqual([
      { name: "Skilled", type: "trait", text: "Proficient in *Stealth*." },
      { name: "Beak", type: "action", text: "*Melee Weapon Attack:* +3 to hit." },
    ]);
  });

  it("exposes self.cr_num, self.pb, min_cr/max_cr gates, and CR-band tiers for fluid statblocks", async () => {
    files["ScalingStrike"] = featureDoc(`name: Scaling Strike
type: action
auto: "cr"
tiers:
  0-1: { dice: "1d6" }
  2-8: { dice: "2d8" }
  9+: { dice: "4d8" }
---
*Melee Weapon Attack:* +{{ self.pb + self.abilities.str }} to hit (save DC {{ 8 + self.pb + self.abilities.str }}). *Hit:* {{dice}} slashing damage.`);

    const atCrHalf = await resolveStatFeatures(
      [
        { name: "Multiattack", type: "action", min_cr: 2, text: "Makes {{ self.cr_num >= 5 ? 3 : 2 }} attacks." },
        { ref: "[[ScalingStrike]]" },
      ],
      "src.md",
      { cr: "1/2", abilities: { str: 2 } }
    );
    expect(atCrHalf).toHaveLength(1);
    expect(atCrHalf[0].text).toBe("*Melee Weapon Attack:* +4 to hit (save DC 12). *Hit:* 1d6 slashing damage.");

    const atCr6 = await resolveStatFeatures(
      [
        { name: "Multiattack", type: "action", min_cr: 2, text: "Makes {{ self.cr_num >= 5 ? 3 : 2 }} attacks." },
        { ref: "[[ScalingStrike]]" },
      ],
      "src.md",
      { cr: "6", abilities: { str: 4 } }
    );
    expect(atCr6.map((f) => f.text)).toEqual([
      "Makes 3 attacks.",
      "*Melee Weapon Attack:* +7 to hit (save DC 15). *Hit:* 2d8 slashing damage.",
    ]);
  });

  it("prefers an unprefixed feature block over an earlier creature-scoped id block on bare #Name lookups", async () => {
    files["SharedTraits"] = [
      featureDoc(
        `id: "Behir Striker: Bite"\nname: "Bite"\ntype: action\n---\n*Melee Weapon Attack:* +7 to hit, *Hit:* 15 piercing damage.`
      ),
      featureDoc(`name: "Bite"\ntype: action\n---\n*Melee Weapon Attack:* +14 to hit, *Hit:* 24 piercing damage.`),
      featureDoc(`id: "Only Scoped: Tail"\nname: "Tail"\ntype: action\n---\n*Melee Weapon Attack:* +9 to hit.`),
    ].join("\n");

    const out = await resolveStatFeatures(
      [
        { ref: "@[[SharedTraits]]#Behir Striker: Bite" },
        { ref: "@[[SharedTraits]]#Bite" },
        { ref: "@[[SharedTraits]]#Tail" },
      ],
      "src.md",
      {}
    );
    expect(out.map((f) => f.text)).toEqual([
      "*Melee Weapon Attack:* +7 to hit, *Hit:* 15 piercing damage.",
      "*Melee Weapon Attack:* +14 to hit, *Hit:* 24 piercing damage.",
      "*Melee Weapon Attack:* +9 to hit.",
    ]);
  });
});
