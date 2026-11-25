import { toStandardJsonSchema } from "@valibot/to-json-schema";
import { type } from "arktype";
import { defineHandler } from "h3";
import * as v from "valibot";
import { describe, expect, it } from "vitest";
import { z } from "zod";

import { defineEndpoint } from "../../src/index.ts";
import { DIAGNOSTIC_SEVERITY, generateOpenAPIDocument } from "../../src/openapi/index.ts";
import type {
  OpenAPIGeneratorConfig,
  OpenAPIRouteEntry,
  SchemaHookContext,
} from "../../src/openapi/index.ts";
import { openAPIErrors } from "./oas-validator.ts";

const info = { title: "Tracker", version: "1.0.0" };

function generate(
  entries: OpenAPIRouteEntry[],
  config: Partial<OpenAPIGeneratorConfig> = {},
): ReturnType<typeof generateOpenAPIDocument> {
  const result = generateOpenAPIDocument(entries, { document: { info }, ...config });
  expect(openAPIErrors(result.document)).toEqual([]);
  return result;
}

function codes(result: ReturnType<typeof generateOpenAPIDocument>): string[] {
  return result.diagnostics.map((diagnostic) => diagnostic.code);
}

const Title = z.object({ title: z.string() });
const Issue = z.object({ id: z.number(), title: z.string() });

const titleInput = {
  type: "object",
  properties: { title: { type: "string" } },
  required: ["title"],
};
const issueOutput = {
  type: "object",
  properties: { id: { type: "number" }, title: { type: "string" } },
  required: ["id", "title"],
  additionalProperties: false,
};

const ping = defineEndpoint({ handler: () => "pong" });
const listIssues = defineEndpoint({ method: "GET", handler: () => [] });

describe("document", () => {
  it("builds an OpenAPI 3.2 document on the base document", () => {
    const { document, diagnostics } = generate([], {
      document: {
        info,
        "servers": [{ url: "https://api.example.com" }],
        "tags": [{ name: "issues", kind: "nav" }],
        "security": [{ bearer: [] }],
        "components": { securitySchemes: { bearer: { type: "http", scheme: "bearer" } } },
        "x-owner": "tracker",
      },
    });
    expect(document).toEqual({
      "openapi": "3.2.0",
      info,
      "servers": [{ url: "https://api.example.com" }],
      "tags": [{ name: "issues", kind: "nav" }],
      "security": [{ bearer: [] }],
      "components": { securitySchemes: { bearer: { type: "http", scheme: "bearer" } } },
      "x-owner": "tracker",
      "paths": {},
    });
    expect(diagnostics).toEqual([]);
  });

  it("merges generated operations under the operations of the base paths", () => {
    const { document } = generate([{ route: "/issues", method: "GET", handler: listIssues }], {
      document: {
        info,
        paths: {
          "/issues": { get: { summary: "List issues" } },
          "/health": { get: { responses: { "200": { description: "Up" } } } },
        },
      },
    });
    expect(document.paths).toEqual({
      "/health": { get: { responses: { "200": { description: "Up" } } } },
      "/issues": { get: { summary: "List issues", responses: { default: {} } } },
    });
  });

  it("is deterministic: sorted paths, methods and statuses", () => {
    const endpoint = defineEndpoint({
      post: {
        validate: { response: { 201: Issue, 200: Issue } },
        handler: () => ({ id: 1, title: "a" }),
      },
      get: { handler: () => [] },
    });
    const entries = [
      { route: "/z", handler: endpoint },
      { route: "/a", handler: endpoint },
    ];
    const first = generate(entries);
    expect(Object.keys(first.document.paths!)).toEqual(["/a", "/z"]);
    expect(Object.keys(first.document.paths!["/a"]!)).toEqual(["get", "post"]);
    expect(Object.keys(first.document.paths!["/a"]!.post!.responses!)).toEqual([
      "200",
      "201",
      "500",
    ]);
    expect(JSON.stringify(generate(entries).document)).toBe(JSON.stringify(first.document));
  });
});

