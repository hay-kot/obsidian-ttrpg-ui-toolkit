import { describe, expect, it } from "vitest";
import {
  extractPoolMagics,
  parseSpellFenceBody,
  resolveSpellVariantForCaster,
  spellIndexEntriesOf,
  spellMagicSources,
  spellStyleNames,
  spellVariantsOf,
} from "./variants";

const POLYMORPH_FENCE = `
circle: 4th-Circle
school: Transmutation
casting: 1 action
components: [V, S, M (a caterpillar cocoon)]

=== theme: Beast
source: [[[Arcane]], [[Primordial]]]
range: 60 ft.
duration: Concentration, up to 1 hour
summary: Transform a creature into a beast.
roll:
  form: save
  circle: 4
  save: { ability: WIS, on_success: negates }
---
This spell transforms a creature that you can see within range into a new [[Beast]] form.

The target's game statistics, including mental ability scores, are replaced by the statistics of the chosen beast.

=== theme: Ooze
name: Amorphous Form
source: [[[Arcane]], [[Wyrd]]]
style: [[[Biomancy]], [[Alkemancy]]]
range: Touch
components: [V, S, M (a drop of gelatin)]
duration: Concentration, up to 10 minutes
summary: Reshape a touched creature into a malleable ooze.
roll:
  form: save
  circle: 4
  save: { ability: CON, on_success: negates }
---
You reshape a creature you touch into an [[Ooze]] of CR 2 or lower. Unlike beast transformation, the target retains its Intelligence, Wisdom, and Charisma scores.

**At Higher Circles.** At 6th-circle you may choose CR 4; at 8th-circle CR 5.
`;

const DARKNESS_DOWNCAST_FENCE = `
circle: 2nd-Circle
source: [[[Arcane]], [[Wyrd]]]
school: Evocation
casting: 1 action
range: 60 ft.
components: [V, M (bat fur and a drop of pitch)]
duration: Concentration, up to 10 minutes
summary: Fill a 15-foot sphere with magical darkness.
---
Magical darkness spreads from a point you choose within range to fill a 15-foot-radius sphere for the duration.

=== downcast: Gloaming
name: Gloaming
circle: 1st-Circle
range: 90 ft.
components: [V, S]
duration: Concentration, up to 1 minute
summary: Dim bright light in a 50-foot sphere into twilight gloom.
---
You weave a 50-foot-radius sphere of twilight gloom centered on a point within range. Bright light in the sphere becomes dim light, and nonmagical flames cannot illuminate it above dim light.
`;

const CREATE_CONSTRUCT_FENCE = `
school: Conjuration
casting: 1 action
duration: Concentration, up to 1 hour

=== theme: Construct
circle: 5th-Circle
source: [[[Arcane]]]
range: 90 ft.
components: [V, S, M (an ornate stone and metal lockbox worth at least 500 gp)]
summary: Assemble a CR 5 construct servant.
---
You assemble an arcane construct of CR 5 or lower in an unoccupied space within 90 feet.

=== theme: Giant
name: Conjure Giant
circle: 6th-Circle
source: [[[Primordial]]]
range: 60 ft.
components: [V, S]
summary: Call forth a primordial giant ally of CR 6.
---
You call forth a primordial [[Giant]] of CR 6 or lower in an unoccupied space within 60 feet.
`;

const REVIVIFY_FENCE = `
school: Necromancy
casting: 1 action
range: Touch
duration: Instantaneous

=== theme: Revivify
circle: 3rd-Circle
source: [[[Divine]], [[Wyrd]]]
components: [V, S, M (diamonds worth 300 gp, which the spell consumes)]
summary: Return a creature that died within the last minute to 1 HP.
---
You touch a creature that has died within the last minute. That creature returns to life with 1 hit point.

=== downcast: Revive Beast
name: Revive Beast
circle: 2nd-Circle
source: [[[Primordial]]]
components: [V, S, M (herbs and amber worth 100 gp, which the spell consumes)]
summary: Return a beast that died within the last minute to 1 HP.
---
You touch a [[Beast]] that has died within the last minute. That beast returns to life with 1 hit point.
`;

