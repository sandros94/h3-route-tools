import { describe, expect, expectTypeOf, it } from "vitest";

import { resolveModuleOptions, toNitroOptions } from "../../src/nuxt/options.ts";
import type { AutoImportName, ModuleOptions } from "../../src/nuxt/options.ts";

describe("resolveModuleOptions", () => {
  it("applies the defaults, building the document with `nuxt build`", () => {
    const options = resolveModuleOptions();

    expect(options.openapi).toBe(false);
    expect(options).not.toHaveProperty("types");
    expect(options).not.toHaveProperty("checks");
    expect(options.autoImports).toEqual({
      app: [
        "$endpointFetch",
        "useRequestEndpointFetch",
        "useEndpointFetch",
        "endpointClient",
        "getEndpointSchemas",
        "useEndpointSchemas",
      ],
      server: ["defineEndpoint", "defineEndpoints", "getEndpointInput"],
    });
    expect(options.experimental).toEqual({ clientSchemas: true });
    expect(resolveModuleOptions({ openapi: {} }).openapi).toMatchObject({
      route: "/_openapi.json",
      mode: "build",
      failOn: "error",
    });
  });

  it("reads a null option as an unset one, as Nuxt merges its options", () => {
    const unset = null as never;
    const defaults = resolveModuleOptions();

    const top = resolveModuleOptions({
      openapi: unset,
      register: unset,
      autoImports: unset,
      experimental: unset,
    });
    const nested = resolveModuleOptions({
      openapi: { mode: unset },
      experimental: { clientSchemas: unset },
    });

    expect(top).toEqual(defaults);
    expect(nested.openapi).toMatchObject({ mode: "build" });
    expect(nested.experimental).toEqual({ clientSchemas: true });
  });

  it("refuses unknown experimental options and other values", () => {
    expect(resolveModuleOptions({ experimental: { clientSchemas: false } }).experimental).toEqual({
      clientSchemas: false,
    });
    expect(() =>
      resolveModuleOptions({
        experimental: { strictEndpointFetch: true } as { clientSchemas?: boolean },
      }),
    ).toThrow("routeTools.experimental: 'strictEndpointFetch' is not an experimental option");
    expect(() => resolveModuleOptions({ experimental: { clientSchemas: "yes" as never } })).toThrow(
      "routeTools.experimental.clientSchemas: 'yes' is not a boolean",
    );
  });

  it("refuses the nitro-only mode `auto` and other unknown values", () => {
    expect(() => resolveModuleOptions({ openapi: { mode: "auto" as "jit" } })).toThrow(
      "routeTools.openapi.mode: 'auto' is not one of build, jit",
    );
    expect(() => resolveModuleOptions({ openapi: { failOn: "warning" as "warn" } })).toThrow(
      "routeTools.openapi.failOn: 'warning' is not one of error, warn, never",
    );
  });

  it("refuses a registered record without a handler", () => {
    expect(() => resolveModuleOptions({ register: [{ route: "/api", handler: "" }] })).toThrow(
      "routeTools.register[0].handler: is required",
    );
  });

  describe("autoImports", () => {
    it("keeps the listed names, none for `false`", () => {
      expect(
        resolveModuleOptions({ autoImports: ["endpointClient", "defineEndpoint"] }).autoImports,
      ).toEqual({ app: ["endpointClient"], server: ["defineEndpoint"] });
      expect(resolveModuleOptions({ autoImports: false }).autoImports).toEqual({
        app: [],
        server: [],
      });
    });

    it("refuses unknown names and other values", () => {
      expect(() =>
        resolveModuleOptions({ autoImports: ["$endpointFetch", "useFetch" as "endpointClient"] }),
      ).toThrow(
        "routeTools.autoImports[1]: 'useFetch' is not one of $endpointFetch, useRequestEndpointFetch, useEndpointFetch, endpointClient, getEndpointSchemas, useEndpointSchemas, defineEndpoint, defineEndpoints, getEndpointInput",
      );
      expect(() => resolveModuleOptions({ autoImports: "all" as unknown as boolean })).toThrow(
        "routeTools.autoImports: 'all' is neither a boolean nor a list of names",
      );
    });
  });
});

describe("toNitroOptions", () => {
  it("passes the OpenAPI options and the registered records on", () => {
    const options = resolveModuleOptions({
      openapi: {
        mode: "jit",
        route: "/docs.json",
        diagnostics: { "undocumented-route": "warning" },
        failOn: "warn",
      },
    });

    expect(toNitroOptions(options)).toEqual({
      openapi: {
        route: "/docs.json",
        mode: "jit",
        document: {},
        diagnostics: { "undocumented-route": "warning" },
        failOn: "warn",
      },
      register: [],
    });
    expect(toNitroOptions(resolveModuleOptions()).openapi).toBe(false);
  });

  it("passes the registered records on", () => {
    const register = [{ route: "/api/catalog", handler: "#layers/base/server/reviews" }];

    expect(toNitroOptions(resolveModuleOptions({ register })).register).toEqual(register);
  });
});

describe("AutoImportName", () => {
  it("lists every auto-imported name as a literal", () => {
    expectTypeOf<AutoImportName>().toEqualTypeOf<
      | "$endpointFetch"
      | "useRequestEndpointFetch"
      | "useEndpointFetch"
      | "endpointClient"
      | "getEndpointSchemas"
      | "useEndpointSchemas"
      | "defineEndpoint"
      | "defineEndpoints"
      | "getEndpointInput"
    >();
  });

  it("types `autoImports` as a boolean or a list of the names", () => {
    type AutoImports = NonNullable<ModuleOptions["autoImports"]>;

    expectTypeOf<AutoImports>().toEqualTypeOf<boolean | AutoImportName[]>();
    expectTypeOf<["useEndpointFetch", "defineEndpoint"]>().toExtend<AutoImports>();
    expectTypeOf<["useFetch"]>().not.toExtend<AutoImports>();
    expectTypeOf<string[]>().not.toExtend<AutoImports>();
  });
});