describe("method resolution", () => {
  it("documents the registration method first", () => {
    const { document, diagnostics } = generate([
      { route: "/ping", method: "get", handler: ping },
      { route: "/search", method: "QUERY", handler: ping },
    ]);
    expect(document.paths).toEqual({
      "/ping": { get: { responses: { default: {} } } },
      "/search": { query: { responses: { default: {} } } },
    });
    expect(diagnostics.map(({ code, route, method }) => ({ code, route, method }))).toEqual([
      { code: "missing-response", route: "/ping", method: "GET" },
      { code: "missing-response", route: "/search", method: "QUERY" },
    ]);
  });

  it("falls back on the endpoint's methods for an all-method registration", () => {
    const multi = defineEndpoint({ get: { handler: () => [] }, delete: { handler: () => null } });
    const listed = defineEndpoint({ method: ["GET", "QUERY"], handler: () => [] });
    const { document } = generate([
      { route: "/multi", method: "", handler: multi },
      { route: "/listed", handler: listed },
    ]);
    expect(Object.keys(document.paths!["/multi"]!)).toEqual(["get", "delete"]);
    expect(Object.keys(document.paths!["/listed"]!)).toEqual(["get", "query"]);
  });

  it("excludes an all-method registration of an endpoint answering every method", () => {
    const result = generate([{ route: "/ping", handler: ping }]);
    expect(result.document.paths).toEqual({});
    expect(result.diagnostics).toEqual([
      {
        code: "method-unresolved",
        severity: "warning",
        route: "/ping",
        message: expect.stringContaining("method"),
      },
    ]);
  });

  it("excludes a method the endpoint does not answer", () => {
    const result = generate([{ route: "/issues", method: "POST", handler: listIssues }]);
    expect(result.document.paths).toEqual({});
    expect(result.diagnostics).toMatchObject([
      { code: "method-not-answered", severity: "warning", route: "/issues", method: "POST" },
    ]);
  });

  it("never documents the HEAD that GET answers, only a registered one", () => {
    const { document } = generate([
      { route: "/issues", handler: listIssues },
      { route: "/issues", method: "HEAD", handler: ping },
    ]);
    expect(Object.keys(document.paths!["/issues"]!)).toEqual(["get", "head"]);
  });

  it("documents methods without a fixed field under additionalOperations", () => {
    const { document } = generate([
      { route: "/tunnel", method: "CONNECT", handler: ping },
      { route: "/cache", method: "purge", handler: ping },
    ]);
    expect(document.paths).toEqual({
      "/cache": { additionalOperations: { PURGE: { responses: { default: {} } } } },
      "/tunnel": { additionalOperations: { CONNECT: { responses: { default: {} } } } },
    });
  });

  it("skips plain handlers, reporting them only when asked", () => {
    const entries = [{ route: "/raw", method: "GET", handler: defineHandler(() => "raw") }];
    expect(generate(entries)).toEqual({ document: expect.anything(), diagnostics: [] });
    expect(
      generate(entries, { diagnostics: { "undocumented-route": "info" } }).diagnostics,
    ).toMatchObject([
      { code: "undocumented-route", severity: "info", route: "/raw", method: "GET" },
    ]);
  });

  it("skips endpoints of an incompatible version", () => {
    const foreign = Object.assign(() => "x", { "~endpoint": { version: 2 } });
    const result = generate([{ route: "/old", method: "GET", handler: foreign }]);
    expect(result.document.paths).toEqual({});
    expect(result.diagnostics).toMatchObject([
      { code: "definition-version", severity: "warning", route: "/old" },
    ]);
  });

  it("keeps the first of two registrations of one operation", () => {
    const first = defineEndpoint({ openapi: { summary: "first" }, handler: () => 1 });
    const second = defineEndpoint({ openapi: { summary: "second" }, handler: () => 2 });
    const result = generate([
      { route: "/users/:id", method: "GET", handler: first },
      { route: "/users/:uid", method: "GET", handler: second },
    ]);
    expect(Object.keys(result.document.paths!)).toEqual(["/users/{id}"]);
    expect(result.document.paths!["/users/{id}"]!.get!.summary).toBe("first");
    expect(result.diagnostics.find((d) => d.code === "duplicate-operation")).toMatchObject({
      severity: "warning",
      route: "/users/:uid",
      method: "GET",
    });
  });

  describe("a method registration beats an all-method one, in any order", () => {
    const multi = defineEndpoint({
      openapi: { summary: "multi" },
      get: { handler: () => [] },
      delete: { handler: () => null },
    });
    const other = defineEndpoint({ openapi: { summary: "other" }, handler: () => 1 });
    const all = { route: "/x", handler: multi };
    const get = { route: "/x", method: "GET", handler: other };

    it.each([
      ["all first", [all, get]],
      ["method first", [get, all]],
    ])("%s", (_order, entries) => {
      const result = generate(entries);
      expect(result.document.paths!["/x"]!.get!.summary).toBe("other");
      expect(result.document.paths!["/x"]!.delete!.summary).toBe("multi");
      expect(
        result.diagnostics
          .filter((d) => d.code !== "missing-response")
          .map(({ code, route, method }) => ({ code, route, method })),
      ).toEqual([{ code: "duplicate-operation", route: "/x", method: "GET" }]);
    });

    it("even when the method registration answers nothing", () => {
      const postOnly = defineEndpoint({ method: "POST", handler: () => 1 });
      const result = generate([all, { route: "/x", method: "GET", handler: postOnly }]);
      expect(Object.keys(result.document.paths!["/x"]!)).toEqual(["delete"]);
      expect(codes(result).filter((code) => code !== "missing-response")).toEqual([
        "method-not-answered",
        "duplicate-operation",
      ]);
    });

    it("and the first of two all-method registrations wins", () => {
      const again = defineEndpoint({ openapi: { summary: "again" }, get: { handler: () => [] } });
      const result = generate([all, { route: "/x", handler: again }]);
      expect(result.document.paths!["/x"]!.get!.summary).toBe("multi");
      expect(result.diagnostics.find((d) => d.code === "duplicate-operation")).toMatchObject({
        route: "/x",
        method: "GET",
      });
    });
  });
});

