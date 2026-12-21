import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { initSystemLoader, makeCtx } from "../sim/test-support";
import { turnSpec } from "./picks";
import {
  attackLine,
  beastFormDetail,
  DEFAULT_FORM_HP,
  drawPowerBlocked,
  druidLevelOf,
  formHp,
  formHpTable,
  formName,
  hasDrawPower,
  isBonusActionText,
  knownForms,
  slotCirclesSpent,
  weaponOptionText,
  wildShapeBlocked,
  wildShapeUses,
  type BeastForm,
} from "./picks-forms";
import type { CharacterSheet } from "../commands/character";

const SNAKE: BeastForm = {
  name: "Snake, Constrictor",
  ac: "12",
  type: "Large Beast",
  speed: "30 ft., swim 30 ft.",
  features: [
    {
      name: "Bite",
      type: "action",
      text: "*Melee Weapon Attack:* +4 to hit, reach 5 ft., one creature.\n\n*Hit:* 5 (1d6 + 2) piercing damage.",
    },
    {
      name: "Constrict",
      type: "action",
      text: "*Melee Weapon Attack:* +4 to hit, reach 5 ft., one creature. *Hit:* 6 (1d8 + 2) bludgeoning damage, and the target is grappled (escape DC 12).",
    },
    {
      name: "Crush",
      type: "bonus",
      text: "One creature grappled by the snake must succeed on a DC 12 STR or take 4 (1d8) bludgeoning damage.",
    },
    { name: "Keen Smell", type: "trait", text: "The snake has advantage on Perception checks that rely on smell." },
  ],
};

describe("Hit Points by Form Size", () => {
  it("reads the Transformation rule's table", () => {
    const table = formHpTable(
      ["|FORM SIZE|HIT POINTS|", "|---|---|", "|Tiny|2 + your PB|", "|Small|5 + your PB|", "|Large|22 + PB|"].join("\n")
    );
    expect(table).toEqual({ tiny: 2, small: 5, large: 22 });
    expect(formHpTable("no table here")).toBeUndefined();
  });

  it("sets a form's HP by the size its type line gives, plus PB", () => {
    expect(formHp("Tiny Beast", 2)).toEqual({ size: "tiny", hp: 4 });
    expect(formHp("Small Beast", 3)).toEqual({ size: "small", hp: 8 });
    expect(formHp("Medium Beast", 2)).toEqual({ size: "medium", hp: 14 });
    expect(formHp("Large Beast", 2)).toEqual({ size: "large", hp: 24 });
    expect(formHp("Huge Beast", 2)).toBeUndefined();
    expect(formHp("Large Beast", 2, { ...DEFAULT_FORM_HP, large: 30 })).toEqual({ size: "large", hp: 32 });
  });
});

describe("beastFormDetail", () => {
  it("gives AC, HP by size, speeds, attacks with bonus and damage, and bonus actions", () => {
    expect(beastFormDetail(SNAKE, 2)).toBe(
      "AC **12** · HP **24** (Large: 22 + PB) · 30 ft., swim 30 ft. · Bite +4, 1d6+2 piercing; Constrict +4, 1d8+2 bludgeoning · bonus: Crush (DC 12 STR)"
    );
  });

  it("names an action that is no attack", () => {
    expect(attackLine({ name: "Web", text: "The spider shoots webbing." })).toBe("Web");
    expect(attackLine({ name: "Peck", text: "+3 to hit, reach 5 ft. *Hit:* 1 piercing damage." })).toBe(
      "Peck +3, 1 piercing"
    );
  });
});

