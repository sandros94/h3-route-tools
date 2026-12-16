import { HTTPError, requireContentType } from "h3";
import type { H3Event } from "h3";
import { describe, expect, it } from "vitest";

import { matchMediaType } from "../../../src/core/_internal/media-type.ts";

describe("matchMediaType", () => {
  const declaredLists = [
    ["application/json"],
    ["application/json", "text/plain"],
    ["application/*"],
    ["text/*", "application/merge-patch+json"],
    ["*/*"],
    ["application/*+json"],
    ["multipart/form-data", "application/x-www-form-urlencoded"],
  ];
  const contentTypes = [
    "application/json",
    "APPLICATION/JSON; charset=utf-8",
    "application/jsonx",
    "application/merge-patch+json",
    "application/*+json",
    "text/plain",
    "text/html;q=1",
    "multipart/form-data; boundary=x",
    "application/x-www-form-urlencoded",
    "image/png",
    " application/json ",
  ];

  it("matches a declared key exactly when h3's requireContentType accepts the content type", () => {
    for (const declared of declaredLists) {
      for (const contentType of contentTypes) {
        const accepted = tryRequireContentType(declared, contentType);
        const type = contentType.split(";")[0]!.trim().toLowerCase();

        expect([
          declared,
          contentType,
          matchMediaType(declared, { against: type }) !== undefined,
        ]).toEqual([declared, contentType, accepted !== undefined]);
      }
    }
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
