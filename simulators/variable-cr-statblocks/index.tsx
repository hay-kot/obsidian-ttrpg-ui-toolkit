/**
 * Interactive simulator for variable-CR and multi-theme `rpg stat.monster` blocks,
 * exercising real vault pilot notes (`Mage.md`, `Bandit.md`, `Lunarchidna ᴷ.md`) and
 * plain single-CR `Thug.md` (clean at rest, inline CR adjuster inside the CR drawer).
 */
import * as React from "react";
import * as ReactDOM from "react-dom/client";
import { parse as parseYaml } from "yaml";
import { StatblockMonster } from "lib/components/statblock-monster";
import { mapMonster } from "lib/domains/statblocks/monster-fields";
import { resolveStatFeatures } from "lib/domains/statblocks/resolve-features";
import type { ResolvedStatFeature } from "lib/domains/statblocks/types";
import { splitFenceBody } from "lib/utils/fence-split";
import { mountShell, textEditor } from "../core/shell";
import { defineSimulator } from "../core/types";

interface SampleSpec {
  id: string;
  label: string;
  path: string;
  targetHint?: string;
  callArgs?: string[];
  about: string;
}

const SAMPLES: SampleSpec[] = [
  {
    id: "mage",
    label: "Mage (Arcane + Frost Themes)",
    path: "tales-of-the-valiant/worldbuilding/bestiary/npcs/Mage.md",
    about:
      "Merged Arcane + Frost Mage progression: switch between Arcane (Apprentice · 1, Mage · 6, Archmage · 12) and Frost (CR 7 main with isolated Winter lore, inheriting Apprentice & Archmage milestones).",
  },
  {
    id: "frost-alias",
    label: "Frost Mage (.stat(Frost))",
    path: "tales-of-the-valiant/worldbuilding/bestiary/npcs/Mage.md",
    targetHint: "Frost Mage ᴷ",
    about:
      "Opened via @[[Frost Mage ᴷ]].stat(): pre-selects the Frost theme at CR 7 with Frost lore isolated from Arcane.",
  },
  {
    id: "bandit",
    label: "Bandit (1/8 · Captain 2 · Crime Lord 11)",
    path: "tales-of-the-valiant/worldbuilding/bestiary/npcs/Bandit.md",
    about:
      "Three-tier martial NPC ladder anchored on Bandit (CR 1/8), stepping through Bandit Captain (CR 2) to Bandit Crime Lord (CR 11) and stats-only upscaling above CR 11.",
  },
  {
    id: "lunarchidna",
    label: "Lunarchidna (Moon Phases)",
    path: "tales-of-the-valiant/worldbuilding/bestiary/families/aberrations/Lunarchidna ᴷ.md",
    about:
      "Monster growth / moon-phase ladder: Lesser (CR 2), Greater (CR 4 main), and Transcendent (CR 6) unlocking Light Invisibility and Lunar Beam.",
  },
  {
    id: "dragon",
    label: "Red Dragon (4 Ages)",
    path: "tales-of-the-valiant/worldbuilding/bestiary/families/dragons/Red Dragon.md",
    about:
      "Consolidated true Dragon family anchored on Adult Red Dragon (CR 17), stepping through Wyrmling (CR 3), Young (CR 10), Adult (CR 17), and Ancient (CR 21).",
  },
  {
    id: "scavenger",
    label: "Scavenger (Plain Single-CR)",
    path: "tales-of-the-valiant/worldbuilding/bestiary/npcs/Scavenger.md",
    about:
      "Plain single-CR monster: stays completely clean at rest (no progression strip); click CR 2 in the header to open the balance drawer and adjust CR inline.",
  },
];

function extractMonsterFence(noteText: string): { yamlText: string; body?: string } {
  const m = noteText.match(/`{3,}\s*rpg\s+stat\.monster\b[^\n]*\n([\s\S]*?)\n`{3,}/);
  if (!m) return { yamlText: "" };
  const split = splitFenceBody(m[1]);
  return { yamlText: split.yaml, body: split.text };
}

