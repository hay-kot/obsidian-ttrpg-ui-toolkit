import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [
    {
      name: "raw-md",
      transform(src, id) {
        if (id.endsWith(".md")) {
          return { code: `export default ${JSON.stringify(src)};`, map: null };
        }
      },
    },
  ],
  test: {
    environment: "node",
    globals: true,
    exclude: ["node_modules", "dist", "inspiration", "tmp"],
    coverage: {
      reporter: ["text", "json", "html"],
      exclude: [
        "node_modules/",
        "dist/",
        "coverage/",
        "**/*.config.*",
        "main.ts",
        "esbuild.config.mjs",
        "version-bump.mjs",
      ],
    },
  },
  resolve: {
    alias: {
      "@": "/lib",
      "@lib": "/lib",
      obsidian: new URL("./scripts/obsidian-shim.js", import.meta.url).pathname,
    },
  },
});
