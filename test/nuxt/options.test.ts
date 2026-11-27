import { describe, expect, it } from "vitest";

import { nitroOptions, resolveModuleOptions } from "../../src/nuxt/options.ts";

describe("resolveModuleOptions", () => {
  it("applies the defaults, building the document with `nuxt build`", () => {
    const options = resolveModuleOptions();
    expect(options.openapi).toBe(false);
    expect(options.types).toEqual({ routes: true, fetchdts: false, nuxtFetch: false });
    expect(options.checks).toEqual({ params: "error" });
    expect(options.experimental).toEqual({ strictEndpointFetch: false });
    expect(options.autoImports).toEqual({
      app: ["$endpointFetch", "useRequestEndpointFetch", "useEndpointFetch", "endpointClient"],
      server: ["defineEndpoint", "defineEndpoints", "getEndpointInput"],
    });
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
    expect(() =>
      resolveModuleOptions({ types: { nuxtFetch: "yes" as unknown as boolean } }),
    ).toThrow("routeTools.types.nuxtFetch: 'yes' is not a boolean");
    expect(() => resolveModuleOptions({ checks: { params: "warn" as "off" } })).toThrow(
      "routeTools.checks.params: 'warn' is not one of error, off",
    );
  });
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
      "routeTools.autoImports[1]: 'useFetch' is not one of $endpointFetch, useRequestEndpointFetch, useEndpointFetch, endpointClient, defineEndpoint, defineEndpoints, getEndpointInput",
    );
    expect(() => resolveModuleOptions({ autoImports: "all" as unknown as boolean })).toThrow(
      "routeTools.autoImports: 'all' is neither a boolean nor a list of names",
    );
  });
});

describe("experimental.strictEndpointFetch", () => {
  it("refuses a non-boolean and a useEndpointFetch left out of the auto-imports", () => {
    expect(
      resolveModuleOptions({ experimental: { strictEndpointFetch: true } }).experimental,
    ).toEqual({ strictEndpointFetch: true });
    expect(() =>
      resolveModuleOptions({
        experimental: { strictEndpointFetch: "yes" as unknown as boolean },
      }),
    ).toThrow("routeTools.experimental.strictEndpointFetch: 'yes' is not a boolean");
    expect(() =>
      resolveModuleOptions({
        autoImports: ["$endpointFetch"],
        experimental: { strictEndpointFetch: true },
      }),
    ).toThrow(
      "routeTools.experimental.strictEndpointFetch: types the auto-imported useEndpointFetch, which routeTools.autoImports leaves out",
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
        document: {},
        config: undefined,
        diagnostics: { undocumented: false, failOn: "warn" },
      },
      types: { routes: false, fetchdts: false },
      checks: { params: "off" },
      register: [],
    });
    expect(nitroOptions(resolveModuleOptions()).openapi).toBe(false);
  });

  it("passes the registered records on", () => {
    const register = [{ route: "/api/catalog", handler: "#layers/base/server/reviews" }];
    expect(nitroOptions(resolveModuleOptions({ register })).register).toEqual(register);
    expect(() => resolveModuleOptions({ register: [{ route: "/api", handler: "" }] })).toThrow(
      "routeTools.register[0].handler: is required",
    );
  });
});
