/**
 * Interactive simulator for multi-variant `rpg spell` blocks (`=== theme:` and `=== downcast:`),
 * exercising both `<SpellCard>` (standalone & `.spell()` import) and the ToV system's live
 * `character.spells` + `character.rolls` sheet blocks.
 */
import * as React from "react";
import * as ReactDOM from "react-dom/client";
import { SpellCard, parseSpellFenceBody } from "lib/blocks/spell-card";
import { bindExpressions } from "lib/services/entity-context";
import { loadSystemFromTypeScript } from "lib/systems/ts-loader";
import type { RPGSystem } from "lib/systems/types";
import { mountShell, textEditor } from "../core/shell";
import { defineSimulator } from "../core/types";
import { VARIANT_SPELL_SAMPLES, WIZARD_CLASS_SEED } from "./samples";

interface SheetScenario {
  id: string;
  label: string;
  about: string;
  header: Record<string, unknown>;
  stats: Record<string, unknown>;
  initialSpells: Record<string, unknown>;
}

const SHEET_SCENARIOS: SheetScenario[] = [
  {
    id: "wizard7",
    label: "Lv. 7 Wizard (Themes & Downcast)",
    about:
      "Once 2nd Circle is unlocked, Darkness always displays as normal 2nd-Circle Darkness, with Gloaming tucked neatly inside a collapsible Downcast (1st Circle · Gloaming) reference. In Character Rolls, ② casts normal Darkness and tapping cycles to ① Gloaming.",
    header: {
      classes: [{ name: "[[Wizard]]", level: 7 }],
    },
    stats: { STR: 8, DEX: 14, CON: 14, INT: 18, WIS: 12, CHA: 10 },
    initialSpells: {
      casters: {
        Wizard: {
          cantrips: ["[[Mage Hand]]"],
          prepared: {
            2: ["[[Darkness]]"],
            4: ["[[Polymorph]]"],
          },
          themes: {
            Polymorph: "Beast",
          },
        },
      },
    },
  },
  {
    id: "wizard7-spent",
    label: "Lv. 7 Wizard (2nd Slots Spent)",
    about:
      "Even when all 2nd-Circle slots are spent (●●●), Darkness never mutates in its 2nd-Circle drawer — tap Downcast (1st Circle · Gloaming) to inspect adapted 1st-circle rules, while Character Rolls falls back to ① Gloaming.",
    header: {
      classes: [{ name: "[[Wizard]]", level: 7 }],
    },
    stats: { STR: 8, DEX: 14, CON: 14, INT: 18, WIS: 12, CHA: 10 },
    initialSpells: {
      casters: {
        Wizard: {
          cantrips: ["[[Mage Hand]]"],
          prepared: {
            2: ["[[Darkness]]"],
            4: ["[[Polymorph]]"],
          },
          spent: {
            2: 3,
          },
          themes: {
            Polymorph: "Ooze",
          },
        },
      },
    },
  },
  {
    id: "wizard1",
    label: "Lv. 1 Wizard (Early Downcast)",
    about:
      "Before 2nd-Circle slots unlock at Lv. 3, a 1st-level Wizard prepares Darkness in the 1st-Circle drawer via its Gloaming downcast — and it auto-promotes to 2nd Circle upon reaching Lv. 3.",
    header: {
      classes: [{ name: "[[Wizard]]", level: 1 }],
    },
    stats: { STR: 8, DEX: 14, CON: 14, INT: 16, WIS: 12, CHA: 10 },
    initialSpells: {
      casters: {
        Wizard: {
          cantrips: ["[[Mage Hand]]"],
          prepared: {
            1: ["[[Darkness]]"],
          },
        },
      },
    },
  },
  {
    id: "cleric5",
    label: "Lv. 5 Cleric (Smite Themes)",
    about:
      "Divine Cleric preparing Eldritch Smite (Long-Rest switch between Eldritch [2d8 force + CON save] and Luminous [2d6 radiant rider]) alongside 3rd-Circle Revivify.",
    header: {
      classes: [{ name: "[[Cleric]]", level: 5 }],
    },
    stats: { STR: 16, DEX: 10, CON: 14, INT: 10, WIS: 18, CHA: 12 },
    initialSpells: {
      casters: {
        Cleric: {
          cantrips: ["[[Guidance]]", "[[Sacred Flame]]"],
          prepared: {
            2: ["[[Eldritch Smite]]"],
            3: ["[[Revivify]]"],
          },
          themes: {
            "Eldritch Smite": "Eldritch",
          },
        },
      },
    },
  },
  {
    id: "druid5",
    label: "Lv. 5 Druid (Cross-Tradition)",
    about:
      "Primordial Druid preparing Revivify (resolved cleanly to 2nd-Circle Revive Beast without promoting into Divine Revivify) and Polymorph (locked to Beast unless Biomancy/Alkemancy style is attuned).",
    header: {
      classes: [{ name: "[[Druid]]", level: 7 }],
    },
    stats: { STR: 10, DEX: 14, CON: 14, INT: 10, WIS: 18, CHA: 12 },
    initialSpells: {
      casters: {
        Druid: {
          cantrips: ["[[Druidcraft]]"],
          prepared: {
            2: ["[[Revivify]]"],
            4: ["[[Polymorph]]"],
          },
        },
      },
    },
  },
];

