import { describe, expect, it } from "vitest";

import {
  getChild,
  resolvePointer,
  toPointer,
  toPointerSegments,
} from "../../src/openapi/pointer.ts";

describe("toPointer", () => {
  it("escapes `~` and `/` in each segment", () => {
    expect(toPointer(["paths", "/issues/{id}", "get"])).toBe("/paths/~1issues~1{id}/get");
    expect(toPointer(["a~b", "~1"])).toBe("/a~0b/~01");
  });

  it("encodes no segment as the whole document", () => {
    expect(toPointer([])).toBe("");
  });
});

describe("toPointerSegments", () => {
  it("unescapes each segment, `~1` before `~0`", () => {
    expect(toPointerSegments("/paths/~1issues~1{id}/get")).toEqual([
      "paths",
      "/issues/{id}",
      "get",
    ]);
    expect(toPointerSegments("/a~0b/~01")).toEqual(["a~b", "~1"]);
  });

  it("decodes the empty pointer as no segment and keeps empty segments", () => {
    expect(toPointerSegments("")).toEqual([]);
    expect(toPointerSegments("/")).toEqual([""]);
  });

  it("refuses a pointer that does not start with `/`", () => {
    expect(toPointerSegments("paths/a")).toBeUndefined();
    expect(toPointerSegments("#/paths")).toBeUndefined();
  });
});

describe("resolvePointer", () => {
  const root = { $defs: { a: true, list: [{ type: "string" }] }, empty: null };

  it("reads the value at a pointer, the root at the empty one", () => {
    expect(resolvePointer(root, { pointer: "/$defs/a" })).toBe(true);
    expect(resolvePointer(root, { pointer: "/$defs/list/0/type" })).toBe("string");
    expect(resolvePointer(root, { pointer: "/empty" })).toBeNull();
    expect(resolvePointer(root, { pointer: "" })).toBe(root);
  });

  it("is undefined for a missing value or a pointer it cannot decode", () => {
    expect(resolvePointer(root, { pointer: "/$defs/b" })).toBeUndefined();
    expect(resolvePointer(root, { pointer: "/$defs/b/c" })).toBeUndefined();
    expect(resolvePointer(root, { pointer: "/empty/a" })).toBeUndefined();
    expect(resolvePointer(root, { pointer: "$defs/a" })).toBeUndefined();
  });
});

describe("getChild", () => {
  it("reads an array item by its index only", () => {
    const items = ["a", "b"];

    expect(getChild(items, { segment: "0" })).toBe("a");
    expect(getChild(items, { segment: "1" })).toBe("b");
    expect(getChild(items, { segment: "01" })).toBeUndefined();
    expect(getChild(items, { segment: "1e0" })).toBeUndefined();
    expect(getChild(items, { segment: "0x1" })).toBeUndefined();
    expect(getChild(items, { segment: "a1" })).toBeUndefined();
    expect(getChild(items, { segment: "length" })).toBeUndefined();
    expect(
      getChild(
        Array.from({ length: 11 }, (_, index) => index),
        { segment: "10" },
      ),
    ).toBe(10);
  });

  it("reads an own property of a plain object only", () => {
    expect(getChild({ items: [true] }, { segment: "items" })).toEqual([true]);
    expect(getChild({}, { segment: "constructor" })).toBeUndefined();
    expect(getChild(new Map([["a", 1]]), { segment: "a" })).toBeUndefined();
    expect(getChild("abc", { segment: "0" })).toBeUndefined();
  });
});
