import { defineConfig } from "vitepress";
import { withMermaid } from "vitepress-plugin-mermaid";

// https://vitepress.dev/reference/site-config
export default withMermaid(
  defineConfig({
    title: "Obsidian DnD UI Toolkit",
    description: "Modern UI elements for playing Dungeons and Dragons in Obsidian",
    base: "/obsidian-dnd-ui-toolkit/",
    themeConfig: {
      // https://vitepress.dev/reference/default-theme-config
      search: {
        provider: "local",
      },
      nav: [
        { text: "Home", link: "/" },
        { text: "Docs", link: "/getting-started/quick-start" },
      ],

      sidebar: [
        {
          text: "Getting Started",
          items: [
            { text: "Quick Start", link: "/getting-started/quick-start" },
            { text: "Installation", link: "/getting-started/installation" },
            { text: "Migration Guide", link: "/migration-guide" },
          ],
        },
        {
          text: "General Components",
          items: [{ text: "Spell Components", link: "/components/spell-components" }],
        },
        {
          text: "Rule Blocks",
          items: [{ text: "Rule: Related", link: "/components/rule-related" }],
        },
        {
          text: "Session Log",
          items: [{ text: "GM Features", link: "/components/feature-gm" }],
        },
        {
          text: "Character Sheet",
          items: [
            { text: "Frontmatter", link: "/character-sheet/frontmatter" },
            { text: "Phone, Rolling and Legend", link: "/character-sheet/phone-and-rolling" },
          ],
        },
        {
          text: "Dungeon Master",
          items: [
            { text: "Initiative Tracker", link: "/dungeon-master/initiative-tracker" },
            { text: "Single Combat", link: "/dungeon-master/single-combat" },
          ],
        },
        {
          text: "Concepts",
          items: [
            { text: "State Storage", link: "/concepts/state-storage" },
            { text: "Dynamic Content", link: "/concepts/dynamic-content" },
          ],
        },
      ],

      socialLinks: [{ icon: "github", link: "https://github.com/hay-kot/obsidian-dnd-ui-toolkit" }],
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
    mermaid: {
      // Optional: Configure Mermaid theme options
      theme: "default",
    },
  })
);
