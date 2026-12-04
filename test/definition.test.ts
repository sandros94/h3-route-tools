import { type } from "arktype";
import { H3, defineHandler } from "h3";
import type { HTTPMethod, Middleware } from "h3";
import { describe, expect, it, vi } from "vitest";
import { z } from "zod";

import { defineEndpoint, getEndpointDefinition } from "../src/index.ts";
import type { OperationDefinition } from "../src/index.ts";
import { Params } from "./fixtures/issue-api.ts";

const Query = z.object({ limit: z.coerce.number().default(20) });
const Headers = z.object({ "x-tenant": z.string() });
const Body = z.object({ title: z.string() });
const Issue = z.object({ id: z.number(), title: z.string() });
const NotFound = type({ message: "string" });

const auth: Middleware = () => {};
const audit: Middleware = () => {};

describe("defineEndpoint", () => {
  describe("single form", () => {
    it("attaches a frozen definition as an own `~endpoint` property", () => {
      const handler = () => "ok";
      const endpoint = defineEndpoint({ handler });

      const definition = getEndpointDefinition(endpoint);

      expect(definition).toEqual({
        version: 1,
        form: "single",
        method: undefined,
        operations: { "*": { openapi: [], middleware: [], handler } },
      });
      expect(definition).toBe(endpoint["~endpoint"]);
      expect(Object.getOwnPropertyDescriptor(endpoint, "~endpoint")).toMatchObject({
        enumerable: true,
        writable: false,
        configurable: false,
      });
    });

    it("normalizes the method to an uppercase list", () => {
      const definition = getEndpointDefinition(defineEndpoint({ method: "get", handler: () => 1 }));

      expect(definition.method).toEqual(["GET"]);
      expect(Object.keys(definition.operations)).toEqual(["GET"]);
    });

    it("shares one operation across every method of a list", () => {
      const definition = getEndpointDefinition(
        defineEndpoint({ method: ["GET", "query"], handler: () => 1 }),
      );

      expect(definition.method).toEqual(["GET", "QUERY"]);
      expect(definition.operations.GET).toBe(definition.operations.QUERY);
    });

    it("keeps every declared part", () => {
      const onError = () => ({ status: 422 });
      const handler = () => new ReadableStream();
      const raw = { response: { 200: { "text/event-stream": true } } } as const;
      const openapi = { operationId: "createIssue" };

      const definition = getEndpointDefinition(
        defineEndpoint({
          method: "POST",
          openapi,
          validate: { params: Params, query: Query, headers: Headers, body: Body, onError },
          raw,

          middleware: [auth, audit],

          handler,
        }),
      );
      const operation = definition.operations.POST;

      expect(operation).toEqual({
        params: Params,
        query: Query,
        headers: Headers,
        body: { "application/json": Body },
        raw,
        onError,
        openapi: [openapi],
        middleware: [auth, audit],
        handler,
      });
      expect(operation.params).toBe(Params);
      expect(operation.openapi[0]).toBe(openapi);
    });

    it("takes a bare body as JSON and a bare response as status 200", () => {
      const { operations } = getEndpointDefinition(
        defineEndpoint({
          validate: { body: Body, response: Issue },

          handler: () => ({ id: 1, title: "" }),
        }),
      );

      expect(operations["*"].body).toEqual({ "application/json": Body });
      expect(operations["*"].response).toEqual({ 200: Issue });
    });

    it("copies media-type and status maps", () => {
      const body = { "application/json": Body, "multipart/form-data": Body };
      const response = { 200: Issue, 404: NotFound };

      const { operations } = getEndpointDefinition(
        defineEndpoint({
          validate: { body, response },

          handler: () => ({ message: "Not found" }),
        }),
      );

      expect(operations["*"].body).toEqual(body);
      expect(operations["*"].body).not.toBe(body);
      expect(operations["*"].response).toEqual(response);
      expect(Object.isFrozen(body)).toBe(false);
    });

    it("freezes everything it builds and nothing it was given", () => {
      const openapi = { tags: ["issues"] };

      const definition = getEndpointDefinition(
        defineEndpoint({
          method: "POST",
          openapi,
          validate: { body: Body, response: { 201: Issue } },
          raw: { body: { "application/jsonl": true }, response: { 200: { "text/plain": true } } },

          middleware: [auth],

          handler: () => ({ id: 1, title: "" }),
        }),
      );
      const operation = definition.operations.POST;

      for (const built of [
        definition,
        definition.method,
        definition.operations,
        operation,
        operation.body,
        operation.response,
        operation.openapi,
        operation.middleware,
        operation.raw,
        operation.raw?.body,
        operation.raw?.response,
        operation.raw?.response?.[200],
      ]) {
        expect(Object.isFrozen(built)).toBe(true);
      }
      expect(Object.isFrozen(openapi)).toBe(false);
    });

    it("is an h3 handler with `fetch` that every registration keeps", () => {
      const endpoint = defineEndpoint({ method: "GET", handler: () => 1 });

      const definition = getEndpointDefinition(endpoint);

      expect(endpoint.fetch).toBeTypeOf("function");
      expect(defineHandler(endpoint)).toBe(endpoint);

      const app = new H3().get("/a", endpoint).all("/b", endpoint);

      expect(app["~routes"].map((route) => getEndpointDefinition(route.handler))).toEqual([
        definition,
        definition,
      ]);
    });
  });

  describe("multi form", () => {
    it("keys operations by method slot, in declaration order", () => {
      const definition = getEndpointDefinition(
        defineEndpoint({ delete: { handler: () => null }, get: { handler: () => 1 } }),
      );

      expect(definition.form).toBe("multi");
      expect(definition.method).toEqual(["DELETE", "GET"]);
      expect(Object.keys(definition.operations)).toEqual(["DELETE", "GET"]);
    });

    it("copies the shared params into every operation", () => {
      const get = () => 1;

      const { operations } = getEndpointDefinition(
        defineEndpoint({
          validate: { params: Params },

          get: { validate: { query: Query }, handler: get },
          patch: { validate: { body: Body }, handler: () => 2 },
        }),
      );

      expect(operations.GET).toEqual({
        params: Params,
        query: Query,
        openapi: [],
        middleware: [],
        handler: get,
      });
      expect(operations.PATCH?.params).toBe(Params);
    });

    it("layers the top-level openapi and middleware before the method's", () => {
      const top = { tags: ["issues"] };
      const own = (generated: object) => ({ ...generated, deprecated: true });
      const get = () => 1;
      const remove = () => null;

      const { operations } = getEndpointDefinition(
        defineEndpoint({
          openapi: top,

          middleware: [auth],

          get: { openapi: own, middleware: [audit], handler: get },
          delete: { handler: remove },
        }),
      );

      expect(operations.GET).toEqual({
        openapi: [top, own],
        middleware: [auth, audit],
        handler: get,
      });
      expect(operations.DELETE).toEqual({ openapi: [top], middleware: [auth], handler: remove });
    });
  });

  describe("shared validate", () => {
    const OtherQuery = z.object({ page: z.coerce.number() });
    const OtherHeaders = z.object({ "x-trace": z.string() });
    const Created = z.object({ id: z.number() });

    it("copies the shared query, headers and onError into a method without its own", () => {
      const onError = () => ({ status: 422 });
      const get = () => 1;

      const { operations } = getEndpointDefinition(
        defineEndpoint({
          validate: { params: Params, query: Query, headers: Headers, onError },

          get: { handler: get },
        }),
      );

      expect(operations.GET).toEqual({
        params: Params,
        query: Query,
        headers: Headers,
        onError,
        openapi: [],
        middleware: [],
        handler: get,
      });
    });

    it("lets a method's own query, headers and onError replace the shared ones", () => {
      const shared = () => ({ status: 422 });
      const own = () => ({ status: 400 });

      const { operations } = getEndpointDefinition(
        defineEndpoint({
          validate: { query: Query, headers: Headers, onError: shared },

          get: { handler: () => 1 },
          post: {
            validate: { query: OtherQuery, headers: OtherHeaders, body: Body, onError: own },
            handler: () => 2,
          },
        }),
      );

      expect(operations.POST).toMatchObject({
        query: OtherQuery,
        headers: OtherHeaders,
        body: { "application/json": Body },
        onError: own,
      });
      expect(operations.GET).toMatchObject({ query: Query, headers: Headers, onError: shared });
    });

    it("merges the response per status, the method's schema winning on the same status", () => {
      const { operations } = getEndpointDefinition(
        defineEndpoint({
          validate: { response: { 200: Issue, 404: NotFound } },

          get: { handler: () => ({ id: 1, title: "" }) },
          put: {
            validate: { response: { 200: Created, 201: Issue } },
            handler: () => ({ id: 1 }),
          },
        }),
      );

      expect(operations.GET?.response).toEqual({ 200: Issue, 404: NotFound });
      expect(operations.PUT?.response).toEqual({ 200: Created, 201: Issue, 404: NotFound });
      expect(operations.PUT?.response?.[200]).toBe(Created);
    });

    it("takes a bare response as status 200 on either side", () => {
      const { operations } = getEndpointDefinition(
        defineEndpoint({
          validate: { response: Issue },

          get: { validate: { response: { 404: NotFound } }, handler: () => ({ id: 1, title: "" }) },
          put: { validate: { response: Created }, handler: () => ({ id: 1 }) },
        }),
      );

      expect(operations.GET?.response).toEqual({ 200: Issue, 404: NotFound });
      expect(operations.PUT?.response).toEqual({ 200: Created });
    });

    it("merges a string status key with the same numeric one", () => {
      const { operations } = getEndpointDefinition(
        defineEndpoint({
          validate: { response: { "404": NotFound } },

          get: { validate: { response: { 404: Issue } }, handler: () => ({ id: 1, title: "" }) },
        }),
      );

      expect(operations.GET?.response).toEqual({ 404: Issue });
    });

    it("freezes the merged response and leaves the given ones untouched", () => {
      const shared = { 404: NotFound };
      const own = { 201: Issue };

      const { operations } = getEndpointDefinition(
        defineEndpoint({
          validate: { response: shared },

          post: { validate: { response: own }, handler: () => ({ id: 1, title: "" }) },
        }),
      );

      expect(Object.isFrozen(operations.POST?.response)).toBe(true);
      expect(shared).toEqual({ 404: NotFound });
      expect(own).toEqual({ 201: Issue });
      expect(Object.isFrozen(shared)).toBe(false);
    });
  });

  describe("decodeParams", () => {
    it("is kept on every operation only when set", () => {
      const handler = () => 1;

      expect(getEndpointDefinition(defineEndpoint({ handler })).operations["*"]).not.toHaveProperty(
        "decodeParams",
      );

      const single = getEndpointDefinition(
        defineEndpoint({ method: ["GET", "PUT"], decodeParams: false, handler }),
      );

      expect(single.operations.GET?.decodeParams).toBe(false);
      expect(single.operations.PUT?.decodeParams).toBe(false);

      const multi = getEndpointDefinition(
        defineEndpoint({ decodeParams: false, get: { handler }, post: { handler } }),
      );

      expect(multi.operations.GET?.decodeParams).toBe(false);
      expect(multi.operations.POST?.decodeParams).toBe(false);
    });
  });

  describe("refusals", () => {
    const handler = () => null;

    it.each<[string, object, RegExp]>([
      ["an unknown method", { method: "GETT", handler }, /'GETT' is not an HTTP method/],
      ["a mixed-case method", { method: "Get", handler }, /'Get' is not an HTTP method/],
      ["an empty method list", { method: [], handler }, /method: lists no method/],
      ["a repeated method", { method: ["GET", "get"], handler }, /method: lists 'GET' twice/],
      ["a handler that is no function", { handler: "ok" }, /handler: is not a function/],
      ["an unknown key", { valdiate: {}, handler }, /'valdiate' is not an endpoint key/],
      ["a slot next to a handler", { handler, get: { handler } }, /'get' is not an endpoint key/],
      ["an unknown slot", { gett: { handler } }, /'gett' is not an endpoint key/],
      ["a multi form without methods", { validate: { params: Params } }, /declares no method/],
      [
        "a decodeParams that is no boolean",
        { decodeParams: "yes", handler },
        /decodeParams: is not a boolean/,
      ],
      [
        "a multi-form decodeParams that is no boolean",
        { decodeParams: 0, get: { handler } },
        /decodeParams: is not a boolean/,
      ],
      [
        "decodeParams inside a method",
        { get: { decodeParams: false, handler } },
        /get: 'decodeParams' is not an endpoint key/,
      ],
      [
        "an unknown validate key",
        { validate: { qeury: Query }, handler },
        /'qeury' is not a validate key/,
      ],
      [
        "a shared body",
        { validate: { body: Body }, get: { handler } },
        /validate: 'body' is not a shared validate key/,
      ],
      [
        "a shared value that is no schema",
        { validate: { query: {} }, get: { handler } },
        /validate\.query: is not a Standard Schema/,
      ],
      [
        "a shared response key that is no status code",
        { validate: { response: { ok: Issue } }, get: { handler } },
        /validate\.response: 'ok' is not a status code/,
      ],
      [
        "a shared onError that is no function",
        { validate: { onError: {} }, get: { handler } },
        /validate\.onError: is not a function/,
      ],
      [
        "params inside a method",
        { get: { validate: { params: Params }, handler } },
        /get\.validate: 'params' is not a validate key/,
      ],
      [
        "a value that is no schema",
        { validate: { query: {} }, handler },
        /validate\.query: is not a Standard Schema/,
      ],
      [
        "a body key that is no media type",
        { validate: { body: { json: Body } }, handler },
        /validate\.body: 'json' is not a media type/,
      ],
      [
        "a body media type with parameters",
        { validate: { body: { "application/json;charset=utf-8": Body } }, handler },
        /validate\.body: 'application\/json;charset=utf-8' is not a media type: declare it without parameters/,
      ],
      [
        "a body media type with whitespace",
        { validate: { body: { "application/json ": Body } }, handler },
        /validate\.body: 'application\/json ' is not a media type/,
      ],
      [
        "a body media range with a wildcard subtype suffix",
        { validate: { body: { "application/*+json": Body } }, handler },
        /validate\.body: 'application\/\*\+json' is not a media type: `\*` stands only for a whole subtype \(type\/\*\) or for both \(\*\/\*\)/,
      ],
      [
        "a body media range with a wildcard type",
        { validate: { body: { "*/json": Body } }, handler },
        /validate\.body: '\*\/json' is not a media type: `\*` stands only/,
      ],
      [
        "a raw media range with a partial wildcard",
        { raw: { response: { 200: { "text/event-*": true } } }, handler },
        /raw\.response\.200: 'text\/event-\*' is not a media type: `\*` stands only/,
      ],
      [
        "a raw body media type with parameters",
        { raw: { body: { "text/plain; charset=utf-8": true } }, handler },
        /raw\.body: 'text\/plain; charset=utf-8' is not a media type: declare it without parameters/,
      ],
      [
        "a body on GET",
        { method: "GET", validate: { body: Body }, handler },
        /defineEndpoint: validate\.body: is never sent: Fetch sends no body with GET or HEAD/,
      ],
      [
        "a body on GET and HEAD",
        { method: ["get", "HEAD"], validate: { body: { "text/plain": Body } }, handler },
        /validate\.body: is never sent/,
      ],
      [
        "a raw body on HEAD",
        { method: "HEAD", raw: { body: { "application/octet-stream": true } }, handler },
        /raw\.body: is never sent/,
      ],
      [
        "a body in a GET slot",
        { get: { validate: { body: Body }, handler } },
        /get\.validate\.body: is never sent/,
      ],
      [
        "a raw body in a HEAD slot",
        { head: { raw: { body: { "image/*": true } }, handler }, post: { handler } },
        /head\.raw\.body: is never sent/,
      ],
      [
        "a response key that is no status code",
        { validate: { response: { ok: Issue } }, handler },
        /validate\.response: 'ok' is not a status code/,
      ],
      ["an unknown raw key", { raw: { reply: {} }, handler }, /raw: 'reply' is not a raw key/],
      [
        "a raw key that is no media type",
        { raw: { response: { 200: { sse: true } } }, handler },
        /raw\.response\.200: 'sse' is not a media type/,
      ],
      [
        "middleware that is no list",
        { middleware: auth, handler },
        /middleware: is not a list of functions/,
      ],
      [
        "an openapi value of the wrong kind",
        { openapi: "x", handler },
        /openapi: is not an object or a function/,
      ],
      ["a plain h3 handler as a slot", { get: defineHandler(handler) }, /get: is not an object/],
      ["an endpoint as a slot", { get: defineEndpoint({ handler }) }, /get: is not an object/],
      [
        "a slot without a handler",
        { get: { hander: handler } },
        /get: 'hander' is not an endpoint key/,
      ],
    ])("refuses %s", (_, input, message) => {
      expect(() => defineEndpoint(input as never)).toThrow(TypeError);
      expect(() => defineEndpoint(input as never)).toThrow(message);
    });

    it("keeps a body on an operation answering another method too, or every method", () => {
      expect(() =>
        defineEndpoint({ method: ["GET", "POST"], validate: { body: Body }, handler }),
      ).not.toThrow();
      expect(() => defineEndpoint({ validate: { body: Body }, handler })).not.toThrow();
      expect(() =>
        defineEndpoint({ method: "DELETE", validate: { body: Body }, handler }),
      ).not.toThrow();
    });

    it("ignores keys set to undefined", () => {
      expect(() =>
        defineEndpoint({ method: undefined, get: undefined, handler } as never),
      ).not.toThrow();
    });
  });
});

