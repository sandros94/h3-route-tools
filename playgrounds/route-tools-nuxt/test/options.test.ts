import { describe, expect, it } from "vitest";

import { nitroOptions, resolveModuleOptions } from "../src/options.ts";

describe("resolveModuleOptions", () => {
  it("applies the defaults, building the document with `nuxt build`", () => {
    const options = resolveModuleOptions();
    expect(options.openapi).toBe(false);
    expect(options.types).toEqual({ routes: true, fetchdts: false });
    expect(options.checks).toEqual({ params: "error" });
    expect(options.fetch).toEqual({ precise: false });
    expect(resolveModuleOptions({ openapi: {} }).openapi).toMatchObject({
      route: "/_openapi.json",
      mode: "build",
      failOn: "error",
    });
  });

  it("refuses the nitro-only mode `auto` and other unknown values", () => {
    expect(() => resolveModuleOptions({ openapi: { mode: "auto" as "jit" } })).toThrow(
      "routeTools.openapi.mode: 'auto' is not one of build, jit",
    );
    expect(() => resolveModuleOptions({ fetch: { precise: "yes" as unknown as boolean } })).toThrow(
      "routeTools.fetch.precise: 'yes' is not a boolean",
    );
    expect(() => resolveModuleOptions({ checks: { params: "warn" as "off" } })).toThrow(
      "routeTools.checks.params: 'warn' is not one of error, off",
    );
  });
});

describe("nitroOptions", () => {
  it("passes the OpenAPI options on and leaves the types to the Nuxt module", () => {
    const options = resolveModuleOptions({
      openapi: { mode: "jit", route: "/docs.json", diagnostics: { failOn: "warn" } },
      types: { fetchdts: true },
    });
    expect(nitroOptions(options)).toEqual({
      openapi: {
        route: "/docs.json",
        mode: "jit",
        document: { info: { title: "Nitro Server Routes", version: "1.0.0" } },
        config: undefined,
        diagnostics: { undocumented: false, failOn: "warn" },
      },
      types: { routes: false, fetchdts: false },
      checks: { params: "off" },
    });
    expect(nitroOptions(resolveModuleOptions()).openapi).toBe(false);
  });
});
