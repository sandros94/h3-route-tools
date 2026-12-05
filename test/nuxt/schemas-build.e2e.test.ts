import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

import { join } from "pathe";
import { afterAll, describe, expect, it } from "vitest";

import { FIXTURE_DIR, buildFixture, readMatchingScripts, removeBuildDirs } from "./harness.ts";

const protectedSchemas = fileURLToPath(new URL("../fixtures/protected-schemas/", import.meta.url));
const filledPath = fileURLToPath(new URL("../fixtures/filled-path/", import.meta.url));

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

  it("fails the build at the call of a filled path, naming the route pattern it matches", async () => {
    await expect(
      buildFixture({
        hooks: {
          "pages:extend"(routes) {
            routes.push({ path: "/filled", file: join(filledPath, "page.vue") });
          },
        },
      }),
    ).rejects.toThrow(
      `getEndpointSchemas: no route is declared as '/api/catalog/mug'. Pass the route's pattern: '/api/catalog/:sku' (at ${join(filledPath, "page.vue")}:2:17)`,
    );
  });

  it("gives a HEAD route the GET schemas of its endpoint, and a path a route without a method takes from a record the route's own", async () => {
    const catalog = join(FIXTURE_DIR, "layers/catalog/server/api/catalog");
    const buildDir = await buildFixture({
      hooks: {
        "nitro:config"(config) {
          (config.handlers ??= []).push(
            {
              route: "/api/search",
              method: "HEAD",
              handler: join(FIXTURE_DIR, "server/api/search.get.ts"),
            },
            // Taking the record's `/api/catalog/:sku/reviews`, which the router matches before the record's catch-all
            { route: "/api/catalog/:sku/reviews", handler: join(catalog, "[sku].ts") },
          );
        },
      },
    });

    expect(await readRouteModule(buildDir, "/api/search")).toMatchObject({
      GET: 'file0["GET"]',
      HEAD: 'file0["GET"]',
    });
    expect(Object.keys(await readRouteModule(buildDir, "/api/catalog/:sku/reviews"))).toEqual([
      "ALL",
      "GET",
      "PUT",
    ]);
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

/** The operations of a route's generated client module, each with the file module export it reads, found through the types of `getEndpointSchemas`. */
async function readRouteModule(buildDir: string, path: string): Promise<Record<string, string>> {
  const types = await readFile(join(buildDir, "route-tools/schemas.d.ts"), "utf8");
  const module = new RegExp(`${JSON.stringify(path)}: typeof import\\("(.+?)"\\)`).exec(types)?.[1];
  if (!module) throw new Error(`no client module for '${path}'`);

  const code = await readFile(join(buildDir, "route-tools", `${module}.ts`), "utf8");
  return Object.fromEntries(
    [...code.matchAll(/^ {2}"(\w+)": (.+?)!?,$/gm)].map(([, method, value]) => [method, value!]),
  );
}
