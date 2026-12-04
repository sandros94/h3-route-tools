import { describe, expect, it } from "vitest";

import { createRecord, isPlainObject, withoutUndefined } from "../../src/_internal/object.ts";

describe("createRecord", () => {
  it("keeps keys read from data as own entries, the last of a repeated key", () => {
    const record = createRecord([
      ["__proto__", "a"],
      ["constructor", "b"],
      ["constructor", "c"],
    ]);

    expect(Object.getPrototypeOf(record)).toBeNull();
    expect(Object.entries(record)).toEqual([
      ["__proto__", "a"],
      ["constructor", "c"],
    ]);
  });

  it("is empty without entries", () => {
    expect(Object.keys(createRecord())).toEqual([]);
  });
});

describe("withoutUndefined", () => {
  it("copies an object without its undefined properties", () => {
    const object = { a: 1, b: undefined, c: null };

    const copy = withoutUndefined(object);

    expect(copy).toStrictEqual({ a: 1, c: null });
    expect(object).toHaveProperty("b");
  });
});

describe("isPlainObject", () => {
  it("accepts object literals and null-prototype objects", () => {
    expect(isPlainObject({ type: "string" })).toBe(true);
    expect(isPlainObject(Object.create(null))).toBe(true);
  });

  it("refuses arrays, class instances and primitives", () => {
    for (const value of [[], new Date(), new Map(), null, "x", 1, () => {}]) {
      expect(isPlainObject(value)).toBe(false);
    }
  });
});
