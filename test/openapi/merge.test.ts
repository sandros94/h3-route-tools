import { describe, expect, it } from "vitest";

import { OPERATION_MERGE_RULES, mergeOperation } from "../../src/openapi/merge.ts";
import type { OperationObject } from "../../src/openapi/types.ts";

const generated: OperationObject = {
  tags: ["issues"],
  summary: "Generated",
  parameters: [
    { name: "id", in: "path", required: true, schema: { type: "integer" } },
    { name: "id", in: "query", schema: { type: "string" } },
  ],
  requestBody: {
    required: true,
    content: {
      "application/json": {
        schema: { type: "object", properties: { title: { type: "string" } } },
        example: { title: "a", done: false },
      },
      "text/event-stream": { itemSchema: { type: "object", properties: { data: {} } } },
    },
  },
  responses: {
    "200": { content: { "application/json": { schema: { type: "object" } } } },
    "400": { content: { "application/json": { schema: { $ref: "#/components/schemas/X" } } } },
  },
  security: [{ bearer: [] }],
};

describe("OPERATION_MERGE_RULES", () => {
  it("lists every rule the merge applies", () => {
    expect(OPERATION_MERGE_RULES).toEqual({
      fields: {
        tags: "concat-unique",
        parameters: "merge-by-location",
        schema: "replace",
        itemSchema: "replace",
        example: "replace",
        value: "replace",
        dataValue: "replace",
      },
      object: "deep-merge",
      array: "replace",
      scalar: "replace",
      undefined: "remove",
    });
  });
});

describe("mergeOperation", () => {
  it("scalar: the patch replaces", () => {
    expect(mergeOperation(generated, { summary: "Manual" }).summary).toBe("Manual");
    expect(mergeOperation(generated, { deprecated: true }).deprecated).toBe(true);
  });

  it("object: merges key by key, so responses merge by status", () => {
    const merged = mergeOperation(generated, {
      responses: { "200": { description: "The issue" }, "404": { description: "Missing" } },
    });

    expect(merged.responses).toEqual({
      "200": {
        description: "The issue",
        content: { "application/json": { schema: { type: "object" } } },
      },
      "400": generated.responses!["400"],
      "404": { description: "Missing" },
    });
  });

  it("array: the patch replaces", () => {
    expect(mergeOperation(generated, { security: [] }).security).toEqual([]);
    expect(mergeOperation(generated, { servers: [{ url: "/v2" }] }).servers).toEqual([
      { url: "/v2" },
    ]);
  });

  it("tags: concatenated in layer order, duplicates dropped", () => {
    expect(mergeOperation(generated, { tags: ["admin", "issues"] }).tags).toEqual([
      "issues",
      "admin",
    ]);
  });

  it("parameters: merged by (in, name), new ones appended", () => {
    const merged = mergeOperation(generated, {
      parameters: [
        { name: "id", in: "query", description: "Legacy id", schema: { type: "number" } },
        { name: "x-trace", in: "header" },
      ],
    });

    expect(merged.parameters).toEqual([
      { name: "id", in: "path", required: true, schema: { type: "integer" } },
      { name: "id", in: "query", description: "Legacy id", schema: { type: "number" } },
      { name: "x-trace", in: "header" },
    ]);
  });

  it("schema and itemSchema: the patch replaces, never merges", () => {
    const merged = mergeOperation(generated, {
      requestBody: {
        content: {
          "application/json": { schema: { type: "string" } },
          "text/event-stream": { itemSchema: { type: "string" } },
        },
      },
    });

    expect(merged.requestBody).toEqual({
      required: true,
      content: {
        "application/json": { schema: { type: "string" }, example: { title: "a", done: false } },
        "text/event-stream": { itemSchema: { type: "string" } },
      },
    });
  });

  it("example, value and dataValue: the patch replaces", () => {
    const merged = mergeOperation(
      {
        ...generated,
        responses: {
          "200": {
            content: {
              "application/json": {
                examples: { one: { dataValue: { a: 1, b: 2 }, value: { a: 1 } } },
              },
            },
          },
        },
      },
      {
        requestBody: { content: { "application/json": { example: { title: "b" } } } },
        responses: {
          "200": {
            content: {
              "application/json": { examples: { one: { dataValue: { c: 3 }, value: { c: 3 } } } },
            },
          },
        },
      },
    );

    expect(merged.requestBody).toMatchObject({
      content: { "application/json": { example: { title: "b" } } },
    });
    expect(merged.responses?.["200"]).toEqual({
      content: {
        "application/json": { examples: { one: { dataValue: { c: 3 }, value: { c: 3 } } } },
      },
    });
  });

  it("undefined: removes the field, at any depth", () => {
    const merged = mergeOperation(generated, {
      summary: undefined,
      responses: { "400": undefined },
    });

    expect(merged).not.toHaveProperty("summary");
    expect(Object.keys(merged.responses!)).toEqual(["200"]);
  });

  it("parameters of a link: deep-merged like any object", () => {
    const base: OperationObject = {
      responses: { "200": { links: { a: { operationId: "x", parameters: { x: "1", y: "2" } } } } },
    };

    const merged = mergeOperation(base, {
      responses: { "200": { links: { a: { parameters: { x: "9" } } } } },
    });

    expect(merged.responses!["200"]).toEqual({
      links: { a: { operationId: "x", parameters: { x: "9", y: "2" } } },
    });
  });

  it("never returns a patch value by reference", () => {
    const patch = {
      responses: { "200": { links: { a: { parameters: { x: "9" } } } } },
      parameters: [{ name: "q", in: "query" as const, schema: { type: "string" } }],
      tags: ["x"],
      security: [{ bearer: [] }],
    };

    const merged = mergeOperation(
      { responses: { "200": { links: { a: { parameters: { y: "2" } } } } }, security: [] },
      patch,
    );

    patch.responses["200"].links.a.parameters.x = "mutated";
    patch.parameters[0]!.schema.type = "mutated";
    patch.security[0]!.bearer.push("mutated" as never);

    expect(merged).toEqual({
      responses: { "200": { links: { a: { parameters: { y: "2", x: "9" } } } } },
      parameters: [{ name: "q", in: "query", schema: { type: "string" } }],
      tags: ["x"],
      security: [{ bearer: [] }],
    });
  });

  it("never mutates its inputs", () => {
    const before = structuredClone(generated);
    const patch = { tags: ["x"], responses: { "200": { description: "ok" } } };

    mergeOperation(generated, patch);

    expect(generated).toEqual(before);
    expect(patch).toEqual({ tags: ["x"], responses: { "200": { description: "ok" } } });
  });

  it("defines keys from data as own properties", () => {
    const patch = JSON.parse('{"responses":{"__proto__":{"description":"odd"}}}');

    const merged = mergeOperation(generated, patch);

    expect(Object.hasOwn(merged.responses!, "__proto__")).toBe(true);
    expect(Object.getPrototypeOf(merged.responses)).toBe(Object.prototype);
  });
});
