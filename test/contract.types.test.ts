import { type } from "arktype";
import { defineHandler } from "h3";
import type { HTTPMethod } from "h3";
import { describe, expectTypeOf, it } from "vitest";
import { z } from "zod";

import { defineEndpoint, getEndpointDefinition } from "../src/index.ts";
import type { AnyEndpoint, EndpointDefinition, OperationDefinition } from "../src/index.ts";

type Wire<E extends AnyEndpoint> = NonNullable<E["~endpoint"]["~types"]>["wire"];

type Part = "params" | "query" | "headers" | "body";

type CallInput<W> = { [K in Part as unknown extends W[K & keyof W] ? never : K]: W[K & keyof W] };

type CallResult<W> = W extends { response: infer R }
  ? { [S in keyof R]: { status: S; data: R[S] } }[keyof R]
  : never;

/** A minimal typed client call: the declared inputs and one result per declared status. */
type ClientCall<E extends AnyEndpoint, M extends keyof Wire<E>> = {
  input: CallInput<Wire<E>[M]>;
  result: CallResult<Wire<E>[M]>;
};

type PathParam<R> = R extends `${string}:${infer P}/${infer Rest}`
  ? P | PathParam<Rest>
  : R extends `${string}:${infer P}`
    ? P
    : never;

type RouteParams<R extends string, P> = unknown extends P
  ? { [K in PathParam<R>]: string }
  : [PathParam<R>] extends [keyof P]
    ? P
    : { [K in Exclude<PathParam<R>, keyof P>]: `'${K}' is not a declared param` };

/** A route-model entry: the path params and the wire of every method the endpoint answers. */
type RouteEntry<R extends string, E extends AnyEndpoint> = {
  [M in keyof Wire<E>]: Omit<Wire<E>[M], "params"> & {
    params: RouteParams<R, Wire<E>[M] extends { params: infer P } ? P : unknown>;
  };
};

const ProjectParams = z.object({ id: z.string().min(1) });
const NewIssue = type({ "title": "string > 0", "priority?": "'low' | 'high'" });
const Issue = z.object({ id: z.number(), title: z.string(), createdAt: z.date() });
const Problem = z.object({ message: z.string() });

const createIssue = defineEndpoint({
  method: "POST",
  validate: { params: ProjectParams, body: NewIssue, response: { 201: Issue, 404: Problem } },
  handler: () => ({ id: 1, title: "", createdAt: new Date() }),
});

const ping = defineEndpoint({ handler: () => "pong" as const });

const issues = defineEndpoint({
  validate: { params: ProjectParams },
  get: { validate: { query: z.object({ limit: z.coerce.number() }) }, handler: () => [] },
  post: createIssueWithoutParams(),
});

function createIssueWithoutParams() {
  return defineEndpoint({
    method: "POST",
    validate: { body: NewIssue, response: { 201: Issue } },
    handler: () => ({ id: 1, title: "", createdAt: new Date() }),
  });
}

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

describe("route-model entry", () => {
  type Entry = RouteEntry<"/projects/:id/issues", typeof issues>;

  it("maps every method to its wire, path params checked against the declared ones", () => {
    expectTypeOf<keyof Entry>().toEqualTypeOf<"GET" | "POST">();
    expectTypeOf({ id: "web" }).toExtend<Entry["GET"]["params"]>();
    expectTypeOf({ limit: 10 }).toExtend<Entry["GET"]["query"]>();
    expectTypeOf({ title: "Bug" }).toExtend<Entry["POST"]["body"]>();
    expectTypeOf<Entry["POST"]["response"][201]["createdAt"]>().toEqualTypeOf<string>();
  });

  it("derives the params from the path without a params schema", () => {
    expectTypeOf<RouteEntry<"/ping/:a/:b", typeof ping>["*"]["params"]>().toEqualTypeOf<{
      a: string;
      b: string;
    }>();
  });

  it("flags path params the endpoint does not declare", () => {
    type Params = RouteEntry<"/projects/:id/issues/:number", typeof issues>["GET"]["params"];
    expectTypeOf<Params>().toEqualTypeOf<{ number: "'number' is not a declared param" }>();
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
    const any = getEndpointDefinition(createIssue as AnyEndpoint);
    expectTypeOf(any.method).toEqualTypeOf<readonly HTTPMethod[] | undefined>();
    expectTypeOf(any.operations.GET).toEqualTypeOf<OperationDefinition | undefined>();
  });

  it("types the operation parts as normalized schema maps", () => {
    const operation = getEndpointDefinition(createIssue).operations.POST;
    expectTypeOf(operation.body).toExtend<
      { readonly [mediaType: `${string}/${string}`]: unknown } | undefined
    >();
    expectTypeOf(operation.openapi).toExtend<readonly unknown[]>();
    expectTypeOf(operation.middleware).toExtend<readonly unknown[]>();
    expectTypeOf(operation.embedded).toEqualTypeOf<EndpointDefinition | undefined>();
  });
});
