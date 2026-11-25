import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    projects: [
      { test: { name: "h3-route-tools", include: ["test/**/*.test.ts"] } },
      "playgrounds/route-tools-nitro",
    ],
    coverage: {
      include: ["src/**"],
    },
  },
});
