import { mkdir, readFile, rm, writeFile } from "node:fs/promises";

import { dirname, join } from "pathe";
import { describe, expect, it } from "vitest";

import { serveFixture } from "./harness.ts";
import type { FixtureApp } from "./harness.ts";

const ADDED_ROUTE_SOURCE = `import { defineEndpoint } from "h3-route-tools";

export default defineEndpoint({ method: "GET", handler: () => ({ added: true }) });
`;

describe("routeTools", () => {
  describe.each([
    { name: "bundled", builder: undefined },
    { name: "unbundled", builder: false as const },
  ])("an app in dev, $name", async ({ builder }) => {
    const app = await serveFixture({ builder });

    it("follows added and removed route files in the OpenAPI document and the route types, leaving its handler out of the types", async () => {
      const addedFile = join(app.rootDir, "server/routes/added/[id].get.ts");

      expect([await isAddedRouteDocumented(app), await isAddedRouteTyped(app)]).toEqual([
        false,
        false,
      ]);
      expect(await readRouteTypes(app)).not.toContain("_openapi.json");

      await mkdir(dirname(addedFile), { recursive: true });
      const reload = app.reloaded();
      await writeFile(addedFile, ADDED_ROUTE_SOURCE);
      await reload;

      expect([await isAddedRouteDocumented(app), await isAddedRouteTyped(app)]).toEqual([
        true,
        true,
      ]);

      await rm(dirname(addedFile), { recursive: true });

      // the bundled dev build runs on the removed file once, a dev:error the next reload recovers from
      await expect.poll(() => isAddedRouteDocumented(app), { timeout: 15_000 }).toBe(false);
      await expect.poll(() => isAddedRouteTyped(app), { timeout: 15_000 }).toBe(false);
    });
  });
});

/** Whether the OpenAPI document the app serves holds the added route. */
async function isAddedRouteDocumented(app: FixtureApp): Promise<boolean> {
  const document = (await (await app.fetch("/_openapi.json")).json()) as { paths: object };
  return Object.hasOwn(document.paths, "/added/{id}");
}

/** Whether the route types of the app hold the added route. */
async function isAddedRouteTyped(app: FixtureApp): Promise<boolean> {
  return (await readRouteTypes(app)).includes('"/added/:id"');
}

/** The route types the app wrote. */
async function readRouteTypes(app: FixtureApp): Promise<string> {
  return readFile(join(app.nitro.options.buildDir, "types/route-tools.d.ts"), "utf8");
}
