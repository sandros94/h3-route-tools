import { describe, expect, it } from "vitest";

import { resolveRecordPath, toRecordBase } from "../../src/_internal/record-path.ts";

describe("resolveRecordPath", () => {
  it("appends the key to the base", () => {
    expect(resolveRecordPath("/api", "/items")).toBe("/api/items");
    expect(resolveRecordPath("", "/items")).toBe("/items");
  });

  it("mounts the / key at the base itself, or at / without a base", () => {
    expect(resolveRecordPath("/api", "/")).toBe("/api");
    expect(resolveRecordPath("", "/")).toBe("/");
  });
});

describe("toRecordBase", () => {
  it("drops the trailing slash of a nested path", () => {
    expect(toRecordBase("/api/v1/")).toBe("/api/v1");
    expect(toRecordBase("/api")).toBe("/api");
  });

  it("is empty for the root path", () => {
    expect(toRecordBase("/")).toBe("");
  });
});
