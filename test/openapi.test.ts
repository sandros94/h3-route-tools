import { describe, it, expect } from "vitest";
import { z } from "zod";
import * as v from "valibot";
import { toStandardJsonSchema } from "@valibot/to-json-schema";

import { defineRouteHandler } from "../src/route-handler.ts";
import { defineSchema } from "../src/openapi/define-schema.ts";
import type { SchemaWithJSON } from "../src/internal/types.ts";
import type { RegisteredRoute } from "../src/openapi/registry.ts";
import {
  buildOpenAPIDocument,
  schemaToParameters,
  toOpenAPIOperation,
  toOpenAPIPath,
  toOpenAPIPathItem,
} from "../src/openapi/document.ts";

const info = { title: "Test API", version: "1.0.0" };

describe("toOpenAPIPath", () => {
  it("converts named params", () => {
    expect(toOpenAPIPath("/users/:id")).toBe("/users/{id}");
    expect(toOpenAPIPath("/a/:x/b/:y")).toBe("/a/{x}/b/{y}");
  });

  it("converts named wildcards", () => {
    expect(toOpenAPIPath("/files/**:rest")).toBe("/files/{rest}");
  });

  it("leaves plain paths unchanged", () => {
    expect(toOpenAPIPath("/users")).toBe("/users");
  });
});

describe("schemaToParameters", () => {
  it("decomposes an object schema into query parameters", () => {
    const params = schemaToParameters(z.object({ limit: z.string(), q: z.string().optional() }), {
      in: "query",
    });
    expect(params).toContainEqual(
      expect.objectContaining({ name: "limit", in: "query", required: true }),
    );
    expect(params).toContainEqual(
      expect.objectContaining({ name: "q", in: "query", required: false }),
    );
  });

  it("marks all path parameters required", () => {
    const params = schemaToParameters(z.object({ id: z.string().optional() }), { in: "path" });
    expect(params[0]).toMatchObject({ name: "id", in: "path", required: true });
  });

  it("returns no parameters for a non-object schema", () => {
    expect(schemaToParameters(z.string(), { in: "query" })).toEqual([]);
  });
});