describe("parseSpellFenceBody", () => {
  it("parses classic single-variant spell fences unchanged", () => {
    const body = parseSpellFenceBody(`circle: Cantrip\nsource: [[[Arcane]]]\n---\nA spectral floating hand.`);
    expect(body).not.toBeNull();
    expect(body?.circle).toBe("Cantrip");
    expect(body?.text).toBe("A spectral floating hand.");
    expect(body?.variants).toBeUndefined();
    expect(spellVariantsOf(body ?? undefined, "Mage Hand")).toHaveLength(1);
  });

  it("parses multi-theme fences with shared top-level YAML inheritance and full prose", () => {
    const body = parseSpellFenceBody(POLYMORPH_FENCE);
    expect(body).not.toBeNull();
    expect(body?.variants).toHaveLength(2);

    const [beast, ooze] = body!.variants!;
    expect(beast.key).toBe("Beast");
    expect(beast.kind).toBe("theme");
    expect(beast.body.circle).toBe("4th-Circle");
    expect(beast.body.school).toBe("Transmutation");
    expect(beast.body.range).toBe("60 ft.");
    expect(beast.body.roll?.save?.ability).toBe("WIS");
    expect(beast.body.text).toContain("new [[Beast]] form");

    expect(ooze.key).toBe("Ooze");
    expect(ooze.kind).toBe("theme");
    expect(ooze.body.name).toBe("Amorphous Form");
    expect(ooze.body.circle).toBe("4th-Circle");
    expect(ooze.body.school).toBe("Transmutation");
    expect(ooze.body.casting).toBe("1 action");
    expect(ooze.body.range).toBe("Touch");
    expect(ooze.body.roll?.save?.ability).toBe("CON");
    expect(ooze.body.text).toContain("**At Higher Circles.**");
  });

  it("supports appending === downcast: beneath an existing standalone spell without leaking prose or upcast", () => {
    const withDowncastUpcast = `${DARKNESS_DOWNCAST_FENCE}\n`.replace(
      "summary: Dim bright light in a 50-foot sphere into twilight gloom.",
      "summary: Dim bright light in a 50-foot sphere into twilight gloom.\nroll:\n  form: save\n  circle: 1\n  damage: { roll: 1d6, type: necrotic }\n  upcast:\n    2: { damage: { roll: 2d6, type: necrotic } }"
    );
    const body = parseSpellFenceBody(withDowncastUpcast);
    expect(body).not.toBeNull();
    expect(body?.variants).toHaveLength(2);

    const [base, downcast] = body!.variants!;
    expect(base.kind).toBe("theme");
    expect(base.body.circle).toBe("2nd-Circle");
    expect(base.body.text).toContain("15-foot-radius sphere");

    expect(downcast.kind).toBe("downcast");
    expect(downcast.key).toBe("Gloaming");
    expect(downcast.body.circle).toBe("1st-Circle");
    expect(downcast.body.school).toBe("Evocation");
    expect(downcast.body.casting).toBe("1 action");
    expect(downcast.body.text).toContain("50-foot-radius sphere of twilight gloom");
    expect(downcast.body.text).not.toContain("15-foot-radius");
    // Downcast never scales by higher spell slots (higher slots cast the normal version)
    expect(downcast.body.roll?.circle).toBe(1);
    expect(downcast.body.roll?.upcast).toBeUndefined();

    // spellVariantsOf replaces internal "Canonical" sentinel with the host spell name
    const namedVariants = spellVariantsOf(body ?? undefined, "Darkness");
    expect(namedVariants.map((v) => v.key)).toEqual(["Darkness", "Gloaming"]);
  });
});

describe("indexing helpers", () => {
  it("indexes every variant's magic sources, styles, and circles", () => {
    const body = parseSpellFenceBody(CREATE_CONSTRUCT_FENCE)!;
    const entries = spellIndexEntriesOf(body);
    expect(entries).toHaveLength(2);
    expect(entries.map((e) => e.circle)).toEqual(["5th-Circle", "6th-Circle"]);
    expect(entries.flatMap((e) => spellMagicSources(e.source))).toEqual(["Arcane", "Primordial"]);

    const poly = parseSpellFenceBody(POLYMORPH_FENCE)!;
    expect(poly.variants!.flatMap((v) => spellStyleNames(v.body.style))).toEqual(["biomancy", "alkemancy"]);
  });

  it("extracts bare magic stems from pool expressions", () => {
    expect(extractPoolMagics("[[Divine]]")).toEqual(["Divine"]);
    expect(extractPoolMagics("#Primordial-Leveled")).toEqual(["Primordial"]);
    expect(extractPoolMagics("#Arcane-Cantrip, #Wyrd-Cantrip")).toEqual(["Arcane", "Wyrd"]);
    expect(extractPoolMagics("@worldbuilding/spells")).toEqual([]);
  });
});

