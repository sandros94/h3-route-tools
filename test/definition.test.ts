import { type } from "arktype";
import { H3, defineHandler } from "h3";
import type { HTTPMethod, Middleware } from "h3";
import { describe, expect, it, vi } from "vitest";
import { z } from "zod";

import { defineEndpoint, getEndpointDefinition } from "../src/index.ts";
import type { OperationDefinition } from "../src/index.ts";

const Params = z.object({ id: z.coerce.number().int() });
const Query = z.object({ limit: z.coerce.number().default(20) });
const Headers = z.object({ "x-tenant": z.string() });
const Body = z.object({ title: z.string() });
const Issue = z.object({ id: z.number(), title: z.string() });
const NotFound = type({ message: "string" });

const auth: Middleware = () => {};
const audit: Middleware = () => {};

describe("single form", () => {
  it("attaches a frozen definition as an own `~endpoint` property", () => {
    const handler = () => "ok";
    const ep = defineEndpoint({ handler });
    const definition = getEndpointDefinition(ep);
    expect(definition).toEqual({
      version: 1,
      form: "single",
      method: undefined,
      operations: { "*": { openapi: [], middleware: [], handler } },
    });
    expect(definition).toBe(ep["~endpoint"]);
    expect(Object.getOwnPropertyDescriptor(ep, "~endpoint")).toMatchObject({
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
    const stream = { response: { 200: { "text/event-stream": true } } } as const;
    const openapi = { operationId: "createIssue" };
    const definition = getEndpointDefinition(
      defineEndpoint({
        method: "POST",
        openapi,
        validate: { params: Params, query: Query, headers: Headers, body: Body, onError },
        stream,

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
      stream,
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
        stream: { body: { "application/jsonl": true }, response: { 200: { "text/plain": true } } },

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
      operation.stream,
      operation.stream?.body,
      operation.stream?.response,
      operation.stream?.response?.[200],
    ]) {
      expect(Object.isFrozen(built)).toBe(true);
    }
    expect(Object.isFrozen(openapi)).toBe(false);
  });

  it("is an h3 handler with `fetch` that every registration keeps", () => {
    const ep = defineEndpoint({ method: "GET", handler: () => 1 });
    const definition = getEndpointDefinition(ep);
    expect(ep.fetch).toBeTypeOf("function");
    expect(defineHandler(ep)).toBe(ep);
    const app = new H3().get("/a", ep).all("/b", ep);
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

describe("embedded endpoints", () => {
  const listOpenapi = { operationId: "listIssues" };
  const listHandler = () => [];
  const list = defineEndpoint({
    openapi: listOpenapi,
    validate: { query: Query, response: z.array(Issue) },

    middleware: [audit],

    handler: listHandler,
  });
  const read = defineEndpoint({ validate: { params: Params }, handler: () => 1 });

  it("references the embedded definition and takes its parts after the top-level layers", () => {
    const top = { tags: ["issues"] };
    const { operations } = getEndpointDefinition(
      defineEndpoint({
        openapi: top,
        validate: { params: Params },

        middleware: [auth],

        get: list,
      }),
    );
    expect(operations.GET?.embedded).toBe(getEndpointDefinition(list));
    expect(operations.GET).toEqual({
      params: Params,
      query: Query,
      response: { 200: getEndpointDefinition(list).operations["*"].response?.[200] },
      openapi: [top, listOpenapi],
      middleware: [auth, audit],
      handler: listHandler,
      embedded: getEndpointDefinition(list),
    });
  });

  it("keeps the embedded params when none are shared", () => {
    const { operations } = getEndpointDefinition(defineEndpoint({ get: read }));
    expect(operations.GET?.params).toBe(Params);
  });

  it("takes the slot's operation from an endpoint with a method list", () => {
    const both = defineEndpoint({
      method: ["GET", "QUERY"],
      validate: { response: Issue },

      handler: () => ({ id: 1, title: "" }),
    });
    const { operations } = getEndpointDefinition(defineEndpoint({ query: both }));
    expect(operations.QUERY?.response).toEqual({ 200: Issue });
    expect(operations.QUERY?.embedded).toBe(getEndpointDefinition(both));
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

  it("takes an embedded endpoint's own value over the embedding one", () => {
    const handler = () => 1;
    const own = defineEndpoint({ decodeParams: true, handler });
    const unset = defineEndpoint({ handler });
    const { operations } = getEndpointDefinition(
      defineEndpoint({ decodeParams: false, get: own, put: unset }),
    );
    expect(operations.GET?.decodeParams).toBe(true);
    expect(operations.PUT?.decodeParams).toBe(false);
    expect(getEndpointDefinition(defineEndpoint({ put: unset })).operations.PUT).not.toHaveProperty(
      "decodeParams",
    );
  });
});

describe("refusals", () => {
  const handler = () => null;
  const multi = defineEndpoint({ get: { handler } });
  const post = defineEndpoint({ method: "POST", handler });
  const read = defineEndpoint({ validate: { params: Params }, handler });
  const incompatible = Object.assign(() => null, { "~endpoint": { version: 2 } });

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
      "a shared part other than params",
      { validate: { query: Query }, get: { handler } },
      /validate: 'query' is not a shared validate key/,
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
      "a stream media range with a partial wildcard",
      { stream: { response: { 200: { "text/event-*": true } } }, handler },
      /stream\.response\.200: 'text\/event-\*' is not a media type: `\*` stands only/,
    ],
    [
      "a stream body media type with parameters",
      { stream: { body: { "text/plain; charset=utf-8": true } }, handler },
      /stream\.body: 'text\/plain; charset=utf-8' is not a media type: declare it without parameters/,
    ],
    [
      "a response key that is no status code",
      { validate: { response: { ok: Issue } }, handler },
      /validate\.response: 'ok' is not a status code/,
    ],
    [
      "an unknown stream key",
      { stream: { reply: {} }, handler },
      /stream: 'reply' is not a stream key/,
    ],
    [
      "a stream key that is no media type",
      { stream: { response: { 200: { sse: true } } }, handler },
      /stream\.response\.200: 'sse' is not a media type/,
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
    [
      "a plain h3 handler as a slot",
      { get: defineHandler(handler) },
      /get: is not an endpoint or a method definition/,
    ],
    [
      "a slot without a handler",
      { get: { hander: handler } },
      /get: 'hander' is not an endpoint key/,
    ],
    [
      "an embedded multi-form endpoint",
      { get: multi },
      /get: a multi-form endpoint cannot be embedded/,
    ],
    [
      "an embedded endpoint bound to another method",
      { get: post },
      /get: the endpoint answers POST only/,
    ],
    [
      "params both shared and embedded",
      { validate: { params: Params }, get: read },
      /get: the endpoint declares its own params next to the shared ones/,
    ],
    [
      "an endpoint from an incompatible version",
      { get: incompatible },
      /get: the endpoint comes from an incompatible h3-route-tools version/,
    ],
  ])("refuses %s", (_, def, message) => {
    expect(() => defineEndpoint(def as never)).toThrow(TypeError);
    expect(() => defineEndpoint(def as never)).toThrow(message);
  });

  it("ignores keys set to undefined", () => {
    expect(() =>
      defineEndpoint({ method: undefined, get: undefined, handler } as never),
    ).not.toThrow();
  });
});

describe("getEndpointDefinition", () => {
  it("returns undefined for anything that is not an endpoint", () => {
    const inherited = Object.setPrototypeOf(() => null, defineEndpoint({ handler: () => 1 }));
    for (const value of [
      defineHandler(() => 1),
      () => null,
      null,
      "~endpoint",
      { "~endpoint": getEndpointDefinition(defineEndpoint({ handler: () => 1 })) },
      Object.assign(() => null, { "~endpoint": { version: 2 } }),
      Object.assign(() => null, { "~endpoint": null }),
      inherited,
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
    expect(getEndpointDefinition(defineEndpoint({ get: fromCopy })).operations.GET?.embedded).toBe(
      getEndpointDefinition(fromCopy),
    );
  });
});

describe("OpenAPI collection from registered routes", () => {
  type Collected =
    | { route: string; method: HTTPMethod; operation: OperationDefinition }
    | {
        route: string;
        method: HTTPMethod | "*";
        excluded: "method-unresolved" | "method-not-answered";
      };

  function collect(entries: { route: string; method?: string; handler: unknown }[]): Collected[] {
    return entries.flatMap(({ route, method, handler }): Collected[] => {
      const definition = getEndpointDefinition(handler);
      if (!definition) return [];
      const registered = method?.toUpperCase() as HTTPMethod | "" | undefined;
      if (!registered) {
        if (!definition.method) return [{ route, method: "*", excluded: "method-unresolved" }];
        return definition.method.map((m) => ({
          route,
          method: m,
          operation: definition.operations[m]!,
        }));
      }
      const operation = definition.operations[registered] ?? definition.operations["*"];
      if (!operation) return [{ route, method: registered, excluded: "method-not-answered" }];
      return [{ route, method: registered, operation }];
    });
  }

  const listProjects = defineEndpoint({ method: "GET", handler: () => [] });
  const search = defineEndpoint({
    method: ["GET", "QUERY"],
    validate: { query: Query },

    handler: () => [],
  });
  const ping = defineEndpoint({ handler: () => "pong" });
  const listIssues = defineEndpoint({ validate: { response: z.array(Issue) }, handler: () => [] });
  const issues = defineEndpoint({
    validate: { params: Params },

    get: listIssues,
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

  const op = (handler: unknown, method: HTTPMethod | "*") =>
    getEndpointDefinition(handler)!.operations[method];

  it("turns every registration into operations or an exclusion", () => {
    const collected = collect(
      app["~routes"].map(({ route = "", method, handler }) => ({ route, method, handler })),
    );
    expect(collected).toEqual([
      { route: "/projects", method: "GET", operation: op(listProjects, "GET") },
      { route: "/projects", method: "POST", excluded: "method-not-answered" },
      { route: "/search", method: "QUERY", operation: op(search, "QUERY") },
      { route: "/search/all", method: "GET", operation: op(search, "GET") },
      { route: "/search/all", method: "QUERY", operation: op(search, "QUERY") },
      { route: "/ping", method: "GET", operation: op(ping, "*") },
      { route: "/ping/all", method: "*", excluded: "method-unresolved" },
      { route: "/projects/:id/issues", method: "GET", operation: op(issues, "GET") },
      { route: "/projects/:id/issues", method: "POST", operation: op(issues, "POST") },
    ]);
  });

  it("reaches the schemas of multi-form and embedded operations", () => {
    const [get, post] = collect([{ route: "/projects/:id/issues", handler: issues }]);
    expect(get).toMatchObject({
      operation: { params: Params, embedded: getEndpointDefinition(listIssues) },
    });
    expect(post).toMatchObject({
      operation: { params: Params, body: { "application/json": Body } },
    });
  });
});