describe("parameters", () => {
  it("documents every path param as required, from the params schema", () => {
    const endpoint = defineEndpoint({
      method: "GET",
      validate: { params: z.object({ id: z.string().describe("Issue id") }) },
      handler: () => null,
    });
    const { document } = generate([{ route: "/projects/:project/issues/:id", handler: endpoint }]);
    expect(document.paths!["/projects/{project}/issues/{id}"]!.get!.parameters).toEqual([
      { name: "project", in: "path", required: true, schema: { type: "string" } },
      {
        name: "id",
        in: "path",
        required: true,
        description: "Issue id",
        schema: { type: "string" },
      },
    ]);
  });

  it("reports params the route does not capture", () => {
    const endpoint = defineEndpoint({
      method: "GET",
      validate: { params: z.object({ id: z.string(), slug: z.string() }) },
      handler: () => null,
    });
    const result = generate([{ route: "/issues/:id", handler: endpoint }]);
    expect(result.document.paths!["/issues/{id}"]!.get!.parameters).toHaveLength(1);
    expect(result.diagnostics.find((d) => d.code === "params-mismatch")).toMatchObject({
      severity: "warning",
      route: "/issues/:id",
      method: "GET",
      pointer: "/paths/~1issues~1{id}/get/parameters",
    });
  });

  it("notes route patterns a path template cannot express", () => {
    const result = generate([{ route: "/files/**:path", method: "GET", handler: ping }]);
    expect(result.document.paths!["/files/{path}"]!.get!.parameters).toEqual([
      { name: "path", in: "path", required: true, schema: { type: "string" } },
    ]);
    expect(result.diagnostics.find((d) => d.code === "route-template")).toMatchObject({
      severity: "info",
      route: "/files/**:path",
    });
  });

  it("groups operations by template, excluding the ones naming its params differently", () => {
    const get = defineEndpoint({
      method: "GET",
      validate: { params: z.object({ id: z.string() }) },
      handler: () => null,
    });
    const post = defineEndpoint({ method: "POST", handler: () => null });
    const remove = defineEndpoint({ method: "DELETE", handler: () => null });
    const result = generate([
      { route: "/a/:id", handler: get },
      { route: "/a/:name", handler: post },
      { route: "/a/:id", handler: remove },
    ]);
    expect(Object.keys(result.document.paths!)).toEqual(["/a/{id}"]);
    expect(Object.keys(result.document.paths!["/a/{id}"]!)).toEqual(["get", "delete"]);
    expect(result.diagnostics.filter((d) => d.code === "path-template-conflict")).toEqual([
      {
        code: "path-template-conflict",
        severity: "error",
        route: "/a/:name",
        method: "POST",
        pointer: "/paths/~1a~1{id}",
        message:
          "POST /a/:name is not documented: its template /a/{name} names the params of /a/{id}, which GET /a/:id documents first, differently",
      },
    ]);
  });

  it("excludes a route with a literal brace, which no request reaches", () => {
    const result = generate([
      { route: "/a/{x}/:id", method: "GET", handler: ping },
      { route: "/b", method: "GET", handler: ping },
    ]);
    expect(Object.keys(result.document.paths!)).toEqual(["/b"]);
    expect(result.diagnostics.find((d) => d.code === "route-template")).toMatchObject({
      severity: "info",
      route: "/a/{x}/:id",
      method: "GET",
      message:
        "/a/{x}/:id is not documented: a path template cannot hold a literal '{' or '}', which request URLs percent-encode",
    });
  });

  it("ignores the accept, content-type and authorization headers, as OpenAPI does", () => {
    const endpoint = defineEndpoint({
      method: "GET",
      validate: {
        headers: z.object({
          "Accept": z.string(),
          "content-type": z.string(),
          "authorization": z.string(),
          "x-tenant": z.string(),
        }),
      },
      handler: () => [],
    });
    const result = generate([{ route: "/issues", handler: endpoint }]);
    expect(result.document.paths!["/issues"]!.get!.parameters).toEqual([
      { name: "x-tenant", in: "header", required: true, schema: { type: "string" } },
    ]);
    expect(result.diagnostics.filter((d) => d.code === "header-parameter-ignored")).toMatchObject(
      ["Accept", "content-type", "authorization"].map((name) => ({
        severity: "info",
        route: "/issues",
        method: "GET",
        pointer: "/paths/~1issues/get/parameters",
        message: `header '${name}' is not documented as a parameter, which OpenAPI ignores for it`,
      })),
    );
  });

  it("reports a headers schema without properties", () => {
    const endpoint = defineEndpoint({
      method: "GET",
      validate: { headers: z.record(z.string(), z.string()) },
      handler: () => [],
    });
    const result = generate([{ route: "/issues", handler: endpoint }]);
    expect(result.document.paths!["/issues"]!.get!.parameters).toBeUndefined();
    expect(result.diagnostics.find((d) => d.code === "parameters-unsupported")).toMatchObject({
      severity: "warning",
      route: "/issues",
      method: "GET",
      pointer: "/paths/~1issues/get/parameters",
      message:
        "the headers schema has no properties, which header parameters need: it is not documented",
    });
  });

  it("expands query and headers schemas in the input direction", () => {
    const endpoint = defineEndpoint({
      method: "GET",
      validate: {
        query: z.object({ limit: z.number().default(20), q: z.string().describe("Search") }),
        headers: z.object({ "x-tenant": z.string() }),
      },
      handler: () => [],
    });
    const { document } = generate([{ route: "/issues", handler: endpoint }]);
    expect(document.paths!["/issues"]!.get!.parameters).toEqual([
      { name: "limit", in: "query", schema: { type: "number", default: 20 } },
      { name: "q", in: "query", required: true, description: "Search", schema: { type: "string" } },
      { name: "x-tenant", in: "header", required: true, schema: { type: "string" } },
    ]);
  });

  it("documents a query schema without properties as the whole query string", () => {
    const endpoint = defineEndpoint({
      method: "GET",
      validate: { query: z.union([z.object({ a: z.string() }), z.object({ b: z.string() })]) },
      handler: () => [],
    });
    const { document } = generate([{ route: "/issues", handler: endpoint }]);
    expect(document.paths!["/issues"]!.get!.parameters).toEqual([
      {
        name: "query",
        in: "querystring",
        content: {
          "application/x-www-form-urlencoded": {
            schema: {
              anyOf: [
                { type: "object", properties: { a: { type: "string" } }, required: ["a"] },
                { type: "object", properties: { b: { type: "string" } }, required: ["b"] },
              ],
            },
          },
        },
      },
    ]);
  });

  it("inlines the definitions a parameter refers to", () => {
    const Status = z.enum(["open", "closed"]).meta({ id: "ParamStatus" });
    const endpoint = defineEndpoint({
      method: "GET",
      validate: { query: z.object({ status: Status, previous: Status.optional() }) },
      handler: () => [],
    });
    const { document } = generate([{ route: "/issues", handler: endpoint }]);
    const status = { type: "string", enum: ["open", "closed"] };
    expect(document.paths!["/issues"]!.get!.parameters).toEqual([
      { name: "status", in: "query", required: true, schema: status },
      { name: "previous", in: "query", schema: status },
    ]);
  });
});

