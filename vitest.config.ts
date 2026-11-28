import { configDefaults, defineConfig } from "vitest/config";

const NITRO_FIXTURE = "test/nitro/*.e2e.test.ts";
const NUXT_FIXTURE = "test/nuxt/*.e2e.test.ts";

export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: "h3-route-tools",
          include: ["test/**/*.test.ts"],
          exclude: [
            ...configDefaults.exclude,
            "test/rou3/alias.test.ts",
            NITRO_FIXTURE,
            NUXT_FIXTURE,
          ],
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
      {
        test: {
          name: "nitro-fixture",
          include: [NITRO_FIXTURE],
          testTimeout: 30_000,
          hookTimeout: 120_000,
        },
      },
      {
        test: {
          name: "nuxt-fixture",
          include: [NUXT_FIXTURE],
          testTimeout: 30_000,
          hookTimeout: 120_000,
        },
      },
    ],
    coverage: {
      include: ["src/**"],
    },
  },
});