describe("resolveSpellVariantForCaster", () => {
  it("offers Long-Rest theme switching when multiple themes match, and auto-locks single-match traditions", () => {
    const poly = parseSpellFenceBody(POLYMORPH_FENCE)!;

    // Arcane Wizard matches both Beast and Ooze
    const wizardDefault = resolveSpellVariantForCaster(poly, {
      casterMagics: ["Arcane"],
      maxCircle: 4,
    });
    expect(wizardDefault.eligibleThemes.map((t) => t.key)).toEqual(["Beast", "Ooze"]);
    expect(wizardDefault.activeKey).toBe("Beast");

    const wizardOoze = resolveSpellVariantForCaster(poly, {
      casterMagics: ["Arcane"],
      maxCircle: 4,
      selectedTheme: "Ooze",
    });
    expect(wizardOoze.activeKey).toBe("Ooze");
    expect(wizardOoze.active.name).toBe("Amorphous Form");
    expect(wizardOoze.active.roll?.save?.ability).toBe("CON");

    // Primordial Druid only matches Beast (unless attuned to Biomancy style)
    const druid = resolveSpellVariantForCaster(poly, {
      casterMagics: ["Primordial"],
      maxCircle: 4,
    });
    expect(druid.eligibleThemes.map((t) => t.key)).toEqual(["Beast"]);
    expect(druid.activeKey).toBe("Beast");

    // Biomancy-attuned Druid unlocks Ooze as well
    const bioDruid = resolveSpellVariantForCaster(poly, {
      casterMagics: ["Primordial"],
      casterStyles: ["Biomancy"],
      maxCircle: 4,
    });
    expect(bioDruid.eligibleThemes.map((t) => t.key)).toEqual(["Beast", "Ooze"]);

    // Wyrd Witch only matches Ooze
    const witch = resolveSpellVariantForCaster(poly, {
      casterMagics: ["Wyrd"],
      maxCircle: 4,
    });
    expect(witch.eligibleThemes.map((t) => t.key)).toEqual(["Ooze"]);
    expect(witch.activeKey).toBe("Ooze");
  });

  it("gates cross-circle themes by each tradition's own circle", () => {
    const construct = parseSpellFenceBody(CREATE_CONSTRUCT_FENCE)!;

    // Level 9 Wizard (maxCircle 5, Arcane) -> Construct at 5th Circle
    const wiz9 = resolveSpellVariantForCaster(construct, {
      casterMagics: ["Arcane"],
      maxCircle: 5,
    });
    expect(wiz9.activeKey).toBe("Construct");
    expect(wiz9.effectiveCircle).toBe(5);

    // Level 9 Druid (maxCircle 5, Primordial) -> Giant requires 6th Circle (> maxCircle 5)
    const druid9 = resolveSpellVariantForCaster(construct, {
      casterMagics: ["Primordial"],
      maxCircle: 5,
    });
    expect(druid9.activeKey).toBe("Giant");
    expect(druid9.effectiveCircle).toBe(6);

    // Level 11 Druid (maxCircle 6, Primordial) -> Giant unlocked at 6th Circle
    const druid11 = resolveSpellVariantForCaster(construct, {
      casterMagics: ["Primordial"],
      maxCircle: 6,
    });
    expect(druid11.activeKey).toBe("Giant");
    expect(druid11.effectiveCircle).toBe(6);
  });

  it("activates early downcast before baseCircle unlocks, then keeps canonical spell active with downcast attached for inspection", () => {
    const darkness = parseSpellFenceBody(DARKNESS_DOWNCAST_FENCE)!;

    // Level 1 Wizard (maxCircle 1): only downcast is castable -> early downcast into 1st-Circle Gloaming
    const lv1 = resolveSpellVariantForCaster(
      darkness,
      {
        casterMagics: ["Arcane"],
        maxCircle: 1,
      },
      "Darkness"
    );
    expect(lv1.mode).toBe("early-downcast");
    expect(lv1.activeKey).toBe("Gloaming");
    expect(lv1.baseCircle).toBe(2);
    expect(lv1.downcastCircle).toBe(1);
    expect(lv1.effectiveCircle).toBe(1);

    // Level 3+ Wizard (maxCircle 2): promotes permanently to Darkness; Gloaming stays attached for inspection / 1st-slot rolls
    const lv3 = resolveSpellVariantForCaster(
      darkness,
      {
        casterMagics: ["Arcane"],
        maxCircle: 2,
      },
      "Darkness"
    );
    expect(lv3.mode).toBe("theme");
    expect(lv3.activeKey).toBe("Darkness");
    expect(lv3.effectiveCircle).toBe(2);
    expect(lv3.downcastVariant?.key).toBe("Gloaming");
    expect(lv3.downcastCircle).toBe(1);
  });

  it("keeps cross-tradition downcasts at their own circle without promoting into another tradition", () => {
    const revivify = parseSpellFenceBody(REVIVIFY_FENCE)!;

    // Cleric (Divine, maxCircle 3) gets 3rd-Circle Revivify, no Primordial downcast
    const cleric = resolveSpellVariantForCaster(revivify, {
      casterMagics: ["Divine"],
      maxCircle: 3,
    });
    expect(cleric.activeKey).toBe("Revivify");
    expect(cleric.effectiveCircle).toBe(3);
    expect(cleric.downcastVariant).toBeUndefined();

    // Druid (Primordial, maxCircle 3) gets 2nd-Circle Revive Beast even at Level 5+
    const druid = resolveSpellVariantForCaster(revivify, {
      casterMagics: ["Primordial"],
      maxCircle: 3,
    });
    expect(druid.activeKey).toBe("Revive Beast");
    expect(druid.mode).toBe("theme");
    expect(druid.baseCircle).toBe(2);
    expect(druid.effectiveCircle).toBe(2);
  });
});
