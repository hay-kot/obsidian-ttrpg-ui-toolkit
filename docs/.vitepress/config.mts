import { defineConfig } from "vitepress";
import { withMermaid } from "vitepress-plugin-mermaid";

// https://vitepress.dev/reference/site-config
export default withMermaid(
  defineConfig({
    title: "Obsidian RPG UI",
    description:
      "Character sheets, session logs, living compendiums, battle and hex maps, encounter simulation, PDF import, and GM tools for Obsidian",
    base: "/obsidian-rpg-ui/",
    srcExclude: [
      "full-system-typescript-plan.md",
      "plan-typescriptSystemDefinitions.prompt.md",
      "lonelog-declaration-reform.md",
      "ui-review/**",
    ],
    themeConfig: {
      search: {
        provider: "local",
      },
      nav: [
        { text: "Home", link: "/" },
        { text: "Getting Started", link: "/getting-started/quick-start" },
        { text: "Character & Compendium", link: "/character-sheet/overview" },
        { text: "Session Log & GM", link: "/session-log" },
        { text: "Maps", link: "/maps/battle-maps" },
        { text: "CLI & LLM GM", link: "/rpg-cli" },
      ],

      sidebar: [
        {
          text: "Getting Started",
          items: [
            { text: "Quick Start", link: "/getting-started/quick-start" },
            { text: "Installation & Setup", link: "/getting-started/installation" },
            { text: "Settings & Vault Styling", link: "/getting-started/settings-and-styling" },
          ],
        },
        {
          text: "Character Sheet",
          items: [
            { text: "Sheet Overview & Blocks", link: "/character-sheet/overview" },
            { text: "Features, Choices & Resources", link: "/character-sheet/features" },
            { text: "Passives & Toggles", link: "/passives-and-toggles" },
            { text: "Inventory & Loadouts", link: "/character-sheet/inventory" },
            { text: "Phone, Rolling & Legend", link: "/character-sheet/phone-and-rolling" },
            { text: "Frontmatter", link: "/character-sheet/frontmatter" },
          ],
        },
        {
          text: "Compendium & Rules",
          items: [
            { text: "Rules & @[[…]] References", link: "/components/rules-and-references" },
            { text: "Folder Calls & Filtering", link: "/components/folder-calls" },
            { text: "Rule: Related", link: "/components/rule-related" },
            { text: "Tables, Lists & Figures", link: "/components/tables-and-lists" },
            { text: "Statblocks, Templates & Summons", link: "/components/statblocks" },
            { text: "Spells & Items", link: "/components/spell-components" },
            { text: "Compilation (Obsidian Bases)", link: "/components/compilation" },
          ],
        },
        {
          text: "Session Log & GM Play",
          items: [
            { text: "Session Log (rpg log)", link: "/session-log" },
            { text: "GM Screen & GM Features", link: "/components/feature-gm" },
            { text: "Single Combat Contests", link: "/dungeon-master/single-combat" },
            { text: "Initiative Tracker", link: "/dungeon-master/initiative-tracker" },
            { text: "Drafting Block (rpg draft)", link: "/draft-block" },
            { text: "Improve the Wording", link: "/reword" },
          ],
        },
        {
          text: "Maps & Exploration",
          items: [
            { text: "Battle Maps (Square Grid)", link: "/maps/battle-maps" },
            { text: "Overworld Hex Maps", link: "/maps/hex-maps" },
            { text: "Hexcrawl, Terrain & Hex Flowers", link: "/hexcrawl-exploration" },
          ],
        },
        {
          text: "Encounters, Import & Art",
          items: [
            { text: "Encounter Catalog & Simulator", link: "/encounter-catalog" },
            { text: "PDF Book Import", link: "/pdf-import" },
            { text: "Image Studio", link: "/image-studio" },
            { text: "Card Frames", link: "/card-frames" },
            { text: "Hotbar Icon Prompts", link: "/hotbar-icon-prompts" },
          ],
        },
        {
          text: "Headless CLI & LLM GM",
          items: [
            { text: "rpg CLI Reference", link: "/rpg-cli" },
            { text: "An LLM as Game Master", link: "/game-master" },
            { text: "GM mistakes", link: "/gm-mistakes" },
            { text: "The GM Link (GitHub Relay)", link: "/gm-link" },
          ],
        },
        {
          text: "Systems & Architecture",
          items: [
            { text: "TypeScript System Definitions", link: "/concepts/system-architecture" },
            { text: "State Storage", link: "/concepts/state-storage" },
            { text: "Dynamic Content & Formulas", link: "/concepts/dynamic-content" },
            { text: "Simulators & DevTools", link: "/concepts/simulators-and-devtools" },
            { text: "Legacy Block History", link: "/migration-guide" },
          ],
        },
      ],

      socialLinks: [{ icon: "github", link: "https://github.com/ddspog/obsidian-rpg-ui" }],
    },
    vite: {
      optimizeDeps: {
        include: ["@braintree/sanitize-url"],
      },
      resolve: {
        alias: {
          dayjs: "dayjs/",
        },
      },
    },
    markdown: {
      languageAlias: {
        rpg: "yaml",
        lonelog: "markdown",
      },
      // Inline code is shown as written: without v-pre, Vue reads {{...}}
      // inside backticks as an expression, which fails the build (or prints nothing).
      config(md) {
        const codeInline = md.renderer.rules.code_inline!;
        md.renderer.rules.code_inline = (tokens, idx, options, env, self) => {
          tokens[idx].attrSet("v-pre", "");
          return codeInline(tokens, idx, options, env, self);
        };
      },
    },
    mermaid: {
      theme: "default",
    },
  })
);
