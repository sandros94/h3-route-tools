import { describe, expect, it } from "vitest";

import { resolveOptions } from "../../src/nitro/options.ts";

describe("resolveOptions", () => {
  it("applies the defaults", () => {
    expect(resolveOptions()).toEqual({
      openapi: false,
      types: { routes: true, fetchdts: false },
      checks: { params: "error" },
      register: [],
    });
    expect(resolveOptions({ openapi: {} }).openapi).toEqual({
      route: "/_openapi.json",
      mode: "auto",
      document: {},
      config: undefined,
      undocumented: false,
      failOn: "error",
    });
  });

  it("refuses unknown values", () => {
    expect(() => resolveOptions({ openapi: { mode: "static" as "jit" } })).toThrow(
      "routeTools.openapi.mode: 'static' is not one of auto, build, jit",
    );
    expect(() => resolveOptions({ openapi: { route: "openapi.json" } })).toThrow(
      "routeTools.openapi.route: 'openapi.json' is not a path",
    );
    expect(() => resolveOptions({ checks: { params: "warn" as "off" } })).toThrow(
      "routeTools.checks.params: 'warn' is not one of error, off",
    );
  });

  it("normalizes the register routes, refusing a missing route or handler and a route registered twice", () => {
    expect(
      resolveOptions({
        register: [
          { route: "/api/", handler: "./server/lib/api.ts" },
          { route: "/", handler: "records" },
        ],
      }).register,
    ).toEqual([
      { route: "/api", handler: "./server/lib/api.ts" },
      { route: "/", handler: "records" },
    ]);
    const register = (entries: unknown[]) => () =>
      resolveOptions({ register: entries as { route: string; handler: string }[] });
    expect(register([{ handler: "./api.ts" }])).toThrow(
      "routeTools.register[0].route: is required, the route prefix the record is served under",
    );
    expect(register([{ route: "api", handler: "./api.ts" }])).toThrow(
      "routeTools.register[0].route: 'api' is not a path",
    );
    expect(register([{ route: "/api/**", handler: "./api.ts" }])).toThrow(
      "routeTools.register[0].route: '/api/**' holds a wildcard, the record is served under every path of its prefix",
    );
    expect(register([{ route: "/api" }])).toThrow(
      "routeTools.register[0].handler: is required, the module whose default export is the defineEndpoints record",
    );
    expect(
      register([
        { route: "/api", handler: "./a.ts" },
        { route: "/api/", handler: "./b.ts" },
      ]),
    ).toThrow("routeTools.register[1].route: '/api/' is the route of register[0] too");
  });
});
