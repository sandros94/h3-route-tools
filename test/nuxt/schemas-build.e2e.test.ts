import { existsSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { afterAll, describe, expect, it } from "vitest";

import { buildFixture, readMatchingScripts, removeBuildDirs } from "./harness.ts";

const protectedSchemas = fileURLToPath(new URL("../fixtures/protected-schemas/", import.meta.url));

describe("client schemas in the build", () => {
  afterAll(removeBuildDirs);

  it("fails the build for a schema importing a server handler, through Nuxt's import protection", async () => {
    await expect(
      buildFixture({
        // Nuxt protects imports outside its tests only
        test: false,
        routeTools: {
          register: [{ route: "/api/protected", handler: join(protectedSchemas, "record.ts") }],
        },
        hooks: {
          "pages:extend"(routes) {
            routes.push({ path: "/protected", file: join(protectedSchemas, "page.vue") });
          },
        },
      }),
    ).rejects.toThrow("Importing from server is not allowed in the Vue part of your app");
  });

  it("generates nothing and rewrites no call with `experimental.clientSchemas: false`", async () => {
    const buildDir = await buildFixture({ routeTools: { experimental: { clientSchemas: false } } });

    expect(existsSync(join(buildDir, "route-tools/schemas"))).toBe(false);
    expect(existsSync(join(buildDir, "route-tools/schemas.d.ts"))).toBe(false);
    // The fixture's schemas page keeps its call, left without the auto-import
    expect(
      await readMatchingScripts(join(buildDir, "output/public"), /getEndpointSchemas\(/),
    ).not.toEqual([]);
  });
});
