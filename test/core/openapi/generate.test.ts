import type { StandardSchemaV1 } from "@standard-schema/spec";
import { scope, type } from "arktype";
import { H3, defineHandler } from "h3";
import * as v from "valibot";
import { describe, expect, expectTypeOf, it } from "vitest";
import { z } from "zod";

import { defineEndpoint, getEndpointInput } from "../../../src/core/index.ts";
import type { AnyEndpoint, MediaType, OpenAPIOperationOverride } from "../../../src/core/index.ts";
import { OPENAPI_REF_KEY } from "../../../src/core/openapi/components.ts";
import type { Diagnostic } from "../../../src/core/openapi/diagnostics.ts";
import { ERROR_SCHEMAS } from "../../../src/core/openapi/error-schemas.ts";
import { generateOpenAPIDocument } from "../../../src/core/openapi/generate.ts";
import type {
  GeneratedOpenAPIDocument,
  SchemaHookContext,
} from "../../../src/core/openapi/generate.ts";
import type {
  MediaTypeObject,
  OperationObject,
  RequestBodyObject,
  ResponseObject,
} from "../../../src/core/openapi/types.ts";
import { createGenerator, info } from "./generator.ts";
import { isValidAt } from "./oas-validator.ts";
import { toValibotJSONSchema } from "./valibot.ts";

declare global {
  interface ArkEnv {
    meta(): { openapiRef?: string };
  }
}

const generate = createGenerator();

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

const internalErrorResponse: ResponseObject = {
  content: {
    "application/json": { schema: { $ref: "#/components/schemas/InternalServerError" } },
  },
};

const ping = defineEndpoint({ handler: () => "pong" });
const listIssues = defineEndpoint({ method: "GET", handler: () => [] });