describe("request body", () => {
  it("documents each media type in the input direction, required", () => {
    const endpoint = defineEndpoint({
      method: "POST",
      validate: { body: { "application/json": Title, "multipart/form-data": Title } },
      handler: () => null,
    });
    const { document } = generate([{ route: "/issues", handler: endpoint }]);
    expect(document.paths!["/issues"]!.post!.requestBody).toEqual({
      required: true,
      content: {
        "application/json": { schema: titleInput },
        "multipart/form-data": { schema: titleInput },
      },
    });
  });

  it("documents streamed bodies, per item for sequential media types", () => {
    const item = { type: "object", properties: { line: { type: "string" } } };
    const endpoint = defineEndpoint({
      method: "POST",
      validate: { body: Title },
      stream: {
        body: { "application/octet-stream": true, "application/x-ndjson": item, "text/csv": item },
      },
      handler: () => null,
    });
    const { document } = generate([{ route: "/import", handler: endpoint }]);
    expect(document.paths!["/import"]!.post!.requestBody).toEqual({
      required: true,
      content: {
        "application/json": { schema: titleInput },
        "application/octet-stream": {},
        "application/x-ndjson": { itemSchema: item },
        "text/csv": { schema: item },
      },
    });
  });
});

describe("responses", () => {
  it("documents each status in the output direction", () => {
    const endpoint = defineEndpoint({
      method: "GET",
      validate: { response: { 200: Issue, 404: type({ message: "string" }), 202: z.string() } },
      handler: () => ({ id: 1, title: "a" }),
    });
    const { document } = generate([{ route: "/issues/:id", handler: endpoint }]);
    expect(document.paths!["/issues/{id}"]!.get!.responses).toEqual({
      "200": { content: { "application/json": { schema: issueOutput } } },
      "202": { content: { "text/plain": { schema: { type: "string" } } } },
      "404": {
        content: {
          "application/json": {
            schema: {
              type: "object",
              properties: { message: { type: "string" } },
              required: ["message"],
            },
          },
        },
      },
      "500": {
        content: {
          "application/json": { schema: { $ref: "#/components/schemas/InternalServerError" } },
        },
      },
    });
  });

  it("documents streamed responses, per item for every sequential media type", () => {
    const item = { type: "object", properties: { n: { type: "integer" } } };
    const sequential = [
      "application/x-ndjson",
      "application/jsonl",
      "application/json-seq",
      "application/geo+json-seq",
      "text/event-stream",
      "multipart/mixed",
    ] as const;
    const endpoint = defineEndpoint({
      method: "GET",
      stream: {
        response: {
          200: {
            ...Object.fromEntries(sequential.map((media) => [media, item])),
            "application/octet-stream": true,
          },
        },
      },
      handler: () => new ReadableStream(),
    });
    const result = generate([{ route: "/events", handler: endpoint }]);
    expect(result.document.paths!["/events"]!.get!.responses).toEqual({
      "200": {
        content: {
          ...Object.fromEntries(sequential.map((media) => [media, { itemSchema: item }])),
          "application/octet-stream": {},
        },
      },
    });
    expect(codes(result)).toEqual([]);
  });

  it("documents a default response when none is declared", () => {
    const result = generate([{ route: "/issues", handler: listIssues }]);
    expect(result.document.paths!["/issues"]!.get!.responses).toEqual({ default: {} });
    expect(result.diagnostics).toEqual([
      {
        code: "missing-response",
        severity: "info",
        route: "/issues",
        method: "GET",
        pointer: "/paths/~1issues/get/responses",
        message: expect.any(String),
      },
    ]);
  });
});

