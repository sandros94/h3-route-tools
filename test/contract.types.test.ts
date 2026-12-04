import { defineHandler } from "h3";
import type { HTTPMethod } from "h3";
import { describe, expectTypeOf, it } from "vitest";
import { z } from "zod";

import { defineEndpoint, getEndpointDefinition } from "../src/index.ts";
import type {
  AnyEndpoint,
  EndpointDefinition,
  EndpointRoute,
  OperationDefinition,
  RouteIssues,
} from "../src/index.ts";
import type { WireOf } from "./fixtures/endpoint-types.ts";
import { Issue, NewIssue, NotFound, ping, ProjectParams } from "./fixtures/issue-api.ts";

const createIssue = defineEndpoint({
  method: "POST",
  validate: { params: ProjectParams, body: NewIssue, response: { 201: Issue, 404: NotFound } },

  handler: () => ({ id: 1, title: "", createdAt: new Date() }),
});

const issues = defineEndpoint({
  validate: { params: ProjectParams },

  get: { validate: { query: z.object({ limit: z.coerce.number() }) }, handler: () => [] },
  post: {
    validate: { body: NewIssue, response: { 201: Issue } },
    handler: () => ({ id: 1, title: "", createdAt: new Date() }),
  },
});

describe("defineEndpoint", () => {
  describe("typed client call", () => {
    type Create = ClientCall<typeof createIssue, "POST">;

    it("requires the declared inputs only", () => {
      expectTypeOf<keyof Create["input"]>().toEqualTypeOf<"params" | "body">();
      expectTypeOf({ params: { id: "web" }, body: { title: "Bug" } }).toExtend<Create["input"]>();
      expectTypeOf({ params: { id: "web" }, body: {} }).not.toExtend<Create["input"]>();
      expectTypeOf({ params: { id: "web" }, body: { title: "Bug", priority: "mid" } }).not.toExtend<
        Create["input"]
      >();
    });

    it("returns one result per declared status, as received over the wire", () => {
      expectTypeOf<Create["result"]>().toEqualTypeOf<
        | { status: 201; data: { id: number; title: string; createdAt: string } }
        | { status: 404; data: { message: string } }
      >();
    });

    it("falls back to `default` without a response schema", () => {
      expectTypeOf<ClientCall<typeof ping, "*">["result"]>().toEqualTypeOf<{
        status: "default";
        data: "pong";
      }>();
    });
  });
});

describe("EndpointRoute", () => {
  describe("route-model entry", () => {
    type Entry = EndpointRoute<typeof issues, "/projects/:id/issues">;

    it("maps every method to its wire, params from the params schema", () => {
      expectTypeOf<keyof Entry>().toEqualTypeOf<"GET" | "POST">();
      expectTypeOf({ id: "web" }).toExtend<Entry["GET"]["params"]>();
      expectTypeOf({ limit: 10 }).toExtend<Entry["GET"]["query"]>();
      expectTypeOf({ title: "Bug" }).toExtend<Entry["POST"]["body"]["application/json"]>();
      expectTypeOf<Entry["POST"]["response"][201]["createdAt"]>().toEqualTypeOf<string>();
    });

    it("derives the params from the path without a params schema", () => {
      expectTypeOf<keyof EndpointRoute<typeof ping, "/ping/:a/:b">["*"]["params"]>().toEqualTypeOf<
        "a" | "b"
      >();
    });

    it("flags path params the endpoint does not declare", () => {
      expectTypeOf<
        RouteIssues<{
          "/projects/:id/issues/:number": typeof issues;
        }>["/projects/:id/issues/:number"]
      >().toEqualTypeOf<{
        "param 'number' of '/projects/:id/issues/:number' is missing from the params schema": never;
      }>();
    });
  });
});

describe("getEndpointDefinition", () => {
  it("types an endpoint's definition from its operations", () => {
    const single = getEndpointDefinition(createIssue);

    expectTypeOf(single.version).toEqualTypeOf<1>();
    expectTypeOf(single.form).toEqualTypeOf<"single">();
    expectTypeOf(single.method).toEqualTypeOf<readonly "POST"[]>();
    expectTypeOf(single.operations).toEqualTypeOf<{ readonly POST: OperationDefinition }>();

    const methodLess = getEndpointDefinition(ping);

    expectTypeOf(methodLess.method).toEqualTypeOf<undefined>();
    expectTypeOf<keyof typeof methodLess.operations>().toEqualTypeOf<"*">();

    const multi = getEndpointDefinition(issues);

    expectTypeOf(multi.form).toEqualTypeOf<"multi">();
    expectTypeOf(multi.method).toEqualTypeOf<readonly ("GET" | "POST")[]>();
  });

  it("returns the general definition or undefined for anything else", () => {
    const loose = (handler: unknown) => getEndpointDefinition(handler);

    expectTypeOf(loose).returns.toEqualTypeOf<EndpointDefinition | undefined>();
    expectTypeOf(getEndpointDefinition(defineHandler(() => 1))).toEqualTypeOf<
      EndpointDefinition | undefined
    >();

    const general = getEndpointDefinition(createIssue as AnyEndpoint);

    expectTypeOf(general.method).toEqualTypeOf<readonly HTTPMethod[] | undefined>();
    expectTypeOf(general.operations.GET).toEqualTypeOf<OperationDefinition | undefined>();
  });

  it("types the operation parts as normalized schema maps", () => {
    const operation = getEndpointDefinition(createIssue).operations.POST;

    expectTypeOf(operation.body).toExtend<
      { readonly [mediaType: `${string}/${string}`]: unknown } | undefined
    >();
    expectTypeOf(operation.openapi).toExtend<readonly unknown[]>();
    expectTypeOf(operation.middleware).toExtend<readonly unknown[]>();
  });
});

/** A minimal typed client call: the declared inputs and one result per declared status. */
type ClientCall<E extends AnyEndpoint, Method extends keyof WireOf<E>> = {
  input: CallInput<WireOf<E>[Method]>;
  result: CallResult<WireOf<E>[Method]>;
};

type Part = "params" | "query" | "headers" | "body";

type Sent<K, V> = K extends "body" ? V[keyof V] : V;

type CallInput<Wire> = {
  [K in Part as unknown extends Wire[K & keyof Wire] ? never : K]: Sent<K, Wire[K & keyof Wire]>;
};

type CallResult<Wire> = Wire extends { response: infer R }
  ? { [S in keyof R]: { status: S; data: R[S] } }[keyof R]
  : never;