describe("toOpenAPIOperation", () => {
  it("emits a JSON requestBody for a bare body schema", () => {
    const op = toOpenAPIOperation({ validate: { body: z.object({ name: z.string() }) } });
    expect(op.requestBody?.content["application/json"]?.schema).toMatchObject({ type: "object" });
    expect(op.requestBody?.required).toBe(true);
  });

  it("documents a request body as its input shape and a response as its output shape", () => {
    // `.transform()` input is the pre-transform `string`; zod's output object is strict
    // (`additionalProperties: false`). The two markers pin request→input vs response→output.
    const schema = z.object({ raw: z.string().transform((v) => v.length) });
    const op = toOpenAPIOperation({ validate: { body: schema, response: schema } });

    const reqSchema = op.requestBody?.content["application/json"]?.schema;
    expect(reqSchema).toMatchObject({ properties: { raw: { type: "string" } } });
    expect(reqSchema).not.toHaveProperty("additionalProperties");

    expect(op.responses?.["200"]?.content?.["application/json"]?.schema).toMatchObject({
      additionalProperties: false,
    });
  });

  it("documents a valibot coercing param (via toStandardJsonSchema) as its input `string`", () => {
    // The common valibot case: `pipe(string, toNumber)`. Its `input` is `string` (URL text);
    // its `output` (number) isn't representable and would degrade — request-side must use `input`.
    const params = toStandardJsonSchema(
      v.object({ id: v.pipe(v.string(), v.toNumber()) }),
    ) as SchemaWithJSON;
    expect(schemaToParameters(params, { in: "path" })).toEqual([
      { name: "id", in: "path", required: true, schema: { type: "string" } },
    ]);
  });

  it("emits one content entry per media type for a body map", () => {
    const op = toOpenAPIOperation({
      validate: {
        body: {
          "application/json": z.object({ a: z.string() }),
          "application/x-www-form-urlencoded": z.object({ b: z.string() }),
        },
      },
    });
    expect(Object.keys(op.requestBody?.content ?? {})).toEqual([
      "application/json",
      "application/x-www-form-urlencoded",
    ]);
  });

  it("emits an empty media-type object for an undocumented request stream entry", () => {
    const op = toOpenAPIOperation({ stream: { body: { "application/octet-stream": true } } });
    expect(op.requestBody?.content["application/octet-stream"]).toEqual({});
  });

  it("emits the supplied JSON Schema for a documented request stream entry", () => {
    // NDJSON upload: the stream is raw (never buffered), but each line is a JSON record we can describe.
    const op = toOpenAPIOperation({
      stream: {
        body: {
          "application/x-ndjson": { type: "object", properties: { id: { type: "string" } } },
        },
      },
    });
    expect(op.requestBody?.content["application/x-ndjson"]?.schema).toEqual({
      type: "object",
      properties: { id: { type: "string" } },
    });
  });

  it("merges validated body and streamed content types in one requestBody", () => {
    const op = toOpenAPIOperation({
      validate: { body: { "application/json": z.object({ name: z.string() }) } },
      stream: { body: { "application/octet-stream": true } },
    });
    expect(Object.keys(op.requestBody?.content ?? {})).toEqual([
      "application/json",
      "application/octet-stream",
    ]);
  });

  it("auto-registers 415 for a request stream slot", () => {
    const op = toOpenAPIOperation({ stream: { body: { "application/octet-stream": true } } });
    expect(op.responses?.["415"]).toBeDefined();
  });

  it("documents a streamed response under its status + media type", () => {
    const op = toOpenAPIOperation({
      stream: {
        response: {
          200: {
            "text/event-stream": { type: "object", properties: { tick: { type: "number" } } },
          },
        },
      },
    });
    expect(op.responses?.["200"]?.content?.["text/event-stream"]?.schema).toEqual({
      type: "object",
      properties: { tick: { type: "number" } },
    });
  });

  it("merges a validated and a streamed content type under the same status", () => {
    const op = toOpenAPIOperation({
      validate: { response: { 200: z.object({ id: z.string() }) } },
      stream: { response: { 200: { "text/event-stream": true } } },
    });
    const content = op.responses?.["200"]?.content ?? {};
    expect(Object.keys(content)).toEqual(["application/json", "text/event-stream"]);
    expect(content["text/event-stream"]).toEqual({});
  });

  it("does not auto-register a 500 for a doc-only streamed response", () => {
    const op = toOpenAPIOperation({
      stream: { response: { 200: { "text/event-stream": true } } },
    });
    expect(op.responses?.["500"]).toBeUndefined();
  });

  it("maps a bare response schema to a 200", () => {
    const op = toOpenAPIOperation({ validate: { response: z.object({ ok: z.boolean() }) } });
    expect(op.responses?.["200"]?.content?.["application/json"]?.schema).toMatchObject({
      type: "object",
    });
  });

  it("maps a status-code response map per code", () => {
    const op = toOpenAPIOperation({
      validate: {
        response: { 200: z.object({ ok: z.boolean() }), 404: z.object({ error: z.string() }) },
      },
    });
    expect(op.responses?.["200"]).toBeDefined();
    expect(op.responses?.["404"]).toBeDefined();
  });

  it("auto-registers 400 when any request validation is present", () => {
    const op = toOpenAPIOperation({ validate: { body: z.object({ name: z.string() }) } });
    expect(op.responses?.["400"]).toBeDefined();
  });

  it("auto-registers 415 only for a media-type body map", () => {
    const bare = toOpenAPIOperation({ validate: { body: z.object({ name: z.string() }) } });
    expect(bare.responses?.["415"]).toBeUndefined();
    const mapped = toOpenAPIOperation({
      validate: { body: { "application/json": z.object({ name: z.string() }) } },
    });
    expect(mapped.responses?.["415"]).toBeDefined();
  });

  it("auto-registers 500 when response validation is present", () => {
    const op = toOpenAPIOperation({ validate: { response: z.object({ ok: z.boolean() }) } });
    expect(op.responses?.["500"]).toBeDefined();
  });

  it("auto-registers 400 from route-level params alone", () => {
    const op = toOpenAPIOperation({}, { hasRouteParams: true });
    expect(op.responses?.["400"]).toBeDefined();
  });

  it("disables all auto-errors when errors is false", () => {
    const op = toOpenAPIOperation(
      {
        validate: { body: z.object({ name: z.string() }), response: z.object({ ok: z.boolean() }) },
      },
      { errors: false },
    );
    expect(op.responses?.["400"]).toBeUndefined();
    expect(op.responses?.["500"]).toBeUndefined();
  });

  it("does not override an explicitly declared status with an auto-error", () => {
    const custom = z.object({ custom: z.string() });
    const op = toOpenAPIOperation({
      validate: { body: z.object({ name: z.string() }), response: { 400: custom } },
    });
    expect(op.responses?.["400"]?.content?.["application/json"]?.schema).toMatchObject({
      type: "object",
      properties: { custom: expect.anything() },
    });
  });
});

