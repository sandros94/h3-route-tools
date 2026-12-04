import type { StandardSchemaV1 } from "@standard-schema/spec";
import { toStandardJsonSchema } from "@valibot/to-json-schema";
import { type } from "arktype";
import { H3, defineHandler } from "h3";
import * as v from "valibot";
import { describe, expect, it } from "vitest";
import { z } from "zod";

import { defineEndpoint } from "../../src/index.ts";
import type { AnyEndpoint, OpenAPIOperationOverride } from "../../src/index.ts";
import {
  DIAGNOSTIC_SEVERITY,
  generateOpenAPIDocument,
  toOpenAPIPaths,
} from "../../src/openapi/index.ts";
import type {
  Diagnostic,
  GeneratedOpenAPIDocument,
  JSONSchemaConverter,
  MediaTypeObject,
  OpenAPIGeneratorConfig,
  OpenAPIObject,
  OpenAPIRouteEntry,
  RequestBodyObject,
  ResponseObject,
  SchemaHookContext,
} from "../../src/openapi/index.ts";
import { resolvePointer } from "../../src/openapi/pointer.ts";
import { openAPIErrors } from "./oas-validator.ts";

const info = { title: "Tracker", version: "1.0.0" };

async function generate(
  entries: OpenAPIRouteEntry[],
  config: Partial<OpenAPIGeneratorConfig> = {},
): Promise<GeneratedOpenAPIDocument> {
  const result = await generateOpenAPIDocument(entries, { document: { info }, ...config });
  expect(openAPIErrors(result.document)).toEqual([]);
  return result;
}