describe("getEndpointDefinition", () => {
  it("returns undefined for anything that is not an endpoint", () => {
    for (const value of [
      defineHandler(() => 1),
      () => null,
      null,
      "~endpoint",
      { "~endpoint": getEndpointDefinition(defineEndpoint({ handler: () => 1 })) },
      Object.assign(() => null, { "~endpoint": { version: 2 } }),
      Object.assign(() => null, { "~endpoint": null }),
      Object.setPrototypeOf(() => null, defineEndpoint({ handler: () => 1 })),
    ]) {
      expect(getEndpointDefinition(value)).toBeUndefined();
    }
  });

  it("reads endpoints built by another copy of the library", async () => {
    vi.resetModules();
    const copy = await import("../src/index.ts");

    expect(copy.getEndpointDefinition).not.toBe(getEndpointDefinition);

    const fromCopy = copy.defineEndpoint({ method: "GET", handler: () => 1 });
    const local = defineEndpoint({ method: "POST", handler: () => 1 });

    expect(getEndpointDefinition(fromCopy)?.method).toEqual(["GET"]);
    expect(copy.getEndpointDefinition(local)?.method).toEqual(["POST"]);
  });

  describe("OpenAPI collection from registered routes", () => {
    const listProjects = defineEndpoint({ method: "GET", handler: () => [] });
    const search = defineEndpoint({
      method: ["GET", "QUERY"],
      validate: { query: Query },

      handler: () => [],
    });
    const ping = defineEndpoint({ handler: () => "pong" });
    const Issues = z.array(Issue);
    const issues = defineEndpoint({
      validate: { params: Params },

      get: { validate: { response: Issues }, handler: () => [] },
      post: { validate: { body: Body }, handler: () => null },
    });

    const app = new H3()
      .get("/projects", listProjects)
      .post("/projects", listProjects)
      .on("QUERY", "/search", search)
      .all("/search/all", search)
      .get("/ping", ping)
      .all("/ping/all", ping)
      .all("/projects/:id/issues", issues)
      .get(
        "/health",
        defineHandler(() => "ok"),
      );

    it("turns every registration into operations or an exclusion", () => {
      const collected = collectOperations(
        app["~routes"].map(({ route = "", method, handler }) => ({ route, method, handler })),
      );

      expect(collected).toEqual([
        { route: "/projects", method: "GET", operation: getOperation(listProjects, "GET") },
        { route: "/projects", method: "POST", excluded: "method-not-answered" },
        { route: "/search", method: "QUERY", operation: getOperation(search, "QUERY") },
        { route: "/search/all", method: "GET", operation: getOperation(search, "GET") },
        { route: "/search/all", method: "QUERY", operation: getOperation(search, "QUERY") },
        { route: "/ping", method: "GET", operation: getOperation(ping, "*") },
        { route: "/ping/all", method: "*", excluded: "method-unresolved" },
        { route: "/projects/:id/issues", method: "GET", operation: getOperation(issues, "GET") },
        { route: "/projects/:id/issues", method: "POST", operation: getOperation(issues, "POST") },
      ]);
    });

    it("reaches the schemas of multi-form operations", () => {
      const [get, post] = collectOperations([{ route: "/projects/:id/issues", handler: issues }]);

      expect(get).toMatchObject({
        operation: { params: Params, response: { 200: Issues } },
      });
      expect(post).toMatchObject({
        operation: { params: Params, body: { "application/json": Body } },
      });
    });
  });
});

type CollectedOperation =
  | { route: string; method: HTTPMethod; operation: OperationDefinition }
  | {
      route: string;
      method: HTTPMethod | "*";
      excluded: "method-unresolved" | "method-not-answered";
    };

/** Reads the operation of each registration from its endpoint's definition, or why none applies. */
function collectOperations(
  registrations: { route: string; method?: string; handler: unknown }[],
): CollectedOperation[] {
  return registrations.flatMap(({ route, method, handler }): CollectedOperation[] => {
    const definition = getEndpointDefinition(handler);
    if (!definition) return [];

    const registered = method?.toUpperCase() as HTTPMethod | "" | undefined;
    if (!registered) {
      if (!definition.method) return [{ route, method: "*", excluded: "method-unresolved" }];

      return definition.method.map((declared) => ({
        route,
        method: declared,
        operation: definition.operations[declared]!,
      }));
    }

    const operation = definition.operations[registered] ?? definition.operations["*"];
    if (!operation) return [{ route, method: registered, excluded: "method-not-answered" }];

    return [{ route, method: registered, operation }];
  });
}

function getOperation(handler: unknown, method: HTTPMethod | "*") {
  return getEndpointDefinition(handler)!.operations[method];
}
