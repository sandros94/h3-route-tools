import { describe, expect, it } from "vitest";

import { info } from "./generator.ts";
import { findOpenAPIErrors, getOperationIds } from "./oas-validator.ts";

describe("findOpenAPIErrors", () => {
  it("accepts a valid document", () => {
    expect(findOpenAPIErrors(createSchemaDocument({ type: "string" }))).toEqual([]);
  });

  it("rejects invalid documents and Schema Objects", () => {
    expect(findOpenAPIErrors({ openapi: "3.2.0", paths: {} })).not.toEqual([]);
    expect(findOpenAPIErrors(createSchemaDocument({ type: 12 }))).not.toEqual([]);
    expect(
      findOpenAPIErrors(
        createSchemaDocument({ $schema: "https://json-schema.org/draft/2020-12/schema" }),
      ),
    ).not.toEqual([]);
  });

  it("rejects a path outside the path-template ABNF, which the schema leaves out", () => {
    expect(
      findOpenAPIErrors(createPathsDocument("/", "/a/%7Bx%7D/{id}", "/caf%C3%A9/{a}.{b}", "/a/")),
    ).toEqual([]);
    expect(
      findOpenAPIErrors(createPathsDocument("/a/{x}}", "/a b", "/café", "//a", "/a/{}")),
    ).toEqual([
      "#/paths/~1a~1{x}} path-template",
      "#/paths/~1a b path-template",
      "#/paths/~1café path-template",
      "#/paths/~1~1a path-template",
      "#/paths/~1a~1{} path-template",
    ]);
  });

  it("rejects an operationId used twice, which the schema leaves out", () => {
    expect(
      findOpenAPIErrors(
        createDocument({
          "/a": { get: createOperation("a"), post: createOperation("b") },
          "/b": {
            get: createOperation("b"),
            additionalOperations: { PURGE: createOperation("a") },
          },
        }),
      ),
    ).toEqual([
      "#/paths/~1b/get/operationId unique",
      "#/paths/~1b/additionalOperations/PURGE/operationId unique",
    ]);
  });
});

describe("getOperationIds", () => {
  it("lists the operationId of every operation in document order, additional ones included", () => {
    const document = createDocument({
      "/a": { get: createOperation("a"), post: { responses: { "200": {} } } },
      "/b": { additionalOperations: { PURGE: createOperation("b") }, delete: createOperation("c") },
    });

    expect(getOperationIds(document)).toEqual(["a", "c", "b"]);
  });
});

function createDocument(paths: Record<string, unknown>) {
  return { openapi: "3.2.0", info, paths };
}

function createSchemaDocument(schema: unknown) {
  return createDocument({
    "/a": { get: { responses: { "200": { content: { "application/json": { schema } } } } } },
  });
}

function createPathsDocument(...paths: string[]) {
  return createDocument(Object.fromEntries(paths.map((path) => [path, {}])));
}

function createOperation(operationId: string) {
  return { operationId, responses: { "200": {} } };
}
