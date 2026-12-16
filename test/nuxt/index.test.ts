import type { Nuxt } from "@nuxt/schema";
import { describe, expect, expectTypeOf, it } from "vitest";

import routeTools from "../../src/nuxt/index.ts";
import type { AutoImportName } from "../../src/nuxt/index.ts";

describe("default", () => {
  it("is disabled on a Nuxt older than 4.7", async () => {
    const meta = await routeTools.getMeta?.();

    expect(meta).toMatchObject({ compatibility: { nuxt: ">=4.7.0" } });
    await expect(routeTools({}, createNuxt({ version: "4.6.0" }))).resolves.toBeUndefined();
  });

  it("refuses a Nuxt on nitro v2", async () => {
    await expect(routeTools({}, createNuxt({ nitroMajor: 2 }))).rejects.toThrow(
      new Error(
        "h3-route-tools/nuxt needs Nuxt on nitro v3: declare `nitro` in the dependencies of the root package.json",
      ),
    );
  });

  it("refuses unknown experimental options and a clientSchemas that is not a boolean", async () => {
    await expect(
      // @ts-expect-error strictEndpointFetch is not an experimental option
      routeTools({ experimental: { strictEndpointFetch: true } }, createNuxt()),
    ).rejects.toThrow(
      "routeTools.experimental: 'strictEndpointFetch' is not an experimental option",
    );
    await expect(
      // @ts-expect-error clientSchemas is a boolean
      routeTools({ experimental: { clientSchemas: "yes" } }, createNuxt()),
    ).rejects.toThrow("routeTools.experimental.clientSchemas: 'yes' is not a boolean");
  });

  it("refuses the nitro-only OpenAPI mode auto", async () => {
    await expect(
      // @ts-expect-error auto is a mode of the nitro module only
      routeTools({ openapi: { mode: "auto" } }, createNuxt()),
    ).rejects.toThrow("routeTools.openapi.mode: 'auto' is not one of build, jit");
  });

  it("types autoImports by the names it auto-imports, refusing other names and values", async () => {
    expectTypeOf<AutoImportName>().toEqualTypeOf<
      | "$endpointFetch"
      | "useRequestEndpointFetch"
      | "useEndpointFetch"
      | "endpointClient"
      | "EndpointErrors"
      | "getEndpointSchemas"
      | "useEndpointSchemas"
      | "defineEndpoint"
      | "defineEndpoints"
      | "getEndpointInput"
      | "getValidationFailure"
    >();
    await expect(
      // @ts-expect-error useFetch is Nuxt's own, not a name the module auto-imports
      routeTools({ autoImports: ["$endpointFetch", "useFetch"] }, createNuxt()),
    ).rejects.toThrow(
      "routeTools.autoImports[1]: 'useFetch' is not one of $endpointFetch, useRequestEndpointFetch, useEndpointFetch, endpointClient, EndpointErrors, getEndpointSchemas, useEndpointSchemas, defineEndpoint, defineEndpoints, getEndpointInput, getValidationFailure",
    );
    await expect(
      // @ts-expect-error autoImports is a boolean or a list of names
      routeTools({ autoImports: "all" }, createNuxt()),
    ).rejects.toThrow("routeTools.autoImports: 'all' is neither a boolean nor a list of names");
  });
});

/** A Nuxt stub carrying only what the module reads before its setup, a Nuxt 4.7 on nitro v3 by default. */
function createNuxt({ version = "4.7.0", nitroMajor = 3 } = {}): Nuxt {
  return {
    _version: version,
    options: { _nitroMajor: nitroMajor, experimental: {} },
    hooks: { addHooks: () => {} },
    callHook: async () => {},
  } as unknown as Nuxt;
}