function LiveSheetHarness({ system, scenario }: { system: RPGSystem; scenario: SheetScenario }) {
  const [spellsState, setSpellsState] = React.useState<Record<string, unknown>>(() =>
    JSON.parse(JSON.stringify(scenario.initialSpells))
  );

  React.useEffect(() => {
    setSpellsState(JSON.parse(JSON.stringify(scenario.initialSpells)));
  }, [scenario]);

  const setCasters = React.useCallback((updater: unknown) => {
    setSpellsState((prev) => {
      const prevCasters = (prev.casters ?? {}) as Record<string, unknown>;
      const nextCasters = typeof updater === "function" ? (updater as (p: unknown) => unknown)(prevCasters) : updater;
      return { ...prev, casters: nextCasters };
    });
  }, []);

  const charEntity = system.entities["character"];
  const lookup = (charEntity?.lookup ?? {}) as Record<string, unknown>;
  const frontmatter: Record<string, unknown> = {};
  const blocks: Record<string, unknown> = {
    header: scenario.header,
    health: { current_hp: 38, max_hp: 38 },
    stats: scenario.stats,
    senses: {},
    skills: {},
    rolls: {},
    proficiencies: {},
    features: {},
    spells: spellsState,
    inventory: { items: [] },
  };
  const expressions = bindExpressions(system, { blocks, lookup, frontmatter }, "character");
  const systemCtx = {
    skills: system.skills,
    attributes: system.attributes,
    conditions: system.conditions ?? [],
    traits: system.traits,
  };

  const SpellsComp = charEntity?.blocks?.["spells"];
  const RollsComp = charEntity?.blocks?.["rolls"];

  const spellsSelf = {
    ...spellsState,
    setCasters,
    patchForeignBlock: async () => {},
  };
  const rollsSelf = {
    patchForeignBlock: async () => {},
  };

  return (
    <div className="sim-SV-sheet-stack">
      {RollsComp
        ? (RollsComp({
            self: rollsSelf,
            lookup,
            frontmatter,
            blocks,
            expressions,
            system: systemCtx,
            trigger: () => {},
          }) as React.ReactElement)
        : null}
      {SpellsComp
        ? (SpellsComp({
            self: spellsSelf,
            lookup,
            frontmatter,
            blocks,
            expressions,
            system: systemCtx,
            trigger: () => {},
          }) as React.ReactElement)
        : null}
    </div>
  );
}

function CompendiumHarness({
  sampleId,
  customFence,
  importedMode,
  initialVariant,
}: {
  sampleId: string;
  customFence: string | null;
  importedMode: boolean;
  initialVariant?: string;
}) {
  const sample = VARIANT_SPELL_SAMPLES.find((s) => s.id === sampleId) ?? VARIANT_SPELL_SAMPLES[0];
  const fence = customFence ?? sample.fence;
  const parsed = React.useMemo(() => parseSpellFenceBody(fence), [fence]);

  if (!parsed) {
    return <div className="notice">rpg spell: unable to parse fence body as YAML</div>;
  }

  return (
    <div className={importedMode ? undefined : "note-spell"}>
      {!importedMode && <h1>{sample.title}</h1>}
      <div className="el-pre">
        <div className="block-language-rpg">
          <SpellCard
            body={parsed}
            sourcePath={sample.vaultPath}
            title={importedMode ? sample.title : undefined}
            initialVariant={initialVariant}
          />
        </div>
      </div>
      <p className="rpg-spell-source">
        <strong>Source:</strong> <em>{sample.sourceFooter.replace(/\*\*/g, "")}</em>
      </p>
    </div>
  );
}

