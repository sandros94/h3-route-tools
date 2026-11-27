import { configDefaults, defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: "h3-route-tools",
          include: ["test/**/*.test.ts"],
          exclude: [...configDefaults.exclude, "test/rou3/alias.test.ts"],
        },
      },
      {
        resolve: {
          alias: {
            "h3-route-tools/rou3": new URL("test/fixtures/rou3-alias.ts", import.meta.url).pathname,
          },
        },
        test: { name: "rou3-alias", include: ["test/rou3/alias.test.ts"] },
      },
      "playgrounds/route-tools-nitro",
      "playgrounds/route-tools-nuxt",
    ],
    coverage: {
      include: ["src/**"],
    },
  },
});
