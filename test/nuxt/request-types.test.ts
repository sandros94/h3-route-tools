import { describe, expectTypeOf, it } from "vitest";

import type { ResponseBodyOf } from "../../src/nuxt/request-types.ts";
import type { headed } from "./fixtures/modules.ts";

describe("ResponseBodyOf", () => {
  it("reads a GET endpoint that declares HEAD too by its GET operation", () => {
    expectTypeOf<ResponseBodyOf<typeof headed.default>>().toEqualTypeOf<{ got: true }>();
  });
});