describe("error responses", () => {
  const validated = defineEndpoint({
    method: "POST",
    validate: { query: z.object({ dry: z.string().optional() }), body: Title, response: Issue },
    handler: () => ({ id: 1, title: "a" }),
  });

  it("documents the 400, 415 and 500 h3 answers with, under shared components", () => {
    const { document } = generate([{ route: "/issues", handler: validated }]);
    const responses = document.paths!["/issues"]!.post!.responses!;
    expect(Object.keys(responses)).toEqual(["200", "400", "415", "500"]);
    expect(responses["400"]).toEqual({
      content: { "application/json": { schema: { $ref: "#/components/schemas/ValidationError" } } },
    });
    expect(responses["415"]).toEqual({
      content: { "application/json": { schema: { $ref: "#/components/schemas/HTTPError" } } },
    });
    expect(Object.keys(document.components!.schemas!)).toEqual([
      "HTTPError",
      "InternalServerError",
      "ValidationError",
    ]);
    expect(document.components!.schemas!.ValidationError).toMatchObject({
      type: "object",
      properties: { status: { type: "integer" }, data: { type: "object" } },
      required: ["status", "message"],
    });
    expect(document.components!.schemas!.InternalServerError).toEqual({
      type: "object",
      properties: {
        status: { type: "integer", const: 500 },
        unhandled: { type: "boolean", const: true },
        message: { type: "string" },
      },
      required: ["status", "unhandled", "message"],
    });
  });

  it("documents a 400 per validated part only, and none behind onError", () => {
    const onlyParams = defineEndpoint({
      method: "GET",
      validate: { params: z.object({ id: z.string() }) },
      handler: () => null,
    });
    const custom = defineEndpoint({
      method: "GET",
      validate: { query: Title, onError: () => ({ status: 422 }) },
      handler: () => null,
    });
    const { document } = generate([
      { route: "/a/:id", handler: onlyParams },
      { route: "/b", handler: custom },
    ]);
    expect(Object.keys(document.paths!["/a/{id}"]!.get!.responses!)).toEqual(["400", "default"]);
    expect(Object.keys(document.paths!["/b"]!.get!.responses!)).toEqual(["default"]);
  });

  it("are overridable, and emit only the components still referenced", () => {
    const endpoint = defineEndpoint({
      method: "POST",
      validate: { body: Title, response: Issue },
      openapi: {
        responses: {
          "400": {
            description: "Bad",
            content: { "application/json": { schema: { type: "object" } } },
          },
          "415": undefined,
        },
      },
      handler: () => ({ id: 1, title: "a" }),
    });
    const { document } = generate([{ route: "/issues", handler: endpoint }], {
      document: { info, components: { schemas: { InternalServerError: { type: "object" } } } },
    });
    const responses = document.paths!["/issues"]!.post!.responses!;
    expect(Object.keys(responses)).toEqual(["200", "400", "500"]);
    expect(responses["400"]).toEqual({
      description: "Bad",
      content: { "application/json": { schema: { type: "object" } } },
    });
    expect(document.components).toEqual({
      schemas: { InternalServerError: { type: "object" } },
    });
  });
});

