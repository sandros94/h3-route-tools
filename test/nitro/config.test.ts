import { describe, expect, expectTypeOf, it } from "vitest";

import { defineOpenAPIConfig } from "../../src/nitro/config.ts";
import type { OpenAPIConfig } from "../../src/nitro/config.ts";

describe("defineOpenAPIConfig", () => {
  it("returns the config as it is, accepts a partial document, refuses a malformed one", () => {
    const config = { document: { info: { description: "The catalog" } } };

    const defined = defineOpenAPIConfig(config);

    expect(defined).toBe(config);
    expectTypeOf(defined).toEqualTypeOf<OpenAPIConfig>();
    // @ts-expect-error the title of the document is a string
    defineOpenAPIConfig({ document: { info: { title: 1 } } });
  });
});
