import { HTTPError, requireContentType } from "h3";
import type { H3Event } from "h3";
import { describe, expect, it } from "vitest";
import { z } from "zod";

import {
  explainMediaTypeKey,
  isMediaTypeKey,
  matchMediaType,
  resolveBodylessMediaType,
  toBodyKind,
  toMediaType,
} from "../../src/_internal/media-type.ts";

describe("toMediaType", () => {
  it("reads the lowercase media type without its parameters", () => {
    expect(toMediaType("application/json")).toBe("application/json");
    expect(toMediaType("Application/JSON")).toBe("application/json");
    expect(toMediaType("application/json; charset=utf-8")).toBe("application/json");
    expect(toMediaType("multipart/form-data; boundary=---x")).toBe("multipart/form-data");
  });

  it("returns undefined for a missing or blank header", () => {
    expect(toMediaType(null)).toBeUndefined();
    expect(toMediaType(undefined)).toBeUndefined();
    expect(toMediaType("")).toBeUndefined();
    expect(toMediaType("   ")).toBeUndefined();
  });
});

describe("matchMediaType", () => {
  it("returns the declared key of an exact match, as declared", () => {
    expect(matchMediaType(["application/json"], { against: "application/json" })).toBe(
      "application/json",
    );
    expect(matchMediaType(["Application/JSON"], { against: "application/json" })).toBe(
      "Application/JSON",
    );
  });

  it("ignores the parameters of the incoming type", () => {
    expect(
      matchMediaType(["application/json"], { against: "application/json; charset=utf-8" }),
    ).toBe("application/json");
    expect(
      matchMediaType(["multipart/form-data"], { against: "multipart/form-data; boundary=---x" }),
    ).toBe("multipart/form-data");
  });

  it("matches a declared type/* range against its subtypes only", () => {
    expect(matchMediaType(["application/*"], { against: "application/json" })).toBe(
      "application/*",
    );
    expect(matchMediaType(["text/*"], { against: "text/plain" })).toBe("text/*");
    expect(matchMediaType(["text/*"], { against: "application/json" })).toBeUndefined();
    expect(matchMediaType(["application/*"], { against: "audio/mpeg" })).toBeUndefined();
  });

  it("returns undefined for a missing or unmatched incoming type", () => {
    expect(matchMediaType(["application/json"], { against: null })).toBeUndefined();
    expect(matchMediaType(["application/json"], { against: undefined })).toBeUndefined();
    expect(matchMediaType(["application/json"], { against: "text/plain" })).toBeUndefined();
    expect(matchMediaType([], { against: "application/json" })).toBeUndefined();
    expect(matchMediaType(["*/*"], { against: null })).toBeUndefined();
    expect(matchMediaType(["application/json"], { against: "application/jsonx" })).toBeUndefined();
  });

  it("skips a blank declared key", () => {
    expect(matchMediaType(["", " "], { against: "text/plain" })).toBeUndefined();
  });

  it("matches */* against any type", () => {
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

  describe("against h3's requireContentType", () => {
    const declaredLists = [
      ["application/json"],
      ["Application/JSON", "text/plain"],
      ["application/*"],
      ["text/*", "application/merge-patch+json"],
      ["*/*"],
      ["multipart/form-data", "application/x-www-form-urlencoded"],
      ["application/json;charset=utf-8", " text/plain "],
    ];
    const contentTypes = [
      "application/json",
      "APPLICATION/JSON; charset=utf-8",
      "application/merge-patch+json",
      "text/plain",
      "text/html;q=1",
      "multipart/form-data; boundary=x",
      "application/x-www-form-urlencoded",
      "image/png",
      " application/json ",
    ];

    it("matches a declared key exactly when h3 accepts the content type", () => {
      for (const declared of declaredLists) {
        for (const contentType of contentTypes) {
          const accepted = tryRequireContentType(declared, contentType);
          const key = matchMediaType(declared, { against: contentType });
          const acceptedKey = accepted && matchMediaType(declared, { against: accepted });

          expect([declared, contentType, key !== undefined, acceptedKey]).toEqual([
            declared,
            contentType,
            accepted !== undefined,
            accepted && key,
          ]);
        }
      }
    });
  });
});

describe("resolveBodylessMediaType", () => {
  const Schema = z.object({});

  it("picks the media type JSON falls under", () => {
    expect(
      resolveBodylessMediaType({ "multipart/form-data": Schema, "application/*": Schema }),
    ).toBe("application/*");
  });

  it("falls back to the first declared media type", () => {
    expect(resolveBodylessMediaType({ "text/plain": Schema, "multipart/form-data": Schema })).toBe(
      "text/plain",
    );
  });

  it("returns undefined without a body", () => {
    expect(resolveBodylessMediaType(undefined)).toBeUndefined();
  });
});

describe("toBodyKind", () => {
  it("reads JSON media types, +json suffixes included, as json", () => {
    expect(toBodyKind("application/json")).toBe("json");
    expect(toBodyKind("application/merge-patch+json")).toBe("json");
  });

  it("reads form media types as their form kind", () => {
    expect(toBodyKind("multipart/form-data")).toBe("form-data");
    expect(toBodyKind("application/x-www-form-urlencoded")).toBe("urlencoded");
  });

  it("reads every other media type as text", () => {
    expect(toBodyKind("text/plain")).toBe("text");
    expect(toBodyKind("application/xml")).toBe("text");
  });
});

describe("isMediaTypeKey", () => {
  it("accepts a type/subtype, a type/* range and */*", () => {
    expect(isMediaTypeKey("application/json")).toBe(true);
    expect(isMediaTypeKey("application/merge-patch+json")).toBe(true);
    expect(isMediaTypeKey("text/*")).toBe(true);
    expect(isMediaTypeKey("*/*")).toBe(true);
  });

  it("refuses parameters, whitespace, a missing subtype, an extra segment and a partial wildcard", () => {
    expect(isMediaTypeKey("application/json;charset=utf-8")).toBe(false);
    expect(isMediaTypeKey("application/json ")).toBe(false);
    expect(isMediaTypeKey("json")).toBe(false);
    expect(isMediaTypeKey("application/*+json")).toBe(false);
    expect(isMediaTypeKey("*/json")).toBe(false);
    expect(isMediaTypeKey("app*/*")).toBe(false);
    expect(isMediaTypeKey(" text/plain")).toBe(false);
    expect(isMediaTypeKey("a/b/c")).toBe(false);
  });
});

describe("explainMediaTypeKey", () => {
  it("explains parameters before a misplaced wildcard", () => {
    expect(explainMediaTypeKey("text/*;q=1")).toBe("declare it without parameters or whitespace");
    expect(explainMediaTypeKey("text/plain charset")).toBe(
      "declare it without parameters or whitespace",
    );
    expect(explainMediaTypeKey("*/json")).toBe(
      "`*` stands only for a whole subtype (type/*) or for both (*/*)",
    );
  });

  it("has no explanation for a key that does not look like a media type", () => {
    expect(explainMediaTypeKey("json")).toBeUndefined();
  });
});

/** Returns the type h3's `requireContentType` accepts, or `undefined` when it answers `415`. */
function tryRequireContentType(declared: string[], contentType: string): string | undefined {
  const event = { req: new Request("http://x", { headers: { "content-type": contentType } }) };

  try {
    return requireContentType(event as H3Event, declared);
  } catch (error) {
    if (HTTPError.isError(error) && error.status === 415) return undefined;
    throw error;
  }
}