describe("customization layers", () => {
  it("runs the schema hook on every converted schema, with its context", () => {
    const seen: SchemaHookContext[] = [];
    const endpoint = defineEndpoint({
      method: "POST",
      validate: { params: z.object({ id: z.string() }), body: Title, response: { 201: Issue } },
      stream: { response: { 200: { "text/event-stream": { type: "object" } } } },
      handler: () => ({ id: 1, title: "a" }),
    });
    const { document } = generate([{ route: "/issues/:id", handler: endpoint }], {
      hooks: {
        schema(schema, context) {
          seen.push(context);
          if (context.part === "body") return { ...schema, "x-body": true };
          schema["x-seen"] = true;
        },
      },
    });
    expect(seen).toStrictEqual([
      {
        route: "/issues/:id",
        path: "/issues/{id}",
        method: "POST",
        part: "params",
        direction: "input",
        vendor: "zod",
      },
      {
        route: "/issues/:id",
        path: "/issues/{id}",
        method: "POST",
        part: "body",
        direction: "input",
        vendor: "zod",
        mediaType: "application/json",
      },
      {
        route: "/issues/:id",
        path: "/issues/{id}",
        method: "POST",
        part: "response",
        direction: "output",
        vendor: "zod",
        mediaType: "application/json",
        status: "201",
      },
      {
        route: "/issues/:id",
        path: "/issues/{id}",
        method: "POST",
        part: "response",
        direction: "output",
        vendor: undefined,
        mediaType: "text/event-stream",
        status: "200",
      },
    ]);
    const post = document.paths!["/issues/{id}"]!.post!;
    expect(post.requestBody).toMatchObject({
      content: { "application/json": { schema: { "x-body": true } } },
    });
    expect(post.responses!["201"]).toMatchObject({
      content: { "application/json": { schema: { "x-seen": true } } },
    });
    expect(post.responses!["200"]).toEqual({
      content: { "text/event-stream": { itemSchema: { "type": "object", "x-seen": true } } },
    });
  });

  it("applies the operation hook, then the endpoint layers outermost first", () => {
    const inner = defineEndpoint({
      openapi: (op) => ({
        ...op,
        summary: `${op.summary} > embedded`,
        tags: [...(op.tags ?? []), "inner"],
      }),
      handler: () => [],
    });
    const endpoint = defineEndpoint({
      openapi: { summary: "top", tags: ["top"] },
      get: inner,
      post: { openapi: { description: "post" }, handler: () => null },
    });
    const { document } = generate([{ route: "/issues", handler: endpoint }], {
      hooks: {
        operation(op, context) {
          op.tags = ["hook", context.method];
          op.summary = `${context.path} hook`;
        },
      },
    });
    expect(document.paths!["/issues"]!.get).toMatchObject({
      summary: "top > embedded",
      tags: ["hook", "GET", "top", "inner"],
    });
    expect(document.paths!["/issues"]!.post).toMatchObject({
      summary: "top",
      description: "post",
      tags: ["hook", "POST", "top"],
    });
  });

  it("lets a function layer and the operation hook replace the operation", () => {
    const endpoint = defineEndpoint({
      method: "GET",
      openapi: (generated) => ({ operationId: "list", responses: generated.responses }),
      handler: () => [],
    });
    const { document } = generate([{ route: "/issues", handler: endpoint }], {
      hooks: { operation: (op) => ({ ...op, summary: "replaced", deprecated: true }) },
    });
    expect(document.paths!["/issues"]!.get).toEqual({
      operationId: "list",
      responses: { default: {} },
    });
  });
});

