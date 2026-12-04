import { type } from "arktype";
import { H3, defineHandler } from "h3";
import type { HTTPMethod, Middleware } from "h3";
import { describe, expect, expectTypeOf, it, vi } from "vitest";
import { z } from "zod";

import { ENDPOINT_KEY, parseEndpointDefinition, getEndpointDefinition } from "../src/definition.ts";
import { defineEndpoint } from "../src/endpoint.ts";
import type { AnyEndpoint, EndpointDefinition, OperationDefinition } from "../src/endpoint.ts";
import { Params, ping } from "./fixtures/issue-api.ts";

const Query = z.object({ limit: z.coerce.number().default(20) });
const Headers = z.object({ "x-tenant": z.string() });
const Body = z.object({ title: z.string() });
const Issue = z.object({ id: z.number(), title: z.string() });
const NotFound = type({ message: "string" });

const auth: Middleware = () => {};
const audit: Middleware = () => {};

describe("ENDPOINT_KEY", () => {
  it("names the property an endpoint holds its definition in", () => {
    expect(ENDPOINT_KEY).toBe("~endpoint");
  });
});

describe("getEndpointDefinition", () => {
  const createIssue = defineEndpoint({
    method: "POST",
    validate: { params: Params, body: Body, response: { 201: Issue, 404: NotFound } },

    handler: () => ({ id: 1, title: "" }),
  });
  const issues = defineEndpoint({
    validate: { params: Params },

    get: { validate: { query: Query }, handler: () => [] },
    post: {
      validate: { body: Body, response: { 201: Issue } },
      handler: () => ({ id: 1, title: "" }),
    },
  });

  it("reads an endpoint's definition, typed from its operations", () => {
    const single = getEndpointDefinition(createIssue);
    const methodLess = getEndpointDefinition(ping);
    const multi = getEndpointDefinition(issues);

    expect(single).toMatchObject({ version: 1, form: "single", method: ["POST"] });
    expect(Object.keys(single.operations)).toEqual(["POST"]);
    expectTypeOf(single.version).toEqualTypeOf<1>();
    expectTypeOf(single.form).toEqualTypeOf<"single">();
    expectTypeOf(single.method).toEqualTypeOf<readonly "POST"[]>();
    expectTypeOf(single.operations).toEqualTypeOf<{ readonly POST: OperationDefinition }>();
    expect(methodLess.method).toBeUndefined();
    expect(Object.keys(methodLess.operations)).toEqual(["*"]);
    expectTypeOf(methodLess.method).toEqualTypeOf<undefined>();
    expectTypeOf<keyof typeof methodLess.operations>().toEqualTypeOf<"*">();
    expect(multi).toMatchObject({ form: "multi", method: ["GET", "POST"] });
    expectTypeOf(multi.form).toEqualTypeOf<"multi">();
    expectTypeOf(multi.method).toEqualTypeOf<readonly ("GET" | "POST")[]>();
  });

  it("types the operation parts as normalized schema maps", () => {
    const operation = getEndpointDefinition(createIssue).operations.POST;

    expect(operation.body).toEqual({ "application/json": Body });
    expect(operation.openapi).toEqual([]);
    expect(operation.middleware).toEqual([]);
    expectTypeOf(operation.body).toExtend<
      { readonly [mediaType: `${string}/${string}`]: unknown } | undefined
    >();
    expectTypeOf(operation.openapi).toExtend<readonly unknown[]>();
    expectTypeOf(operation.middleware).toExtend<readonly unknown[]>();
  });

  it("types a general endpoint's definition as the general one", () => {
    const general = getEndpointDefinition(createIssue as AnyEndpoint);

    expect(general.method).toEqual(["POST"]);
    expect(general.operations.GET).toBeUndefined();
    expectTypeOf(general.method).toEqualTypeOf<readonly HTTPMethod[] | undefined>();
    expectTypeOf(general.operations.GET).toEqualTypeOf<OperationDefinition | undefined>();
  });

  it("returns undefined for anything that is not an endpoint", () => {
    const readUnknown = (handler: unknown) => getEndpointDefinition(handler);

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

    expectTypeOf(readUnknown).returns.toEqualTypeOf<EndpointDefinition | undefined>();
    expectTypeOf(getEndpointDefinition(defineHandler(() => 1))).toEqualTypeOf<
      EndpointDefinition | undefined
    >();
  });

  it("reads the definition of every h3 registration of an endpoint", () => {
    const endpoint = defineEndpoint({ method: "GET", handler: () => 1 });
    const definition = getEndpointDefinition(endpoint);

    const app = new H3().get("/a", endpoint).all("/b", endpoint);

    expect(app["~routes"].map((route) => getEndpointDefinition(route.handler))).toEqual([
      definition,
      definition,
    ]);
  });

  it("reads endpoints built by another copy of the library", async () => {
    vi.resetModules();
    const copy = await import("../src/index.ts");
    const fromCopy = copy.defineEndpoint({ method: "GET", handler: () => 1 });
    const local = defineEndpoint({ method: "POST", handler: () => 1 });

    expect(copy.getEndpointDefinition).not.toBe(getEndpointDefinition);
    expect(getEndpointDefinition(fromCopy)?.method).toEqual(["GET"]);
    expect(copy.getEndpointDefinition(local)?.method).toEqual(["POST"]);
  });
});