describe("known forms and Wild Shape uses", () => {
  const sheet = {
    traits: { "Known Forms": ["[[Snake, Constrictor]]", "[[druid-forms/Many-Handed Owl (Amalgam)|Owl]]"] },
    identity: { classes: [{ name: "[[x/Druid|Druid]]", level: 6 }] },
    level: 7,
    features: [
      { source: "Druid", kind: "class", features: [{ name: "Wild Shape", text: "… Beast Form and Draw Power." }] },
    ],
  } as unknown as CharacterSheet;

  it("reads the Known Forms trait as note names", () => {
    expect(knownForms(sheet)).toEqual(["Snake, Constrictor", "Many-Handed Owl (Amalgam)"]);
    expect(formName("[[a/b/Wolf.md]]")).toBe("Wolf");
  });

  it("counts uses by the druid's own level", () => {
    expect(druidLevelOf(sheet)).toBe(6);
    expect([2, 5, 6, 13, 18].map(wildShapeUses)).toEqual([1, 1, 2, 3, 4]);
    expect(hasDrawPower(sheet)).toBe(true);
  });

  it("greys Beast Form once every use is spent", () => {
    expect(wildShapeBlocked([], 1)).toBeUndefined();
    expect(wildShapeBlocked([{ resource: "Wild Shape", change: -1 }], 1)).toMatch(/spent/);
    expect(wildShapeBlocked([{ resource: "Wild Shape", change: -1 }], 2)).toBeUndefined();
    expect(wildShapeBlocked([{ resource: "Wild Shape", change: 1 }], 1)).toBeUndefined();
  });

  it("greys Draw Power with no slot of a circle up to PB spent", () => {
    expect(drawPowerBlocked([], 2, 1)).toMatch(/no spell slot/);
    expect(drawPowerBlocked([{ resource: "3rd-Circle Slot", change: -1 }], 2, 1)).toMatch(/no spell slot/);
    expect(drawPowerBlocked([{ resource: "1st-Circle Slot", change: -1 }], 2, 1)).toBeUndefined();
    expect(
      drawPowerBlocked(
        [
          { resource: "1st-Circle Slot", change: -1 },
          { resource: "Wild Shape", change: -1 },
        ],
        2,
        1
      )
    ).toMatch(/Wild Shape spent/);
    expect(
      slotCirclesSpent([
        { resource: "2nd-Circle Slot", change: -1 },
        { resource: "1st-Circle Slot", change: -2 },
        { resource: "Luck", change: -1 },
      ])
    ).toEqual([1, 2]);
  });
});

describe("bonus actions by their text", () => {
  it("knows a feature that says 'As a bonus action'", () => {
    expect(isBonusActionText("You have learned… As a bonus action, choose one creature within 5 feet.")).toBe(true);
    expect(isBonusActionText("As an action, you can magically assume the form of a Beast.")).toBe(false);
    expect(isBonusActionText(undefined)).toBe(false);
  });

  it("reads a weapon option's rule text without its prerequisite and footer", () => {
    const note = [
      "---",
      "option-activation: bonus",
      "---",
      "# Whirling Distraction",
      "```rpg rule.content",
      "name: Whirling Distraction",
      "---",
      "*Prerequisite: Any Whip*",
      "",
      "As a bonus action, you whirl your weapon to confuse a creature who can see you. The creature must succeed on a WIS save or you have advantage on melee weapon attacks against it.",
      "",
      "*Special.* A [[Quarterstaff|quarterstaff]] can also be used.",
      "",
      "*Uses a bonus action.*",
      "```",
    ].join("\n");
    expect(weaponOptionText(note)).toBe(
      "As a bonus action, you whirl your weapon to confuse a creature who can see you. The creature must succeed on a WIS save or you have advantage on melee weapon attacks against it. Special. A quarterstaff can also be used."
    );
    expect(weaponOptionText("# no block")).toBeUndefined();
  });
});

const VAULT = process.env.RPG_VAULT_ROOT ?? resolve(__dirname, "../../../../testing-vault");
const SESSION = "tales-of-the-valiant/binder/01. Journey to Wisdom's Path.md";

describe.skipIf(!existsSync(join(VAULT, SESSION)))("turn picks over the vault", () => {
  beforeAll(initSystemLoader, 120_000);

  it("gives Kowyn his beast forms, Draw Power, and Nature's Gift as a bonus action", async () => {
    const spec = await turnSpec(makeCtx(VAULT), SESSION);
    const kowyn = spec.pcs.find((p) => p.name === "Kowyn")!;
    const field = (id: string) => kowyn.fields.find((f) => f.id === id)!.options!.map((o) => o);
    const action = field("action");
    const bonus = field("bonus");
    const snake = action.find((o) => o.label === "Wild Shape: Snake, Constrictor");
    expect(snake?.detail).toMatch(/AC \*\*12\*\* · HP \*\*24\*\*/);
    expect(snake?.detail).toMatch(/Bite \+4, 1d6\+2 piercing/);
    expect(action.find((o) => o.label === "Wild Shape: Many-Handed Owl (Amalgam)")?.detail).toMatch(
      /HP \*\*4\*\* \(Tiny/
    );
    expect(action.map((o) => o.label)).not.toContain("Nature's Gift");
    expect(bonus.map((o) => o.label)).toEqual(
      expect.arrayContaining(["Nature's Gift", "Wild Shape: Draw Power", "Revert to my own form"])
    );
    expect(bonus.find((o) => o.label === "Wild Shape: Draw Power")?.blocked).toBeDefined();
    expect(bonus.find((o) => o.label === "Whirling Distraction")?.detail).toMatch(/advantage on melee weapon attacks/);
    expect(spec.sections.find((s) => s.title === "Beast forms")?.items.map((i) => i.name)).toEqual([
      "Snake, Constrictor",
      "Many-Handed Owl (Amalgam)",
    ]);
  }, 120_000);
});
