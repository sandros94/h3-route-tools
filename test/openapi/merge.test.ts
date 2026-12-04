import { describe, expect, it } from "vitest";

import {
  OPERATION_MERGE_RULES,
  isEqual,
  mergeObject,
  mergeOperation,
  setOwnProperty,
} from "../../src/openapi/merge.ts";
import type { OperationObject, PathItemObject } from "../../src/openapi/types.ts";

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
        { $ref: "#/components/parameters/Page" },
      ],
    });

    expect(merged.parameters).toEqual([
      { name: "id", in: "path", required: true, schema: { type: "integer" } },
      { name: "id", in: "query", description: "Legacy id", schema: { type: "number" } },
      { name: "x-trace", in: "header" },
      { $ref: "#/components/parameters/Page" },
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

  it("undefined: leaves out the fields of a new value that remove nothing", () => {
    const merged = mergeOperation(
      { responses: {} },
      { callbacks: { onEvent: undefined }, responses: { "200": { description: undefined } } },
    );

    expect(Object.keys(merged.callbacks!)).toEqual([]);
    expect(Object.keys(merged.responses!["200"]!)).toEqual([]);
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

describe("mergeObject", () => {
  it("merges a patch into any OpenAPI object, by the rules of an operation", () => {
    const pathItem: PathItemObject = {
      summary: "Issues",
      get: { tags: ["issues"], responses: {} },
    };

    const merged = mergeObject(pathItem, { get: { tags: ["admin"], deprecated: true } });

    expect(merged).toEqual({
      summary: "Issues",
      get: { tags: ["issues", "admin"], responses: {}, deprecated: true },
    });
  });

  it("lets a patch replace a value its field strategy cannot combine", () => {
    const tags = mergeObject({ tags: "issues" } as { tags: unknown }, { tags: ["admin"] });
    const links = mergeObject({ parameters: { x: "1" } } as { parameters: unknown }, {
      parameters: [{ name: "x", in: "query" }],
    });

    expect(tags).toEqual({ tags: ["admin"] });
    expect(links).toEqual({ parameters: [{ name: "x", in: "query" }] });
  });
});

describe("setOwnProperty", () => {
  it("defines an own enumerable, writable and configurable property, `__proto__` included", () => {
    const target: Record<string, unknown> = {};

    setOwnProperty(target, { key: "__proto__", value: { polluted: true } });
    setOwnProperty(target, { key: "summary", value: "a" });
    target.summary = "b";

    expect(Object.getPrototypeOf(target)).toBe(Object.prototype);
    expect(Object.keys(target)).toEqual(["__proto__", "summary"]);
    expect(target.summary).toBe("b");
    expect(delete target.summary).toBe(true);
  });
});

describe("isEqual", () => {
  it("compares JSON values structurally", () => {
    expect(isEqual({ type: "string", enum: ["a"] }, { to: { enum: ["a"], type: "string" } })).toBe(
      true,
    );
    expect(isEqual([1, { a: [2] }], { to: [1, { a: [2] }] })).toBe(true);
    expect(isEqual("a", { to: "a" })).toBe(true);
  });

  it("tells apart values that differ in kind, length, key or entry", () => {
    expect(isEqual([1], { to: { 0: 1 } })).toBe(false);
    expect(isEqual({ 0: 1 }, { to: [1] })).toBe(false);
    expect(isEqual(["a"], { to: "a" })).toBe(false);
    expect(isEqual([1], { to: [1, 2] })).toBe(false);
    expect(isEqual([1, 2], { to: [1, 3] })).toBe(false);
    expect(isEqual([2, 1], { to: [1, 1] })).toBe(false);
    expect(isEqual({ a: 1 }, { to: { b: 1 } })).toBe(false);
    expect(isEqual({ a: 1 }, { to: { a: 1, b: 2 } })).toBe(false);
    expect(isEqual({ a: { b: 1 } }, { to: { a: { b: 2 } } })).toBe(false);
    expect(isEqual(1, { to: "1" })).toBe(false);
    expect(isEqual(null, { to: {} })).toBe(false);
    expect(isEqual({}, { to: null })).toBe(false);
  });
});