describe("parseEndpointDefinition", () => {
  describe("single form", () => {
    it("builds one operation answering every method without a method", () => {
      const handler = () => "ok";

      const definition = parseEndpointDefinition({ handler });

      expect(definition).toEqual({
        version: 1,
        form: "single",
        method: undefined,
        operations: { "*": { openapi: [], middleware: [], handler } },
      });
    });

    it("normalizes the method to an uppercase list", () => {
      const definition = parseEndpointDefinition({ method: "get", handler: () => 1 });

      expect(definition.method).toEqual(["GET"]);
      expect(Object.keys(definition.operations)).toEqual(["GET"]);
    });

    it("shares one operation across every method of a list", () => {
      const definition = parseEndpointDefinition({ method: ["GET", "query"], handler: () => 1 });

      expect(definition.method).toEqual(["GET", "QUERY"]);
      expect(definition.operations.GET).toBe(definition.operations.QUERY);
    });

    it("keeps every declared part", () => {
      const onError = () => ({ status: 422 });
      const handler = () => new ReadableStream();
      const raw = { response: { 200: { "text/event-stream": true } } } as const;
      const openapi = { operationId: "createIssue" };

      const operation = parseEndpointDefinition({
        method: "POST",
        openapi,
        validate: { params: Params, query: Query, headers: Headers, body: Body, onError },
        raw,

        middleware: [auth, audit],

        handler,
      }).operations.POST;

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
      expect(operation?.params).toBe(Params);
      expect(operation?.openapi[0]).toBe(openapi);
    });

    it("takes a bare body as JSON and a bare response as status 200", () => {
      const { operations } = parseEndpointDefinition({
        validate: { body: Body, response: Issue },

        handler: () => ({ id: 1, title: "" }),
      });

      expect(operations["*"]?.body).toEqual({ "application/json": Body });
      expect(operations["*"]?.response).toEqual({ 200: Issue });
    });

    it("copies media-type and status maps", () => {
      const body = { "application/json": Body, "multipart/form-data": Body };
      const response = { 200: Issue, 404: NotFound };

      const { operations } = parseEndpointDefinition({
        validate: { body, response },

        handler: () => ({ message: "Not found" }),
      });

      expect(operations["*"]?.body).toEqual(body);
      expect(operations["*"]?.body).not.toBe(body);
      expect(operations["*"]?.response).toEqual(response);
      expect(operations["*"]).not.toHaveProperty("responseHeaders");
      expect(Object.isFrozen(body)).toBe(false);
    });

    it("splits a `{ headers, body }` response into its body and headers schemas", () => {
      const Location = z.object({ location: z.string() });

      const { operations } = parseEndpointDefinition({
        validate: {
          response: { 201: { headers: Location, body: Issue }, 204: { headers: Location } },
        },

        handler: () => null,
      });

      expect(operations["*"]?.response).toEqual({ 201: Issue });
      expect(operations["*"]?.responseHeaders).toEqual({ 201: Location, 204: Location });
    });

    it("freezes everything it builds and nothing it was given", () => {
      const openapi = { tags: ["issues"] };

      const definition = parseEndpointDefinition({
        method: "POST",
        openapi,
        validate: { body: Body, response: { 201: Issue } },
        raw: { body: { "application/jsonl": true }, response: { 200: { "text/plain": true } } },

        middleware: [auth],

        handler: () => ({ id: 1, title: "" }),
      });
      const operation = definition.operations.POST!;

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
  });

  describe("multi form", () => {
    it("keys operations by method slot, in declaration order", () => {
      const definition = parseEndpointDefinition({
        delete: { handler: () => null },
        get: { handler: () => 1 },
      });

      expect(definition.form).toBe("multi");
      expect(definition.method).toEqual(["DELETE", "GET"]);
      expect(Object.keys(definition.operations)).toEqual(["DELETE", "GET"]);
    });

    it("copies the shared params into every operation", () => {
      const get = () => 1;

      const { operations } = parseEndpointDefinition({
        validate: { params: Params },

        get: { validate: { query: Query }, handler: get },
        patch: { validate: { body: Body }, handler: () => 2 },
      });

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

      const { operations } = parseEndpointDefinition({
        openapi: top,

        middleware: [auth],

        get: { openapi: own, middleware: [audit], handler: get },
        delete: { handler: remove },
      });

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

      const { operations } = parseEndpointDefinition({
        validate: { params: Params, query: Query, headers: Headers, onError },

        get: { handler: get },
      });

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

      const { operations } = parseEndpointDefinition({
        validate: { query: Query, headers: Headers, onError: shared },

        get: { handler: () => 1 },
        post: {
          validate: { query: OtherQuery, headers: OtherHeaders, body: Body, onError: own },
          handler: () => 2,
        },
      });

      expect(operations.POST).toMatchObject({
        query: OtherQuery,
        headers: OtherHeaders,
        body: { "application/json": Body },
        onError: own,
      });
      expect(operations.GET).toMatchObject({ query: Query, headers: Headers, onError: shared });
    });

    it("merges the response per status, the method's schema winning on the same status", () => {
      const { operations } = parseEndpointDefinition({
        validate: { response: { 200: Issue, 404: NotFound } },

        get: { handler: () => ({ id: 1, title: "" }) },
        put: {
          validate: { response: { 200: Created, 201: Issue } },
          handler: () => ({ id: 1 }),
        },
      });

      expect(operations.GET?.response).toEqual({ 200: Issue, 404: NotFound });
      expect(operations.PUT?.response).toEqual({ 200: Created, 201: Issue, 404: NotFound });
      expect(operations.PUT?.response?.[200]).toBe(Created);
    });

    it("takes a bare response as status 200 on either side", () => {
      const { operations } = parseEndpointDefinition({
        validate: { response: Issue },

        get: { validate: { response: { 404: NotFound } }, handler: () => ({ id: 1, title: "" }) },
        put: { validate: { response: Created }, handler: () => ({ id: 1 }) },
      });

      expect(operations.GET?.response).toEqual({ 200: Issue, 404: NotFound });
      expect(operations.PUT?.response).toEqual({ 200: Created });
    });

    it("merges a string status key with the same numeric one", () => {
      const { operations } = parseEndpointDefinition({
        validate: { response: { "404": NotFound } },

        get: { validate: { response: { 404: Issue } }, handler: () => ({ id: 1, title: "" }) },
      });

      expect(operations.GET?.response).toEqual({ 404: Issue });
    });

    it("freezes the merged response and leaves the given ones untouched", () => {
      const shared = { 404: NotFound };
      const own = { 201: Issue };

      const { operations } = parseEndpointDefinition({
        validate: { response: shared },

        post: { validate: { response: own }, handler: () => ({ id: 1, title: "" }) },
      });

      expect(Object.isFrozen(operations.POST?.response)).toBe(true);
      expect(shared).toEqual({ 404: NotFound });
      expect(own).toEqual({ 201: Issue });
      expect(Object.isFrozen(shared)).toBe(false);
    });
  });

  describe("decodeParams", () => {
    const handler = () => 1;

    it("is left out of every operation when unset", () => {
      expect(parseEndpointDefinition({ handler }).operations["*"]).not.toHaveProperty(
        "decodeParams",
      );
    });

    it("is kept on every operation of either form when set", () => {
      const single = parseEndpointDefinition({
        method: ["GET", "PUT"],
        decodeParams: false,
        handler,
      });
      const multi = parseEndpointDefinition({
        decodeParams: false,

        get: { handler },
        post: { handler },
      });

      expect(single.operations.GET?.decodeParams).toBe(false);
      expect(single.operations.PUT?.decodeParams).toBe(false);
      expect(multi.operations.GET?.decodeParams).toBe(false);
      expect(multi.operations.POST?.decodeParams).toBe(false);
    });
  });

  describe("refusals", () => {
    const handler = () => null;

    it.each<[string, object, string]>([
      ["an input that is no object", [], "is not an object"],
      [
        "a method of the wrong kind",
        { method: 1, handler },
        "method: is not a method or a list of methods",
      ],
      ["an unknown method", { method: "GETT", handler }, "method: 'GETT' is not an HTTP method"],
      ["a mixed-case method", { method: "Get", handler }, "method: 'Get' is not an HTTP method"],
      ["a method that is no string", { method: [1], handler }, "method: '1' is not an HTTP method"],
      ["an empty method list", { method: [], handler }, "method: lists no method"],
      ["a repeated method", { method: ["GET", "get"], handler }, "method: lists 'GET' twice"],
      ["a handler that is no function", { handler: "ok" }, "handler: is not a function"],
      ["an unknown key", { valdiate: {}, handler }, "'valdiate' is not an endpoint key"],
      ["a slot next to a handler", { handler, get: { handler } }, "'get' is not an endpoint key"],
      ["an unknown slot", { gett: { handler } }, "'gett' is not an endpoint key"],
      ["a multi form without methods", { validate: { params: Params } }, "declares no method"],
      [
        "a decodeParams that is no boolean",
        { decodeParams: "yes", handler },
        "decodeParams: is not a boolean",
      ],
      [
        "a multi-form decodeParams that is no boolean",
        { decodeParams: 0, get: { handler } },
        "decodeParams: is not a boolean",
      ],
      [
        "decodeParams inside a method",
        { get: { decodeParams: false, handler } },
        "get: 'decodeParams' is not an endpoint key",
      ],
      [
        "a validate that is no object",
        { validate: "query", handler },
        "validate: is not an object",
      ],
      [
        "an unknown validate key",
        { validate: { qeury: Query }, handler },
        "validate: 'qeury' is not a validate key",
      ],
      [
        "a shared validate that is no object",
        { validate: "query", get: { handler } },
        "validate: is not an object",
      ],
      [
        "a shared body",
        { validate: { body: Body }, get: { handler } },
        "validate: 'body' is not a shared validate key",
      ],
      [
        "shared params that are no schema",
        { validate: { params: {} }, get: { handler } },
        "validate.params: is not a Standard Schema",
      ],
      [
        "a shared value that is no schema",
        { validate: { query: {} }, get: { handler } },
        "validate.query: is not a Standard Schema",
      ],
      [
        "shared headers that are no schema",
        { validate: { headers: {} }, get: { handler } },
        "validate.headers: is not a Standard Schema",
      ],
      [
        "a shared response key that is no status code",
        { validate: { response: { ok: Issue } }, get: { handler } },
        "validate.response: 'ok' is not a status code",
      ],
      [
        "a shared onError that is no function",
        { validate: { onError: {} }, get: { handler } },
        "validate.onError: is not a function",
      ],
      [
        "a shared openapi value of the wrong kind",
        { openapi: "x", get: { handler } },
        "openapi: is not an object or a function",
      ],
      [
        "shared middleware that is no list",
        { middleware: auth, get: { handler } },
        "middleware: is not a list of functions",
      ],
      [
        "params inside a method",
        { get: { validate: { params: Params }, handler } },
        "get.validate: 'params' is not a validate key",
      ],
      [
        "params that are no schema",
        { validate: { params: {} }, handler },
        "validate.params: is not a Standard Schema",
      ],
      [
        "a value that is no schema",
        { validate: { query: {} }, handler },
        "validate.query: is not a Standard Schema",
      ],
      [
        "headers that are no schema",
        { validate: { headers: {} }, handler },
        "validate.headers: is not a Standard Schema",
      ],
      [
        "a body that is no schema or object",
        { validate: { body: "json" }, handler },
        "validate.body: is not an object",
      ],
      ["a null body", { validate: { body: null }, handler }, "validate.body: is not an object"],
      [
        "a body key that is no media type",
        { validate: { body: { json: Body } }, handler },
        "validate.body: 'json' is not a media type",
      ],
      [
        "a body media type with parameters",
        { validate: { body: { "application/json;charset=utf-8": Body } }, handler },
        "validate.body: 'application/json;charset=utf-8' is not a media type: declare it without parameters or whitespace",
      ],
      [
        "a body media type with whitespace",
        { validate: { body: { "application/json ": Body } }, handler },
        "validate.body: 'application/json ' is not a media type: declare it without parameters or whitespace",
      ],
      [
        "a body media range with a wildcard subtype suffix",
        { validate: { body: { "application/*+json": Body } }, handler },
        "validate.body: 'application/*+json' is not a media type: `*` stands only for a whole subtype (type/*) or for both (*/*)",
      ],
      [
        "a body media range with a wildcard type",
        { validate: { body: { "*/json": Body } }, handler },
        "validate.body: '*/json' is not a media type: `*` stands only for a whole subtype (type/*) or for both (*/*)",
      ],
      [
        "a raw media range with a partial wildcard",
        { raw: { response: { 200: { "text/event-*": true } } }, handler },
        "raw.response.200: 'text/event-*' is not a media type: `*` stands only for a whole subtype (type/*) or for both (*/*)",
      ],
      [
        "a raw body media type with parameters",
        { raw: { body: { "text/plain; charset=utf-8": true } }, handler },
        "raw.body: 'text/plain; charset=utf-8' is not a media type: declare it without parameters or whitespace",
      ],
      ["a raw that is no object", { raw: "text/plain", handler }, "raw: is not an object"],
      [
        "a raw response key that is no status code",
        { raw: { response: { ok: { "text/plain": true } } }, handler },
        "raw.response: 'ok' is not a status code",
      ],
      [
        "a raw media type that is neither true nor a JSON Schema",
        { raw: { body: { "text/plain": false } }, handler },
        "raw.body.text/plain: is not true or a JSON Schema",
      ],
      [
        "a body on GET",
        { method: "GET", validate: { body: Body }, handler },
        "validate.body: is never sent: Fetch sends no body with GET or HEAD",
      ],
      [
        "a body on GET and HEAD",
        { method: ["get", "HEAD"], validate: { body: { "text/plain": Body } }, handler },
        "validate.body: is never sent: Fetch sends no body with GET or HEAD",
      ],
      [
        "a raw body on HEAD",
        { method: "HEAD", raw: { body: { "application/octet-stream": true } }, handler },
        "raw.body: is never sent: Fetch sends no body with GET or HEAD",
      ],
      [
        "a body in a GET slot",
        { get: { validate: { body: Body }, handler } },
        "get.validate.body: is never sent: Fetch sends no body with GET or HEAD",
      ],
      [
        "a raw body in a HEAD slot",
        { head: { raw: { body: { "image/*": true } }, handler }, post: { handler } },
        "head.raw.body: is never sent: Fetch sends no body with GET or HEAD",
      ],
      [
        "a response key that is no status code",
        { validate: { response: { ok: Issue } }, handler },
        "validate.response: 'ok' is not a status code",
      ],
      [
        "a response key with a status code inside",
        { validate: { response: { 1200: Issue } }, handler },
        "validate.response: '1200' is not a status code",
      ],
      [
        "a response status that is no schema or descriptor",
        { validate: { response: { 200: "json" } }, handler },
        "validate.response.200: is not a Standard Schema or a { headers, body } object",
      ],
      [
        "an unknown response descriptor key",
        { validate: { response: { 200: { body: Issue, status: 200 } } }, handler },
        "validate.response.200: 'status' is not a response key",
      ],
      [
        "response headers that are no schema",
        { validate: { response: { 200: { headers: {} } } }, handler },
        "validate.response.200.headers: is not a Standard Schema",
      ],
      [
        "a response body that is no schema",
        { validate: { response: { 200: { body: {} } } }, handler },
        "validate.response.200.body: is not a Standard Schema",
      ],
      [
        "a response status declaring neither headers nor body",
        { validate: { response: { 204: {} } }, handler },
        "validate.response.204: declares neither headers nor body",
      ],
      ["an unknown raw key", { raw: { reply: {} }, handler }, "raw: 'reply' is not a raw key"],
      [
        "a raw key that is no media type",
        { raw: { response: { 200: { sse: true } } }, handler },
        "raw.response.200: 'sse' is not a media type",
      ],
      [
        "middleware that is no list",
        { middleware: auth, handler },
        "middleware: is not a list of functions",
      ],
      [
        "middleware listing a value that is no function",
        { middleware: [auth, "audit"], handler },
        "middleware: is not a list of functions",
      ],
      [
        "an openapi value of the wrong kind",
        { openapi: "x", handler },
        "openapi: is not an object or a function",
      ],
      ["a plain h3 handler as a slot", { get: defineHandler(handler) }, "get: is not an object"],
      ["an endpoint as a slot", { get: defineEndpoint({ handler }) }, "get: is not an object"],
      [
        "a slot without a handler",
        { get: { hander: handler } },
        "get: 'hander' is not an endpoint key",
      ],
    ])("refuses %s", (_, input, reason) => {
      const message = `defineEndpoint: ${reason}`;

      expect(() => parseEndpointDefinition(input)).toThrow(TypeError);
      expect(() => parseEndpointDefinition(input)).toThrow(new TypeError(message));
    });

    it("keeps a body on an operation answering another method too, or every method", () => {
      expect(() =>
        parseEndpointDefinition({ method: ["GET", "POST"], validate: { body: Body }, handler }),
      ).not.toThrow();
      expect(() => parseEndpointDefinition({ validate: { body: Body }, handler })).not.toThrow();
      expect(() =>
        parseEndpointDefinition({ method: "DELETE", validate: { body: Body }, handler }),
      ).not.toThrow();
    });

    it("ignores keys set to undefined", () => {
      expect(() =>
        parseEndpointDefinition({ method: undefined, get: undefined, handler }),
      ).not.toThrow();
    });
  });
});