export default defineSimulator({
  async start(ctx) {
    const params = new URLSearchParams(window.location.search);
    const initialPanel = params.get("panel") || "compendium";
    const initialSample = params.get("sample") || VARIANT_SPELL_SAMPLES[0].id;
    const initialVariant = params.get("variant") || undefined;
    const initialScenario = params.get("scenario") || SHEET_SCENARIOS[0].id;
    const initialTheme = params.get("theme");

    if (params.get("chrome") === "0") {
      document.body.dataset.simChrome = "0";
    }
    if (initialTheme === "dark" || initialTheme === "light") {
      document.documentElement.dataset.theme = initialTheme;
      document.documentElement.style.colorScheme = initialTheme;
      document.body.classList.toggle("theme-dark", initialTheme === "dark");
      document.body.classList.toggle("theme-light", initialTheme === "light");
    } else {
      document.documentElement.style.colorScheme = document.body.classList.contains("theme-dark") ? "dark" : "light";
    }

    try {
      for (const caster of ["Wizard", "Cleric", "Druid"]) {
        localStorage.setItem(`default:spells:${caster}:0`, "0");
        for (const c of [1, 2, 3, 4]) {
          localStorage.setItem(`default:spells:${caster}:${c}`, "1");
        }
      }
      if (params.get("openDowncast") === "1") {
        localStorage.setItem("default:spells:downcast:Wizard:Darkness", "1");
      } else if (params.get("openDowncast") === "0") {
        localStorage.setItem("default:spells:downcast:Wizard:Darkness", "0");
      }
    } catch {
      /* ignore */
    }

    // Seed Wizard class + all 5 lossless multi-variant #M1 spell notes into the in-memory vault
    // BEFORE evaluating the ToV system bundle so character.tsx indexes every variant.
    ctx.vault.put("tales-of-the-valiant/worldbuilding/traits/classes/Wizard.md", WIZARD_CLASS_SEED);
    for (const s of VARIANT_SPELL_SAMPLES) {
      ctx.vault.put(
        s.vaultPath,
        `---\nsource: ${JSON.stringify(s.sourceFooter)}\ncssclasses:\n  - note-spell\n---\n# ${s.title}\n\`\`\`rpg spell\n${s.fence}\n\`\`\`\n`
      );
    }

    const system = await loadSystemFromTypeScript(ctx.vault as any, "tales-of-the-valiant/config");

    let activeSampleId = initialSample;
    let customFence: string | null = null;
    let importedMode = params.get("mode") === "import";
    let activeScenarioId = initialScenario;

    let compRoot: ReactDOM.Root | null = null;
    let compAboutEl!: HTMLElement;
    let compChipsEl!: HTMLElement;
    let compModeBtn!: HTMLButtonElement;

    let sheetRoot: ReactDOM.Root | null = null;
    let sheetAboutEl!: HTMLElement;
    let sheetChipsEl!: HTMLElement;

    let editor!: ReturnType<typeof textEditor>;

    const syncThemeButtons = () => {
      const isDark = document.body.classList.contains("theme-dark");
      document.querySelectorAll<HTMLButtonElement>("[data-theme-toggle]").forEach((btn) => {
        btn.textContent = isDark ? "Theme: Dark" : "Theme: Light";
        btn.setAttribute("aria-pressed", String(isDark));
      });
    };

    const toggleColorScheme = () => {
      const nextDark = !document.body.classList.contains("theme-dark");
      document.documentElement.dataset.theme = nextDark ? "dark" : "light";
      document.documentElement.style.colorScheme = nextDark ? "dark" : "light";
      document.body.classList.toggle("theme-dark", nextDark);
      document.body.classList.toggle("theme-light", !nextDark);
      syncThemeButtons();
    };

    const renderCompendium = () => {
      const sample = VARIANT_SPELL_SAMPLES.find((s) => s.id === activeSampleId) ?? VARIANT_SPELL_SAMPLES[0];
      compAboutEl.textContent = customFence ? "Custom edited rpg spell fence." : sample.about;
      compChipsEl.querySelectorAll<HTMLButtonElement>("button[data-sample]").forEach((b) => {
        b.setAttribute("aria-pressed", String(b.dataset.sample === sample.id && !customFence));
      });
      compModeBtn.setAttribute("aria-pressed", String(importedMode));
      compModeBtn.textContent = importedMode ? "View: .spell() Import" : "View: Standalone Note";
      compRoot?.render(
        <CompendiumHarness
          sampleId={sample.id}
          customFence={customFence}
          importedMode={importedMode}
          initialVariant={activeSampleId === initialSample && !customFence ? initialVariant : undefined}
        />
      );
    };

    const renderSheet = () => {
      const scenario = SHEET_SCENARIOS.find((s) => s.id === activeScenarioId) ?? SHEET_SCENARIOS[0];
      sheetAboutEl.textContent = scenario.about;
      sheetChipsEl.querySelectorAll<HTMLButtonElement>("button[data-scenario]").forEach((b) => {
        b.setAttribute("aria-pressed", String(b.dataset.scenario === scenario.id));
      });
      if (!system) {
        return;
      }
      sheetRoot?.render(<LiveSheetHarness system={system} scenario={scenario} />);
    };

    const shell = mountShell(ctx, [
      {
        id: "compendium",
        label: "Compendium Card",
        note: "Real <code>&lt;SpellCard&gt;</code> rendering lossless multi-variant <code>rpg spell</code> fences (<code>=== theme:</code> and <code>=== downcast:</code>).",
        build(el) {
          const toolbar = document.createElement("div");
          toolbar.className = "sim-SV-toolbar";
          compChipsEl = document.createElement("div");
          compChipsEl.className = "sim-SV-chips";
          for (const s of VARIANT_SPELL_SAMPLES) {
            const b = document.createElement("button");
            b.type = "button";
            b.dataset.sample = s.id;
            b.textContent = s.title;
            b.addEventListener("click", () => {
              activeSampleId = s.id;
              customFence = null;
              renderCompendium();
            });
            compChipsEl.appendChild(b);
          }

          const toggles = document.createElement("div");
          toggles.className = "sim-SV-toggles";
          compModeBtn = document.createElement("button");
          compModeBtn.type = "button";
          compModeBtn.addEventListener("click", () => {
            importedMode = !importedMode;
            renderCompendium();
          });
          const themeBtn = document.createElement("button");
          themeBtn.type = "button";
          themeBtn.dataset.themeToggle = "1";
          themeBtn.addEventListener("click", toggleColorScheme);
          toggles.append(compModeBtn, themeBtn);

          toolbar.append(compChipsEl, toggles);
          compAboutEl = document.createElement("p");
          compAboutEl.className = "sim-SV-about";

          const readingWrap = document.createElement("div");
          readingWrap.innerHTML = `<div class="workspace-leaf-content" data-type="markdown"><div class="view-content"><div class="markdown-reading-view"><div class="markdown-preview-view markdown-rendered is-readable-line-width"><div class="markdown-preview-sizer markdown-preview-section sim-SV-compendium-mount"></div></div></div></div></div>`;
          el.append(toolbar, compAboutEl, readingWrap);
          compRoot = ReactDOM.createRoot(readingWrap.querySelector(".sim-SV-compendium-mount")!);
        },
      },
      {
        id: "sheet",
        label: "Character Sheet",
        note: "Live ToV <code>character.rolls</code> + <code>character.spells</code> blocks: Long-Rest theme switching, early downcast before circle unlock, and automatic fallback downcast when base slots hit 0.",
        build(el) {
          const toolbar = document.createElement("div");
          toolbar.className = "sim-SV-toolbar";
          sheetChipsEl = document.createElement("div");
          sheetChipsEl.className = "sim-SV-chips";
          for (const sc of SHEET_SCENARIOS) {
            const b = document.createElement("button");
            b.type = "button";
            b.dataset.scenario = sc.id;
            b.textContent = sc.label;
            b.addEventListener("click", () => {
              activeScenarioId = sc.id;
              renderSheet();
            });
            sheetChipsEl.appendChild(b);
          }

          const toggles = document.createElement("div");
          toggles.className = "sim-SV-toggles";
          const themeBtn = document.createElement("button");
          themeBtn.type = "button";
          themeBtn.dataset.themeToggle = "1";
          themeBtn.addEventListener("click", toggleColorScheme);
          toggles.appendChild(themeBtn);

          toolbar.append(sheetChipsEl, toggles);
          sheetAboutEl = document.createElement("p");
          sheetAboutEl.className = "sim-SV-about";

          const readingWrap = document.createElement("div");
          readingWrap.innerHTML = `<div class="workspace-leaf-content" data-type="markdown"><div class="view-content"><div class="markdown-reading-view"><div class="markdown-preview-view markdown-rendered is-readable-line-width"><div class="markdown-preview-sizer markdown-preview-section sim-SV-sheet-mount"></div></div></div></div></div>`;
          el.append(toolbar, sheetAboutEl, readingWrap);
          sheetRoot = ReactDOM.createRoot(readingWrap.querySelector(".sim-SV-sheet-mount")!);
        },
      },
      {
        id: "block",
        label: "Block YAML",
        note: "Edit the active <code>rpg spell</code> fence body (<code>=== theme:</code> / <code>=== downcast:</code>) and press <b>Apply</b>.",
        build(el) {
          editor = textEditor(ctx, el, {
            onApply(text) {
              customFence = text;
              renderCompendium();
              shell.show("compendium");
            },
            onReset() {
              customFence = null;
              const sample = VARIANT_SPELL_SAMPLES.find((s) => s.id === activeSampleId) ?? VARIANT_SPELL_SAMPLES[0];
              editor.set(sample.fence);
              renderCompendium();
            },
          });
        },
        onShow() {
          const sample = VARIANT_SPELL_SAMPLES.find((s) => s.id === activeSampleId) ?? VARIANT_SPELL_SAMPLES[0];
          editor.set(customFence ?? sample.fence);
        },
      },
    ]);

    syncThemeButtons();
    renderCompendium();
    renderSheet();
    if (initialPanel === "sheet" || initialPanel === "compendium" || initialPanel === "block") {
      shell.show(initialPanel);
    }
  },
});
