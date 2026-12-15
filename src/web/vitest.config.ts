import { defineConfig } from "vitest/config";
export default defineConfig({
  server: { host: "127.0.0.1" },
  test: {
    coverage: {
      provider: "v8",
      include: [
        "App.tsx",
        "Composer.tsx",
        "VersionPanel.tsx",
        "versions.ts",
        "edit.ts",
        "core.ts",
        "preview.ts",
        "Landscape.tsx",
        "main.tsx",
      ],
      reporter: ["text", "json-summary"],
      thresholds: { lines: 60, statements: 60 },
    },
  },
});