describe("diagnostics", () => {
  it("emits a placeholder when a converter throws", () => {
    const endpoint = defineEndpoint({
      method: "POST",
      validate: { body: z.object({ at: z.date() }) },
      handler: () => null,
    });
    const result = generate([{ route: "/events", handler: endpoint }]);
    expect(result.document.paths!["/events"]!.post!.requestBody).toEqual({
      required: true,
      content: { "application/json": { schema: {} } },
    });
    expect(result.diagnostics.find((d) => d.code === "schema-conversion-failed")).toEqual({
      code: "schema-conversion-failed",
      severity: "error",
      route: "/events",
      method: "POST",
      pointer: "/paths/~1events/post/requestBody/content/application~1json/schema",
      message: expect.stringContaining("Date cannot be represented"),
    });
  });

  it("passes the library options of the schema vendor", () => {
    const endpoint = defineEndpoint({
      method: "POST",
      validate: { body: z.object({ at: z.date() }) },
      handler: () => null,
    });
    const result = generate([{ route: "/events", handler: endpoint }], {
      libraryOptions: { zod: { unrepresentable: "any" } },
    });
    expect(result.document.paths!["/events"]!.post!.requestBody).toMatchObject({
      content: { "application/json": { schema: { properties: { at: {} } } } },
    });
    expect(codes(result)).not.toContain("schema-conversion-failed");
  });

  it("emits a placeholder for a schema without JSON Schema, unless a converter is given", () => {
    const endpoint = defineEndpoint({
      method: "POST",
      validate: { body: v.object({ title: v.string() }) },
      handler: () => null,
    });
    const unsupported = generate([{ route: "/issues", handler: endpoint }]);
    expect(unsupported.document.paths!["/issues"]!.post!.requestBody).toMatchObject({
      content: { "application/json": { schema: {} } },
    });
    expect(unsupported.diagnostics.find((d) => d.code === "schema-unsupported")).toMatchObject({
      severity: "warning",
      pointer: "/paths/~1issues/post/requestBody/content/application~1json/schema",
    });

    const converted = generate([{ route: "/issues", handler: endpoint }], {
      jsonSchema: (schema) =>
        schema["~standard"].vendor === "valibot"
          ? toStandardJsonSchema(schema as v.GenericSchema)
          : undefined,
    });
    expect(converted.document.paths!["/issues"]!.post!.requestBody).toEqual({
      required: true,
      content: { "application/json": { schema: titleInput } },
    });
    expect(codes(converted)).not.toContain("schema-unsupported");
  });

  it("is silenced by manual input at the reported location", () => {
    const endpoint = defineEndpoint({
      method: "POST",
      validate: { body: z.object({ at: z.date() }) },
      openapi: {
        requestBody: { content: { "application/json": { schema: { type: "object" } } } },
        responses: { "204": { description: "Stored" } },
      },
      handler: () => null,
    });
    expect(codes(generate([{ route: "/events", handler: endpoint }]))).toEqual([]);

    const hooked = generate([{ route: "/issues", handler: listIssues }], {
      hooks: { operation: (op) => ({ ...op, responses: { "200": { description: "OK" } } }) },
    });
    expect(codes(hooked)).toEqual([]);

    const summarized = defineEndpoint({
      method: "GET",
      openapi: { summary: "List" },
      handler: () => [],
    });
    const unrelated = generate([{ route: "/issues", handler: summarized }]);
    expect(codes(unrelated)).toEqual(["missing-response"]);
  });

  it("takes severities from the config", () => {
    const result = generate(
      [
        { route: "/ping", handler: ping },
        { route: "/issues", handler: listIssues },
      ],
      { diagnostics: { "method-unresolved": "error", "missing-response": "off" } },
    );
    expect(result.diagnostics).toMatchObject([{ code: "method-unresolved", severity: "error" }]);
  });

  it("defaults every code to a severity", () => {
    expect(DIAGNOSTIC_SEVERITY).toEqual({
      "method-unresolved": "warning",
      "method-not-answered": "warning",
      "definition-version": "warning",
      "undocumented-route": "off",
      "duplicate-operation": "warning",
      "route-template": "info",
      "params-mismatch": "warning",
      "schema-unsupported": "warning",
      "schema-conversion-failed": "error",
      "schema-ref-unresolved": "warning",
      "missing-response": "info",
      "component-conflict": "error",
      "component-name-invalid": "error",
      "path-template-conflict": "error",
      "parameters-unsupported": "warning",
      "header-parameter-ignored": "info",
    });
  });
});