function codes(result: GeneratedOpenAPIDocument): string[] {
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

const internalError: ResponseObject = {
  content: {
    "application/json": { schema: { $ref: "#/components/schemas/InternalServerError" } },
  },
};

const ping = defineEndpoint({ handler: () => "pong" });
const listIssues = defineEndpoint({ method: "GET", handler: () => [] });

describe("document", () => {
  it("resolves to the document asynchronously", async () => {
    const pending = generateOpenAPIDocument([], { document: { info } });
    expect(pending).toBeInstanceOf(Promise);
    expect((await pending).document.openapi).toBe("3.2.0");
  });

  it("builds an OpenAPI 3.2 document on the base document", async () => {
    const { document, diagnostics } = await generate([], {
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

  it("merges generated operations under the operations of the base paths", async () => {
    const { document } = await generate(
      [{ route: "/issues", method: "GET", handler: listIssues }],
      {
        document: {
          info,
          paths: {
            "/issues": { get: { summary: "List issues" } },
            "/health": { get: { responses: { "200": { description: "Up" } } } },
          },
        },
      },
    );
    expect(document.paths).toEqual({
      "/health": { get: { responses: { "200": { description: "Up" } } } },
      "/issues": {
        get: { summary: "List issues", responses: { "500": internalError, "default": {} } },
      },
    });
  });

  it("is deterministic: sorted paths, methods and statuses", async () => {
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
    const first = await generate(entries);
    expect(Object.keys(first.document.paths!)).toEqual(["/a", "/z"]);
    expect(Object.keys(first.document.paths!["/a"]!)).toEqual(["get", "post"]);
    expect(Object.keys(first.document.paths!["/a"]!.post!.responses!)).toEqual([
      "200",
      "201",
      "500",
    ]);
    expect(JSON.stringify((await generate(entries)).document)).toBe(JSON.stringify(first.document));
  });
});

describe("method resolution", () => {
  it("documents the registration method first", async () => {
    const { document, diagnostics } = await generate([
      { route: "/ping", method: "get", handler: ping },
      { route: "/search", method: "QUERY", handler: ping },
    ]);
    expect(document.paths).toEqual({
      "/ping": { get: { responses: { "500": internalError, "default": {} } } },
      "/search": { query: { responses: { "500": internalError, "default": {} } } },
    });
    expect(diagnostics.map(({ code, route, method }) => ({ code, route, method }))).toEqual([
      { code: "missing-response", route: "/ping", method: "GET" },
      { code: "missing-response", route: "/search", method: "QUERY" },
    ]);
  });

  it("falls back on the endpoint's methods for an all-method registration", async () => {
    const multi = defineEndpoint({ get: { handler: () => [] }, delete: { handler: () => null } });
    const listed = defineEndpoint({ method: ["GET", "QUERY"], handler: () => [] });
    const { document } = await generate([
      { route: "/multi", method: "", handler: multi },
      { route: "/listed", handler: listed },
    ]);
    expect(Object.keys(document.paths!["/multi"]!)).toEqual(["get", "delete"]);
    expect(Object.keys(document.paths!["/listed"]!)).toEqual(["get", "query"]);
  });

  it("excludes an all-method registration of an endpoint answering every method", async () => {
    const result = await generate([{ route: "/ping", handler: ping }]);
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

  it("excludes a method the endpoint does not answer", async () => {
    const result = await generate([{ route: "/issues", method: "POST", handler: listIssues }]);
    expect(result.document.paths).toEqual({});
    expect(result.diagnostics).toMatchObject([
      { code: "method-not-answered", severity: "warning", route: "/issues", method: "POST" },
    ]);
  });

  it("documents a HEAD registration of an endpoint answering GET by its GET operation", async () => {
    const getIssue = defineEndpoint({
      method: "GET",
      validate: { response: Issue },

      handler: () => ({ id: 1, title: "" }),
    });
    const result = await generate([{ route: "/issues", method: "HEAD", handler: getIssue }]);
    expect(Object.keys(result.document.paths!["/issues"]!)).toEqual(["head"]);
    expect(result.document.paths!["/issues"]!.head!.responses!["200"]).toEqual({});
    expect(codes(result)).toEqual([]);
  });

  it("never documents the HEAD that GET answers, only a registered one", async () => {
    const { document } = await generate([
      { route: "/issues", handler: listIssues },
      { route: "/issues", method: "HEAD", handler: ping },
    ]);
    expect(Object.keys(document.paths!["/issues"]!)).toEqual(["get", "head"]);
  });

  it("documents methods without a fixed field under additionalOperations", async () => {
    const { document } = await generate([
      { route: "/tunnel", method: "CONNECT", handler: ping },
      { route: "/cache", method: "purge", handler: ping },
    ]);
    expect(document.paths).toEqual({
      "/cache": {
        additionalOperations: { PURGE: { responses: { "500": internalError, "default": {} } } },
      },
      "/tunnel": {
        additionalOperations: { CONNECT: { responses: { "500": internalError, "default": {} } } },
      },
    });
  });

  it("skips plain handlers, reporting them only when asked", async () => {
    const entries = [{ route: "/raw", method: "GET", handler: defineHandler(() => "raw") }];
    expect(await generate(entries)).toEqual({ document: expect.anything(), diagnostics: [] });
    expect(
      (await generate(entries, { diagnostics: { "undocumented-route": "info" } })).diagnostics,
    ).toMatchObject([
      { code: "undocumented-route", severity: "info", route: "/raw", method: "GET" },
    ]);
  });

  it("skips endpoints of an incompatible version", async () => {
    const foreign = Object.assign(() => "x", { "~endpoint": { version: 2 } });
    const result = await generate([{ route: "/old", method: "GET", handler: foreign }]);
    expect(result.document.paths).toEqual({});
    expect(result.diagnostics).toMatchObject([
      { code: "definition-version", severity: "warning", route: "/old" },
    ]);
  });

  it("keeps the first of two registrations of one operation", async () => {
    const first = defineEndpoint({ openapi: { summary: "first" }, handler: () => 1 });
    const second = defineEndpoint({ openapi: { summary: "second" }, handler: () => 2 });
    const result = await generate([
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
    ])("%s", async (_order, entries) => {
      const result = await generate(entries);
      expect(result.document.paths!["/x"]!.get!.summary).toBe("other");
      expect(result.document.paths!["/x"]!.delete!.summary).toBe("multi");
      expect(
        result.diagnostics
          .filter((d) => d.code !== "missing-response")
          .map(({ code, route, method }) => ({ code, route, method })),
      ).toEqual([{ code: "duplicate-operation", route: "/x", method: "GET" }]);
    });

    it("even when the method registration answers nothing", async () => {
      const postOnly = defineEndpoint({ method: "POST", handler: () => 1 });
      const result = await generate([all, { route: "/x", method: "GET", handler: postOnly }]);
      expect(Object.keys(result.document.paths!["/x"]!)).toEqual(["delete"]);
      expect(codes(result).filter((code) => code !== "missing-response")).toEqual([
        "method-not-answered",
        "duplicate-operation",
      ]);
    });

    it("and the first of two all-method registrations wins", async () => {
      const again = defineEndpoint({ openapi: { summary: "again" }, get: { handler: () => [] } });
      const result = await generate([all, { route: "/x", handler: again }]);
      expect(result.document.paths!["/x"]!.get!.summary).toBe("multi");
      expect(result.diagnostics.find((d) => d.code === "duplicate-operation")).toMatchObject({
        route: "/x",
        method: "GET",
      });
    });
  });
});

describe("parameters", () => {
  it("documents every path param as required, from the params schema", async () => {
    const endpoint = defineEndpoint({
      method: "GET",
      validate: { params: z.object({ id: z.string().describe("Issue id") }) },

      handler: () => null,
    });
    const { document } = await generate([
      { route: "/projects/:project/issues/:id", handler: endpoint },
    ]);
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

  it("reports params the route does not capture", async () => {
    const endpoint = defineEndpoint({
      method: "GET",
      validate: { params: z.object({ id: z.string(), slug: z.string() }) },

      handler: () => null,
    });
    const result = await generate([{ route: "/issues/:id", handler: endpoint }]);
    expect(result.document.paths!["/issues/{id}"]!.get!.parameters).toHaveLength(1);
    expect(result.diagnostics.find((d) => d.code === "params-mismatch")).toMatchObject({
      severity: "warning",
      route: "/issues/:id",
      method: "GET",
      pointer: "/paths/~1issues~1{id}/get/parameters",
    });
  });

  it("notes route patterns a path template cannot express", async () => {
    const result = await generate([{ route: "/files/**:path", method: "GET", handler: ping }]);
    expect(result.document.paths!["/files/{path}"]!.get!.parameters).toEqual([
      { name: "path", in: "path", required: true, schema: { type: "string" } },
    ]);
    expect(result.diagnostics.find((d) => d.code === "route-template")).toMatchObject({
      severity: "info",
      route: "/files/**:path",
    });
  });

  it("groups operations by template, excluding the ones naming its params differently", async () => {
    const get = defineEndpoint({
      method: "GET",
      validate: { params: z.object({ id: z.string() }) },

      handler: () => null,
    });
    const post = defineEndpoint({ method: "POST", handler: () => null });
    const remove = defineEndpoint({ method: "DELETE", handler: () => null });
    const result = await generate([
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

  it("documents a route with a literal brace by its percent-encoded template, as requests reach it", async () => {
    const app = new H3().get("/a/\\{x\\}/:id", () => "braced");
    expect(await (await app.request("/a/%7Bx%7D/1")).text()).toBe("braced");
    const result = await generate([{ route: "/a/\\{x\\}/:id", method: "GET", handler: ping }]);
    expect(Object.keys(result.document.paths!)).toEqual(["/a/%7Bx%7D/{id}"]);
    expect(result.document.paths!["/a/%7Bx%7D/{id}"]!.get!.parameters).toEqual([
      { name: "id", in: "path", required: true, schema: { type: "string" } },
    ]);
    expect(codes(result)).toEqual(["missing-response"]);
  });

  it("documents a group as its text and each expansion of an optional one", async () => {
    const result = await generate([
      { route: "/book{s}", method: "GET", handler: ping },
      { route: "/grp{/:x}?", method: "GET", handler: ping },
      { route: "/page{s}?", method: "GET", handler: ping },
    ]);
    expect(Object.keys(result.document.paths!)).toEqual([
      "/books",
      "/grp",
      "/grp/{x}",
      "/page",
      "/pages",
    ]);
    expect(result.document.paths!["/grp"]!.get!.parameters).toBeUndefined();
    expect(result.document.paths!["/grp/{x}"]!.get!.parameters).toEqual([
      { name: "x", in: "path", required: true, schema: { type: "string" } },
    ]);
    expect(codes(result).filter((code) => code !== "missing-response")).toEqual([]);
  });

  it("documents each expansion of an optional param, its param required where it is present", async () => {
    const endpoint = defineEndpoint({
      method: "GET",
      validate: { params: z.object({ x: z.string().optional() }), response: z.string() },

      handler: () => "",
    });
    const result = await generate([{ route: "/opt/:x?", handler: endpoint }]);
    expect(Object.keys(result.document.paths!)).toEqual(["/opt", "/opt/{x}"]);
    expect(result.document.paths!["/opt"]!.get!.parameters).toBeUndefined();
    expect(result.document.paths!["/opt/{x}"]!.get!.parameters).toEqual([
      { name: "x", in: "path", required: true, schema: { type: "string" } },
    ]);
    expect(result.diagnostics).toEqual([]);
  });

  it("documents the expansions of several optional params once per template, the first kept", async () => {
    const result = await generate([{ route: "/two/:a?/:b?", method: "GET", handler: ping }]);
    expect(Object.keys(result.document.paths!)).toEqual(["/two", "/two/{a}", "/two/{a}/{b}"]);
    expect(codes(result).filter((code) => code !== "missing-response")).toEqual([]);
  });

  it("reports a multi-segment optional param on its expansion, and a zero-width match in one node", async () => {
    const result = await generate([
      { route: "/mul/:rest*", method: "GET", handler: ping },
      { route: "/wild/**", method: "GET", handler: ping },
    ]);
    expect(Object.keys(result.document.paths!)).toEqual(["/mul", "/mul/{rest}", "/wild/{_}"]);
    expect(result.diagnostics.filter((d) => d.code === "route-template")).toEqual([
      {
        code: "route-template",
        severity: "info",
        route: "/mul/:rest*",
        message: "/mul/:rest* is documented as /mul/{rest}, where 'rest' spans several segments",
      },
      {
        code: "route-template",
        severity: "info",
        route: "/wild/**",
        message: "/wild/** is documented as /wild/{_}, where '_' spans several segments",
      },
    ]);
  });

  it("claims each expansion of an optional route, as h3 matches it", async () => {
    const summarized = (summary: string) =>
      defineEndpoint({ method: "GET", openapi: { summary }, handler: () => summary });
    const runtime = async (routes: [string, string][]) => {
      const app = new H3();
      for (const [route, body] of routes) app.get(route, () => body);
      return Promise.all(["/opt", "/opt/1"].map(async (path) => (await app.request(path)).text()));
    };
    const summaries = (result: GeneratedOpenAPIDocument) =>
      Object.fromEntries(
        Object.entries(result.document.paths!).map(([path, item]) => [path, item.get!.summary]),
      );

    expect(
      await runtime([
        ["/opt/:x?", "A"],
        ["/opt", "B"],
      ]),
    ).toEqual(["A", "A"]);
    const first = await generate([
      { route: "/opt/:x?", handler: summarized("A") },
      { route: "/opt", handler: summarized("B") },
    ]);
    expect(summaries(first)).toEqual({ "/opt": "A", "/opt/{x}": "A" });
    expect(first.diagnostics.filter((d) => d.code === "duplicate-operation")).toEqual([
      {
        code: "duplicate-operation",
        severity: "warning",
        route: "/opt",
        method: "GET",
        message: "GET /opt is never reached: h3 matches an earlier registration",
      },
    ]);

    expect(
      await runtime([
        ["/opt", "B"],
        ["/opt/:x?", "A"],
      ]),
    ).toEqual(["B", "A"]);
    const last = await generate([
      { route: "/opt", handler: summarized("B") },
      { route: "/opt/:x?", handler: summarized("A") },
    ]);
    expect(summaries(last)).toEqual({ "/opt": "B", "/opt/{x}": "A" });
    expect(last.diagnostics.filter((d) => d.code === "duplicate-operation")).toEqual([
      {
        code: "duplicate-operation",
        severity: "warning",
        route: "/opt/:x?",
        method: "GET",
        message: "GET /opt/:x? is never reached at /opt: h3 matches an earlier registration",
      },
    ]);
  });

  it("compares the expansions of an optional route holding an unnamed `(.*)` group", async () => {
    const route = "/x/:id(\\d+)(.*){/y}?";
    const result = await generate([
      { route, method: "GET", handler: ping },
      { route, method: "GET", handler: ping },
    ]);
    expect(Object.keys(result.document.paths!)).toEqual(["/x/{id}{0}", "/x/{id}{0}/y"]);
    expect(result.diagnostics.filter((d) => d.code === "duplicate-operation")).toMatchObject([
      {
        message: `GET ${route} is never reached at /x/{id}{0}/y: h3 matches an earlier registration`,
      },
      {
        message: `GET ${route} is never reached at /x/{id}{0}: h3 matches an earlier registration`,
      },
    ]);
  });

  it("compares the expansions of optional routes holding an escape, as h3 matches them", async () => {
    const app = new H3().get("/time/12\\:30/:x?", () => "x").get("/time/12\\:30/:y?", () => "y");
    const paths = ["/time/12:30", "/time/12:30/1"];
    expect(await Promise.all(paths.map(async (path) => (await app.request(path)).text()))).toEqual([
      "x",
      "x",
    ]);
    const result = await generate([
      { route: "/time/12\\:30/:x?", method: "GET", handler: ping },
      { route: "/time/12\\:30/:y?", method: "GET", handler: ping },
    ]);
    expect(Object.keys(result.document.paths!)).toEqual(["/time/12:30", "/time/12:30/{x}"]);
    expect(result.diagnostics.filter((d) => d.code === "duplicate-operation")).toMatchObject([
      {
        route: "/time/12\\:30/:y?",
        message:
          "GET /time/12\\:30/:y? is never reached at /time/12:30/{y}: h3 matches an earlier registration",
      },
      {
        route: "/time/12\\:30/:y?",
        message:
          "GET /time/12\\:30/:y? is never reached at /time/12:30: h3 matches an earlier registration",
      },
    ]);
  });

  it("documents routes sharing a template that match other paths, and refuses their collision", async () => {
    const result = await generate([
      { route: "/files/:path", method: "GET", handler: ping },
      { route: "/files/**:path", method: "GET", handler: ping },
    ]);
    expect(Object.keys(result.document.paths!["/files/{path}"]!)).toEqual(["get"]);
    expect(codes(result).filter((code) => code !== "missing-response")).toEqual([
      "path-template-conflict",
    ]);
    expect(result.diagnostics.find((d) => d.code === "path-template-conflict")).toMatchObject({
      route: "/files/**:path",
      method: "GET",
      message:
        "GET /files/**:path is not documented: its template /files/{path} stands for the paths of /files/{path}, which GET /files/:path documents first, while the two routes match different paths",
    });
  });

  it("reports a route rou3 reads as an earlier one, trailing slash aside", async () => {
    const result = await generate([
      { route: "/a/", method: "GET", handler: ping },
      { route: "/a", method: "GET", handler: ping },
    ]);
    expect(Object.keys(result.document.paths!)).toEqual(["/a"]);
    expect(result.diagnostics.find((d) => d.code === "duplicate-operation")).toMatchObject({
      route: "/a",
      method: "GET",
    });
  });

  it("documents an object-valued query property by its schema, as any other", async () => {
    const endpoint = defineEndpoint({
      method: "GET",
      validate: {
        query: z.object({ filter: z.object({ a: z.string() }).optional(), q: z.string() }),
      },

      handler: () => null,
    });
    const { document } = await generate([{ route: "/s", handler: endpoint }]);
    expect(document.paths!["/s"]!.get!.parameters).toEqual([
      {
        name: "filter",
        in: "query",
        schema: {
          type: "object",
          properties: { a: { type: "string" } },
          required: ["a"],
        },
      },
      { name: "q", in: "query", required: true, schema: { type: "string" } },
    ]);
  });

  it("ignores the accept, content-type and authorization headers, as OpenAPI does", async () => {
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
    const result = await generate([{ route: "/issues", handler: endpoint }]);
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

  it("reports a headers schema without properties", async () => {
    const endpoint = defineEndpoint({
      method: "GET",
      validate: { headers: z.record(z.string(), z.string()) },

      handler: () => [],
    });
    const result = await generate([{ route: "/issues", handler: endpoint }]);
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

  it("expands query and headers schemas in the input direction", async () => {
    const endpoint = defineEndpoint({
      method: "GET",
      validate: {
        query: z.object({ limit: z.number().default(20), q: z.string().describe("Search") }),
        headers: z.object({ "x-tenant": z.string() }),
      },

      handler: () => [],
    });
    const { document } = await generate([{ route: "/issues", handler: endpoint }]);
    expect(document.paths!["/issues"]!.get!.parameters).toEqual([
      { name: "limit", in: "query", schema: { type: "number", default: 20 } },
      { name: "q", in: "query", required: true, description: "Search", schema: { type: "string" } },
      { name: "x-tenant", in: "header", required: true, schema: { type: "string" } },
    ]);
  });

  it("documents the shared query of a multi-form endpoint on every operation, unless replaced", async () => {
    const endpoint = defineEndpoint({
      validate: { query: z.object({ q: z.string() }) },

      get: { handler: () => [] },
      post: { validate: { body: Title }, handler: () => null },
      delete: { validate: { query: z.object({ force: z.string() }) }, handler: () => null },
    });
    const { document } = await generate([{ route: "/issues", handler: endpoint }]);
    const shared = [{ name: "q", in: "query", required: true, schema: { type: "string" } }];
    expect(document.paths!["/issues"]!.get!.parameters).toEqual(shared);
    expect(document.paths!["/issues"]!.post!.parameters).toEqual(shared);
    expect(document.paths!["/issues"]!.delete!.parameters).toEqual([
      { name: "force", in: "query", required: true, schema: { type: "string" } },
    ]);
  });

  it("documents a query schema without properties as the whole query string", async () => {
    const endpoint = defineEndpoint({
      method: "GET",
      validate: { query: z.union([z.object({ a: z.string() }), z.object({ b: z.string() })]) },

      handler: () => [],
    });
    const { document } = await generate([{ route: "/issues", handler: endpoint }]);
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

  it("inlines the definitions a parameter refers to", async () => {
    const Status = z.enum(["open", "closed"]).meta({ id: "ParamStatus" });
    const endpoint = defineEndpoint({
      method: "GET",
      validate: { query: z.object({ status: Status, previous: Status.optional() }) },

      handler: () => [],
    });
    const { document } = await generate([{ route: "/issues", handler: endpoint }]);
    const status = { type: "string", enum: ["open", "closed"] };
    expect(document.paths!["/issues"]!.get!.parameters).toEqual([
      { name: "status", in: "query", required: true, schema: status },
      { name: "previous", in: "query", schema: status },
    ]);
  });
});

describe("request body", () => {
  it("documents each media type in the input direction, required", async () => {
    const endpoint = defineEndpoint({
      method: "POST",
      validate: { body: { "application/json": Title, "multipart/form-data": Title } },

      handler: () => null,
    });
    const { document } = await generate([{ route: "/issues", handler: endpoint }]);
    expect(document.paths!["/issues"]!.post!.requestBody).toEqual({
      required: true,
      content: {
        "application/json": { schema: titleInput },
        "multipart/form-data": { schema: titleInput },
      },
    });
  });

  it("documents raw bodies, per item for sequential media types", async () => {
    const item = { type: "object", properties: { line: { type: "string" } } };
    const endpoint = defineEndpoint({
      method: "POST",
      validate: { body: Title },
      raw: {
        body: { "application/octet-stream": true, "application/x-ndjson": item, "text/csv": item },
      },

      handler: () => null,
    });
    const { document } = await generate([{ route: "/import", handler: endpoint }]);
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

  it("documents raw JSON Schemas without the 2020-12 $schema, as converted ones", async () => {
    const item = { type: "object", properties: { line: { type: "string" } } };
    const dialect = { $schema: "https://json-schema.org/draft/2020-12/schema", ...item };
    const seen: Array<Record<string, unknown>> = [];
    const endpoint = defineEndpoint({
      method: "POST",
      raw: {
        body: { "application/x-ndjson": dialect, "text/csv": dialect },
        response: { 200: { "text/event-stream": dialect } },
      },

      handler: () => new ReadableStream(),
    });
    const { document } = await generate([{ route: "/import", handler: endpoint }], {
      hooks: { schema: (schema) => void seen.push(schema) },
    });
    const operation = document.paths!["/import"]!.post!;
    expect(operation.requestBody).toEqual({
      required: false,
      content: { "application/x-ndjson": { itemSchema: item }, "text/csv": { schema: item } },
    });
    expect(operation.responses!["200"]).toEqual({
      content: { "text/event-stream": { itemSchema: item } },
    });
    expect(seen).toEqual([item, item, item]);
  });
});

describe("request body required", () => {
  const valibot: OpenAPIGeneratorConfig["jsonSchema"] = {
    valibot: (schema) => toStandardJsonSchema(schema as v.GenericSchema),
  };

  async function requestBodyOf(
    validate: { body: StandardSchemaV1 | Record<`${string}/${string}`, StandardSchemaV1> },
    options: { openapi?: OpenAPIOperationOverride; stream?: object } = {},
  ) {
    const endpoint = defineEndpoint({
      method: "POST",
      validate,
      ...options,
      handler: () => null,
    } as never);
    const result = await generate([{ route: "/issues", handler: endpoint }], {
      jsonSchema: valibot,
    });
    return { body: result.document.paths!["/issues"]!.post!.requestBody, result };
  }

  async function bodyless(endpoint: AnyEndpoint): Promise<number> {
    return (await endpoint.fetch(new Request("http://localhost/", { method: "POST" }))).status;
  }

  it("is false for a schema accepting undefined, as the runtime accepts a body-less request", async () => {
    const schemas = [
      Title.optional(),
      v.optional(v.object({ title: v.string() })),
      type({ title: "string" }).or("undefined"),
    ];
    for (const schema of schemas) {
      const { body } = await requestBodyOf({ body: schema });
      expect(body).toMatchObject({ required: false });
      const endpoint = defineEndpoint({
        method: "POST",
        validate: { body: schema },

        handler: async (event) => (await event.req.json()) ?? null,
      });
      expect(await bodyless(endpoint)).toBe(200);
    }
  });

  it("is true for a schema refusing undefined, as the runtime refuses a body-less request", async () => {
    const { body } = await requestBodyOf({ body: Title });
    expect(body).toMatchObject({ required: true });
    const endpoint = defineEndpoint({
      method: "POST",
      validate: { body: Title },

      handler: async (event) => event.req.json(),
    });
    expect(await bodyless(endpoint)).toBe(400);
  });

  it("awaits async refinements", async () => {
    const optional = Title.optional().refine(async (value) => value?.title !== "");
    expect((await requestBodyOf({ body: optional })).body).toMatchObject({ required: false });
    const refusing = Title.optional().refine(async (value) => value !== undefined);
    expect((await requestBodyOf({ body: refusing })).body).toMatchObject({ required: true });
  });

  it("probes the schema a request without Content-Type is validated against", async () => {
    const jsonOptional = await requestBodyOf({
      body: { "multipart/form-data": Title, "application/json": Title.optional() },
    });
    expect(jsonOptional.body).toMatchObject({ required: false });
    const jsonRequired = await requestBodyOf({
      body: { "multipart/form-data": Title.optional(), "application/json": Title },
    });
    expect(jsonRequired.body).toMatchObject({ required: true });
    const firstOptional = await requestBodyOf({
      body: { "text/plain": z.string().optional(), "application/xml": z.string() },
    });
    expect(firstOptional.body).toMatchObject({ required: false });
  });

  it("is false for a raw body only, which the runtime never validates", async () => {
    const endpoint = defineEndpoint({
      method: "POST",
      raw: { body: { "application/octet-stream": true } },

      handler: () => null,
    });
    const { document } = await generate([{ route: "/upload", handler: endpoint }]);
    expect(document.paths!["/upload"]!.post!.requestBody).toEqual({
      required: false,
      content: { "application/octet-stream": {} },
    });
    expect(await bodyless(endpoint)).toBe(200);
  });

  it("is true with a warning when the schema throws", async () => {
    const throwing: StandardSchemaV1 = {
      "~standard": {
        ...Title["~standard"],
        validate: () => {
          throw new Error("boom");
        },
      },
    };
    const rejecting: StandardSchemaV1 = {
      "~standard": { ...Title["~standard"], validate: async () => Promise.reject(new Error("no")) },
    };
    for (const [schema, message] of [
      [throwing, "boom"],
      [rejecting, "no"],
    ] as const) {
      const { body, result } = await requestBodyOf({ body: schema });
      expect(body).toMatchObject({ required: true });
      expect(result.diagnostics.filter((d) => d.code === "body-probe-failed")).toEqual([
        {
          code: "body-probe-failed",
          severity: "warning",
          route: "/issues",
          method: "POST",
          pointer: "/paths/~1issues/post/requestBody/required",
          message: `the body schema of application/json (zod) threw on a body-less request: ${message}`,
        },
      ]);
    }
  });

  it("yields to the openapi field", async () => {
    const merged = await requestBodyOf(
      { body: Title.optional() },
      { openapi: { requestBody: { required: true } } },
    );
    expect(merged.body).toMatchObject({ required: true });
    const replaced = await requestBodyOf(
      { body: Title },
      { openapi: (op) => ({ ...op, requestBody: { ...op.requestBody!, required: false } }) },
    );
    expect(replaced.body).toMatchObject({ required: false });
    const throwing: StandardSchemaV1 = {
      "~standard": {
        ...Title["~standard"],
        validate: () => {
          throw new Error("boom");
        },
      },
    };
    const silenced = await requestBodyOf(
      { body: throwing },
      { openapi: { requestBody: { required: false } } },
    );
    expect(silenced.body).toMatchObject({ required: false });
    expect(codes(silenced.result)).not.toContain("body-probe-failed");
  });
});

describe("responses", () => {
  it("documents each status in the output direction", async () => {
    const endpoint = defineEndpoint({
      method: "GET",
      validate: { response: { 200: Issue, 202: z.string(), 404: type({ message: "string" }) } },

      handler: () => ({ id: 1, title: "a" }),
    });
    const { document } = await generate([{ route: "/issues/:id", handler: endpoint }]);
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

  it("documents raw responses, per item for every sequential media type", async () => {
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
      raw: {
        response: {
          200: {
            ...Object.fromEntries(sequential.map((media) => [media, item])),
            "application/octet-stream": true,
          },
        },
      },

      handler: () => new ReadableStream(),
    });
    const result = await generate([{ route: "/events", handler: endpoint }]);
    expect(result.document.paths!["/events"]!.get!.responses).toEqual({
      "200": {
        content: {
          ...Object.fromEntries(sequential.map((media) => [media, { itemSchema: item }])),
          "application/octet-stream": {},
        },
      },
      "500": internalError,
    });
    expect(codes(result)).toEqual([]);
  });

  it("merges the shared statuses of a multi-form endpoint with each method's own", async () => {
    const NotFound = z.object({ message: z.string() });
    const endpoint = defineEndpoint({
      validate: { response: { 404: NotFound } },

      get: { validate: { response: Issue }, handler: () => ({ id: 1, title: "a" }) },
      put: { validate: { response: { 404: Title } }, handler: () => ({ title: "a" }) },
    });
    const { document } = await generate([{ route: "/issues/:id", handler: endpoint }]);
    const notFound = {
      content: {
        "application/json": {
          schema: {
            type: "object",
            properties: { message: { type: "string" } },
            required: ["message"],
            additionalProperties: false,
          },
        },
      },
    };
    expect(document.paths!["/issues/{id}"]!.get!.responses).toEqual({
      "200": { content: { "application/json": { schema: issueOutput } } },
      "404": notFound,
      "500": internalError,
    });
    expect(document.paths!["/issues/{id}"]!.put!.responses).toEqual({
      "404": {
        content: {
          "application/json": {
            schema: { ...titleInput, additionalProperties: false },
          },
        },
      },
      "500": internalError,
    });
  });

  it("documents string-only schemas as text, and empty bodies without content", async () => {
    const endpoint = defineEndpoint({
      method: "GET",
      validate: {
        response: {
          200: z.enum(["a", "b"]),
          201: z.union([z.literal("x"), z.string().min(1)]),
          202: z.null(),
          204: Issue,
          304: z.string(),
        },
      },

      handler: () => "a" as const,
    });
    const { document } = await generate([{ route: "/r", handler: endpoint }]);
    const responses = document.paths!["/r"]!.get!.responses as Record<string, ResponseObject>;
    expect(Object.keys(responses["200"]!.content!)).toEqual(["text/plain"]);
    expect(Object.keys(responses["201"]!.content!)).toEqual(["text/plain"]);
    expect(responses["202"]).toEqual({});
    expect(responses["204"]).toEqual({});
    expect(responses["304"]).toEqual({});
  });

  it("documents a HEAD operation without response content", async () => {
    const endpoint = defineEndpoint({
      head: { validate: { response: Issue }, handler: () => ({ id: 1, title: "" }) },
    });
    const { document } = await generate([{ route: "/h", method: "HEAD", handler: endpoint }]);
    expect(document.paths!["/h"]!.head!.responses!["200"]).toEqual({});
  });

  it("documents a default response when none is declared", async () => {
    const result = await generate([{ route: "/issues", handler: listIssues }]);
    expect(result.document.paths!["/issues"]!.get!.responses).toEqual({
      "500": internalError,
      "default": {},
    });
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

  it("documents the 400, 415 and 500 h3 answers with, under shared components", async () => {
    const { document } = await generate([{ route: "/issues", handler: validated }]);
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
      required: ["status", "unhandled"],
    });
  });

  it("documents the 500 h3 answers for a thrown error on every operation", async () => {
    const declared = defineEndpoint({
      method: "GET",
      validate: { response: { 500: Issue } },

      handler: () => ({ id: 1, title: "a" }),
    });
    const { document } = await generate([
      { route: "/issues", handler: listIssues },
      { route: "/declared", handler: declared },
    ]);
    expect(document.paths!["/issues"]!.get!.responses).toEqual({
      "500": internalError,
      "default": {},
    });
    expect(document.paths!["/declared"]!.get!.responses!["500"]).toEqual({
      content: { "application/json": { schema: issueOutput } },
    });
  });

  it("documents a 400 per validated part only, onError set or not", async () => {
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
    const { document } = await generate([
      { route: "/a/:id", handler: onlyParams },
      { route: "/b", handler: custom },
    ]);
    expect(Object.keys(document.paths!["/a/{id}"]!.get!.responses!)).toEqual([
      "400",
      "500",
      "default",
    ]);
    expect(Object.keys(document.paths!["/b"]!.get!.responses!)).toEqual(["400", "500", "default"]);
  });

  it("are overridable, and emit only the components still referenced", async () => {
    const endpoint = defineEndpoint({
      method: "POST",
      openapi: {
        responses: {
          "400": {
            description: "Bad",
            content: { "application/json": { schema: { type: "object" } } },
          },
          "415": undefined,
        },
      },
      validate: { body: Title, response: Issue },

      handler: () => ({ id: 1, title: "a" }),
    });
    const { document } = await generate([{ route: "/issues", handler: endpoint }], {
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
  it("runs the schema hook on every converted schema, with its context", async () => {
    const seen: SchemaHookContext[] = [];
    const endpoint = defineEndpoint({
      method: "POST",
      validate: { params: z.object({ id: z.string() }), body: Title, response: { 201: Issue } },
      raw: { response: { 200: { "text/event-stream": { type: "object" } } } },

      handler: () => ({ id: 1, title: "a" }),
    });
    const { document } = await generate([{ route: "/issues/:id", handler: endpoint }], {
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

  it("applies the operation hook, then the endpoint layers outermost first", async () => {
    const endpoint = defineEndpoint({
      openapi: { summary: "top", tags: ["top"] },

      get: {
        openapi: (op) => ({
          ...op,
          summary: `${op.summary} > method`,
          tags: [...(op.tags ?? []), "method"],
        }),
        handler: () => [],
      },
      post: { openapi: { description: "post" }, handler: () => null },
    });
    const { document } = await generate([{ route: "/issues", handler: endpoint }], {
      hooks: {
        operation(op, context) {
          op.tags = ["hook", context.method];
          op.summary = `${context.path} hook`;
        },
      },
    });
    expect(document.paths!["/issues"]!.get).toMatchObject({
      summary: "top > method",
      tags: ["hook", "GET", "top", "method"],
    });
    expect(document.paths!["/issues"]!.post).toMatchObject({
      summary: "top",
      description: "post",
      tags: ["hook", "POST", "top"],
    });
  });

  it("lets a function layer and the operation hook replace the operation", async () => {
    const endpoint = defineEndpoint({
      method: "GET",
      openapi: (generated) => ({ operationId: "list", responses: generated.responses }),

      handler: () => [],
    });
    const { document } = await generate([{ route: "/issues", handler: endpoint }], {
      hooks: { operation: (op) => ({ ...op, summary: "replaced", deprecated: true }) },
    });
    expect(document.paths!["/issues"]!.get).toEqual({
      operationId: "list",
      responses: { "500": internalError, "default": {} },
    });
  });
});

describe("toOpenAPIPaths", () => {
  it("lists the templates the generator documents a route at", async () => {
    const result = await generate([{ route: "/two/:a?/:b?", handler: listIssues }]);
    expect(Object.keys(result.document.paths!).sort()).toEqual(
      toOpenAPIPaths("/two/:a?/:b?")
        .map(({ path }) => path)
        .sort(),
    );
  });
});

describe("operationId", () => {
  const named = (operationId: string) =>
    defineEndpoint({ method: "GET", openapi: { operationId }, handler: () => "" });

  it("keeps the first of two operations sharing an operationId, as OpenAPI requires it unique", async () => {
    const result = await generate([
      { route: "/a", handler: named("list") },
      { route: "/b", handler: named("list") },
      { route: "/c", handler: named("other") },
    ]);
    expect(result.document.paths!["/a"]!.get!.operationId).toBe("list");
    expect(result.document.paths!["/b"]!.get).not.toHaveProperty("operationId");
    expect(result.document.paths!["/c"]!.get!.operationId).toBe("other");
    expect(result.diagnostics.filter((d) => d.code === "operation-id-conflict")).toEqual([
      {
        code: "operation-id-conflict",
        severity: "error",
        route: "/b",
        method: "GET",
        pointer: "/paths/~1b/get",
        message:
          "GET /b is documented without its operationId 'list', which GET /a documents first",
      },
    ]);
  });

  it("reports an endpoint operationId shared by its methods", async () => {
    const endpoint = defineEndpoint({
      openapi: { operationId: "issue" },

      get: { handler: () => "" },
      post: { handler: () => "" },
    });
    const result = await generate([{ route: "/issues", handler: endpoint }]);
    expect(result.document.paths!["/issues"]!.get!.operationId).toBe("issue");
    expect(result.document.paths!["/issues"]!.post).not.toHaveProperty("operationId");
    expect(result.diagnostics.filter((d) => d.code === "operation-id-conflict")).toMatchObject([
      { route: "/issues", method: "POST", pointer: "/paths/~1issues/post" },
    ]);
  });

  it("reports a GET operation documented again as its HEAD", async () => {
    const getIssues = named("getIssues");
    const result = await generate([
      { route: "/issues", method: "GET", handler: getIssues },
      { route: "/issues", method: "HEAD", handler: getIssues },
    ]);
    expect(result.document.paths!["/issues"]!.get!.operationId).toBe("getIssues");
    expect(result.document.paths!["/issues"]!.head).not.toHaveProperty("operationId");
    expect(result.diagnostics.filter((d) => d.code === "operation-id-conflict")).toMatchObject([
      {
        method: "HEAD",
        message:
          "HEAD /issues is documented without its operationId 'getIssues', which GET /issues documents first",
      },
    ]);
  });

  it("reports an operationId on the expansions of an optional route, the fullest keeping it", async () => {
    const result = await generate([{ route: "/opt/:x?", handler: named("opt") }]);
    expect(result.document.paths!["/opt/{x}"]!.get!.operationId).toBe("opt");
    expect(result.document.paths!["/opt"]!.get).not.toHaveProperty("operationId");
    expect(result.diagnostics.filter((d) => d.code === "operation-id-conflict")).toMatchObject([
      { route: "/opt/:x?", method: "GET", pointer: "/paths/~1opt/get" },
    ]);
  });

  it("keeps the operationIds of the base document's operations, reporting a generated one repeating them", async () => {
    const health = { operationId: "health", responses: { "200": { description: "Up" } } };
    const result = await generate(
      [
        { route: "/a", handler: named("health") },
        {
          route: "/b",
          method: "PURGE",
          handler: defineEndpoint({ openapi: { operationId: "purge" }, handler: () => "" }),
        },
        { route: "/c", handler: named("kept") },
      ],
      {
        document: {
          info,
          paths: {
            "/health": { get: health },
            "/cache": {
              additionalOperations: {
                PURGE: { operationId: "purge", responses: { "204": { description: "Purged" } } },
              },
            },
          },
        },
      },
    );
    expect(result.document.paths!["/health"]!.get!.operationId).toBe("health");
    expect(result.document.paths!["/cache"]!.additionalOperations!.PURGE!.operationId).toBe(
      "purge",
    );
    expect(result.document.paths!["/a"]!.get).not.toHaveProperty("operationId");
    expect(result.document.paths!["/b"]!.additionalOperations!.PURGE).not.toHaveProperty(
      "operationId",
    );
    expect(result.document.paths!["/c"]!.get!.operationId).toBe("kept");
    expect(result.diagnostics.filter((d) => d.code === "operation-id-conflict")).toEqual([
      {
        code: "operation-id-conflict",
        severity: "error",
        route: "/a",
        method: "GET",
        pointer: "/paths/~1a/get",
        message:
          "GET /a is documented without its operationId 'health', which GET /health of the base document documents",
      },
      {
        code: "operation-id-conflict",
        severity: "error",
        route: "/b",
        method: "PURGE",
        pointer: "/paths/~1b/additionalOperations/PURGE",
        message:
          "PURGE /b is documented without its operationId 'purge', which PURGE /cache of the base document documents",
      },
    ]);
  });

  it("takes the operationId of a base document's operation over the generated one it merges into", async () => {
    const result = await generate(
      [
        { route: "/a", handler: named("generated") },
        { route: "/b", handler: named("generated") },
        { route: "/c", handler: named("manual") },
      ],
      {
        document: {
          info,
          paths: { "/a": { get: { operationId: "manual", responses: {} } } },
        },
      },
    );
    expect(result.document.paths!["/a"]!.get!.operationId).toBe("manual");
    expect(result.document.paths!["/b"]!.get!.operationId).toBe("generated");
    expect(result.document.paths!["/c"]!.get).not.toHaveProperty("operationId");
    expect(result.diagnostics.filter((d) => d.code === "operation-id-conflict")).toMatchObject([
      {
        route: "/c",
        message:
          "GET /c is documented without its operationId 'manual', which GET /a of the base document documents",
      },
    ]);
  });

  it("checks the operationIds a hook or a function layer sets", async () => {
    const replaced = defineEndpoint({
      method: "GET",
      openapi: (generated) => ({ ...generated, operationId: "hooked" }),

      handler: () => "",
    });
    const result = await generate(
      [
        { route: "/a", handler: listIssues },
        { route: "/b", handler: replaced },
      ],
      { hooks: { operation: (op) => ({ ...op, operationId: "hooked" }) } },
    );
    expect(result.document.paths!["/a"]!.get!.operationId).toBe("hooked");
    expect(result.document.paths!["/b"]!.get).not.toHaveProperty("operationId");
    expect(codes(result)).toContain("operation-id-conflict");
  });
});

describe("diagnostics", () => {
  it("emits a placeholder when a converter throws", async () => {
    const endpoint = defineEndpoint({
      method: "POST",
      validate: { body: z.object({ at: z.date() }) },

      handler: () => null,
    });
    const result = await generate([{ route: "/events", handler: endpoint }]);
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

  it("emits a placeholder when a jsonSchema converter throws", async () => {
    const endpoint = defineEndpoint({
      method: "POST",
      validate: { body: v.object({ title: v.string() }) },

      handler: () => null,
    });
    const result = await generate([{ route: "/issues", handler: endpoint }], {
      jsonSchema: {
        valibot: () => {
          throw new Error("no converter yet");
        },
      },
    });
    expect(result.document.paths!["/issues"]!.post!.requestBody).toMatchObject({
      content: { "application/json": { schema: {} } },
    });
    expect(result.diagnostics.find((d) => d.code === "schema-conversion-failed")).toMatchObject({
      severity: "error",
      pointer: "/paths/~1issues/post/requestBody/content/application~1json/schema",
      message: "the body schema of application/json (valibot) failed to convert: no converter yet",
    });
  });

  it("passes the library options of the schema vendor", async () => {
    const endpoint = defineEndpoint({
      method: "POST",
      validate: { body: z.object({ at: z.date() }) },

      handler: () => null,
    });
    const result = await generate([{ route: "/events", handler: endpoint }], {
      libraryOptions: { zod: { unrepresentable: "any" } },
    });
    expect(result.document.paths!["/events"]!.post!.requestBody).toMatchObject({
      content: { "application/json": { schema: { properties: { at: {} } } } },
    });
    expect(codes(result)).not.toContain("schema-conversion-failed");
  });

  it("emits a placeholder for a schema without JSON Schema, unless a converter is given", async () => {
    const endpoint = defineEndpoint({
      method: "POST",
      validate: { body: v.object({ title: v.string() }) },

      handler: () => null,
    });
    const unsupported = await generate([{ route: "/issues", handler: endpoint }]);
    expect(unsupported.document.paths!["/issues"]!.post!.requestBody).toMatchObject({
      content: { "application/json": { schema: {} } },
    });
    expect(unsupported.diagnostics.find((d) => d.code === "schema-unsupported")).toMatchObject({
      severity: "warning",
      pointer: "/paths/~1issues/post/requestBody/content/application~1json/schema",
    });

    const converted = await generate([{ route: "/issues", handler: endpoint }], {
      jsonSchema: { valibot: (schema) => toStandardJsonSchema(schema as v.GenericSchema) },
    });
    expect(converted.document.paths!["/issues"]!.post!.requestBody).toEqual({
      required: true,
      content: { "application/json": { schema: titleInput } },
    });
    expect(codes(converted)).not.toContain("schema-unsupported");
  });

  it("is silenced by manual input at the reported location", async () => {
    const endpoint = defineEndpoint({
      method: "POST",
      openapi: {
        requestBody: { content: { "application/json": { schema: { type: "object" } } } },
        responses: { "204": { description: "Stored" } },
      },
      validate: { body: z.object({ at: z.date() }) },

      handler: () => null,
    });
    expect(codes(await generate([{ route: "/events", handler: endpoint }]))).toEqual([]);

    const hooked = await generate([{ route: "/issues", handler: listIssues }], {
      hooks: { operation: (op) => ({ ...op, responses: { "200": { description: "OK" } } }) },
    });
    expect(codes(hooked)).toEqual([]);

    const summarized = defineEndpoint({
      method: "GET",
      openapi: { summary: "List" },

      handler: () => [],
    });
    const unrelated = await generate([{ route: "/issues", handler: summarized }]);
    expect(codes(unrelated)).toEqual(["missing-response"]);
  });

  it("takes severities from the config", async () => {
    const result = await generate(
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
      "operation-id-conflict": "error",
      "parameters-unsupported": "warning",
      "header-parameter-ignored": "info",
      "response-headers-unsupported": "warning",
      "response-header-ignored": "info",
      "body-probe-failed": "warning",
      "record-shadowed": "warning",
    });
  });
});

describe("schema vendors", () => {
  it("documents arktype and valibot schemas like zod ones", async () => {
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
    const { document, diagnostics } = await generate(
      [
        { route: "/ark", handler: ark },
        { route: "/val", handler: val },
      ],
      { jsonSchema: { valibot: (schema) => toStandardJsonSchema(schema as v.GenericSchema) } },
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

  it("lets the converter of a vendor take over its schemas, native ones included", async () => {
    const Draft = type({ title: "string", done: "boolean = false" });
    const endpoint = defineEndpoint({
      method: "POST",
      validate: { body: Draft, response: Draft },

      handler: () => ({ title: "", done: false }),
    });
    const arktype: JSONSchemaConverter = (schema) => {
      const ark = schema as typeof Draft;
      const standard = ark["~standard"];
      return {
        "~standard": {
          ...standard,
          jsonSchema: { ...standard.jsonSchema, input: () => ({ ...ark.toJsonSchema() }) },
        },
      };
    };
    const { document, diagnostics } = await generate([{ route: "/drafts", handler: endpoint }], {
      jsonSchema: { arktype },
    });
    const post = document.paths!["/drafts"]!.post!;
    expect(post.requestBody).toMatchObject({
      content: {
        "application/json": {
          schema: {
            properties: { done: { type: "boolean", default: false } },
            required: ["title"],
          },
        },
      },
    });
    expect(post.responses!["200"]).toMatchObject({
      content: { "application/json": { schema: { required: ["done", "title"] } } },
    });
    expect(diagnostics).toEqual([]);
  });

  it("converts natively when the converter of a vendor returns undefined", async () => {
    const endpoint = defineEndpoint({
      method: "POST",
      validate: { body: Title, response: Issue },

      handler: () => ({ id: 1, title: "" }),
    });
    const seen: string[] = [];
    const { document, diagnostics } = await generate([{ route: "/issues", handler: endpoint }], {
      jsonSchema: {
        zod: (schema) => {
          seen.push(schema["~standard"].vendor);
          return undefined;
        },
      },
    });
    expect(seen).toEqual(["zod", "zod"]);
    expect(document.paths!["/issues"]!.post!.requestBody).toEqual({
      required: true,
      content: { "application/json": { schema: titleInput } },
    });
    expect(diagnostics).toEqual([]);
  });
});

describe("local references", () => {
  it("rebase onto the location of the schema in the document", async () => {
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
    const { document } = await generate([{ route: "/tree", handler: endpoint }]);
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

  it("report a parameter whose references cannot be inlined", async () => {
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
    const result = await generate([{ route: "/issues", handler: endpoint }]);
    expect(result.diagnostics.find((d) => d.code === "schema-ref-unresolved")).toMatchObject({
      severity: "warning",
      pointer: "/paths/~1issues/get/parameters",
    });
  });

  describe("to an anchor", () => {
    const tagged = { type: "string" };
    const tag = { $anchor: "tag", ...tagged };
    const bodyAt = "/paths/~1tags/post/requestBody/content/application~1json/schema";

    it("resolve at a site to the anchored subschema", async () => {
      const schema = { type: "object", properties: { a: { $ref: "#tag" }, default: tag } };

      const { document, diagnostics } = await generateRaw([["/tags", schema]]);

      const ref = bodySchemaOf(document, "/tags").properties.a.$ref;
      expect(ref).toBe(`#${bodyAt}/properties/default`);
      expect(referenced(document, ref)).toEqual(tagged);
      expect(diagnostics).toEqual([]);
    });

    it("carry the root definition declaring the anchor", async () => {
      const schema = { type: "object", properties: { a: { $ref: "#tag" } }, $defs: { Tag: tag } };

      const { document, diagnostics } = await generateRaw([["/tags", schema]]);

      const body = bodySchemaOf(document, "/tags");
      expect(body.$defs).toEqual({ Tag: tagged });
      expect(body.properties.a.$ref).toBe(`#${bodyAt}/$defs/Tag`);
      expect(referenced(document, body.properties.a.$ref)).toEqual(tagged);
      expect(diagnostics).toEqual([]);
    });

    it("resolve each schema's anchor to its own", async () => {
      const anchored = (type: string) => ({
        type: "object",
        properties: { a: { $ref: "#tag" } },
        $defs: { Tag: { $anchor: "tag", type } },
      });

      const { document } = await generateRaw([
        ["/a", anchored("string")],
        ["/b", anchored("number")],
      ]);

      const a = bodySchemaOf(document, "/a").properties.a.$ref;
      const b = bodySchemaOf(document, "/b").properties.a.$ref;
      expect(referenced(document, a)).toEqual({ type: "string" });
      expect(referenced(document, b)).toEqual({ type: "number" });
    });

    it("inline the anchored subschema in a parameter", async () => {
      const query = { type: "object", properties: { a: { $ref: "#tag" } }, $defs: { Tag: tag } };
      const endpoint = defineEndpoint({
        method: "GET",
        validate: { query: z.object({ a: z.string() }) },

        handler: () => [],
      });

      const { document, diagnostics } = await generate([{ route: "/tags", handler: endpoint }], {
        hooks: { schema: (_, { part }) => (part === "query" ? query : undefined) },
        diagnostics: { "missing-response": "off" },
      });

      expect(document.paths!["/tags"]!.get!.parameters).toEqual([
        { name: "a", in: "query", schema: tagged },
      ]);
      expect(diagnostics).toEqual([]);
    });

    it("leave out the anchors of a nested resource, which keeps them", async () => {
      const inner = { $id: "https://example.com/inner", $defs: { Tag: tag } };
      const schema = { type: "object", properties: { a: { $ref: "#tag" }, inner } };

      const { document, diagnostics } = await generateRaw([["/tags", schema]]);

      expect(bodySchemaOf(document, "/tags").properties).toEqual({ a: {}, inner });
      expect(diagnostics).toEqual([unresolvedRef("#tag", { route: "/tags", pointer: bodyAt })]);
    });

    it("leave out a reference to a missing or repeated anchor, reporting it", async () => {
      const missing = { type: "object", properties: { a: { $ref: "#tag" } }, default: { ...tag } };
      const repeated = { ...missing, $defs: { One: tag, Two: tag } };

      const { document, diagnostics } = await generateRaw([
        ["/missing", missing],
        ["/repeated", repeated],
      ]);

      const documented = { type: "object", properties: { a: {} }, default: tag };
      expect(bodySchemaOf(document, "/missing")).toEqual(documented);
      expect(bodySchemaOf(document, "/repeated")).toEqual(documented);
      expect(diagnostics).toEqual([
        unresolvedRef("#tag", {
          route: "/missing",
          pointer: "/paths/~1missing/post/requestBody/content/application~1json/schema",
        }),
        unresolvedRef("#tag", {
          route: "/repeated",
          pointer: "/paths/~1repeated/post/requestBody/content/application~1json/schema",
        }),
      ]);
    });

    it("resolve to a $dynamicAnchor as to an $anchor", async () => {
      const schema = {
        type: "object",
        properties: { a: { $ref: "#node" } },
        $defs: { Node: { $dynamicAnchor: "node", ...tagged } },
      };

      const { document, diagnostics } = await generateRaw([["/tags", schema]]);

      const body = bodySchemaOf(document, "/tags");
      expect(body.properties.a.$ref).toBe(`#${bodyAt}/$defs/Node`);
      expect(referenced(document, body.properties.a.$ref)).toEqual(tagged);
      expect(diagnostics).toEqual([]);
    });
  });

  describe("dynamic", () => {
    const dynamic = {
      type: "object",
      properties: { a: { $dynamicRef: "#node", type: "string" } },
      $defs: { Node: { $dynamicAnchor: "node", type: "string" } },
    };
    const documented = { type: "object", properties: { a: { type: "string" } } };

    it("are left out at a site, in a component and inline, keeping their siblings", async () => {
      const endpoint = defineEndpoint({
        method: "POST",
        validate: { query: z.object({ a: z.string() }) },
        raw: {
          body: { "application/json": dynamic },
          response: { 200: { "application/json": { ...dynamic, openapiRef: "Dynamic" } } },
        },

        handler: () => ({}),
      });

      const { document, diagnostics } = await generate([{ route: "/d", handler: endpoint }], {
        hooks: { schema: (_, { part }) => (part === "query" ? dynamic : undefined) },
      });

      const operation = document.paths!["/d"]!.post!;
      expect(operation.parameters).toEqual([
        { name: "a", in: "query", schema: { type: "string" } },
      ]);
      expect(bodySchemaOf(document, "/d")).toEqual(documented);
      expect(document.components!.schemas!.Dynamic).toEqual(documented);
      expect(diagnostics).toEqual([
        dynamicRef({
          pointer: "/paths/~1d/post/parameters",
          subject: "the schema of parameter 'a'",
        }),
        dynamicRef({ pointer: "/paths/~1d/post/requestBody/content/application~1json/schema" }),
        dynamicRef({ pointer: "/paths/~1d/post/responses/200/content/application~1json/schema" }),
      ]);
    });
  });

  describe("resolving to nothing", () => {
    const dangling = {
      type: "object",
      properties: { a: { $ref: "#/$defs/nope", type: "string" } },
    };
    const documented = { type: "object", properties: { a: { type: "string" } } };

    it("are left out of a body and a response, keeping their siblings", async () => {
      const endpoint = defineEndpoint({
        method: "POST",
        raw: {
          body: { "application/json": dangling },
          response: { 200: { "application/json": dangling } },
        },

        handler: () => ({}),
      });

      const { document, diagnostics } = await generate([{ route: "/d", handler: endpoint }]);

      const response = document.paths!["/d"]!.post!.responses!["200"] as ResponseObject;
      expect(bodySchemaOf(document, "/d")).toEqual(documented);
      const content = response.content!["application/json"] as MediaTypeObject;
      expect(content.schema).toEqual(documented);
      expect(diagnostics).toEqual([
        unresolvedRef("#/$defs/nope", {
          route: "/d",
          pointer: "/paths/~1d/post/requestBody/content/application~1json/schema",
        }),
        unresolvedRef("#/$defs/nope", {
          route: "/d",
          pointer: "/paths/~1d/post/responses/200/content/application~1json/schema",
        }),
      ]);
    });

    it("are reported per parameter as resolving to nothing, not as recursive", async () => {
      const query = {
        type: "object",
        properties: { a: dangling.properties.a, b: dangling.properties.a },
      };
      const endpoint = defineEndpoint({
        method: "GET",
        validate: { query: z.object({ a: z.string(), b: z.string() }) },

        handler: () => [],
      });

      const { document, diagnostics } = await generate([{ route: "/d", handler: endpoint }], {
        hooks: { schema: (_, { part }) => (part === "query" ? query : undefined) },
        diagnostics: { "missing-response": "off" },
      });

      expect(document.paths!["/d"]!.get!.parameters).toEqual([
        { name: "a", in: "query", schema: { type: "string" } },
        { name: "b", in: "query", schema: { type: "string" } },
      ]);
      expect(diagnostics).toEqual(
        ["a", "b"].map((name) =>
          unresolvedRef("#/$defs/nope", {
            route: "/d",
            method: "GET",
            pointer: "/paths/~1d/get/parameters",
            subject: `the schema of parameter '${name}'`,
          }),
        ),
      );
    });

    it("are reported per response header, naming it", async () => {
      const endpoint = defineEndpoint({
        method: "GET",
        validate: {
          response: { 200: { headers: z.object({ etag: z.string() }), body: z.null() } },
        },

        handler: () => null,
      });

      const { document, diagnostics } = await generate([{ route: "/d", handler: endpoint }], {
        hooks: { schema: (_, { part }) => (part === "headers" ? dangling : undefined) },
      });

      const response = document.paths!["/d"]!.get!.responses!["200"] as ResponseObject;
      expect(response.headers).toEqual({ a: { schema: { type: "string" } } });
      expect(diagnostics).toEqual([
        unresolvedRef("#/$defs/nope", {
          route: "/d",
          method: "GET",
          pointer: "/paths/~1d/get/responses/200/headers",
          subject: "the schema of response header 'a' for 200",
        }),
      ]);
    });
  });

  describe("recursive in a parameter or a header", () => {
    const filter = {
      type: "object",
      properties: { f: { $ref: "#/$defs/Filter" } },
      $defs: {
        Filter: {
          type: "object",
          properties: { or: { $ref: "#/$defs/Filter", description: "Another filter" } },
        },
      },
    };
    const inlined = { type: "object", properties: { or: { description: "Another filter" } } };

    it("are left out, keeping their siblings", async () => {
      const endpoint = defineEndpoint({
        method: "GET",
        validate: {
          query: z.object({ f: z.string() }),
          response: { 200: { headers: z.object({ f: z.string() }), body: z.null() } },
        },

        handler: () => null,
      });

      const { document, diagnostics } = await generate([{ route: "/r", handler: endpoint }], {
        hooks: {
          schema: (_, { part }) => (part === "query" || part === "headers" ? filter : undefined),
        },
      });

      const operation = document.paths!["/r"]!.get!;
      const response = operation.responses!["200"] as ResponseObject;
      expect(operation.parameters).toEqual([{ name: "f", in: "query", schema: inlined }]);
      expect(response.headers).toEqual({ f: { schema: inlined } });
      expect(diagnostics.map(({ message }) => message)).toEqual([
        "the schema of parameter 'f' is recursive, which a parameter cannot reference: the reference is left out",
        "the schema of response header 'f' for 200 is recursive, which a header cannot reference: the reference is left out",
      ]);
    });
  });
});

describe("response headers", () => {
  it("documents each header of a status, required as its schema requires it", async () => {
    const endpoint = defineEndpoint({
      method: "GET",
      openapi: { responses: { 302: { description: "To the target" } } },
      validate: {
        response: {
          200: {
            headers: z.object({
              "etag": z.string().meta({ description: "The version" }),
              "retry-after": z.string().optional(),
            }),
            body: z.object({ id: z.number() }),
          },
          302: { headers: z.object({ location: z.string().min(1) }), body: z.null() },
        },
      },

      handler: () => ({ id: 1 }),
    });
    const { document } = await generate([{ route: "/item", handler: endpoint }]);
    const responses = document.paths!["/item"]!.get!.responses as Record<string, ResponseObject>;
    expect(responses["200"]!.headers).toEqual({
      "etag": { description: "The version", required: true, schema: { type: "string" } },
      "retry-after": { schema: { type: "string" } },
    });
    expect(responses["302"]).toMatchObject({
      description: "To the target",
      headers: { location: { required: true, schema: { type: "string", minLength: 1 } } },
    });
  });

  it("leaves out a content-type header and reports a schema without properties", async () => {
    const endpoint = defineEndpoint({
      method: "GET",
      validate: {
        response: {
          200: {
            headers: z.object({ "content-type": z.string(), "etag": z.string() }) as never,
            body: z.object({ id: z.number() }),
          },
          202: { headers: z.record(z.string(), z.string()) },
        },
      },

      handler: () => ({ id: 1 }),
    });
    const result = await generate([{ route: "/item", handler: endpoint }]);
    const responses = result.document.paths!["/item"]!.get!.responses as Record<
      string,
      ResponseObject
    >;
    expect(Object.keys(responses["200"]!.headers!)).toEqual(["etag"]);
    expect(responses["202"]!.headers).toBeUndefined();
    expect(result.diagnostics.map(({ code, severity }) => `${severity} ${code}`)).toEqual(
      expect.arrayContaining([
        "info response-header-ignored",
        "warning response-headers-unsupported",
      ]),
    );
  });
});

function generateRaw(
  bodies: [route: string, schema: Record<string, unknown>][],
): Promise<GeneratedOpenAPIDocument> {
  const entries = bodies.map(([route, schema]) => ({
    route,
    handler: defineEndpoint({
      method: "POST",
      raw: { body: { "application/json": schema } },

      handler: () => null,
    }),
  }));

  return generate(entries, { diagnostics: { "missing-response": "off" } });
}

function bodySchemaOf(document: OpenAPIObject, route: string): Record<string, any> {
  const body = document.paths![route]!.post!.requestBody as RequestBodyObject;

  const content = body.content["application/json"] as MediaTypeObject;

  return content.schema as Record<string, any>;
}

function referenced(document: OpenAPIObject, ref: string): unknown {
  return resolvePointer(document, { pointer: decodeURI(ref.slice(1)) });
}

function dynamicRef({
  pointer,
  subject = "the schema",
}: {
  pointer: string;
  subject?: string;
}): Diagnostic {
  return {
    code: "schema-ref-unresolved",
    severity: "warning",
    route: "/d",
    method: "POST",
    pointer,
    message: `${subject} references '#node' dynamically, which this document cannot resolve: the reference is left out`,
  };
}

function unresolvedRef(
  ref: string,
  {
    route,
    method = "POST",
    pointer,
    subject = "the schema",
  }: { route: string; method?: string; pointer: string; subject?: string },
): Diagnostic {
  return {
    code: "schema-ref-unresolved",
    severity: "warning",
    route,
    method,
    pointer,
    message: `${subject} references '${ref}', which resolves to nothing: the reference is left out`,
  };
}
