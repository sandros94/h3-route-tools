import { describe, expect, it } from "vitest";

import { resolveOptions } from "../src/options.ts";

describe("resolveOptions", () => {
  it("applies the defaults", () => {
    expect(resolveOptions()).toEqual({
      openapi: false,
      types: { routes: true, fetchdts: false },
      checks: { params: "error" },
    });
    expect(resolveOptions({ openapi: {} }).openapi).toEqual({
      route: "/_openapi.json",
      mode: "auto",
      document: { info: { title: "Nitro Server Routes", version: "1.0.0" } },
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
});