describe("toOpenAPIPathItem", () => {
  it("emits path-level parameters from route params and one operation per method", () => {
    const handler = defineRouteHandler({
      params: z.object({ id: z.string() }),
      get: { handler: () => ({}) },
      post: { validate: { body: z.object({ name: z.string() }) }, handler: () => ({}) },
    });
    const item = toOpenAPIPathItem(handler);
    expect(item.parameters).toContainEqual(
      expect.objectContaining({ name: "id", in: "path", required: true }),
    );
    expect(item.get).toBeDefined();
    expect(item.post?.requestBody).toBeDefined();
  });

  it("omits auto error responses when `errors: false` is passed", () => {
    const handler = defineRouteHandler({
      post: { validate: { body: z.object({ name: z.string() }) }, handler: () => ({}) },
    });
    const item = toOpenAPIPathItem(handler, { errors: false });
    expect(item.post?.responses?.["400"]).toBeUndefined();
  });

  it("does not emit operations for auto HEAD/OPTIONS", () => {
    const item = toOpenAPIPathItem(defineRouteHandler({ get: { handler: () => "g" } }));
    expect(item.get).toBeDefined();
    expect(item.head).toBeUndefined();
    expect(item.options).toBeUndefined();
  });

  it("emits a `query` operation (OpenAPI 3.2) with its request body", () => {
    const item = toOpenAPIPathItem(
      defineRouteHandler({
        get: { handler: () => "g" },
        query: { validate: { body: z.object({ term: z.string() }) }, handler: () => ({}) },
      }),
    );
    expect(item.get).toBeDefined();
    expect(item.query?.requestBody?.content["application/json"]?.schema).toMatchObject({
      type: "object",
      properties: { term: { type: "string" } },
    });
  });

  it("emits CONNECT under additionalOperations (no fixed path-item field)", () => {
    const item = toOpenAPIPathItem(
      defineRouteHandler({
        get: { handler: () => "g" },
        connect: {
          validate: { response: z.object({ ok: z.boolean() }) },
          handler: () => ({ ok: true }),
        },
      }),
    );
    expect(item.get).toBeDefined();
    expect((item as Record<string, unknown>).connect).toBeUndefined();
    expect(item.additionalOperations?.CONNECT?.responses?.["200"]).toBeDefined();
  });

  it("does not emit operations for head: false / options: false", () => {
    const item = toOpenAPIPathItem(
      defineRouteHandler({ get: { handler: () => "g" }, head: false, options: false }),
    );
    expect(item.head).toBeUndefined();
    expect(item.options).toBeUndefined();
  });

  it("emits an explicitly declared options operation", () => {
    const item = toOpenAPIPathItem(
      defineRouteHandler({
        get: { handler: () => "g" },
        options: {
          validate: { response: z.object({ ok: z.boolean() }) },
          handler: () => ({ ok: true }),
        },
      }),
    );
    expect(item.options).toBeDefined();
    expect(item.options?.responses?.["200"]).toBeDefined();
  });
});