function MonsterHarness({
  yamlText,
  sourcePath,
  targetHint,
  callArgs,
}: {
  yamlText: string;
  sourcePath: string;
  targetHint?: string;
  callArgs?: string[];
}) {
  const parsed = React.useMemo(() => {
    try {
      const obj = parseYaml(yamlText);
      return obj && typeof obj === "object" && !Array.isArray(obj) ? (obj as Record<string, unknown>) : null;
    } catch {
      return null;
    }
  }, [yamlText]);

  const data = React.useMemo(() => {
    if (!parsed) return null;
    const app = (
      globalThis as unknown as {
        app?: { metadataCache?: { getCache?: (p: string) => { frontmatter?: Record<string, unknown> } } };
      }
    ).app;
    const fileFm = app?.metadataCache?.getCache?.(sourcePath)?.frontmatter ?? {};
    return mapMonster({
      ...fileFm,
      ...parsed,
      ...(targetHint ? { _targetHint: targetHint } : {}),
      ...(callArgs?.length ? { _callArgs: callArgs } : {}),
    });
  }, [parsed, sourcePath, targetHint, callArgs]);

  const [resolved, setResolved] = React.useState<ResolvedStatFeature[]>([]);

  React.useEffect(() => {
    if (!data || data.features.length === 0) {
      setResolved([]);
      return;
    }
    let cancelled = false;
    void resolveStatFeatures(data.features, sourcePath, {
      name: data.name.toLowerCase(),
      type: data.type,
      cr: data.cr,
      abilities: data.abilities,
      stats: data.stats,
    }).then((res) => {
      if (!cancelled) setResolved(res);
    });
    return () => {
      cancelled = true;
    };
  }, [data, sourcePath]);

  if (!data) {
    return <div className="notice">rpg stat.monster: unable to parse YAML</div>;
  }

  return (
    <div className="note-statblock">
      <div className="el-pre">
        <div className="block-language-rpg">
          <StatblockMonster
            key={`${sourcePath}:${targetHint ?? ""}:${(callArgs ?? []).join(",")}`}
            name={data.name}
            type={data.type}
            cr={data.cr}
            mainCr={data.mainCr}
            habitat={data.habitat}
            treasure={data.treasure}
            category={data.category}
            image={undefined}
            stats={data.stats}
            abilities={data.abilities}
            unknownAbilities={data.unknownAbilities}
            features={resolved}
            allFeatures={data.allFeatures}
            ranks={data.ranks}
            crRange={data.crRange}
            themes={data.themes}
            activeTheme={data.activeTheme}
            body={data.text}
            sourcePath={sourcePath}
            role={data.role}
            subrole={data.subrole}
            balance={data.balance}
            source={data.source}
            hostSource={data.hostSource}
          />
        </div>
      </div>
    </div>
  );
}

