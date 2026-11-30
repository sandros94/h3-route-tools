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

  it("rejects a path outside the path-template ABNF, which the schema leaves out", () => {
    const paths = (...keys: string[]) => ({
      openapi: "3.2.0",
      info: { title: "Tracker", version: "1.0.0" },
      paths: Object.fromEntries(keys.map((key) => [key, {}])),
    });
    expect(openAPIErrors(paths("/", "/a/%7Bx%7D/{id}", "/caf%C3%A9/{a}.{b}", "/a/"))).toEqual([]);
    expect(openAPIErrors(paths("/a/{x}}", "/a b", "/café", "//a", "/a/{}"))).toEqual([
      "#/paths/~1a~1{x}} path-template",
      "#/paths/~1a b path-template",
      "#/paths/~1café path-template",
      "#/paths/~1~1a path-template",
      "#/paths/~1a~1{} path-template",
    ]);
  });

  it("rejects an operationId used twice, which the schema leaves out", () => {
    const op = (operationId: string) => ({ operationId, responses: { "200": {} } });
    expect(
      openAPIErrors({
        openapi: "3.2.0",
        info: { title: "Tracker", version: "1.0.0" },
        paths: {
          "/a": { get: op("a"), post: op("b") },
          "/b": { get: op("b"), additionalOperations: { PURGE: op("a") } },
        },
      }),
    ).toEqual([
      "#/paths/~1b/get/operationId unique",
      "#/paths/~1b/additionalOperations/PURGE/operationId unique",
    ]);
  });
});