describe("generateOpenAPIDocument", () => {
  describe("document", () => {
    it("resolves to the document asynchronously", async () => {
      const pending = generateOpenAPIDocument([], { document: { info } });

      expectTypeOf(pending).toEqualTypeOf<Promise<GeneratedOpenAPIDocument>>();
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
          get: {
            summary: "List issues",
            responses: { "500": internalErrorResponse, "default": {} },
          },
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

      expect(Object.keys(first.document.paths)).toEqual(["/a", "/z"]);
      expect(Object.keys(first.document.paths["/a"]!)).toEqual(["get", "post"]);
      expect(Object.keys(first.document.paths["/a"]!.post!.responses!)).toEqual([
        "200",
        "201",
        "500",
      ]);
      expect(JSON.stringify((await generate(entries)).document)).toBe(
        JSON.stringify(first.document),
      );
    });

    it("sorts status ranges and default after the statuses, and additional operations by method", async () => {
      const endpoint = defineEndpoint({
        method: "GET",
        openapi: {
          responses: { "default": { description: "Other" }, "4XX": { description: "Bad" } },
        },
        validate: { response: z.string() },

        handler: () => "",
      });

      const { document } = await generate([
        { route: "/s", handler: endpoint },
        { route: "/c", method: "PURGE", handler: ping },
        { route: "/c", method: "CONNECT", handler: ping },
      ]);

      expect(Object.keys(document.paths["/s"]!.get!.responses!)).toEqual([
        "200",
        "500",
        "4XX",
        "default",
      ]);
      expect(Object.keys(document.paths["/c"]!.additionalOperations!)).toEqual([
        "CONNECT",
        "PURGE",
      ]);
    });

    it("keeps the fields of a base path item before its operations", async () => {
      const { document } = await generate([{ route: "/issues", handler: listIssues }], {
        document: {
          info,
          paths: {
            "/issues": { summary: "Issues", parameters: [{ name: "q", in: "query", schema: {} }] },
          },
        },
      });

      expect(document.paths["/issues"]).toEqual({
        summary: "Issues",
        parameters: [{ name: "q", in: "query", schema: {} }],
        get: { responses: { "500": internalErrorResponse, "default": {} } },
      });
      expect(Object.keys(document.paths["/issues"]!)).toEqual(["summary", "parameters", "get"]);
    });
  });

  describe("method resolution", () => {
    it("documents the registration method first", async () => {
      const { document, diagnostics } = await generate([
        { route: "/ping", method: "get", handler: ping },
        { route: "/search", method: "QUERY", handler: ping },
      ]);

      expect(document.paths).toEqual({
        "/ping": { get: { responses: { "500": internalErrorResponse, "default": {} } } },
        "/search": { query: { responses: { "500": internalErrorResponse, "default": {} } } },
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

      expect(Object.keys(document.paths["/multi"]!)).toEqual(["get", "delete"]);
      expect(Object.keys(document.paths["/listed"]!)).toEqual(["get", "query"]);
    });

    it("excludes an all-method registration of an endpoint answering every method", async () => {
      const { document, diagnostics } = await generate([{ route: "/ping", handler: ping }]);

      expect(document.paths).toEqual({});
      expect(diagnostics).toEqual([
        {
          code: "method-unresolved",
          severity: "warning",
          route: "/ping",
          message: expect.stringContaining("method"),
        },
      ]);
    });

    it("excludes a method the endpoint does not answer", async () => {
      const { document, diagnostics } = await generate([
        { route: "/issues", method: "POST", handler: listIssues },
      ]);

      expect(document.paths).toEqual({});
      expect(diagnostics).toMatchObject([
        {
          code: "method-not-answered",
          severity: "warning",
          route: "/issues",
          method: "POST",
          message: "/issues is registered for POST, which its endpoint does not answer",
        },
      ]);
    });

    it("documents a HEAD registration of an endpoint answering GET by its GET operation", async () => {
      const getIssue = defineEndpoint({
        method: "GET",
        validate: { response: Issue },

        handler: () => ({ id: 1, title: "" }),
      });

      const { document, diagnostics } = await generate([
        { route: "/issues", method: "HEAD", handler: getIssue },
      ]);

      expect(Object.keys(document.paths["/issues"]!)).toEqual(["head"]);
      expect(document.paths["/issues"]!.head!.responses!["200"]).toEqual({});
      expect(getCodes(diagnostics)).toEqual([]);
    });

    it("never documents the HEAD that GET answers, only a registered one", async () => {
      const { document } = await generate([
        { route: "/issues", handler: listIssues },
        { route: "/issues", method: "HEAD", handler: ping },
      ]);

      expect(Object.keys(document.paths["/issues"]!)).toEqual(["get", "head"]);
    });

    it("documents methods without a fixed field under additionalOperations", async () => {
      const { document } = await generate([
        { route: "/tunnel", method: "CONNECT", handler: ping },
        { route: "/cache", method: "purge", handler: ping },
      ]);

      expect(document.paths).toEqual({
        "/cache": {
          additionalOperations: {
            PURGE: { responses: { "500": internalErrorResponse, "default": {} } },
          },
        },
        "/tunnel": {
          additionalOperations: {
            CONNECT: { responses: { "500": internalErrorResponse, "default": {} } },
          },
        },
      });
    });

    it("skips plain handlers, reporting them only when asked", async () => {
      const entries = [{ route: "/raw", method: "GET", handler: defineHandler(() => "raw") }];

      expect(await generate(entries)).toEqual({ document: expect.anything(), diagnostics: [] });
      expect(
        (await generate(entries, { diagnostics: { "undocumented-route": "info" } })).diagnostics,
      ).toMatchObject([
        {
          code: "undocumented-route",
          severity: "info",
          route: "/raw",
          method: "GET",
          message: "/raw is not an endpoint",
        },
      ]);
    });

    it("skips endpoints of an incompatible version", async () => {
      const foreign = Object.assign(() => "x", { "~endpoint": { version: 2 } });

      const { document, diagnostics } = await generate([
        { route: "/old", method: "GET", handler: foreign },
      ]);

      expect(document.paths).toEqual({});
      expect(diagnostics).toMatchObject([
        {
          code: "definition-version",
          severity: "warning",
          route: "/old",
          message: "/old is an endpoint of an incompatible h3-route-tools version",
        },
      ]);
    });

    it.each([
      ["/users/:id", "/users/:uid", "/users/7", "/users/{id}"],
      ["/a/", "/a", "/a", "/a"],
    ])(
      "keeps the first of two registrations rou3 reads as one route, as h3 matches it: %s then %s",
      async (firstRoute, secondRoute, requested, path) => {
        const first = defineEndpoint({ openapi: { summary: "first" }, handler: () => 1 });
        const second = defineEndpoint({ openapi: { summary: "second" }, handler: () => 2 });
        const app = new H3().get(firstRoute, first).get(secondRoute, second);

        const bodies = await readBodies(app, [requested]);
        const { document, diagnostics } = await generate([
          { route: firstRoute, method: "GET", handler: first },
          { route: secondRoute, method: "GET", handler: second },
        ]);

        expect(bodies).toEqual(["1"]);
        expect(Object.keys(document.paths)).toEqual([path]);
        expect(document.paths[path]!.get!.summary).toBe("first");
        expect(diagnostics.filter((d) => d.code === "duplicate-operation")).toEqual([
          {
            code: "duplicate-operation",
            severity: "warning",
            route: secondRoute,
            method: "GET",
            message: `GET ${secondRoute} is never reached: h3 matches an earlier registration`,
          },
        ]);
      },
    );

    describe("a method registration beats an all-method one, in any order", () => {
      const multi = defineEndpoint({
        openapi: { summary: "multi" },

        get: { handler: () => [] },
        delete: { handler: () => null },
      });
      const other = defineEndpoint({ openapi: { summary: "other" }, handler: () => 1 });
      const allEntry = { route: "/x", handler: multi };
      const getEntry = { route: "/x", method: "GET", handler: other };

      it.each([
        ["all first", [allEntry, getEntry]],
        ["method first", [getEntry, allEntry]],
      ])("%s", async (_order, entries) => {
        const { document, diagnostics } = await generate(entries);

        expect(document.paths["/x"]!.get!.summary).toBe("other");
        expect(document.paths["/x"]!.delete!.summary).toBe("multi");
        expect(
          diagnostics
            .filter((d) => d.code !== "missing-response")
            .map(({ code, route, method }) => ({ code, route, method })),
        ).toEqual([{ code: "duplicate-operation", route: "/x", method: "GET" }]);
        expect(diagnostics.find((d) => d.code === "duplicate-operation")?.message).toBe(
          "GET /x is never reached: h3 matches the GET registration first",
        );
      });

      it("even when the method registration answers nothing", async () => {
        const postOnly = defineEndpoint({ method: "POST", handler: () => 1 });

        const { document, diagnostics } = await generate([
          allEntry,
          { route: "/x", method: "GET", handler: postOnly },
        ]);

        expect(Object.keys(document.paths["/x"]!)).toEqual(["delete"]);
        expect(getCodes(diagnostics).filter((code) => code !== "missing-response")).toEqual([
          "method-not-answered",
          "duplicate-operation",
        ]);
      });

      it("and the first of two all-method registrations wins", async () => {
        const again = defineEndpoint({ openapi: { summary: "again" }, get: { handler: () => [] } });

        const { document, diagnostics } = await generate([
          allEntry,
          { route: "/x", handler: again },
        ]);

        expect(document.paths["/x"]!.get!.summary).toBe("multi");
        expect(diagnostics.find((d) => d.code === "duplicate-operation")).toMatchObject({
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

      expect(document.paths["/projects/{project}/issues/{id}"]!.get!.parameters).toEqual([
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

      const { document, diagnostics } = await generate([
        { route: "/issues/:id", handler: endpoint },
        { route: "/~archive/:id", handler: endpoint },
      ]);

      expect(document.paths["/issues/{id}"]!.get!.parameters).toHaveLength(1);
      expect(diagnostics.filter((d) => d.code === "params-mismatch")).toEqual(
        [
          ["/issues/:id", "/paths/~1issues~1{id}/get/parameters"],
          ["/~archive/:id", "/paths/~1~0archive~1{id}/get/parameters"],
        ].map(([route, pointer]) => ({
          code: "params-mismatch",
          severity: "warning",
          route,
          method: "GET",
          pointer,
          message: `validate.params declares 'slug', which ${route} does not capture`,
        })),
      );
    });

    it("notes route patterns a path template cannot express", async () => {
      const { document, diagnostics } = await generate([
        { route: "/files/**:path", method: "GET", handler: ping },
      ]);

      expect(document.paths["/files/{path}"]!.get!.parameters).toEqual([
        { name: "path", in: "path", required: true, schema: { type: "string" } },
      ]);
      expect(diagnostics.find((d) => d.code === "route-template")).toMatchObject({
        severity: "info",
        route: "/files/**:path",
      });
    });

    it("names each param a path template loses, once per template of a route", async () => {
      const { diagnostics } = await generate([
        { route: "/p/:id(\\d+)", method: "GET", handler: ping },
        { route: "/p/:id(\\d+)", method: "POST", handler: ping },
        { route: "/a/*-{:x}?", method: "GET", handler: ping },
      ]);

      expect(diagnostics.filter((d) => d.code === "route-template").map((d) => d.message)).toEqual([
        "/p/:id(\\d+) is documented as /p/{id}, where 'id' has a pattern",
        "/a/*-{:x}? is documented as /a/{0}-{x}, where '0' is unnamed, '0' spans several segments, 'x' is optional",
      ]);
    });

    it("groups operations by template, excluding the ones naming its params differently", async () => {
      const get = defineEndpoint({
        method: "GET",
        validate: { params: z.object({ id: z.string() }) },

        handler: () => null,
      });
      const post = defineEndpoint({ method: "POST", handler: () => null });
      const remove = defineEndpoint({ method: "DELETE", handler: () => null });

      const { document, diagnostics } = await generate([
        { route: "/a/:id", handler: get },
        { route: "/a/:name", handler: post },
        { route: "/a/:id", handler: remove },
      ]);

      expect(Object.keys(document.paths)).toEqual(["/a/{id}"]);
      expect(Object.keys(document.paths["/a/{id}"]!)).toEqual(["get", "delete"]);
      expect(diagnostics.filter((d) => d.code === "path-template-conflict")).toEqual([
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

      const served = await (await app.request("/a/%7Bx%7D/1")).text();
      const { document, diagnostics } = await generate([
        { route: "/a/\\{x\\}/:id", method: "GET", handler: ping },
      ]);

      expect(served).toBe("braced");
      expect(Object.keys(document.paths)).toEqual(["/a/%7Bx%7D/{id}"]);
      expect(document.paths["/a/%7Bx%7D/{id}"]!.get!.parameters).toEqual([
        { name: "id", in: "path", required: true, schema: { type: "string" } },
      ]);
      expect(getCodes(diagnostics)).toEqual(["missing-response"]);
    });

    it("documents a group as its text and each expansion of an optional one", async () => {
      const { document, diagnostics } = await generate([
        { route: "/book{s}", method: "GET", handler: ping },
        { route: "/grp{/:x}?", method: "GET", handler: ping },
        { route: "/page{s}?", method: "GET", handler: ping },
      ]);

      expect(Object.keys(document.paths)).toEqual([
        "/books",
        "/grp",
        "/grp/{x}",
        "/page",
        "/pages",
      ]);
      expect(document.paths["/grp"]!.get!.parameters).toBeUndefined();
      expect(document.paths["/grp/{x}"]!.get!.parameters).toEqual([
        { name: "x", in: "path", required: true, schema: { type: "string" } },
      ]);
      expect(getCodes(diagnostics).filter((code) => code !== "missing-response")).toEqual([]);
    });

    it("documents each expansion of an optional param, its param required where it is present", async () => {
      const endpoint = defineEndpoint({
        method: "GET",
        validate: { params: z.object({ x: z.string().optional() }), response: z.string() },

        handler: () => "",
      });

      const { document, diagnostics } = await generate([
        { route: "/opt/:x?", handler: endpoint },
        { route: "/two/:a?/:b?", handler: listIssues },
      ]);

      expect(Object.keys(document.paths)).toEqual([
        "/opt",
        "/opt/{x}",
        "/two",
        "/two/{a}",
        "/two/{a}/{b}",
      ]);
      expect(document.paths["/opt"]!.get!.parameters).toBeUndefined();
      expect(document.paths["/opt/{x}"]!.get!.parameters).toEqual([
        { name: "x", in: "path", required: true, schema: { type: "string" } },
      ]);
      expect(document.paths["/two/{a}/{b}"]!.get!.parameters).toEqual([
        { name: "a", in: "path", required: true, schema: { type: "string" } },
        { name: "b", in: "path", required: true, schema: { type: "string" } },
      ]);
      expect(diagnostics.filter(({ code }) => code !== "missing-response")).toEqual([]);
    });

    it("reports a multi-segment optional param on its expansion, and a zero-width match in one node", async () => {
      const { document, diagnostics } = await generate([
        { route: "/mul/:rest*", method: "GET", handler: ping },
        { route: "/wild/**", method: "GET", handler: ping },
      ]);

      expect(Object.keys(document.paths)).toEqual(["/mul", "/mul/{rest}", "/wild/{_}"]);
      expect(diagnostics.filter((d) => d.code === "route-template")).toEqual([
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
      const optFirstApp = new H3().get("/opt/:x?", () => "A").get("/opt", () => "B");
      const optLastApp = new H3().get("/opt", () => "B").get("/opt/:x?", () => "A");

      const first = await generate([
        { route: "/opt/:x?", handler: defineGet({ summary: "A" }) },
        { route: "/opt", handler: defineGet({ summary: "B" }) },
      ]);
      const last = await generate([
        { route: "/opt", handler: defineGet({ summary: "B" }) },
        { route: "/opt/:x?", handler: defineGet({ summary: "A" }) },
      ]);

      expect(await readBodies(optFirstApp, ["/opt", "/opt/1"])).toEqual(["A", "A"]);
      expect(getSummaries(first)).toEqual({ "/opt": "A", "/opt/{x}": "A" });
      expect(first.diagnostics.filter((d) => d.code === "duplicate-operation")).toEqual([
        {
          code: "duplicate-operation",
          severity: "warning",
          route: "/opt",
          method: "GET",
          message: "GET /opt is never reached: h3 matches an earlier registration",
        },
      ]);
      expect(await readBodies(optLastApp, ["/opt", "/opt/1"])).toEqual(["B", "A"]);
      expect(getSummaries(last)).toEqual({ "/opt": "B", "/opt/{x}": "A" });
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

      const { document, diagnostics } = await generate([
        { route, method: "GET", handler: ping },
        { route, method: "GET", handler: ping },
      ]);

      expect(Object.keys(document.paths)).toEqual(["/x/{id}{0}", "/x/{id}{0}/y"]);
      expect(diagnostics.filter((d) => d.code === "duplicate-operation")).toMatchObject([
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

      const bodies = await readBodies(app, ["/time/12:30", "/time/12:30/1"]);
      const { document, diagnostics } = await generate([
        { route: "/time/12\\:30/:x?", method: "GET", handler: ping },
        { route: "/time/12\\:30/:y?", method: "GET", handler: ping },
      ]);

      expect(bodies).toEqual(["x", "x"]);
      expect(Object.keys(document.paths)).toEqual(["/time/12:30", "/time/12:30/{x}"]);
      expect(diagnostics.filter((d) => d.code === "duplicate-operation")).toMatchObject([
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
      const { document, diagnostics } = await generate([
        { route: "/files/:path", method: "GET", handler: ping },
        { route: "/files/**:path", method: "GET", handler: ping },
      ]);

      expect(Object.keys(document.paths["/files/{path}"]!)).toEqual(["get"]);
      expect(getCodes(diagnostics).filter((code) => code !== "missing-response")).toEqual([
        "path-template-conflict",
      ]);
      expect(diagnostics.find((d) => d.code === "path-template-conflict")).toMatchObject({
        route: "/files/**:path",
        method: "GET",
        pointer: "/paths/~1files~1{path}",
        message:
          "GET /files/**:path is not documented: its template /files/{path} stands for the paths of /files/{path}, which GET /files/:path documents first, while the two routes match different paths",
      });
    });

    it("documents an object-valued query property by the schema it declares", async () => {
      const endpoint = defineEndpoint({
        method: "GET",
        validate: {
          query: z.object({ filter: z.object({ a: z.string() }).optional(), q: z.string() }),
        },

        handler: () => null,
      });

      const { document } = await generate([{ route: "/s", handler: endpoint }]);

      expect(document.paths["/s"]!.get!.parameters).toEqual([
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

      const { document, diagnostics } = await generate([{ route: "/issues", handler: endpoint }]);

      expect(document.paths["/issues"]!.get!.parameters).toEqual([
        { name: "x-tenant", in: "header", required: true, schema: { type: "string" } },
      ]);
      expect(diagnostics.filter((d) => d.code === "header-parameter-ignored")).toMatchObject(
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

      const { document, diagnostics } = await generate([{ route: "/issues", handler: endpoint }]);

      expect(document.paths["/issues"]!.get!.parameters).toBeUndefined();
      expect(diagnostics.find((d) => d.code === "parameters-unsupported")).toMatchObject({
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

      expect(document.paths["/issues"]!.get!.parameters).toEqual([
        { name: "limit", in: "query", schema: { type: "number", default: 20 } },
        {
          name: "q",
          in: "query",
          required: true,
          description: "Search",
          schema: { type: "string" },
        },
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
      expect(document.paths["/issues"]!.get!.parameters).toEqual(shared);
      expect(document.paths["/issues"]!.post!.parameters).toEqual(shared);
      expect(document.paths["/issues"]!.delete!.parameters).toEqual([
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

      expect(document.paths["/issues"]!.get!.parameters).toEqual([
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
      expect(document.paths["/issues"]!.get!.parameters).toEqual([
        { name: "status", in: "query", required: true, schema: status },
        { name: "previous", in: "query", schema: status },
      ]);
    });
  });

  describe("request body", () => {
    it("documents each media type in the input direction, required", async () => {
      const endpoint = defineEndpoint({
        method: "POST",
        validate: {
          body: {
            "application/json": {
              schema: Title,
              parse: () => {
                throw new Error("must not run while documenting");
              },
            },
            "multipart/form-data": Title,
          },
        },

        handler: () => null,
      });

      const { document } = await generate([{ route: "/issues", handler: endpoint }]);

      expect(document.paths["/issues"]!.post!.requestBody).toEqual({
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
          body: {
            "application/octet-stream": true,
            "application/x-ndjson": item,
            "text/csv": item,
          },
        },

        handler: () => null,
      });

      const { document } = await generate([{ route: "/import", handler: endpoint }]);

      expect(document.paths["/import"]!.post!.requestBody).toEqual({
        required: true,
        content: {
          "application/json": { schema: titleInput },
          "application/octet-stream": {},
          "application/x-ndjson": { itemSchema: item },
          "text/csv": { schema: item },
        },
      });
    });

    it("documents raw JSON Schemas without the 2020-12 $schema, as converted ones, keeping another dialect's", async () => {
      const item = { type: "object", properties: { line: { type: "string" } } };
      const dialect = { $schema: "https://json-schema.org/draft/2020-12/schema", ...item };
      const draft07 = { $schema: "http://json-schema.org/draft-07/schema#", ...item };
      const hookedSchemas: Array<Record<string, unknown>> = [];
      const endpoint = defineEndpoint({
        method: "POST",
        raw: {
          body: {
            "application/x-ndjson": dialect,
            "text/csv": dialect,
            "application/xml": draft07,
          },
          response: { 200: { "text/event-stream": dialect } },
        },

        handler: () => new ReadableStream(),
      });

      const { document } = await generate([{ route: "/import", handler: endpoint }], {
        hooks: { schema: (schema) => void hookedSchemas.push(schema) },
      });

      const operation = document.paths["/import"]!.post!;
      expect(operation.requestBody).toEqual({
        required: false,
        content: {
          "application/x-ndjson": { itemSchema: item },
          "text/csv": { schema: item },
          "application/xml": { schema: draft07 },
        },
      });
      expect(operation.responses!["200"]).toEqual({
        content: { "text/event-stream": { itemSchema: item } },
      });
      expect(hookedSchemas).toEqual([item, item, draft07, item]);
    });
  });

  describe("request body required", () => {
    const throwing: StandardSchemaV1 = {
      "~standard": {
        ...Title["~standard"],
        validate: () => {
          throw new Error("boom");
        },
      },
    };

    it("is false for a schema accepting undefined, as the runtime accepts a body-less request", async () => {
      const schemas = [
        Title.optional(),
        v.optional(v.object({ title: v.string() })),
        type({ title: "string" }).or("undefined"),
      ];

      for (const schema of schemas) {
        const endpoint = defineEndpoint({
          method: "POST",
          validate: { body: schema },

          handler: async (event) => (await event.validated.body()) ?? null,
        });

        const { requestBody } = await generateRequestBody({ body: schema });

        expect(requestBody).toMatchObject({ required: false });
        expect(await readBodylessStatus(endpoint)).toBe(200);
      }
    });

    it("is true for a schema refusing undefined, as the runtime refuses a body-less request", async () => {
      const endpoint = defineEndpoint({
        method: "POST",
        validate: { body: Title },

        handler: async (event) => event.validated.body(),
      });

      const { requestBody } = await generateRequestBody({ body: Title });

      expect(requestBody).toMatchObject({ required: true });
      expect(await readBodylessStatus(endpoint)).toBe(400);
    });

    it("awaits async refinements", async () => {
      const optional = Title.optional().refine(async (value) => value?.title !== "");
      const refusing = Title.optional().refine(async (value) => value !== undefined);

      const accepted = await generateRequestBody({ body: optional });
      const refused = await generateRequestBody({ body: refusing });

      expect(accepted.requestBody).toMatchObject({ required: false });
      expect(refused.requestBody).toMatchObject({ required: true });
    });

    it("probes the schema a request without Content-Type is validated against", async () => {
      const jsonOptional = await generateRequestBody({
        body: { "multipart/form-data": Title, "application/json": Title.optional() },
      });
      const jsonRequired = await generateRequestBody({
        body: { "multipart/form-data": Title.optional(), "application/json": Title },
      });
      const firstOptional = await generateRequestBody({
        body: { "text/plain": z.string().optional(), "application/xml": z.string() },
      });

      expect(jsonOptional.requestBody).toMatchObject({ required: false });
      expect(jsonRequired.requestBody).toMatchObject({ required: true });
      expect(firstOptional.requestBody).toMatchObject({ required: false });
    });

    it("is false for a raw body only, which the runtime never validates, answering another media type with a 415", async () => {
      const endpoint = defineEndpoint({
        method: "POST",
        raw: { body: { "application/octet-stream": true } },

        handler: async (event) => (await event.req.arrayBuffer()).byteLength,
      });

      const { document } = await generate([{ route: "/upload", handler: endpoint }]);
      const unsupported = await endpoint.fetch(
        new Request("http://localhost/", {
          method: "POST",
          headers: { "content-type": "text/plain" },
          body: "a",
        }),
      );

      expect(document.paths["/upload"]!.post!.requestBody).toEqual({
        required: false,
        content: { "application/octet-stream": {} },
      });
      expect(document.paths["/upload"]!.post!.responses!["415"]).toEqual({
        content: { "application/json": { schema: { $ref: "#/components/schemas/HTTPError" } } },
      });
      expect(await readBodylessStatus(endpoint)).toBe(200);
      expect(unsupported.status).toBe(415);
    });

    it("is true with a warning when the schema throws", async () => {
      const rejecting: StandardSchemaV1 = {
        "~standard": {
          ...Title["~standard"],
          validate: async () => Promise.reject(new Error("no")),
        },
      };

      for (const [schema, message] of [
        [throwing, "boom"],
        [rejecting, "no"],
      ] as const) {
        const { requestBody, diagnostics } = await generateRequestBody({ body: schema });

        expect(requestBody).toMatchObject({ required: true });
        expect(diagnostics.filter((d) => d.code === "body-probe-failed")).toEqual([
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
      const merged = await generateRequestBody(
        { body: Title.optional() },
        { openapi: { requestBody: { required: true } } },
      );
      const replaced = await generateRequestBody(
        { body: Title },
        { openapi: (op) => ({ ...op, requestBody: { ...op.requestBody!, required: false } }) },
      );
      const silenced = await generateRequestBody(
        { body: throwing },
        { openapi: { requestBody: { required: false } } },
      );

      expect(merged.requestBody).toMatchObject({ required: true });
      expect(replaced.requestBody).toMatchObject({ required: false });
      expect(silenced.requestBody).toMatchObject({ required: false });
      expect(getCodes(silenced.diagnostics)).not.toContain("body-probe-failed");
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

      expect(document.paths["/issues/{id}"]!.get!.responses).toEqual({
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

      const { document, diagnostics } = await generate([{ route: "/events", handler: endpoint }]);

      expect(document.paths["/events"]!.get!.responses).toEqual({
        "200": {
          content: {
            ...Object.fromEntries(sequential.map((media) => [media, { itemSchema: item }])),
            "application/octet-stream": {},
          },
        },
        "500": internalErrorResponse,
      });
      expect(getCodes(diagnostics)).toEqual([]);
    });

    it("merges the shared statuses of a multi-form endpoint with each method's own", async () => {
      const NotFound = z.object({ message: z.string() });
      const endpoint = defineEndpoint({
        validate: { response: { 404: NotFound } },

        get: { validate: { response: Issue }, handler: () => ({ id: 1, title: "a" }) },
        put: {
          validate: { response: { 404: Title } },
          handler: (event) => {
            event.res.status = 404;
            return { title: "a" };
          },
        },
      });

      const { document } = await generate([{ route: "/issues/:id", handler: endpoint }]);

      expect(document.paths["/issues/{id}"]!.get!.responses).toEqual({
        "200": { content: { "application/json": { schema: issueOutput } } },
        "404": {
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
        },
        "500": internalErrorResponse,
      });
      expect(document.paths["/issues/{id}"]!.put!.responses).toEqual({
        "404": {
          content: {
            "application/json": {
              schema: { ...titleInput, additionalProperties: false },
            },
          },
        },
        "500": internalErrorResponse,
      });
    });

    it("documents the error responses of a HEAD operation without content", async () => {
      const endpoint = defineEndpoint({
        head: {
          validate: { query: z.object({ q: z.string() }), response: Issue },
          handler: () => ({ id: 1, title: "" }),
        },
      });

      const { document } = await generate([{ route: "/h", method: "HEAD", handler: endpoint }]);

      expect(document.paths["/h"]!.head!.responses).toEqual({ "200": {}, "400": {}, "500": {} });
    });

    it.each<ResponseBodyCase>([
      {
        name: "strings as text",
        schema: z.enum(["a", "b"]),
        sent: [["a", "text/plain"]],
        documented: { content: { "text/plain": { schema: { type: "string", enum: ["a", "b"] } } } },
      },
      {
        name: "alternatives of strings as text",
        schema: z.union([z.literal("x"), z.string().min(1)]),
        sent: [["y", "text/plain"]],
        documented: {
          content: {
            "text/plain": {
              schema: {
                anyOf: [
                  { type: "string", const: "x" },
                  { type: "string", minLength: 1 },
                ],
              },
            },
          },
        },
      },
      {
        name: "a string or null as text, null as an empty body",
        schema: z.string().nullable(),
        sent: [
          ["a", "text/plain"],
          [null, undefined],
        ],
        documented: { content: { "text/plain": { schema: { type: "string" } } } },
      },
      {
        name: "null only without content",
        schema: z.literal(null),
        sent: [[null, undefined]],
        documented: {},
      },
      {
        name: "alternatives of null and a string as text, null as an empty body",
        schema: z.null().or(z.literal("x")),
        sent: [
          ["x", "text/plain"],
          [null, undefined],
        ],
        documented: { content: { "text/plain": { schema: { type: "string", const: "x" } } } },
      },
      {
        name: "a number as JSON",
        schema: z.literal(1),
        sent: [[1, "application/json"]],
        documented: {
          content: { "application/json": { schema: { type: "number", const: 1 } } },
        },
      },
      {
        name: "a string or a number by kind, as text and as JSON",
        schema: z.enum(["a"]).or(z.literal(1)),
        sent: [
          ["a", "text/plain"],
          [1, "application/json"],
        ],
        documented: {
          content: {
            "application/json": { schema: { type: "number", const: 1 } },
            "text/plain": { schema: { type: "string", enum: ["a"] } },
          },
        },
      },
      {
        name: "listed values by kind",
        schema: z.literal(["a", 1, true]),
        sent: [
          ["a", "text/plain"],
          [1, "application/json"],
          [true, "application/json"],
        ],
        documented: {
          content: {
            "application/json": { schema: { enum: [1, true] } },
            "text/plain": { schema: { enum: ["a"] } },
          },
        },
      },
      {
        name: "alternatives by kind, with the keywords next to them",
        schema: z.union([z.string(), z.object({ a: z.string() })]).describe("a or an object"),
        sent: [
          ["a", "text/plain"],
          [{ a: "b" }, "application/json"],
        ],
        documented: {
          content: {
            "application/json": {
              schema: {
                description: "a or an object",
                anyOf: [
                  {
                    type: "object",
                    properties: { a: { type: "string" } },
                    required: ["a"],
                    additionalProperties: false,
                  },
                ],
              },
            },
            "text/plain": {
              schema: { description: "a or an object", anyOf: [{ type: "string" }] },
            },
          },
        },
      },
      {
        name: "an intersection of strings as text",
        schema: z.intersection(z.string(), z.string().min(1)),
        sent: [["a", "text/plain"]],
        documented: {
          content: {
            "text/plain": {
              schema: { allOf: [{ type: "string" }, { type: "string", minLength: 1 }] },
            },
          },
        },
      },
      {
        name: "an intersection by the kinds each of its schemas allows",
        schema: z.intersection(z.union([z.string(), z.number()]), z.string().min(1)),
        sent: [["a", "text/plain"]],
        documented: {
          content: {
            "text/plain": {
              schema: { allOf: [{ type: "string" }, { type: "string", minLength: 1 }] },
            },
          },
        },
      },
      {
        name: "a reference to strings as text",
        schema: z.string().meta({ id: "RefText" }),
        sent: [["a", "text/plain"]],
        documented: {
          content: {
            "text/plain": {
              schema: {
                $ref: "#/paths/~1r/get/responses/200/content/text~1plain/schema/$defs/RefText",
                $defs: { RefText: { type: "string" } },
              },
            },
          },
        },
      },
      {
        name: "a reference to an object as JSON",
        schema: z.object({ a: z.string() }).meta({ id: "RefObject" }),
        sent: [[{ a: "b" }, "application/json"]],
        documented: {
          content: {
            "application/json": {
              schema: {
                $ref: "#/paths/~1r/get/responses/200/content/application~1json/schema/$defs/RefObject",
                $defs: {
                  RefObject: {
                    type: "object",
                    properties: { a: { type: "string" } },
                    required: ["a"],
                    additionalProperties: false,
                  },
                },
              },
            },
          },
        },
      },
      {
        name: "a reference by the kinds of the schema it points to",
        schema: z.union([z.string(), z.number()]).meta({ id: "RefMixed" }),
        sent: [
          ["a", "text/plain"],
          [1, "application/json"],
        ],
        documented: {
          content: {
            "application/json": { schema: { allOf: [{ type: "number" }] } },
            "text/plain": { schema: { allOf: [{ type: "string" }] } },
          },
        },
      },
      {
        name: "a reference among alternatives by the kinds of the schema it points to",
        schema: z.union([
          z.union([z.string(), z.number()]).meta({ id: "RefAlternative" }),
          z.null(),
        ]),
        sent: [
          ["a", "text/plain"],
          [1, "application/json"],
          [null, undefined],
        ],
        documented: {
          content: {
            "application/json": { schema: { anyOf: [{ type: "number" }] } },
            "text/plain": { schema: { anyOf: [{ type: "string" }] } },
          },
        },
      },
      {
        name: "a reference by the resource declaring it",
        schema: withJSONSchema(z.string(), {
          anyOf: [
            {
              $id: "https://example.com/text",
              $ref: "#/$defs/Text",
              $defs: { Text: { type: "string" } },
            },
          ],
          $defs: { Text: { type: "number" } },
        }),
        sent: [["a", "text/plain"]],
        documented: {
          content: {
            "text/plain": {
              schema: {
                anyOf: [
                  {
                    $id: "https://example.com/text",
                    $ref: "#/$defs/Text",
                    $defs: { Text: { type: "string" } },
                  },
                ],
              },
            },
          },
        },
      },
      {
        name: "a reference by anchor as the schema declaring it",
        schema: withJSONSchema(z.string(), {
          $ref: "#text",
          $defs: { Text: { $anchor: "text", type: "string" } },
        }),
        sent: [["a", "text/plain"]],
        documented: {
          content: {
            "text/plain": {
              schema: {
                $ref: "#/paths/~1r/get/responses/200/content/text~1plain/schema/$defs/Text",
                $defs: { Text: { type: "string" } },
              },
            },
          },
        },
      },
      {
        name: "a dynamic reference, which the document leaves out, as both",
        schema: withJSONSchema(z.string(), {
          $dynamicRef: "#/$defs/Text",
          $defs: { Text: { type: "string" } },
        }),
        sent: [["a", "text/plain"]],
        reported: ["schema-ref-unresolved", "schema-ref-unresolved"],
        documented: {
          content: {
            "application/json": { schema: {} },
            "text/plain": { schema: { type: "string" } },
          },
        },
      },
      {
        name: "references to another document, to no schema or undecodable as both",
        schema: withJSONSchema(z.string(), {
          anyOf: [
            { $ref: "https://example.com/text" },
            { $ref: "#/$defs/Text/type" },
            { $ref: "#%E0%A4%A" },
          ],
          $defs: { Text: { type: "string" } },
        }),
        sent: [["a", "text/plain"]],
        reported: ["schema-ref-unresolved", "schema-ref-unresolved"],
        documented: {
          content: {
            "application/json": {
              schema: {
                anyOf: [
                  { $ref: "https://example.com/text" },
                  {
                    $ref: "#/paths/~1r/get/responses/200/content/application~1json/schema/$defs/Text/type",
                  },
                  {},
                ],
                $defs: { Text: { type: "string" } },
              },
            },
            "text/plain": {
              schema: {
                anyOf: [
                  { $ref: "https://example.com/text", type: "string" },
                  {
                    $ref: "#/paths/~1r/get/responses/200/content/text~1plain/schema/$defs/Text/type",
                    type: "string",
                  },
                  { type: "string" },
                ],
                $defs: { Text: { type: "string" } },
              },
            },
          },
        },
      },
      {
        name: "a schema referring to its own root whole as both",
        schema: z.json(),
        sent: [
          ["a", "text/plain"],
          [{ name: "a", tags: ["x", null] }, "application/json"],
          [null, undefined],
        ],
        documented: {
          content: {
            "application/json": {
              schema: {
                anyOf: [
                  { type: "string" },
                  { type: "number" },
                  { type: "boolean" },
                  { type: "null" },
                  {
                    type: "array",
                    items: {
                      $ref: "#/paths/~1r/get/responses/200/content/application~1json/schema",
                    },
                  },
                  {
                    type: "object",
                    propertyNames: { type: "string" },
                    additionalProperties: {
                      $ref: "#/paths/~1r/get/responses/200/content/application~1json/schema",
                    },
                  },
                ],
              },
            },
            "text/plain": {
              schema: {
                anyOf: [
                  { type: "string" },
                  { type: "number" },
                  { type: "boolean" },
                  { type: "null" },
                  {
                    type: "array",
                    items: { $ref: "#/paths/~1r/get/responses/200/content/text~1plain/schema" },
                  },
                  {
                    type: "object",
                    propertyNames: { type: "string" },
                    additionalProperties: {
                      $ref: "#/paths/~1r/get/responses/200/content/text~1plain/schema",
                    },
                  },
                ],
              },
            },
          },
        },
      },
      {
        name: "a negation as both",
        schema: z.never(),
        sent: [],
        documented: {
          content: {
            "application/json": { schema: { not: {} } },
            "text/plain": { schema: { not: {}, type: "string" } },
          },
        },
      },
      {
        name: "any value as both",
        schema: z.any(),
        sent: [
          ["a", "text/plain"],
          [{ a: 1 }, "application/json"],
          [null, undefined],
        ],
        documented: {
          content: {
            "application/json": { schema: {} },
            "text/plain": { schema: { type: "string" } },
          },
        },
      },
      {
        name: "a null body status without content",
        status: 205,
        schema: z.string(),
        sent: [["a", undefined]],
        documented: {},
      },
      {
        name: "a null body status of a JSON schema without content",
        status: 204,
        schema: Issue,
        sent: [[{ id: 1, title: "a" }, undefined]],
        documented: {},
      },
      {
        name: "a not modified status without content",
        status: 304,
        schema: z.string(),
        sent: [["a", undefined]],
        documented: {},
      },
    ])(
      "documents $name, as h3 sends it",
      async ({ status = 200, schema, sent, documented, reported = [] }) => {
        const endpoint = defineEndpoint({
          method: "GET",
          validate: { response: { [status]: schema } },

          handler: (event) => {
            event.res.status = status;
            return sent[Number(event.url.searchParams.get("sent"))]![0];
          },
        });

        const { document, diagnostics } = await generate([{ route: "/r", handler: endpoint }]);
        const served = await Promise.all(
          sent.map(async (_, index) => {
            const response = await endpoint.fetch(`http://localhost/r?sent=${index}`);
            const text = await response.text();
            return [
              response.status,
              text ? response.headers.get("content-type")?.split(";")[0] : undefined,
            ];
          }),
        );

        expect(document.paths["/r"]!.get!.responses![String(status)]).toEqual(documented);
        expect(getCodes(diagnostics)).toEqual(reported);
        expect(served).toEqual(sent.map(([, mediaType]) => [status, mediaType]));
        expect(Object.keys(documented.content ?? {})).toEqual(
          expect.arrayContaining(sent.flatMap(([, mediaType]) => mediaType ?? [])),
        );

        // A document reporting nothing validates each value h3 sends against its media type's schema
        for (const [value, mediaType] of reported.length === 0 ? sent : []) {
          if (mediaType === undefined) continue;
          const at = `/paths/~1r/get/responses/${status}/content/${mediaType.replace("/", "~1")}/schema`;
          expect(await isValidAt(document, { at, value })).toBe(true);
        }
      },
    );

    it("documents a schema named as a component, by itself or by the schema hook, whole under each media type h3 sends it with", async () => {
      const named = defineEndpoint({
        method: "GET",
        validate: {
          response: z.union([z.string(), z.number(), z.boolean()]).meta({ openapiRef: "Mixed" }),
        },

        handler: (event) => (event.url.searchParams.has("text") ? "a" : true),
      });
      const hooked = defineEndpoint({
        method: "GET",
        validate: { response: z.union([z.string(), z.object({ id: z.number() })]) },

        handler: (event) => (event.url.searchParams.has("text") ? "a" : { id: 1 }),
      });

      const hookedAs: (string | undefined)[] = [];

      const { document, diagnostics } = await generate(
        [
          { route: "/named", handler: named },
          { route: "/hooked", handler: hooked },
        ],
        {
          hooks: {
            schema: (schema, { route, part, mediaType }) => {
              if (route !== "/hooked" || part !== "response") return undefined;
              hookedAs.push(mediaType);
              return { ...schema, [OPENAPI_REF_KEY]: "Result" };
            },
          },
        },
      );

      expect(diagnostics).toEqual([]);
      // One hook call covers both media types h3 sends the values with, so it names none
      expect(hookedAs).toEqual([undefined]);
      expect(document.components?.schemas).toMatchObject({
        Mixed: { type: ["string", "number", "boolean"] },
        Result: {
          anyOf: [
            { type: "string" },
            {
              type: "object",
              properties: { id: { type: "number" } },
              required: ["id"],
              additionalProperties: false,
            },
          ],
        },
      });

      for (const [route, name, endpoint] of [
        ["/named", "Mixed", named],
        ["/hooked", "Result", hooked],
      ] as const) {
        const reference = { schema: { $ref: `#/components/schemas/${name}` } };
        expect(document.paths[route]!.get!.responses!["200"]).toEqual({
          content: { "application/json": reference, "text/plain": reference },
        });

        for (const query of ["", "?text"]) {
          const served = await endpoint.fetch(`http://localhost${route}${query}`);
          const text = await served.text();
          const mediaType = served.headers.get("content-type")!.split(";")[0]!;
          const at = `/paths/${route.replace("/", "~1")}/get/responses/200/content/${mediaType.replace("/", "~1")}/schema`;
          const value = mediaType === "text/plain" ? text : JSON.parse(text);
          expect(await isValidAt(document, { at, value })).toBe(true);
        }
      }
    });

    it("documents a raw null body status without content, as h3 sends it", async () => {
      const endpoint = defineEndpoint({
        method: "GET",
        raw: { response: { 204: { "text/plain": true } } },

        handler: () => new Response(null, { status: 204 }),
      });

      const { document } = await generate([{ route: "/r", handler: endpoint }]);
      const served = await endpoint.fetch("http://localhost/r");

      expect(document.paths["/r"]!.get!.responses).toEqual({
        "204": {},
        "500": internalErrorResponse,
      });
      expect(served.status).toBe(204);
      expect(await served.text()).toBe("");
    });

    it("documents a default response when none is declared", async () => {
      const { document, diagnostics } = await generate([{ route: "/issues", handler: listIssues }]);

      expect(document.paths["/issues"]!.get!.responses).toEqual({
        "500": internalErrorResponse,
        "default": {},
      });
      expect(diagnostics).toEqual([
        {
          code: "missing-response",
          severity: "info",
          route: "/issues",
          method: "GET",
          pointer: "/paths/~1issues/get/responses",
          message:
            "GET /issues declares no response: document one with validate.response, raw.response or openapi.responses",
        },
      ]);
    });
  });

  describe("error responses", () => {
    const validated = defineEndpoint({
      method: "POST",
      validate: { query: z.object({ dry: z.string().optional() }), body: Title, response: Issue },

      handler: async (event) => ({ id: 1, ...(await event.validated.body()) }),
    });

    it("documents the 400, 415, 422 and 500 h3 answers with, under shared components", async () => {
      const { document } = await generate([{ route: "/issues", handler: validated }]);

      const responses = document.paths["/issues"]!.post!.responses!;
      expect(Object.keys(responses)).toEqual(["200", "400", "415", "422", "500"]);
      expect(responses["400"]).toEqual({
        content: {
          "application/json": { schema: { $ref: "#/components/schemas/ValidationError" } },
        },
      });
      expect(responses["415"]).toEqual({
        content: { "application/json": { schema: { $ref: "#/components/schemas/HTTPError" } } },
      });
      expect(responses["422"]).toEqual(responses["415"]);
      expect(document.components).toEqual({ schemas: ERROR_SCHEMAS });
    });

    it("documents the errors h3 answers on its own next to the JSON body the operation declares for their status", async () => {
      const Rejected = z.object({ reason: z.string() });
      const Failure = z.object({ status: z.literal(500), message: z.string() });
      const declared = defineEndpoint({
        method: "GET",
        validate: { query: z.object({ q: z.string() }), response: { 400: Rejected, 500: Failure } },

        handler: (event) => {
          if (event.validated.query.q === "") {
            event.res.status = 400;
            return { reason: "empty query" };
          }

          event.res.status = 500;
          return { status: 500 as const, message: "search is down" };
        },
      });
      const custom = defineEndpoint({
        method: "POST",
        validate: { body: Title, response: { 400: Rejected }, onError: () => ({ status: 422 }) },

        handler: async (event) => {
          await event.validated.body();
          event.res.status = 400;
          return { reason: "duplicate title" };
        },
      });
      const plain = defineEndpoint({
        method: "POST",
        raw: {
          body: { "text/csv": true },
          response: {
            415: { "text/plain": true },
            500: {
              "application/json": { type: "object", properties: { retry: { type: "boolean" } } },
            },
          },
        },

        handler: async (event) =>
          (await event.req.text())
            ? Response.json({ retry: true }, { status: 500 })
            : new Response("send text/csv", { status: 415 }),
      });
      const failed = defineEndpoint({
        head: {
          validate: { response: { 500: Failure } },
          handler: (event) => {
            event.res.status = 500;
            return { status: 500 as const, message: "" };
          },
        },
      });

      const { document } = await generate([
        { route: "/issues", handler: listIssues },
        { route: "/declared", handler: declared },
        { route: "/custom", handler: custom },
        { route: "/plain", handler: plain },
        { route: "/failed", method: "HEAD", handler: failed },
      ]);
      const served = await Promise.all(
        ["/declared?q=", "/declared?q=a"].map(async (path) => {
          const response = await declared.fetch(`http://localhost${path}`);
          return [response.status, await response.json()];
        }),
      );

      const rejected = {
        type: "object",
        properties: { reason: { type: "string" } },
        required: ["reason"],
        additionalProperties: false,
      };
      const alongside = (schema: object, name: string) => ({
        content: { "application/json": { schema: { anyOf: [schema, toRef(name)] } } },
      });
      expect(served).toEqual([
        [400, { reason: "empty query" }],
        [500, { status: 500, message: "search is down" }],
      ]);
      expect(document.paths["/issues"]!.get!.responses).toEqual({
        "500": internalErrorResponse,
        "default": {},
      });
      expect(document.paths["/declared"]!.get!.responses).toEqual({
        "400": alongside(rejected, "ValidationError"),
        "500": alongside(
          {
            type: "object",
            properties: { status: { type: "number", const: 500 }, message: { type: "string" } },
            required: ["status", "message"],
            additionalProperties: false,
          },
          "InternalServerError",
        ),
      });
      expect(document.paths["/custom"]!.post!.responses!["400"]).toEqual(
        alongside(rejected, "HTTPError"),
      );
      expect(document.paths["/plain"]!.post!.responses).toMatchObject({
        "415": {
          content: { "text/plain": {}, "application/json": { schema: toRef("HTTPError") } },
        },
        "500": alongside(
          { type: "object", properties: { retry: { type: "boolean" } } },
          "InternalServerError",
        ),
      });
      expect(document.paths["/failed"]!.head!.responses).toEqual({ "500": {} });
    });

    it("documents a 400 per validated part, left to the operation under onError", async () => {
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

      const customBody = defineEndpoint({
        method: "POST",
        validate: { body: Title, onError: () => ({ status: 422 }) },

        handler: () => null,
      });

      const { document } = await generate([
        { route: "/a/:id", handler: onlyParams },
        { route: "/b", handler: custom },
        { route: "/c", handler: customBody },
      ]);

      expect(Object.keys(document.paths["/a/{id}"]!.get!.responses!)).toEqual([
        "400",
        "500",
        "default",
      ]);
      expect(Object.keys(document.paths["/b"]!.get!.responses!)).toEqual(["500", "default"]);
      expect(document.paths["/c"]!.post!.responses!["400"]).toEqual({
        content: { "application/json": { schema: { $ref: "#/components/schemas/HTTPError" } } },
      });
    });

    it("are overridable, and emit only the components still referenced", async () => {
      const endpoint = defineEndpoint({
        method: "POST",
        openapi: {
          requestBody: { content: { "application/json": { schema: { type: "object" } } } },
          responses: {
            "400": {
              description: "Bad",
              content: { "application/json": { schema: { type: "object" } } },
            },
            "415": undefined,
            "422": undefined,
          },
        },
        validate: { body: Title.meta({ openapiRef: "Title" }), response: Issue },

        handler: async (event) => ({ id: 1, ...(await event.validated.body()) }),
      });

      const { document } = await generate([{ route: "/issues", handler: endpoint }], {
        document: { info, components: { schemas: { InternalServerError: { type: "object" } } } },
      });

      const responses = document.paths["/issues"]!.post!.responses!;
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
      const contexts: SchemaHookContext[] = [];
      const endpoint = defineEndpoint({
        method: "POST",
        validate: { params: z.object({ id: z.string() }), body: Title, response: { 201: Issue } },
        raw: { response: { 200: { "text/event-stream": { type: "object" } } } },

        handler: async (event) => {
          event.res.status = 201;
          return { id: 1, ...(await event.validated.body()) };
        },
      });

      const { document } = await generate([{ route: "/issues/:id", handler: endpoint }], {
        hooks: {
          schema(schema, context) {
            expectTypeOf(context).toEqualTypeOf<SchemaHookContext>();
            contexts.push(context);
            if (context.part === "body") return { ...schema, "x-body": true };
            schema["x-seen"] = true;
          },
        },
      });

      expect(contexts).toStrictEqual([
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

      const post = document.paths["/issues/{id}"]!.post!;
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

    it("applies the operation hook, then the endpoint layers outermost first, leaving out a field an Operation Object does not have", async () => {
      const endpoint = defineEndpoint({
        openapi: { "summary": "top", "tags": ["top"], "x-owner": "issues" },

        get: {
          openapi: (op) => {
            expectTypeOf(op).toEqualTypeOf<OperationObject>();
            return {
              ...op,
              summary: `${op.summary} > method`,
              tags: [...(op.tags ?? []), "method"],
            };
          },
          handler: () => [],
        },
        post: { openapi: { description: "post" }, handler: () => null },
      });
      const misnamed = defineEndpoint({
        method: "GET",
        openapi: (op) => ({
          ...op,
          "x-internal": true,
          "operationID": "listMisnamed",
        }),

        handler: () => [],
      });

      const { document, diagnostics } = await generate(
        [
          { route: "/issues", handler: endpoint },
          { route: "/misnamed", handler: misnamed },
        ],
        {
          hooks: {
            operation(op, context) {
              op.tags = ["hook", context.method];
              op.summary = `${context.path} hook`;
              if (context.path === "/misnamed") return { ...op, deprecate: true };
            },
          },
        },
      );

      expect(() =>
        defineEndpoint({
          // @ts-expect-error: OpenAPI names the field operationId
          openapi: { operationID: "x" },

          handler: () => 1,
        }),
      ).toThrow(
        new TypeError("defineEndpoint: openapi: 'operationID' is not an Operation Object field"),
      );
      expect(document.paths["/issues"]!.get).toMatchObject({
        "summary": "top > method",
        "tags": ["hook", "GET", "top", "method"],
        "x-owner": "issues",
      });
      expect(document.paths["/issues"]!.post).toMatchObject({
        summary: "top",
        description: "post",
        tags: ["hook", "POST", "top"],
      });
      expect(document.paths["/misnamed"]!.get).toEqual({
        "summary": "/misnamed hook",
        "tags": ["hook", "GET"],
        "responses": { "500": internalErrorResponse, "default": {} },
        "x-internal": true,
      });
      expect(diagnostics.filter((d) => d.code === "operation-field-unknown")).toEqual(
        ["deprecate", "operationID"].map((field) => ({
          code: "operation-field-unknown",
          severity: "error",
          route: "/misnamed",
          method: "GET",
          pointer: "/paths/~1misnamed/get",
          message: `GET /misnamed is documented without '${field}', which is not an Operation Object field`,
        })),
      );
    });

    it("lets a function layer and the operation hook replace the operation", async () => {
      const endpoint = defineEndpoint({
        method: "GET",
        openapi: (generated) => {
          expectTypeOf(generated).toEqualTypeOf<OperationObject>();
          return { operationId: "list", responses: generated.responses };
        },

        handler: () => [],
      });

      const { document } = await generate([{ route: "/issues", handler: endpoint }], {
        hooks: { operation: (op) => ({ ...op, summary: "replaced", deprecated: true }) },
      });

      expect(document.paths["/issues"]!.get).toEqual({
        operationId: "list",
        responses: { "500": internalErrorResponse, "default": {} },
      });
    });
  });

  describe("operationId", () => {
    it("keeps the first of two operations sharing an operationId, as OpenAPI requires it unique, an endpoint's methods included", async () => {
      const shared = defineEndpoint({
        openapi: { operationId: "issue" },

        get: { handler: () => "" },
        post: { handler: () => "" },
      });

      const { document, diagnostics } = await generate([
        { route: "/a", handler: defineGet({ operationId: "list" }) },
        { route: "/b", handler: defineGet({ operationId: "list" }) },
        { route: "/c", handler: defineGet({ operationId: "other" }) },
        { route: "/issues", handler: shared },
      ]);

      expect(document.paths["/a"]!.get!.operationId).toBe("list");
      expect(document.paths["/b"]!.get).not.toHaveProperty("operationId");
      expect(document.paths["/c"]!.get!.operationId).toBe("other");
      expect(document.paths["/issues"]!.get!.operationId).toBe("issue");
      expect(document.paths["/issues"]!.post).not.toHaveProperty("operationId");
      expect(diagnostics.filter((d) => d.code === "operation-id-conflict")).toEqual([
        {
          code: "operation-id-conflict",
          severity: "error",
          route: "/b",
          method: "GET",
          pointer: "/paths/~1b/get",
          message:
            "GET /b is documented without its operationId 'list', which GET /a documents first",
        },
        {
          code: "operation-id-conflict",
          severity: "error",
          route: "/issues",
          method: "POST",
          pointer: "/paths/~1issues/post",
          message:
            "POST /issues is documented without its operationId 'issue', which GET /issues documents first",
        },
      ]);
    });

    it("reports a GET operation documented again as its HEAD", async () => {
      const getIssues = defineGet({ operationId: "getIssues" });

      const { document, diagnostics } = await generate([
        { route: "/issues", method: "GET", handler: getIssues },
        { route: "/issues", method: "HEAD", handler: getIssues },
      ]);

      expect(document.paths["/issues"]!.get!.operationId).toBe("getIssues");
      expect(document.paths["/issues"]!.head).not.toHaveProperty("operationId");
      expect(diagnostics.filter((d) => d.code === "operation-id-conflict")).toMatchObject([
        {
          method: "HEAD",
          message:
            "HEAD /issues is documented without its operationId 'getIssues', which GET /issues documents first",
        },
      ]);
    });

    it("reports an operationId on the expansions of an optional route, the fullest keeping it", async () => {
      const { document, diagnostics } = await generate([
        { route: "/opt/:x?", handler: defineGet({ operationId: "opt" }) },
      ]);

      expect(document.paths["/opt/{x}"]!.get!.operationId).toBe("opt");
      expect(document.paths["/opt"]!.get).not.toHaveProperty("operationId");
      expect(diagnostics.filter((d) => d.code === "operation-id-conflict")).toMatchObject([
        { route: "/opt/:x?", method: "GET", pointer: "/paths/~1opt/get" },
      ]);
    });

    it("keeps the operationIds of the base document's operations, reporting a generated one repeating them", async () => {
      const { document, diagnostics } = await generate(
        [
          { route: "/a", handler: defineGet({ operationId: "health" }) },
          {
            route: "/b",
            method: "PURGE",
            handler: defineEndpoint({ openapi: { operationId: "purge" }, handler: () => "" }),
          },
          { route: "/c", handler: defineGet({ operationId: "kept" }) },
        ],
        {
          document: {
            info,
            paths: {
              "/health": {
                get: { operationId: "health", responses: { "200": { description: "Up" } } },
              },
              "/cache": {
                additionalOperations: {
                  PURGE: { operationId: "purge", responses: { "204": { description: "Purged" } } },
                },
              },
            },
          },
        },
      );

      expect(document.paths["/health"]!.get!.operationId).toBe("health");
      expect(document.paths["/cache"]!.additionalOperations!.PURGE!.operationId).toBe("purge");
      expect(document.paths["/a"]!.get).not.toHaveProperty("operationId");
      expect(document.paths["/b"]!.additionalOperations!.PURGE).not.toHaveProperty("operationId");
      expect(document.paths["/c"]!.get!.operationId).toBe("kept");
      expect(diagnostics.filter((d) => d.code === "operation-id-conflict")).toEqual([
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
      const { document, diagnostics } = await generate(
        [
          { route: "/a", handler: defineGet({ operationId: "generated" }) },
          { route: "/b", handler: defineGet({ operationId: "generated" }) },
          { route: "/c", handler: defineGet({ operationId: "manual" }) },
        ],
        {
          document: {
            info,
            paths: { "/a": { get: { operationId: "manual", responses: {} } } },
          },
        },
      );

      expect(document.paths["/a"]!.get!.operationId).toBe("manual");
      expect(document.paths["/b"]!.get!.operationId).toBe("generated");
      expect(document.paths["/c"]!.get).not.toHaveProperty("operationId");
      expect(diagnostics.filter((d) => d.code === "operation-id-conflict")).toMatchObject([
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

      const { document, diagnostics } = await generate(
        [
          { route: "/a", handler: listIssues },
          { route: "/b", handler: replaced },
        ],
        { hooks: { operation: (op) => ({ ...op, operationId: "hooked" }) } },
      );

      expect(document.paths["/a"]!.get!.operationId).toBe("hooked");
      expect(document.paths["/b"]!.get).not.toHaveProperty("operationId");
      expect(getCodes(diagnostics)).toContain("operation-id-conflict");
    });
  });

  describe("diagnostics", () => {
    it.each([
      {
        vendor: "zod",
        body: z.object({ at: z.date() }),
        options: {},
        cause: "Date cannot be represented in JSON Schema",
      },
      {
        vendor: "valibot",
        body: v.object({ title: v.string() }),
        options: {
          jsonSchema: {
            valibot: () => {
              throw new Error("no converter yet");
            },
          },
        },
        cause: "no converter yet",
      },
    ])(
      "emits a placeholder, documented as JSON, when the conversion of a $vendor schema throws",
      async ({ vendor, body, options, cause }) => {
        const endpoint = defineEndpoint({
          method: "POST",
          validate: { body, response: body },

          handler: (event) => getEndpointInput(event).body(),
        });

        const { document, diagnostics } = await generate(
          [{ route: "/events", handler: endpoint }],
          options,
        );

        expect(document.paths["/events"]!.post!.requestBody).toEqual({
          required: true,
          content: { "application/json": { schema: {} } },
        });
        expect(document.paths["/events"]!.post!.responses!["200"]).toEqual({
          content: { "application/json": { schema: {} } },
        });
        expect(diagnostics.filter((d) => d.code === "schema-conversion-failed")).toEqual([
          {
            code: "schema-conversion-failed",
            severity: "error",
            route: "/events",
            method: "POST",
            pointer: "/paths/~1events/post/requestBody/content/application~1json/schema",
            message: `the body schema of application/json (${vendor}) failed to convert: ${cause}`,
          },
          {
            code: "schema-conversion-failed",
            severity: "error",
            route: "/events",
            method: "POST",
            pointer: "/paths/~1events/post/responses/200/content/application~1json/schema",
            message: `the response schema for 200 (${vendor}) failed to convert: ${cause}`,
          },
        ]);
      },
    );

    it("passes the library options of the schema vendor", async () => {
      const endpoint = defineEndpoint({
        method: "POST",
        validate: { body: z.object({ at: z.date() }) },

        handler: () => null,
      });

      const { document, diagnostics } = await generate([{ route: "/events", handler: endpoint }], {
        libraryOptions: { zod: { unrepresentable: "any" } },
      });

      expect(document.paths["/events"]!.post!.requestBody).toMatchObject({
        content: { "application/json": { schema: { properties: { at: {} } } } },
      });
      expect(getCodes(diagnostics)).not.toContain("schema-conversion-failed");
    });

    it("emits a placeholder for a schema without JSON Schema, unless a converter is given", async () => {
      const endpoint = defineEndpoint({
        method: "POST",
        validate: { body: v.object({ title: v.string() }) },

        handler: () => null,
      });

      const unsupported = await generate([{ route: "/issues", handler: endpoint }]);
      const converted = await generate([{ route: "/issues", handler: endpoint }], {
        jsonSchema: { valibot: toValibotJSONSchema },
      });

      expect(unsupported.document.paths["/issues"]!.post!.requestBody).toMatchObject({
        content: { "application/json": { schema: {} } },
      });
      expect(unsupported.diagnostics.find((d) => d.code === "schema-unsupported")).toMatchObject({
        severity: "warning",
        pointer: "/paths/~1issues/post/requestBody/content/application~1json/schema",
        message:
          "the body schema of application/json (valibot) has no JSON Schema: convert it with a jsonSchema converter for valibot",
      });
      expect(converted.document.paths["/issues"]!.post!.requestBody).toEqual({
        required: true,
        content: { "application/json": { schema: titleInput } },
      });
      expect(getCodes(converted.diagnostics)).not.toContain("schema-unsupported");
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
      const summarized = defineEndpoint({
        method: "GET",
        openapi: { summary: "List" },

        handler: () => [],
      });

      const manual = await generate([{ route: "/events", handler: endpoint }]);
      const hooked = await generate([{ route: "/issues", handler: listIssues }], {
        hooks: { operation: (op) => ({ ...op, responses: { "200": { description: "OK" } } }) },
      });
      const unrelated = await generate([{ route: "/issues", handler: summarized }]);

      expect(getCodes(manual.diagnostics)).toEqual([]);
      expect(getCodes(hooked.diagnostics)).toEqual([]);
      expect(getCodes(unrelated.diagnostics)).toEqual(["missing-response"]);
    });

    it("takes severities from the config", async () => {
      const { diagnostics } = await generate(
        [
          { route: "/ping", handler: ping },
          { route: "/issues", handler: listIssues },
        ],
        { diagnostics: { "method-unresolved": "error", "missing-response": "off" } },
      );

      expect(diagnostics).toMatchObject([{ code: "method-unresolved", severity: "error" }]);
    });
  });

  describe("schema vendors", () => {
    it("documents arktype and valibot schemas like zod ones", async () => {
      const arktypeEndpoint = defineEndpoint({
        method: "POST",
        validate: { body: type({ title: "string" }), response: type({ id: "number" }) },

        handler: () => ({ id: 1 }),
      });
      const valibotEndpoint = defineEndpoint({
        method: "POST",
        validate: { body: v.object({ title: v.string() }), response: v.object({ id: v.number() }) },

        handler: () => ({ id: 1 }),
      });

      const { document, diagnostics } = await generate(
        [
          { route: "/ark", handler: arktypeEndpoint },
          { route: "/val", handler: valibotEndpoint },
        ],
        { jsonSchema: { valibot: toValibotJSONSchema } },
      );

      for (const path of ["/ark", "/val"]) {
        const post = document.paths[path]!.post!;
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

    it("consults the converter of a vendor in both directions, converting natively when it returns undefined", async () => {
      const endpoint = defineEndpoint({
        method: "POST",
        validate: { body: Title, response: Issue },

        handler: () => ({ id: 1, title: "" }),
      });
      const vendors: string[] = [];

      const { document, diagnostics } = await generate([{ route: "/issues", handler: endpoint }], {
        jsonSchema: {
          zod: (schema) => {
            vendors.push(schema["~standard"].vendor);
            return undefined;
          },
        },
      });

      expect(vendors).toEqual(["zod", "zod"]);
      expect(document.paths["/issues"]!.post!.requestBody).toEqual({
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

        handler: async (event) => ({
          name: (await event.validated.body()).author.id,
          children: [],
        }),
      });

      const keyed = {
        type: "object",
        properties: {
          slash: { $ref: "#/$defs/a~1b" },
          tilde: { $ref: "#/$defs/~0x" },
          empty: { $ref: "#/$defs/" },
          item: { $ref: "#/prefixItems/0" },
        },
        prefixItems: [{ type: "number" }],
        $defs: { "a/b": { type: "string" }, "~x": { type: "boolean" }, "": { type: "null" } },
      };

      const { document, diagnostics } = await generate([
        { route: "/tree", handler: endpoint },
        { route: "/keyed", handler: rawPost(keyed) },
      ]);

      const keyedAt = "#/paths/~1keyed/post/requestBody/content/application~1json/schema";
      const keyedRefs = Object.values(bodySchemaOf(document, "/keyed").properties).map(
        (property) => (property as { $ref: string }).$ref,
      );
      expect(keyedRefs).toEqual([
        `${keyedAt}/$defs/a~1b`,
        `${keyedAt}/$defs/~0x`,
        `${keyedAt}/$defs/`,
        `${keyedAt}/prefixItems/0`,
      ]);
      expect(keyedRefs.map((ref) => referenced(document, ref))).toEqual([
        { type: "string" },
        { type: "boolean" },
        { type: "null" },
        { type: "number" },
      ]);
      expect(getCodes(diagnostics).filter((code) => code !== "missing-response")).toEqual([]);

      const post = document.paths["/tree"]!.post!;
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

        expect(document.paths["/tags"]!.get!.parameters).toEqual([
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
        const missing = {
          type: "object",
          properties: { a: { $ref: "#tag" } },
          default: { ...tag },
        };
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

        const operation = document.paths["/d"]!.post!;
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
        const unresolvable = {
          type: "object",
          properties: {
            missing: dangling.properties.a,
            undecodable: { $ref: "#%E0%A4%A" },
            deep: { $ref: "#/properties/zz" },
            anchor: { $ref: "#nope" },
            leadingZero: { $ref: "#/prefixItems/01" },
            length: { $ref: "#/prefixItems/length" },
            inherited: { $ref: "#/constructor" },
            character: { $ref: "#/type/0" },
            external: { $ref: "https://example.com/schema" },
          },
          prefixItems: [{ type: "string" }, { type: "number" }],
        };
        const endpoint = defineEndpoint({
          method: "POST",
          raw: {
            body: { "application/json": unresolvable },
            response: { 200: { "application/json": dangling } },
          },

          handler: async (event) => {
            await event.req.arrayBuffer();
            return Response.json({ a: "a" });
          },
        });

        const { document, diagnostics } = await generate([{ route: "/d", handler: endpoint }]);

        const response = document.paths["/d"]!.post!.responses!["200"] as ResponseObject;
        const bodyAt = "/paths/~1d/post/requestBody/content/application~1json/schema";
        expect(bodySchemaOf(document, "/d")).toEqual({
          type: "object",
          properties: {
            missing: { type: "string" },
            undecodable: {},
            deep: {},
            anchor: {},
            leadingZero: {},
            length: {},
            inherited: {},
            character: {},
            external: { $ref: "https://example.com/schema" },
          },
          prefixItems: [{ type: "string" }, { type: "number" }],
        });
        const content = response.content!["application/json"] as MediaTypeObject;
        expect(content.schema).toEqual(documented);
        expect(diagnostics).toEqual([
          ...[
            "#/$defs/nope",
            "#%E0%A4%A",
            "#/properties/zz",
            "#nope",
            "#/prefixItems/01",
            "#/prefixItems/length",
            "#/constructor",
            "#/type/0",
          ].map((ref) => unresolvedRef(ref, { route: "/d", pointer: bodyAt })),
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

        expect(document.paths["/d"]!.get!.parameters).toEqual([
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

          handler: (event) => {
            event.res.headers.set("etag", '"v1"');
            return null;
          },
        });

        const { document, diagnostics } = await generate([{ route: "/d", handler: endpoint }], {
          hooks: { schema: (_, { part }) => (part === "headers" ? dangling : undefined) },
        });

        const response = document.paths["/d"]!.get!.responses!["200"] as ResponseObject;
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
      const Filter: z.ZodType = z.object({
        name: z.string(),
        get or() {
          return z.array(Filter).optional();
        },
      });

      it("are left out, keeping their siblings", async () => {
        const endpoint = defineEndpoint({
          method: "GET",
          validate: {
            query: z.object({ f: Filter }),
            response: { 200: { headers: z.object({ f: z.string() }), body: z.null() } },
          },

          handler: (event) => {
            event.res.headers.set("f", "a");
            return null;
          },
        });

        const { document, diagnostics } = await generate([{ route: "/r", handler: endpoint }], {
          hooks: { schema: (_, { part }) => (part === "headers" ? filter : undefined) },
        });

        const operation = document.paths["/r"]!.get!;
        const response = operation.responses!["200"] as ResponseObject;
        expect(operation.parameters).toEqual([
          {
            name: "f",
            in: "query",
            required: true,
            schema: {
              type: "object",
              properties: { name: { type: "string" }, or: { type: "array", items: {} } },
              required: ["name"],
            },
          },
        ]);
        expect(response.headers).toEqual({
          f: { schema: { type: "object", properties: { or: { description: "Another filter" } } } },
        });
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
            302: { headers: z.object({ location: z.string().min(1) }) },
          },
        },

        handler: (event) => {
          event.res.headers.set("etag", '"v1"');
          return { id: 1 };
        },
      });

      const { document } = await generate([{ route: "/item", handler: endpoint }]);

      const responses = document.paths["/item"]!.get!.responses as Record<string, ResponseObject>;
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
              // @ts-expect-error: h3 derives the content-type response header from the body
              headers: z.object({ "content-type": z.string(), "etag": z.string() }),
              body: z.object({ id: z.number() }),
            },
            202: { headers: z.record(z.string(), z.string()) },
          },
        },

        // @ts-expect-error: the handler of a refused definition
        handler: (event) => {
          event.res.headers.set("etag", '"v1"');
          return { id: 1 };
        },
      });

      const { document, diagnostics } = await generate([{ route: "/item", handler: endpoint }]);

      const responses = document.paths["/item"]!.get!.responses as Record<string, ResponseObject>;
      expect(Object.keys(responses["200"]!.headers!)).toEqual(["etag"]);
      expect(responses["202"]!.headers).toBeUndefined();
      expect(diagnostics.map(({ code, severity }) => `${severity} ${code}`)).toEqual(
        expect.arrayContaining([
          "info response-header-ignored",
          "warning response-headers-unsupported",
        ]),
      );
      expect(
        diagnostics
          .filter((d) => d.code.startsWith("response-header"))
          .map(({ pointer, message }) => [pointer, message]),
      ).toEqual([
        [
          "/paths/~1item/get/responses/200/headers",
          "response header 'content-type' for 200 is not documented, which OpenAPI ignores for it",
        ],
        [
          "/paths/~1item/get/responses/202/headers",
          "the response headers schema for 202 has no properties, which response headers need: it is not documented",
        ],
      ]);
    });
  });
  describe("components", () => {
    const generate = createGenerator({ diagnostics: { "missing-response": "off" } });

    const userSchema = {
      type: "object",
      properties: { id: { type: "string" } },
      required: ["id"],
    };

    it("hoists a marked top-level schema of every vendor", async () => {
      const { document, diagnostics } = await generate(
        [
          {
            route: "/zod",
            handler: definePost(z.object({ id: z.string() }).meta({ openapiRef: "User" })),
          },
          {
            route: "/valibot",
            handler: definePost(
              v.pipe(v.object({ id: v.string() }), v.metadata({ [OPENAPI_REF_KEY]: "User" })),
            ),
          },
          {
            route: "/arktype",
            handler: definePost(type({ id: "string" }).configure({ openapiRef: "User" })),
          },
        ],
        { jsonSchema: { valibot: toValibotJSONSchema } },
      );

      for (const path of ["/zod", "/valibot", "/arktype"]) {
        expect(document.paths[path]!.post!.requestBody).toEqual({
          required: true,
          content: { "application/json": { schema: toRef("User") } },
        });
      }

      expect(document.components!.schemas!.User).toEqual(userSchema);
      expect(diagnostics).toEqual([]);
    });

    it("hoists marked properties, array items and union members, each use a reference", async () => {
      const User = z.object({ id: z.string() }).meta({ openapiRef: "User" });
      const endpoint = definePost(
        z.object({
          author: User,
          reviewer: User,
          watchers: z.array(User),
          owner: z.union([User, z.null()]),
        }),
      );

      const { document, diagnostics } = await generate([{ route: "/issues", handler: endpoint }]);

      expect(document.paths["/issues"]!.post!.requestBody).toEqual({
        required: true,
        content: {
          "application/json": {
            schema: {
              type: "object",
              properties: {
                author: toRef("User"),
                reviewer: toRef("User"),
                watchers: { type: "array", items: toRef("User") },
                owner: { anyOf: [toRef("User"), { type: "null" }] },
              },
              required: ["author", "reviewer", "watchers", "owner"],
            },
          },
        },
      });
      expect(document.components!.schemas!.User).toEqual(userSchema);
      expect(diagnostics).toEqual([]);
    });

    it("hoists components nested in components", async () => {
      const Address = type({ city: "string" }).configure({ openapiRef: "Address" });
      const User = type({ address: Address }).configure({ openapiRef: "User" });

      const { document } = await generate([
        { route: "/users", handler: definePost(type({ user: User })) },
      ]);

      expect(document.components!.schemas).toEqual({
        Address: { type: "object", properties: { city: { type: "string" } }, required: ["city"] },
        HTTPError: expect.any(Object),
        InternalServerError: expect.any(Object),
        User: { type: "object", properties: { address: toRef("Address") }, required: ["address"] },
        ValidationError: expect.any(Object),
      });
    });

    it("names the component of a schema marked by a sibling of its reference, unless it names itself", async () => {
      const endpoint = defineEndpoint({
        method: "GET",
        raw: {
          response: {
            200: {
              "application/x-ndjson": {
                type: "object",
                properties: {
                  tag: { $ref: "#/$defs/T", openapiRef: "Tag", description: "Tag" },
                  label: { $ref: "#/$defs/L", openapiRef: "Alias" },
                },
                $defs: { T: { type: "string" }, L: { type: "string", openapiRef: "Label" } },
              },
            },
          },
        },

        handler: () =>
          new Response(new ReadableStream(), {
            headers: { "content-type": "application/x-ndjson" },
          }),
      });

      const { document } = await generate([{ route: "/events", handler: endpoint }]);

      expect(document.paths["/events"]!.get!.responses!["200"]).toEqual({
        content: {
          "application/x-ndjson": {
            itemSchema: {
              type: "object",
              properties: { tag: { ...toRef("Tag"), description: "Tag" }, label: toRef("Label") },
            },
          },
        },
      });
      expect(document.components!.schemas).toMatchObject({
        Label: { type: "string" },
        Tag: { type: "string" },
      });
      expect(document.components!.schemas).not.toHaveProperty("Alias");
    });

    describe("recursive schemas", () => {
      const tree = {
        type: "object",
        properties: { name: { type: "string" }, children: { type: "array", items: toRef("Node") } },
        required: ["name", "children"],
      };

      it("reference their own component, from zod", async () => {
        const Node: z.ZodType = z
          .object({
            name: z.string(),
            get children() {
              return z.array(Node);
            },
          })
          .meta({ openapiRef: "Node" });

        const { document } = await generate([
          { route: "/root", handler: definePost(Node) },
          { route: "/nested", handler: definePost(z.object({ tree: Node })) },
        ]);

        expect(document.paths["/root"]!.post!.requestBody).toMatchObject({
          content: { "application/json": { schema: toRef("Node") } },
        });
        expect(document.paths["/nested"]!.post!.requestBody).toMatchObject({
          content: {
            "application/json": {
              schema: { type: "object", properties: { tree: toRef("Node") }, required: ["tree"] },
            },
          },
        });
        expect(document.components!.schemas!.Node).toEqual(tree);
      });

      it("reference their own component, from valibot", async () => {
        const Node: v.GenericSchema = v.pipe(
          v.object({ name: v.string(), children: v.array(v.lazy(() => Node)) }),
          v.metadata({ openapiRef: "Node" }),
        );

        const { document, diagnostics } = await generate(
          [{ route: "/nested", handler: definePost(v.object({ tree: Node })) }],
          { jsonSchema: { valibot: toValibotJSONSchema } },
        );

        expect(document.paths["/nested"]!.post!.requestBody).toEqual({
          required: true,
          content: {
            "application/json": {
              schema: { type: "object", properties: { tree: toRef("Node") }, required: ["tree"] },
            },
          },
        });
        expect(document.components!.schemas!.Node).toEqual(tree);
        expect(diagnostics).toEqual([]);
      });

      it("carry the unmarked definitions they cycle through, from arktype", async () => {
        const Node = scope({ node: { name: "string", children: "node[]" } })
          .export()
          .node.configure({ openapiRef: "Node" });

        const { document, diagnostics } = await generate([
          { route: "/nested", handler: definePost(type({ tree: Node })) },
        ]);

        const component = document.components!.schemas!.Node as Record<string, any>;
        expect(component).toMatchObject({
          type: "object",
          properties: { name: { type: "string" } },
        });
        expect(JSON.stringify(component)).not.toContain("openapiRef");

        const pointer = component.properties.children.$ref as string;
        expect(pointer).toMatch(/^#\/components\/schemas\/Node\/\$defs\/[\w]+$/);

        const childrenDef = component.$defs[pointer.split("/").at(-1)!];
        expect(childrenDef).toMatchObject({ type: "array", items: { $ref: expect.any(String) } });
        expect(childrenDef.items.$ref).toMatch(/^#\/components\/schemas\/Node\/\$defs\/[\w]+$/);

        expect(JSON.stringify(document.paths["/nested"]!.post!.requestBody!)).toContain(
          '"$ref":"#/components/schemas/Node"',
        );
        expect(diagnostics).toEqual([]);
      });

      it("carry the unmarked definitions a component refers to into it, named apart from its own", async () => {
        const Folder: z.ZodType = z.object({
          get files() {
            return z.array(
              z
                .object({
                  get folder() {
                    return Folder;
                  },
                })
                .meta({ openapiRef: "File" }),
            );
          },
        });

        const rawFolder = {
          type: "object",
          properties: {
            files: {
              type: "array",
              items: {
                openapiRef: "RawFile",
                type: "object",
                properties: {
                  folder: { $ref: "#" },
                  siblings: { $ref: "#/properties/files" },
                  kind: { $ref: "#/properties/files/items/$defs/root" },
                },
                $defs: { root: { type: "string" } },
              },
            },
          },
        };

        const { document } = await generate([
          { route: "/folders", handler: definePost(Folder) },
          { route: "/raw", handler: rawPost(rawFolder) },
        ]);

        expect(document.components!.schemas!.RawFile).toEqual({
          type: "object",
          properties: {
            folder: toRef("RawFile/$defs/root_2"),
            siblings: toRef("RawFile/$defs/properties.files"),
            kind: toRef("RawFile/$defs/root"),
          },
          $defs: {
            "root": { type: "string" },
            "root_2": {
              type: "object",
              properties: { files: { type: "array", items: toRef("RawFile") } },
            },
            "properties.files": { type: "array", items: toRef("RawFile") },
          },
        });
        expect(document.paths["/folders"]!.post!.requestBody).toMatchObject({
          content: {
            "application/json": {
              schema: { properties: { files: { type: "array", items: toRef("File") } } },
            },
          },
        });
        expect(JSON.stringify(document.paths)).not.toContain(
          "#/paths/~1folders/post/requestBody/content/application~1json/schema/",
        );
        expect(document.components!.schemas!.File).toEqual({
          type: "object",
          properties: { folder: { $ref: "#/components/schemas/File/$defs/root" } },
          required: ["folder"],
          $defs: {
            root: {
              type: "object",
              properties: { files: { type: "array", items: toRef("File") } },
              required: ["files"],
            },
          },
        });
      });
    });

    describe("directions", () => {
      const User = z.object({ id: z.string() }).meta({ openapiRef: "User" });
      const Users = z.array(User).meta({ openapiRef: "Users" });

      it("share one component when input and output agree, whatever their key order", async () => {
        const ArkUser = type({ id: "string" }).configure({ openapiRef: "User" });
        const endpoint = defineEndpoint({
          method: "POST",
          validate: { body: ArkUser, response: ArkUser },

          handler: async (event) => event.validated.body(),
        });
        const point = {
          openapiRef: "Point",
          type: "object",
          properties: { x: { type: "number" }, y: { type: "number" } },
        };
        const reordered = {
          properties: { y: { type: "number" }, x: { type: "number" } },
          type: "object",
          openapiRef: "Point",
        };
        const points = defineEndpoint({
          method: "POST",
          raw: {
            body: { "application/json": point },
            response: { 200: { "application/json": reordered } },
          },

          handler: async (event) => Response.json(await event.req.json()),
        });

        const { document, diagnostics } = await generate([
          { route: "/users", handler: endpoint },
          { route: "/points", handler: points },
        ]);

        const operation = document.paths["/users"]!.post!;
        expect(operation.requestBody).toMatchObject({
          content: { "application/json": { schema: toRef("User") } },
        });
        expect(operation.responses!["200"]).toEqual({
          content: { "application/json": { schema: toRef("User") } },
        });
        expect(document.paths["/points"]!.post!.responses!["200"]).toEqual({
          content: { "application/json": { schema: toRef("Point") } },
        });
        expect(document.components!.schemas!.User).toEqual(userSchema);
        expect(document.components!.schemas!.Point).toEqual({
          type: "object",
          properties: { x: { type: "number" }, y: { type: "number" } },
        });
        expect(diagnostics).toEqual([]);
      });

      it("split into Input and Output components when they differ, with what refers to them, the output claimed first or not", async () => {
        const Page = z.object({ users: Users }).meta({ openapiRef: "Page" });
        const listPage = defineEndpoint({
          method: "GET",
          validate: { response: Page },

          handler: () => ({ users: [] }),
        });
        const endpoint = defineEndpoint({
          method: "POST",
          validate: { body: Page, response: Users },

          handler: async (event) => (await event.validated.body()).users,
        });

        const { document, diagnostics } = await generate([
          { route: "/pages", handler: listPage },
          { route: "/users", handler: endpoint },
        ]);

        const operation = document.paths["/users"]!.post!;
        expect(document.paths["/pages"]!.get!.responses!["200"]).toEqual({
          content: { "application/json": { schema: toRef("PageOutput") } },
        });
        expect(operation.requestBody).toMatchObject({
          content: { "application/json": { schema: toRef("PageInput") } },
        });
        expect(operation.responses!["200"]).toEqual({
          content: { "application/json": { schema: toRef("UsersOutput") } },
        });

        const schemas = document.components!.schemas!;
        expect(schemas.UserInput).toEqual(userSchema);
        expect(schemas.UserOutput).toEqual({ ...userSchema, additionalProperties: false });
        expect(schemas.UsersInput).toEqual({ type: "array", items: toRef("UserInput") });
        expect(schemas.UsersOutput).toEqual({ type: "array", items: toRef("UserOutput") });
        expect(schemas.PageInput).toEqual({
          type: "object",
          properties: { users: toRef("UsersInput") },
          required: ["users"],
        });
        expect(schemas.PageOutput).toEqual({
          type: "object",
          properties: { users: toRef("UsersOutput") },
          required: ["users"],
          additionalProperties: false,
        });
        expect(schemas).not.toHaveProperty("User");
        expect(schemas).not.toHaveProperty("Users");
        expect(schemas).not.toHaveProperty("Page");
        expect(diagnostics).toEqual([]);
      });

      it("keep one component for a single direction", async () => {
        const { document } = await generate([{ route: "/users", handler: definePost(Users) }]);

        expect(document.components!.schemas).toMatchObject({
          User: userSchema,
          Users: { type: "array", items: toRef("User") },
        });
      });
    });

    describe("local references", () => {
      it("resolve an anchor inside the component", async () => {
        const tagged = { type: "string" };
        const Thing = {
          openapiRef: "Thing",
          type: "object",
          properties: { a: { $ref: "#tag" } },
          $defs: { Tag: { $anchor: "tag", ...tagged } },
        };

        const { document, diagnostics } = await generate([
          { route: "/a", handler: rawPost(Thing) },
        ]);

        const component = document.components!.schemas!.Thing as Record<string, any>;
        expect(component.properties.a.$ref).toBe("#/components/schemas/Thing/$defs/Tag");
        expect(referenced(document, component.properties.a.$ref)).toEqual(tagged);
        expect(diagnostics).toEqual([]);
      });

      it("leave out a reference resolving to nothing, keeping its siblings", async () => {
        const Thing = {
          openapiRef: "Thing",
          type: "object",
          properties: { a: { $ref: "#/$defs/nope", type: "string" } },
        };

        const { document, diagnostics } = await generate([
          { route: "/a", handler: rawPost(Thing) },
        ]);

        expect(document.components!.schemas!.Thing).toEqual({
          type: "object",
          properties: { a: { type: "string" } },
        });
        expect(diagnostics).toEqual([
          {
            code: "schema-ref-unresolved",
            severity: "warning",
            route: "/a",
            method: "POST",
            pointer: "/paths/~1a/post/requestBody/content/application~1json/schema",
            message:
              "the schema references '#/$defs/nope', which resolves to nothing: the reference is left out",
          },
        ]);
      });
    });

    describe("conflicts", () => {
      const First = z.object({ id: z.string() }).meta({ openapiRef: "User" });
      const Second = z.object({ name: z.string() }).meta({ openapiRef: "User" });

      it("keep the first schema of a name and report each later operation claiming another once", async () => {
        const Third = z.object({ email: z.string() }).meta({ openapiRef: "User" });

        const { document, diagnostics } = await generate([
          { route: "/a", handler: definePost(First) },
          { route: "/b", handler: definePost(z.object({ second: Second, third: Third })) },
        ]);

        expect(document.components!.schemas!.User).toEqual(userSchema);
        expect(document.paths["/b"]!.post!.requestBody).toMatchObject({
          content: {
            "application/json": {
              schema: { properties: { second: toRef("User"), third: toRef("User") } },
            },
          },
        });
        expect(diagnostics).toEqual([
          {
            code: "component-conflict",
            severity: "error",
            route: "/b",
            method: "POST",
            pointer: "/paths/~1b/post/requestBody/content/application~1json/schema",
            message:
              "the schema of component 'User' differs from the one POST /a documents first, which it refers to",
          },
        ]);
      });

      it("are silenced by a base component of the same name, which wins", async () => {
        const { document, diagnostics } = await generate(
          [
            { route: "/a", handler: definePost(First) },
            { route: "/b", handler: definePost(Second) },
            {
              route: "/c",
              handler: defineEndpoint({
                method: "GET",
                validate: { response: First },

                handler: () => ({ id: "a" }),
              }),
            },
          ],
          { document: { info, components: { schemas: { User: { type: "object" } } } } },
        );

        expect(document.components!.schemas!.User).toEqual({ type: "object" });
        expect(document.paths["/c"]!.get!.responses!["200"]).toEqual({
          content: { "application/json": { schema: toRef("User") } },
        });
        expect(diagnostics).toEqual([]);
      });

      it("are reported between a name and the split variant of another", async () => {
        const Input = z.object({ other: z.string() }).meta({ openapiRef: "UserInput" });

        const { document, diagnostics } = await generate([
          {
            route: "/a",
            handler: defineEndpoint({
              method: "POST",
              validate: { body: First, response: First },

              handler: () => ({ id: "a" }),
            }),
          },
          { route: "/b", handler: definePost(Input) },
        ]);

        expect(document.components!.schemas!.UserInput).toEqual(userSchema);
        expect(diagnostics.map((d) => [d.code, d.route, d.message])).toEqual([
          [
            "component-conflict",
            "/b",
            "component 'UserInput' names both this schema and the input of 'User', which POST /a documents first with an input and an output that differ",
          ],
        ]);
      });

      it("are reported between the split variant of a name and an earlier name", async () => {
        const Input = z.object({ other: z.string() }).meta({ openapiRef: "UserInput" });

        const { document, diagnostics } = await generate([
          { route: "/a", handler: definePost(Input) },
          {
            route: "/b",
            handler: defineEndpoint({
              method: "POST",
              validate: { body: First, response: First },

              handler: () => ({ id: "a" }),
            }),
          },
        ]);

        expect(document.components!.schemas!.UserInput).toEqual({
          type: "object",
          properties: { other: { type: "string" } },
          required: ["other"],
        });
        expect(diagnostics.map((d) => [d.code, d.route, d.message])).toEqual([
          [
            "component-conflict",
            "/b",
            "component 'UserInput' names both the input of 'User', whose input and output differ, and the schema POST /a documents first",
          ],
        ]);
      });

      it("are reported between a manual name and the split variant of another", async () => {
        const { document, diagnostics } = await generate(
          [
            {
              route: "/a",
              handler: defineEndpoint({
                method: "POST",
                validate: { body: First, response: First },

                handler: () => ({ id: "a" }),
              }),
            },
          ],
          { document: { info, components: { schemas: { UserInput: { type: "string" } } } } },
        );

        expect(document.components!.schemas!.UserInput).toEqual({ type: "string" });
        expect(diagnostics.map((d) => [d.code, d.route, d.message])).toEqual([
          [
            "component-conflict",
            "/a",
            "component 'UserInput' names both a manual schema and the input of 'User', which this operation documents with an input and an output that differ",
          ],
        ]);
      });

      it("are dropped when a layer replaces the conflicting schema", async () => {
        const replaced = defineEndpoint({
          method: "POST",
          openapi: {
            requestBody: { content: { "application/json": { schema: { type: "object" } } } },
          },
          validate: { body: Second },

          handler: () => null,
        });

        const { diagnostics } = await generate([
          { route: "/a", handler: definePost(First) },
          { route: "/b", handler: replaced },
        ]);

        expect(diagnostics).toEqual([]);
      });
    });

    it("references a schema named by a valid component key", async () => {
      const { document, diagnostics } = await generate([
        {
          route: "/a",
          handler: definePost(z.object({ id: z.string() }).meta({ openapiRef: "a.b-c_1" })),
        },
      ]);

      expect(document.paths["/a"]!.post!.requestBody).toEqual({
        required: true,
        content: { "application/json": { schema: toRef("a.b-c_1") } },
      });
      expect(document.components!.schemas!["a.b-c_1"]).toEqual(userSchema);
      expect(diagnostics).toEqual([]);
    });

    it.each(["My User", "a/b", "é", ""])(
      "inlines a schema named %j, which is not a valid component key, reporting it",
      async (name) => {
        const { document, diagnostics } = await generate([
          {
            route: "/a",
            handler: definePost(z.object({ id: z.string() }).meta({ openapiRef: name })),
          },
        ]);

        expect(document.paths["/a"]!.post!.requestBody).toEqual({
          required: true,
          content: { "application/json": { schema: userSchema } },
        });
        expect(Object.keys(document.components!.schemas!)).not.toContain(name);
        expect(diagnostics).toEqual([
          {
            code: "component-name-invalid",
            severity: "error",
            route: "/a",
            method: "POST",
            pointer: "/paths/~1a/post/requestBody/content/application~1json/schema",
            message: `'${name}' is not a component name, which matches ^[a-zA-Z0-9.\\-_]+$: its schema is inlined`,
          },
        ]);
      },
    );

    it("leaves marks in data keywords and nested $id resources alone, reading the keys of subschema maps as names", async () => {
      const mark = (name: string) => ({ type: "string", openapiRef: name });
      const data = {
        const: mark("Const"),
        enum: [mark("Enum")],
        default: mark("Default"),
        examples: [mark("Examples")],
        example: mark("Example"),
      };
      const identified = { $id: "https://example.com/identified", ...mark("Identified") };
      const body = {
        type: "object",
        properties: { data, identified, example: mark("P") },
        patternProperties: { example: mark("PP") },
        dependentSchemas: { example: mark("D") },
        definitions: { example: mark("F") },
        items: { $defs: { example: mark("S") } },
      };

      const { document, diagnostics } = await generate([{ route: "/a", handler: rawPost(body) }]);

      expect(bodySchemaOf(document, "/a")).toEqual({
        type: "object",
        properties: { data, identified, example: toRef("P") },
        patternProperties: { example: toRef("PP") },
        dependentSchemas: { example: toRef("D") },
        definitions: { example: toRef("F") },
        items: { $defs: { example: toRef("S") } },
      });
      expect(Object.keys(document.components!.schemas!)).toEqual([
        "D",
        "F",
        "HTTPError",
        "InternalServerError",
        "P",
        "PP",
        "S",
      ]);
      expect(diagnostics).toEqual([]);
    });

    it("references marked parameter properties", async () => {
      const Status = z.enum(["open", "closed"]).meta({ openapiRef: "Status" });
      const endpoint = defineEndpoint({
        method: "GET",
        validate: {
          params: z.object({ id: z.string().meta({ openapiRef: "IssueId" }) }),
          query: z
            .object({ status: Status, previous: Status.optional() })
            .meta({ openapiRef: "Query" }),
          headers: z.object({ "x-status": Status }),
        },

        handler: () => [],
      });

      const { document, diagnostics } = await generate([
        { route: "/issues/:id", handler: endpoint },
      ]);

      expect(document.paths["/issues/{id}"]!.get!.parameters).toEqual([
        { name: "id", in: "path", required: true, schema: toRef("IssueId") },
        { name: "status", in: "query", required: true, schema: toRef("Status") },
        { name: "previous", in: "query", schema: toRef("Status") },
        { name: "x-status", in: "header", required: true, schema: toRef("Status") },
      ]);
      expect(document.components!.schemas).toMatchObject({
        IssueId: { type: "string" },
        Status: { type: "string", enum: ["open", "closed"] },
      });
      expect(document.components!.schemas).not.toHaveProperty("Query");
      expect(diagnostics).toEqual([]);
    });

    it("references marked stream item schemas", async () => {
      const event = {
        type: "object",
        properties: { n: { type: "integer" } },
        openapiRef: "Event",
      };
      const endpoint = defineEndpoint({
        method: "POST",
        raw: {
          body: { "application/jsonl": event },
          response: { 200: { "text/event-stream": event, "application/json": event } },
        },

        handler: () => new ReadableStream(),
      });

      const { document } = await generate([{ route: "/events", handler: endpoint }]);

      const operation = document.paths["/events"]!.post!;
      expect(operation.requestBody).toMatchObject({
        content: { "application/jsonl": { itemSchema: toRef("Event") } },
      });
      expect(operation.responses!["200"]).toEqual({
        content: {
          "text/event-stream": { itemSchema: toRef("Event") },
          "application/json": { schema: toRef("Event") },
        },
      });
      expect(document.components!.schemas!.Event).toEqual({
        type: "object",
        properties: { n: { type: "integer" } },
      });
    });

    it("passes the metadata key to the schema hook", async () => {
      const refs: unknown[] = [];

      await generate(
        [
          {
            route: "/a",
            handler: definePost(z.object({ id: z.string() }).meta({ openapiRef: "User" })),
          },
        ],
        {
          hooks: { schema: (schema) => void refs.push(schema.openapiRef) },
        },
      );

      expect(refs).toEqual(["User"]);
    });
  });
});

interface ResponseBodyCase {
  readonly name: string;
  readonly status?: number;
  readonly schema: StandardSchemaV1;
  /** Each value the handler returns, with the media type h3 sends it with, `undefined` for an empty body. */
  readonly sent: readonly [value: unknown, mediaType: string | undefined][];
  readonly documented: ResponseObject;
  /** The codes of the diagnostics the document reports, none by default. */
  readonly reported?: readonly string[];
}

/** `schema`, converting to `output` in both directions. */
function withJSONSchema(
  schema: StandardSchemaV1,
  output: Record<string, unknown>,
): StandardSchemaV1 {
  const jsonSchema = { input: () => output, output: () => output };
  return { "~standard": { ...schema["~standard"], jsonSchema } } as StandardSchemaV1;
}

function getCodes(diagnostics: Diagnostic[]): string[] {
  return diagnostics.map((diagnostic) => diagnostic.code);
}

function getSummaries({ document }: GeneratedOpenAPIDocument) {
  return Object.fromEntries(
    Object.entries(document.paths).map(([path, pathItem]) => [path, pathItem.get!.summary]),
  );
}

function defineGet(openapi: OpenAPIOperationOverride) {
  return defineEndpoint({ method: "GET", openapi, handler: () => "" });
}

function readBodies(app: H3, paths: string[]): Promise<string[]> {
  return Promise.all(paths.map(async (path) => (await app.request(path)).text()));
}

/** Generates the document of a POST endpoint validating `validate`, with valibot conversion. */
async function generateRequestBody(
  validate: { body: StandardSchemaV1 | Readonly<Record<MediaType, StandardSchemaV1>> },
  { openapi }: { openapi?: OpenAPIOperationOverride } = {},
) {
  const endpoint = defineEndpoint({
    method: "POST",
    openapi,
    validate,

    handler: () => null,
  });

  const { document, diagnostics } = await generate([{ route: "/issues", handler: endpoint }], {
    jsonSchema: { valibot: toValibotJSONSchema },
  });

  return { requestBody: document.paths["/issues"]!.post!.requestBody, diagnostics };
}

async function readBodylessStatus(endpoint: AnyEndpoint): Promise<number> {
  return (await endpoint.fetch(new Request("http://localhost/", { method: "POST" }))).status;
}

function toRef(name: string) {
  return { $ref: `#/components/schemas/${name}` };
}

function definePost(body: StandardSchemaV1) {
  return defineEndpoint({
    method: "POST",
    validate: { body },

    handler: async (event) => {
      await event.validated.body();
      return null;
    },
  });
}

function rawPost(schema: Record<string, unknown>) {
  return defineEndpoint({
    method: "POST",
    raw: { body: { "application/json": schema } },

    handler: async (event) => {
      await event.req.arrayBuffer();
      return null;
    },
  });
}

function generateRaw(
  bodies: [route: string, schema: Record<string, unknown>][],
): Promise<GeneratedOpenAPIDocument> {
  const entries = bodies.map(([route, schema]) => ({ route, handler: rawPost(schema) }));
  return generate(entries, { diagnostics: { "missing-response": "off" } });
}

function bodySchemaOf(
  document: GeneratedOpenAPIDocument["document"],
  route: string,
): Record<string, any> {
  const body = document.paths[route]!.post!.requestBody as RequestBodyObject;

  const content = body.content["application/json"] as MediaTypeObject;

  return content.schema as Record<string, any>;
}

/** The value a local `$ref` of the document points to, `undefined` when there is none. */
function referenced(document: GeneratedOpenAPIDocument["document"], ref: string): unknown {
  const segments = decodeURI(ref.slice(2)).split("/");
  let node: unknown = document;

  for (const segment of segments) {
    const key = segment.replaceAll("~1", "/").replaceAll("~0", "~");
    if (typeof node !== "object" || node === null || !Object.hasOwn(node, key)) return undefined;
    node = (node as Record<string, unknown>)[key];
  }

  return node;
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
