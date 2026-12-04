import { describe, expect, it } from "vitest";

import { resolveModuleOptions } from "../../src/nuxt/options.ts";

describe("resolveModuleOptions", () => {
  it("reads a null option as an unset one, as Nuxt merges its options", () => {
    const unset = null as never;
    const defaults = resolveModuleOptions({ openapi: {} });

    const top = resolveModuleOptions({ openapi: {}, autoImports: unset, experimental: unset });
    const nested = resolveModuleOptions({
      openapi: { mode: unset },
      experimental: { clientSchemas: unset },
    });

    expect(top).toEqual(defaults);
    expect(nested).toEqual(defaults);
  });
});