describe("buildOpenAPIDocument", () => {
  function routes(...entries: RegisteredRoute[]): RegisteredRoute[] {
    return entries;
  }

  it("produces a 3.2 document with info and converted paths", () => {
    const handler = defineRouteHandler({ get: { handler: () => "ok" } });
    const doc = buildOpenAPIDocument({
      info,
      routes: routes({ route: "/users/:id", handler }),
    });
    expect(doc.openapi).toBe("3.2.0");
    expect(doc.info).toEqual(info);
    expect(doc.paths["/users/{id}"]?.get).toBeDefined();
  });

  it("documents a QUERY-only route", () => {
    const handler = defineRouteHandler({
      query: { validate: { body: z.object({ term: z.string() }) }, handler: () => ({}) },
    });
    const doc = buildOpenAPIDocument({ info, routes: routes({ route: "/search/:id", handler }) });
    expect(Object.keys(doc.paths["/search/{id}"] ?? {})).toEqual(["query"]);
  });

  it("documents a CONNECT-only route and hoists its $id schemas", () => {
    const Tunnel = defineSchema(z.object({ host: z.string() }), { id: "Tunnel" });
    const handler = defineRouteHandler({
      connect: { validate: { response: Tunnel }, handler: () => ({ host: "h" }) },
    });
    const doc = buildOpenAPIDocument({ info, routes: routes({ route: "/tunnel", handler }) });
    expect(Object.keys(doc.paths["/tunnel"] ?? {})).toEqual(["additionalOperations"]);
    expect(
      doc.paths["/tunnel"]?.additionalOperations?.CONNECT?.responses?.["200"]?.content?.[
        "application/json"
      ]?.schema,
    ).toEqual({ $ref: "#/components/schemas/Tunnel" });
    expect(doc.components?.schemas?.["Tunnel"]).toMatchObject({ $id: "Tunnel" });
  });

  it("omits components when no $id schemas are present", () => {
    const handler = defineRouteHandler({ get: { handler: () => "ok" } });
    const doc = buildOpenAPIDocument({ info, routes: routes({ route: "/x", handler }) });
    expect(doc.components).toBeUndefined();
  });

  it("hoists $id schemas into components and references them", () => {
    const User = defineSchema(z.object({ id: z.string(), name: z.string() }), { id: "User" });
    const handler = defineRouteHandler({
      post: { validate: { body: User, response: User }, handler: () => ({ id: "1", name: "a" }) },
    });
    const doc = buildOpenAPIDocument({ info, routes: routes({ route: "/users", handler }) });

    expect(doc.components?.schemas?.["User"]).toMatchObject({ $id: "User", type: "object" });
    const op = doc.paths["/users"]?.post;
    expect(op?.requestBody?.content["application/json"]?.schema).toEqual({
      $ref: "#/components/schemas/User",
    });
    expect(op?.responses?.["200"]?.content?.["application/json"]?.schema).toEqual({
      $ref: "#/components/schemas/User",
    });
  });

  it("hoists the auto-registered error envelope into components", () => {
    const handler = defineRouteHandler({
      post: { validate: { body: z.object({ name: z.string() }) }, handler: () => ({}) },
    });
    const doc = buildOpenAPIDocument({ info, routes: routes({ route: "/users", handler }) });
    expect(doc.components?.schemas?.["ValidationError"]).toBeDefined();
    expect(
      doc.paths["/users"]?.post?.responses?.["400"]?.content?.["application/json"]?.schema,
    ).toEqual({ $ref: "#/components/schemas/ValidationError" });
  });

  it("composes different methods bound to the same path (mirrors runtime cross-module merge)", () => {
    const getH = defineRouteHandler({ get: { handler: () => "g" } });
    const postH = defineRouteHandler({ post: { handler: () => "p" } });
    const doc = buildOpenAPIDocument({
      info,
      routes: routes({ route: "/x", handler: getH }, { route: "/x", handler: postH }),
    });
    expect(doc.paths["/x"]?.get).toBeDefined();
    expect(doc.paths["/x"]?.post).toBeDefined();
  });

  it("is first-wins when the same method is bound twice to a path", () => {
    const first = defineRouteHandler({
      get: {
        validate: { response: z.object({ from: z.literal("first") }) },
        handler: () => ({ from: "first" as const }),
      },
    });
    const second = defineRouteHandler({
      get: {
        validate: { response: z.object({ from: z.literal("second") }) },
        handler: () => ({ from: "second" as const }),
      },
    });
    const doc = buildOpenAPIDocument({
      info,
      routes: routes({ route: "/x", handler: first }, { route: "/x", handler: second }),
    });
    // the first binding's GET (its 200 schema) wins
    const schema = doc.paths["/x"]?.get?.responses?.["200"]?.content?.["application/json"]?.schema;
    expect(schema).toMatchObject({ properties: { from: { const: "first" } } });
  });
});
