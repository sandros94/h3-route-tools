import { dirname } from "pathe";
import { describe, expect, it } from "vitest";

import routeTools from "../../src/nitro/index.ts";
import { resolveOptions } from "../../src/nitro/options.ts";
import type { RegisterEntry, RouteToolsOptions } from "../../src/nitro/options.ts";
import { createFixture, fixtureDir } from "./harness.ts";

describe("resolveOptions", () => {
  describe("in an app without routeTools options", async () => {
    const nitro = await createFixture({ modules: [routeTools] }, { rootDir: dirname(fixtureDir) });

    it("serves no record and no document", () => {
      expect(nitro.options.handlers).toEqual([]);
      expect(nitro.options.prerender.routes).toEqual([]);
    });
  });

  it("takes the severity of each diagnostic code and the failOn of the document", () => {
    expect(
      resolveOptions({
        openapi: { diagnostics: { "undocumented-route": "warning" }, failOn: "warn" },
      }).openapi,
    ).toMatchObject({ diagnostics: { "undocumented-route": "warning" }, failOn: "warn" });
  });

  it("leaves out a diagnostic code whose severity is undefined", () => {
    const diagnostics = { "undocumented-route": undefined };

    const resolved = resolveOptions({ openapi: { diagnostics } }).openapi;

    expect(resolved).toMatchObject({ diagnostics: {} });
    expect(resolved && resolved.diagnostics).not.toHaveProperty("undocumented-route");
  });

  it("accepts its own keys, ignores the keys it does not know, which its type refuses", () => {
    expect(resolveOptions({ register: [], openapi: false })).toEqual({
      openapi: false,
      register: [],
    });

    // @ts-expect-error `checks` is not an option, every check is on
    expect(resolveOptions({ checks: { params: "off" } })).toEqual({ openapi: false, register: [] });
    // @ts-expect-error `types` is not an option, the routes are always registered
    expect(resolveOptions({ types: { fetchdts: true } })).toEqual({ openapi: false, register: [] });
    // @ts-expect-error `config` is not an option, the config files are found in the scan dirs
    expect(resolveOptions({ openapi: { config: "./docs.config.ts" } }).openapi).not.toHaveProperty(
      "config",
    );
  });

  it("reads a null option as an unset one, as nitro and Nuxt merge their options", () => {
    const unset = null as never;

    const top = resolveOptions({ openapi: unset, register: unset });
    const nested = resolveOptions({
      openapi: {
        route: unset,
        mode: unset,
        document: unset,
        diagnostics: { "missing-response": unset, "undocumented-route": "warning" },
        failOn: unset,
      },
    });

    expect(top).toEqual({ openapi: false, register: [] });
    expect(nested.openapi).toEqual({
      route: "/_openapi.json",
      mode: "auto",
      document: {},
      diagnostics: { "undocumented-route": "warning" },
      failOn: "error",
    });
    expect(resolveOptions({ openapi: { diagnostics: unset } }).openapi).toMatchObject({
      diagnostics: {},
    });
  });

  it("refuses unknown values, which nitro rejects at setup", async () => {
    await expect(createWithOpenAPI({ mode: "static" as "jit" })).rejects.toThrow(
      "routeTools.openapi.mode: 'static' is not one of auto, build, jit",
    );
    await expect(createWithOpenAPI({ route: "openapi.json" })).rejects.toThrow(
      "routeTools.openapi.route: 'openapi.json' is not a path",
    );
    await expect(createWithOpenAPI({ failOn: "warning" as "warn" })).rejects.toThrow(
      "routeTools.openapi.failOn: 'warning' is not one of error, warn, never",
    );
    await expect(
      createWithOpenAPI({ diagnostics: { "missing-response": "warn" as "warning" } }),
    ).rejects.toThrow(
      `routeTools.openapi.diagnostics["missing-response"]: 'warn' is not one of error, warning, info, off`,
    );
    await expect(
      createWithOpenAPI({ diagnostics: "off" as unknown as Record<string, never> }),
    ).rejects.toThrow(
      "routeTools.openapi.diagnostics: 'off' is not a map of diagnostic codes to severities",
    );
    await expect(
      createWithOpenAPI({ diagnostics: [] as unknown as Record<string, never> }),
    ).rejects.toThrow(
      "routeTools.openapi.diagnostics: '' is not a map of diagnostic codes to severities",
    );
  });

  describe("with register entries next to the fixture's /api record", async () => {
    const nitro = await createWithRegister([
      { route: "/admin/", handler: "./lib/api.ts" },
      { route: "/", handler: "./lib/api.ts" },
      { route: "/v2//", handler: "./lib/api.ts" },
      { route: "/teams/:team", handler: "./lib/api.ts" },
    ]);

    it("serves each record under its route without trailing slashes, refusing a missing route or handler, a route registered twice and one rou3 refuses", async () => {
      expect(nitro.options.handlers.map(({ route }) => route)).toEqual([
        "/admin/**",
        "/**",
        "/v2/**",
        "/teams/:team/**",
        "/api/**",
      ]);

      await expect(createWithRegister([{ handler: "./lib/api.ts" }])).rejects.toThrow(
        "routeTools.register[0].route: is required, the route prefix the record is served under",
      );
      await expect(createWithRegister([{ route: "", handler: "./lib/api.ts" }])).rejects.toThrow(
        "routeTools.register[0].route: is required, the route prefix the record is served under",
      );
      await expect(createWithRegister([{ route: "api", handler: "./lib/api.ts" }])).rejects.toThrow(
        "routeTools.register[0].route: 'api' is not a path",
      );
      for (const route of ["/v2/**", "/v2/**:rest", "/v2/*", "/files/v1*", "/files/:path+"]) {
        await expect(createWithRegister([{ route, handler: "./lib/api.ts" }])).rejects.toThrow(
          `routeTools.register[0].route: '${route}' cannot prefix the route '${route}/**' the record is served on: rou3: a route can have only one \`*\`, \`**\`, \`:name+\` or \`:name*\` (${route}/**)`,
        );
      }
      await expect(createWithRegister([{ route: "/v2" }])).rejects.toThrow(
        "routeTools.register[0].handler: is required, the module whose default export is the defineEndpoints record",
      );
      await expect(
        createWithRegister([{ route: "/api/", handler: "./lib/api.ts" }]),
      ).rejects.toThrow("routeTools.register[1].route: '/api' is the route of register[0] too");
    });
  });
});

/** Creates the fixture with `openapi` merged over its `routeTools.openapi`. */
function createWithOpenAPI(openapi: RouteToolsOptions["openapi"]) {
  return createFixture({ routeTools: { openapi } });
}

/** Creates the fixture with `entries`, entries missing a key included, before its own register entry. */
function createWithRegister(entries: Partial<RegisterEntry>[]) {
  return createFixture({ routeTools: { register: entries as RegisterEntry[] } });
}