export default defineSimulator({
  async start(ctx) {
    const params = new URLSearchParams(window.location.search);
    let activeSampleId = params.get("sample") || SAMPLES[0].id;
    let customYaml: string | null = null;
    const initialTheme = params.get("theme");

    if (params.get("chrome") === "0") {
      document.body.dataset.simChrome = "0";
    }
    if (initialTheme === "dark" || initialTheme === "light") {
      document.documentElement.dataset.theme = initialTheme;
      document.documentElement.style.colorScheme = initialTheme;
      document.body.classList.toggle("theme-dark", initialTheme === "dark");
      document.body.classList.toggle("theme-light", initialTheme === "light");
    }

    let cardRoot: ReactDOM.Root | null = null;
    let aboutEl!: HTMLElement;
    let chipsEl!: HTMLElement;
    let editor!: ReturnType<typeof textEditor>;

    const syncThemeButtons = () => {
      const isDark = document.body.classList.contains("theme-dark");
      document.querySelectorAll<HTMLButtonElement>("[data-theme-toggle]").forEach((btn) => {
        btn.textContent = isDark ? "Scheme: Dark" : "Scheme: Light";
        btn.setAttribute("aria-pressed", String(isDark));
      });
    };

    const toggleScheme = () => {
      const nextDark = !document.body.classList.contains("theme-dark");
      document.documentElement.dataset.theme = nextDark ? "dark" : "light";
      document.documentElement.style.colorScheme = nextDark ? "dark" : "light";
      document.body.classList.toggle("theme-dark", nextDark);
      document.body.classList.toggle("theme-light", !nextDark);
      syncThemeButtons();
    };

    const currentSample = () => SAMPLES.find((s) => s.id === activeSampleId) ?? SAMPLES[0];
    const sampleYaml = (s: SampleSpec) => extractMonsterFence(ctx.vault.peek(s.path)).yamlText;

    const renderCard = () => {
      const s = currentSample();
      aboutEl.textContent = customYaml ? "Custom edited rpg stat.monster YAML." : s.about;
      chipsEl.querySelectorAll<HTMLButtonElement>("button[data-sample]").forEach((b) => {
        b.setAttribute("aria-pressed", String(b.dataset.sample === s.id && !customYaml));
      });
      cardRoot?.render(
        <MonsterHarness
          yamlText={customYaml ?? sampleYaml(s)}
          sourcePath={s.path}
          targetHint={customYaml ? undefined : s.targetHint}
          callArgs={customYaml ? undefined : s.callArgs}
        />
      );
    };

    const shell = mountShell(ctx, [
      {
        id: "statblock",
        label: "Statblock Card",
        note: "Interactive <code>&lt;StatblockMonster&gt;</code> with Theme tabs, Rank pills, fluid <code>− CR +</code> stepping, stats-only upscaling, and CR-drawer controls.",
        build(el) {
          const toolbar = document.createElement("div");
          toolbar.className = "sim-VCR-toolbar";
          chipsEl = document.createElement("div");
          chipsEl.className = "sim-VCR-chips";
          for (const s of SAMPLES) {
            const b = document.createElement("button");
            b.type = "button";
            b.dataset.sample = s.id;
            b.textContent = s.label;
            b.addEventListener("click", () => {
              activeSampleId = s.id;
              customYaml = null;
              renderCard();
            });
            chipsEl.appendChild(b);
          }

          const toggles = document.createElement("div");
          toggles.className = "sim-VCR-toggles";
          const themeBtn = document.createElement("button");
          themeBtn.type = "button";
          themeBtn.dataset.themeToggle = "1";
          themeBtn.addEventListener("click", toggleScheme);
          toggles.appendChild(themeBtn);

          toolbar.append(chipsEl, toggles);
          aboutEl = document.createElement("p");
          aboutEl.className = "sim-VCR-about";

          const readingWrap = document.createElement("div");
          readingWrap.innerHTML = `<div class="workspace-leaf-content" data-type="markdown"><div class="view-content"><div class="markdown-reading-view"><div class="markdown-preview-view markdown-rendered is-readable-line-width"><div class="markdown-preview-sizer markdown-preview-section sim-VCR-mount"></div></div></div></div></div>`;
          el.append(toolbar, aboutEl, readingWrap);
          cardRoot = ReactDOM.createRoot(readingWrap.querySelector(".sim-VCR-mount")!);
        },
      },
      {
        id: "yaml",
        label: "Block YAML",
        note: "Edit the active <code>rpg stat.monster</code> YAML (<code>ranks:</code>, <code>themes:</code>, <code>min_cr</code>, <code>max_cr</code>) and press <b>Apply</b>.",
        build(el) {
          editor = textEditor(ctx, el, {
            onApply(text) {
              customYaml = text;
              renderCard();
              shell.show("statblock");
            },
            onReset() {
              customYaml = null;
              editor.set(sampleYaml(currentSample()));
              renderCard();
            },
          });
        },
        onShow() {
          editor.set(customYaml ?? sampleYaml(currentSample()));
        },
      },
    ]);

    syncThemeButtons();
    renderCard();
  },
});
