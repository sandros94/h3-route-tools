import { describe, it, expect } from "vitest";
import { bodyKind, matchMediaType, parseMediaType } from "../../src/internal/media-type.ts";

describe("parseMediaType", () => {
  it("returns lowercased media type without parameters", () => {
    expect(parseMediaType("application/json")).toBe("application/json");
    expect(parseMediaType("Application/JSON")).toBe("application/json");
    expect(parseMediaType("application/json; charset=utf-8")).toBe("application/json");
    expect(parseMediaType("multipart/form-data; boundary=---x")).toBe("multipart/form-data");
  });

  it("returns undefined for nullish or empty input", () => {
    expect(parseMediaType(null)).toBeUndefined();
    expect(parseMediaType(undefined)).toBeUndefined();
    expect(parseMediaType("")).toBeUndefined();
    expect(parseMediaType("   ")).toBeUndefined();
  });
});

describe("matchMediaType", () => {
  it("returns the declared key for an exact match (preserving original casing)", () => {
    expect(matchMediaType(["application/json"], { against: "application/json" })).toBe(
      "application/json",
    );
    expect(matchMediaType(["Application/JSON"], { against: "application/json" })).toBe(
      "Application/JSON",
    );
  });

  it("matches when incoming carries parameters", () => {
    expect(
      matchMediaType(["application/json"], { against: "application/json; charset=utf-8" }),
    ).toBe("application/json");
    expect(
      matchMediaType(["multipart/form-data"], { against: "multipart/form-data; boundary=---x" }),
    ).toBe("multipart/form-data");
  });

  it("supports declared-side wildcards (type/*)", () => {
    expect(matchMediaType(["application/*"], { against: "application/json" })).toBe(
      "application/*",
    );
    expect(matchMediaType(["text/*"], { against: "text/plain" })).toBe("text/*");
    expect(matchMediaType(["text/*"], { against: "application/json" })).toBeUndefined();
  });

  it("returns undefined for nullish / unmatched incoming", () => {
    expect(matchMediaType(["application/json"], { against: null })).toBeUndefined();
    expect(matchMediaType(["application/json"], { against: undefined })).toBeUndefined();
    expect(matchMediaType(["application/json"], { against: "text/plain" })).toBeUndefined();
    expect(matchMediaType([], { against: "application/json" })).toBeUndefined();
  });

  it("matches */* against anything", () => {
    expect(matchMediaType(["*/*"], { against: "image/png" })).toBe("*/*");
  });

  it("prefers the most specific declared key, whatever the order", () => {
    expect(
      matchMediaType(["*/*", "application/*", "application/json"], { against: "application/json" }),
    ).toBe("application/json");
    expect(matchMediaType(["*/*", "application/*"], { against: "application/xml" })).toBe(
      "application/*",
    );
    expect(matchMediaType(["text/*", "*/*"], { against: "application/xml" })).toBe("*/*");
  });
});

describe("bodyKind", () => {
  it("reads JSON media types, +json suffixes included, as json", () => {
    expect(bodyKind("application/json")).toBe("json");
    expect(bodyKind("application/merge-patch+json")).toBe("json");
  });

  it("reads form media types as their form kind", () => {
    expect(bodyKind("multipart/form-data")).toBe("form-data");
    expect(bodyKind("application/x-www-form-urlencoded")).toBe("urlencoded");
  });

  it("reads every other media type as text", () => {
    expect(bodyKind("text/plain")).toBe("text");
    expect(bodyKind("application/xml")).toBe("text");
  });
});
