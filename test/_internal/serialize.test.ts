import { describe, expectTypeOf, it } from "vitest";

import type { Serialize } from "../../src/_internal/serialize.ts";

describe("Serialize", () => {
  it("maps toJSON() values to their return type", () => {
    expectTypeOf<Serialize<{ createdAt: Date }>>().toEqualTypeOf<{ createdAt: string }>();
  });

  it("drops undefined, function and symbol properties", () => {
    type Input = { id: number; note: undefined; run: () => void; tag: symbol };

    expectTypeOf<Simplify<Serialize<Input>>>().toEqualTypeOf<{ id: number }>();
  });

  it("turns Map and Set into empty objects", () => {
    expectTypeOf<Serialize<Map<string, number>>>().toEqualTypeOf<Record<string, never>>();
    expectTypeOf<Serialize<Set<string>>>().toEqualTypeOf<Record<string, never>>();
  });

  it("keeps tuple arity and nulls non-JSON members", () => {
    expectTypeOf<Serialize<[Date, () => void, number]>>().toEqualTypeOf<[string, null, number]>();
  });

  it("nulls non-JSON array elements", () => {
    expectTypeOf<Serialize<Array<() => void>>>().toEqualTypeOf<null[]>();
  });

  it("is idempotent", () => {
    type Wire = Serialize<{ at: Date; items: { id: number; seen?: Date }[] }>;

    expectTypeOf<Serialize<Wire>>().toEqualTypeOf<Wire>();
  });

  it("passes any and unknown through", () => {
    expectTypeOf<Serialize<any>>().toBeAny();
    expectTypeOf<Serialize<unknown>>().toBeUnknown();
  });
});

describe("Simplify", () => {
  it("resolves nested Serialize results to their concrete shape", () => {
    type Wire = Simplify<Serialize<{ user: { createdAt: Date; tags: string[] } }>>;

    expectTypeOf<Wire>().toEqualTypeOf<{ user: { createdAt: string; tags: string[] } }>();
  });
});

/** Deeply resolves a type to its concrete shape, so nested results compare by structure. */
type Simplify<T> = T extends unknown[] | Date
  ? T
  : T extends object
    ? { [K in keyof T]: Simplify<T[K]> }
    : T;
