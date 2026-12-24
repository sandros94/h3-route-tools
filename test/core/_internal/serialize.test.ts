import { describe, expectTypeOf, it } from "vitest";

import type { Serialize } from "../../../src/core/_internal/serialize.ts";

describe("Serialize", () => {
  it("is idempotent", () => {
    type Wire = Serialize<{ at: Date; items: { id: number; seen?: Date }[] }>;

    expectTypeOf<Serialize<Wire>>().toEqualTypeOf<Wire>();
  });

  it("passes any and unknown through", () => {
    expectTypeOf<Serialize<any>>().toBeAny();
    expectTypeOf<Serialize<unknown>>().toBeUnknown();
  });
});
