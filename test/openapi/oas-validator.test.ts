import { describe, expect, it } from "vitest";

import { openAPIErrors } from "./oas-validator.ts";

const document = (schema: unknown) => ({
  openapi: "3.2.0",
  info: { title: "Tracker", version: "1.0.0" },
  paths: {
    "/a": { get: { responses: { "200": { content: { "application/json": { schema } } } } } },
  },
});

describe("openAPIErrors", () => {
  it("accepts a valid document", () => {
    expect(openAPIErrors(document({ type: "string" }))).toEqual([]);
  });

  it("rejects invalid documents and Schema Objects", () => {
    expect(openAPIErrors({ openapi: "3.2.0", paths: {} })).not.toEqual([]);
    expect(openAPIErrors(document({ type: 12 }))).not.toEqual([]);
    expect(
      openAPIErrors(document({ $schema: "https://json-schema.org/draft/2020-12/schema" })),
    ).not.toEqual([]);
  });
});