describe("schema vendors", () => {
  it("documents arktype and valibot schemas like zod ones", () => {
    const ark = defineEndpoint({
      method: "POST",
      validate: { body: type({ title: "string" }), response: type({ id: "number" }) },
      handler: () => ({ id: 1 }),
    });
    const val = defineEndpoint({
      method: "POST",
      validate: { body: v.object({ title: v.string() }), response: v.object({ id: v.number() }) },
      handler: () => ({ id: 1 }),
    });
    const { document, diagnostics } = generate(
      [
        { route: "/ark", handler: ark },
        { route: "/val", handler: val },
      ],
      { jsonSchema: (schema) => toStandardJsonSchema(schema as v.GenericSchema) },
    );
    for (const path of ["/ark", "/val"]) {
      const post = document.paths![path]!.post!;
      expect(post.requestBody).toEqual({
        required: true,
        content: { "application/json": { schema: titleInput } },
      });
      expect(post.responses!["200"]).toMatchObject({
        content: {
          "application/json": {
            schema: { type: "object", properties: { id: { type: "number" } }, required: ["id"] },
          },
        },
      });
    }
    expect(diagnostics).toEqual([]);
  });
});

describe("local references", () => {
  it("rebase onto the location of the schema in the document", () => {
    const Node: z.ZodType = z.object({
      name: z.string(),
      get children() {
        return z.array(Node);
      },
    });
    const User = z.object({ id: z.string() }).meta({ id: "BodyUser" });
    const endpoint = defineEndpoint({
      method: "POST",
      validate: { body: z.object({ author: User, reviewer: User }), response: Node },
      handler: () => ({ name: "root", children: [] }),
    });
    const { document } = generate([{ route: "/tree", handler: endpoint }]);
    const post = document.paths!["/tree"]!.post!;
    const bodyAt = "#/paths/~1tree/post/requestBody/content/application~1json/schema";
    expect(post.requestBody).toMatchObject({
      content: {
        "application/json": {
          schema: {
            properties: {
              author: { $ref: `${bodyAt}/$defs/BodyUser` },
              reviewer: { $ref: `${bodyAt}/$defs/BodyUser` },
            },
            $defs: { BodyUser: { type: "object" } },
          },
        },
      },
    });
    expect(post.responses!["200"]).toMatchObject({
      content: {
        "application/json": {
          schema: {
            properties: {
              children: {
                items: {
                  $ref: "#/paths/~1tree/post/responses/200/content/application~1json/schema",
                },
              },
            },
          },
        },
      },
    });
  });

  it("report a parameter whose references cannot be inlined", () => {
    const Filter: z.ZodType = z.object({
      name: z.string(),
      get or() {
        return z.array(Filter).optional();
      },
    });
    const endpoint = defineEndpoint({
      method: "GET",
      validate: { headers: z.object({ "x-filter": Filter }) },
      handler: () => [],
    });
    const result = generate([{ route: "/issues", handler: endpoint }]);
    expect(result.diagnostics.find((d) => d.code === "schema-ref-unresolved")).toMatchObject({
      severity: "warning",
      pointer: "/paths/~1issues/get/parameters",
    });
  });
});
