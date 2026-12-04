import { describe, expect, expectTypeOf, it } from "vitest";

import { resolveOptions } from "../../src/nitro/options.ts";
import type { RegisterEntry, ResolvedOptions } from "../../src/nitro/options.ts";

describe("resolveOptions", () => {
  it("applies the defaults", () => {
    const options = resolveOptions();

    expect(options).toEqual({ openapi: false, register: [] });
    expectTypeOf(options).toEqualTypeOf<ResolvedOptions>();
    expect(resolveOptions({ openapi: {} }).openapi).toEqual({
      route: "/_openapi.json",
      mode: "auto",
      document: {},
      diagnostics: {},
      failOn: "error",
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

  it("refuses unknown values", () => {
    expect(() => resolveOptions({ openapi: { mode: "static" as "jit" } })).toThrow(
      "routeTools.openapi.mode: 'static' is not one of auto, build, jit",
    );
    expect(() => resolveOptions({ openapi: { route: "openapi.json" } })).toThrow(
      "routeTools.openapi.route: 'openapi.json' is not a path",
    );
    expect(() => resolveOptions({ openapi: { failOn: "warning" as "warn" } })).toThrow(
      "routeTools.openapi.failOn: 'warning' is not one of error, warn, never",
    );
    expect(() =>
      resolveOptions({ openapi: { diagnostics: { "missing-response": "warn" as "warning" } } }),
    ).toThrow(
      `routeTools.openapi.diagnostics["missing-response"]: 'warn' is not one of error, warning, info, off`,
    );
    expect(() =>
      resolveOptions({ openapi: { diagnostics: "off" as unknown as Record<string, never> } }),
    ).toThrow(
      "routeTools.openapi.diagnostics: 'off' is not a map of diagnostic codes to severities",
    );
    expect(() =>
      resolveOptions({ openapi: { diagnostics: [] as unknown as Record<string, never> } }),
    ).toThrow("routeTools.openapi.diagnostics: '' is not a map of diagnostic codes to severities");
  });

  it("normalizes the register routes, refusing a missing route or handler and a route registered twice", () => {
    expect(
      resolveOptions({
        register: [
          { route: "/api/", handler: "./server/lib/api.ts" },
          { route: "/", handler: "records" },
          { route: "/v2//", handler: "./server/lib/v2.ts" },
          { route: "/files/v1*", handler: "./server/lib/files.ts" },
        ],
      }).register,
    ).toEqual([
      { route: "/api", handler: "./server/lib/api.ts" },
      { route: "/", handler: "records" },
      { route: "/v2", handler: "./server/lib/v2.ts" },
      { route: "/files/v1*", handler: "./server/lib/files.ts" },
    ]);

    expect(() => resolveRegister([{ handler: "./api.ts" }])).toThrow(
      "routeTools.register[0].route: is required, the route prefix the record is served under",
    );
    expect(() => resolveRegister([{ route: "", handler: "./api.ts" }])).toThrow(
      "routeTools.register[0].route: is required, the route prefix the record is served under",
    );
    expect(() => resolveRegister([{ route: "api", handler: "./api.ts" }])).toThrow(
      "routeTools.register[0].route: 'api' is not a path",
    );
    expect(() => resolveRegister([{ route: "/api/**", handler: "./api.ts" }])).toThrow(
      "routeTools.register[0].route: '/api/**' holds a wildcard, the record is served under every path of its prefix",
    );
    expect(() => resolveRegister([{ route: "/api/**:rest", handler: "./api.ts" }])).toThrow(
      "routeTools.register[0].route: '/api/**:rest' holds a wildcard, the record is served under every path of its prefix",
    );
    expect(() => resolveRegister([{ route: "/api" }])).toThrow(
      "routeTools.register[0].handler: is required, the module whose default export is the defineEndpoints record",
    );
    expect(() =>
      resolveRegister([
        { route: "/api", handler: "./a.ts" },
        { route: "/api/", handler: "./b.ts" },
      ]),
    ).toThrow("routeTools.register[1].route: '/api/' is the route of register[0] too");
  });
});

/** Resolves the options of `entries` as `routeTools.register`, entries missing a key included. */
function resolveRegister(entries: Partial<RegisterEntry>[]) {
  return resolveOptions({ register: entries as RegisterEntry[] });
}
