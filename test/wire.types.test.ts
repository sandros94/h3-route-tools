import { type } from "arktype";
import { H3, defineHandler, html, noContent, redirect } from "h3";
import type { EventHandlerRequest, EventHandlerWithFetch, HTTPResponse } from "h3";
import * as v from "valibot";
import { describe, expect, expectTypeOf, it } from "vitest";
import { z } from "zod";

import { defineEndpoint } from "../src/index.ts";
import type {
  ClientInput,
  EndpointClientRequest,
  EndpointWire,
  ResponseWire,
  TypedFormData,
  TypedSearchParams,
} from "../src/index.ts";
import type { RequestOf, ResponseOf, TypesOf, WireOf } from "./fixtures/endpoint-types.ts";
import { NotFound } from "./fixtures/issue-api.ts";
import type {
  RequestBodyOf,
  RequestHeadersOf,
  RequestQueryOf,
  ResponseBodyOf,
} from "./fixtures/nuxt-request-types.ts";

const ZQuery = z.object({
  limit: z.coerce.number().default(20),
  page: z.coerce.number().optional(),
  sort: z.string().transform((s) => s.split(",")),
  status: z.enum(["open", "closed"]).optional(),
  since: z.iso.datetime().optional(),
  tags: z.array(z.string()).optional(),
});
const ZBody = z.object({
  title: z.string(),
  due: z.iso.date().transform((s) => new Date(s)),
  status: z.enum(["open", "closed"]),
  labels: z.array(z.string()).optional(),
  estimate: z.number().nullable(),
});
const ZHeaders = z.object({ "x-tenant": z.string(), "x-limit": z.coerce.number().optional() });
const Issue = z.object({ id: z.number(), createdAt: z.date(), tags: z.array(z.string()) });

describe("ClientInput", () => {
  it("json: keeps types, accepts toJSON() values where their result fits", () => {
    type Input = ClientInput<{ a: string; e: "x" | "y"; n?: number }, "json">;

    expectTypeOf({ a: "s", e: "x" as const }).toExtend<Input>();
    expectTypeOf({ a: new Date(), e: "y" as const, n: 1 }).toExtend<Input>();
    expectTypeOf({ a: new URL("https://h3.dev"), e: "x" as const }).toExtend<Input>();
    expectTypeOf({ a: "s", e: { toJSON: () => "x" as const } }).toExtend<Input>();
    expectTypeOf({ a: 1, e: "x" as const }).not.toExtend<Input>();
    expectTypeOf({ a: "s", e: new Date() }).not.toExtend<Input>();
    expectTypeOf({ a: "s", e: "x" as const, n: "1" }).not.toExtend<Input>();
  });

  it("json: inputs JSON.parse never yields are unreachable", () => {
    expectTypeOf<ClientInput<{ at: Date }, "json">>().toEqualTypeOf<
      { at: never } | { toJSON(key: string): { at: never } }
    >();
    expectTypeOf({ at: new Date() }).not.toExtend<ClientInput<{ at: Date }, "json">>();
  });

  it("json: undefined array elements are sent as null", () => {
    type Input = ClientInput<{ items: (string | null)[] }, "json">;

    expectTypeOf({ items: [undefined, "a"] }).toExtend<Input>();
    expectTypeOf({ items: [undefined] }).not.toExtend<ClientInput<{ items: string[] }, "json">>();
  });

  it("query: numbers and booleans are stringified, arrays need two or more values", () => {
    type Input = ClientInput<{ s: string; f: "true" | "false"; tags: string[] }, "query">;

    expectTypeOf({ s: 10, f: true, tags: ["a", "b"] as const }).toExtend<Input>();
    expectTypeOf({ s: "a", f: "false" as const, tags: ["a"] as const }).not.toExtend<Input>();
    expectTypeOf({ s: "a", f: "false" as const, tags: [] as string[] }).not.toExtend<Input>();
    expectTypeOf<ClientInput<{ n: number }, "query">>().toEqualTypeOf<{ n: never }>();
  });

  it("query: an optional scalar-or-array input takes an array of any length", () => {
    type Input = ClientInput<{ tag?: string | string[] }, "query">;

    expectTypeOf({ tag: [] as string[] }).toExtend<Input>();
    expectTypeOf({ tag: "a" }).toExtend<Input>();
    expectTypeOf({}).toExtend<Input>();
  });

  it("form-data: a Blob reaches a File input, repeated entries reach an array", () => {
    type Input = ClientInput<{ file: File; ids: string[]; n?: string }, "form-data">;

    expectTypeOf({ file: new Blob(["x"]), ids: ["1", 2] as const }).toExtend<Input>();
    expectTypeOf({ file: "x", ids: ["1", "2"] as const }).not.toExtend<Input>();
  });

  it("urlencoded: one stringified value per key, never an array", () => {
    type Input = ClientInput<{ q: string; tags: string[] }, "urlencoded">;

    expectTypeOf<Input>().toEqualTypeOf<{
      q: ClientInput<{ q: string }, "urlencoded">["q"];
      tags: never;
    }>();
    expectTypeOf({ q: 1 }).toExtend<Pick<Input, "q">>();
  });

  it("headers: only lowercase names reach the schema", () => {
    type Input = ClientInput<{ "x-tenant": string; "X-Upper": string }, "headers">;

    expectTypeOf<Input["X-Upper"]>().toBeNever();
    expectTypeOf({ "x-tenant": 1 }).toExtend<Pick<Input, "x-tenant">>();
  });

  it("path: each param is stringified into one segment", () => {
    type Input = ClientInput<{ id: string; slug: "a" | "b" }, "path">;

    expectTypeOf({ id: 42, slug: "a" as const }).toExtend<Input>();
    expectTypeOf({ id: "42", slug: "c" as const }).not.toExtend<Input>();
    expectTypeOf<ClientInput<{ id: string[] }, "path">>().toEqualTypeOf<{ id: never }>();
  });

  it("path: refuses null, and undefined except for an optional param", () => {
    type Input = ClientInput<{ id: string; slug: string | undefined }, "path">;

    expectTypeOf({ id: "a", slug: undefined }).toExtend<Input>();
    expectTypeOf({ id: null, slug: "a" }).not.toExtend<Input>();
    expectTypeOf({ id: undefined, slug: "a" }).not.toExtend<Input>();
    expectTypeOf({ id: "a", slug: null }).not.toExtend<Input>();
  });

  it("is unknown for an unknown input on every channel", () => {
    expectTypeOf<ClientInput<unknown, "json">>().toBeUnknown();
    expectTypeOf<ClientInput<unknown, "query">>().toBeUnknown();
    expectTypeOf<ClientInput<unknown, "headers">>().toBeUnknown();
  });
});

describe("defineEndpoint", () => {
  describe("call signature request", () => {
    it("query is string-only: coerced numbers become numeric strings, optionality kept", () => {
      const endpoint = defineEndpoint({
        method: "GET",
        validate: { query: ZQuery },

        handler: () => null,
      });

      expectTypeOf<RequestOf<typeof endpoint>["query"]>().toEqualTypeOf<{
        limit?: `${number}`;
        page?: `${number}`;
        sort: string;
        status?: "open" | "closed";
        since?: string;
        tags?: [string, string, ...string[]];
      }>();
      // limitation: stock clients read a string-only query, so a number is rejected there
      expectTypeOf<{ sort: "a"; limit: 10 }>().not.toExtend<RequestOf<typeof endpoint>["query"]>();
      expectTypeOf<{ sort: "a"; limit: "10" }>().toExtend<RequestOf<typeof endpoint>["query"]>();
      expectTypeOf<{ sort: "a"; limit: "abc" }>().not.toExtend<
        RequestOf<typeof endpoint>["query"]
      >();
    });

    it("body is the JSON-channel input of the JSON body schema", () => {
      const endpoint = defineEndpoint({
        method: "POST",
        validate: { body: ZBody },

        handler: () => null,
      });
      type Body = RequestOf<typeof endpoint>["body"];

      expectTypeOf<Body>().toEqualTypeOf<ClientInput<z.input<typeof ZBody>, "json">>();
      expectTypeOf<{ title: "a"; due: Date; status: "open"; estimate: null }>().toExtend<Body>();
      expectTypeOf<{
        title: "a";
        due: "2026-01-01";
        status: "open";
        estimate: 1;
      }>().toExtend<Body>();
      expectTypeOf<{ title: "a"; due: 1; status: "open"; estimate: null }>().not.toExtend<Body>();
      expectTypeOf<{ title: "a"; due: Date; status: Date; estimate: null }>().not.toExtend<Body>();
    });

    it("body keeps only the JSON media types of a media-type map", () => {
      const endpoint = defineEndpoint({
        method: "POST",
        validate: {
          body: {
            "application/json": ZBody,
            "application/merge-patch+json": z.object({ title: z.string().optional() }),
            "multipart/form-data": z.object({ file: z.instanceof(File) }),
          },
        },

        handler: () => null,
      });

      expectTypeOf<RequestOf<typeof endpoint>["body"]>().toEqualTypeOf<
        ClientInput<z.input<typeof ZBody> | { title?: string | undefined }, "json">
      >();

      const form = defineEndpoint({
        method: "POST",
        validate: { body: { "multipart/form-data": z.object({ file: z.instanceof(File) }) } },

        handler: () => null,
      });

      expectTypeOf<RequestOf<typeof form>["body"]>().toBeUnknown();
    });

    it("headers are the headers-channel input", () => {
      const endpoint = defineEndpoint({ validate: { headers: ZHeaders }, handler: () => null });

      expectTypeOf<RequestOf<typeof endpoint>["headers"]>().toEqualTypeOf<
        ClientInput<z.input<typeof ZHeaders>, "headers">
      >();
    });

    it("keeps h3's defaults for undeclared parts", () => {
      const endpoint = defineEndpoint({ handler: () => null });

      expectTypeOf<RequestOf<typeof endpoint>>().toEqualTypeOf<{
        body: unknown;
        query: EventHandlerRequest["query"];
        headers: unknown;
      }>();
    });

    it("unions each part over the methods of a multi-form endpoint", () => {
      const endpoint = defineEndpoint({
        get: { validate: { query: z.object({ q: z.string() }) }, handler: () => null },
        post: { validate: { body: z.object({ title: z.string() }) }, handler: () => null },
      });

      expectTypeOf<RequestOf<typeof endpoint>["query"]>().toEqualTypeOf<
        { q: string } | EventHandlerRequest["query"]
      >();
      expectTypeOf<RequestOf<typeof endpoint>["body"]>().toBeUnknown();
    });

    it("stays an h3 EventHandlerWithFetch that every router method accepts", () => {
      const endpoint = defineEndpoint({
        validate: { query: ZQuery, headers: ZHeaders, body: ZBody, response: Issue },

        handler: () => ({ id: 1, createdAt: new Date(), tags: [] }),
      });

      expectTypeOf(endpoint).toExtend<
        EventHandlerWithFetch<RequestOf<typeof endpoint>, ResponseOf<typeof endpoint>>
      >();
      expectTypeOf<EndpointClientRequest<TypesOf<typeof endpoint>["operations"]>>().toEqualTypeOf<
        RequestOf<typeof endpoint>
      >();
      new H3()
        .get("/a", endpoint)
        .all("/b", endpoint)
        .on("QUERY", "/c", endpoint)
        .on("post", "/d", endpoint);
    });
  });

  describe("call signature response", () => {
    it("is the response OUTPUT across statuses, or the handler return", () => {
      const one = defineEndpoint({
        validate: { response: Issue },

        handler: () => ({ id: 1, createdAt: new Date(), tags: [] }),
      });

      expectTypeOf<ResponseOf<typeof one>>().toEqualTypeOf<z.output<typeof Issue>>();

      const many = defineEndpoint({
        validate: { response: { 200: Issue, 404: NotFound } },

        handler: () => ({ message: "Not found" }),
      });

      expectTypeOf<ResponseOf<typeof many>>().toEqualTypeOf<
        z.output<typeof Issue> | { message: string }
      >();

      const plain = defineEndpoint({ handler: () => ({ at: new Date() }) });

      expectTypeOf<ResponseOf<typeof plain>>().toEqualTypeOf<{ at: Date }>();
    });

    it("types raw statuses as their media types are read", () => {
      const endpoint = defineEndpoint({
        validate: { response: { 400: NotFound } },
        raw: { response: { 200: { "text/event-stream": true } } },

        handler: () => new ReadableStream(),
      });

      expectTypeOf<ResponseOf<typeof endpoint>>().toEqualTypeOf<
        { message: string } | ReadableStream<Uint8Array>
      >();
    });
  });

  describe("stock Nuxt extractors", () => {
    const endpoint = defineEndpoint({
      method: "POST",
      validate: { query: ZQuery, headers: ZHeaders, body: ZBody, response: Issue },

      handler: () => ({ id: 1, createdAt: new Date(), tags: [] }),
    });

    it("read the call signature", () => {
      expectTypeOf<RequestBodyOf<typeof endpoint>>().toEqualTypeOf<
        RequestOf<typeof endpoint>["body"]
      >();
      expectTypeOf<RequestQueryOf<typeof endpoint>>().toEqualTypeOf<
        RequestOf<typeof endpoint>["query"]
      >();
      expectTypeOf<RequestHeadersOf<typeof endpoint>>().toEqualTypeOf<
        RequestOf<typeof endpoint>["headers"]
      >();
      expectTypeOf<ResponseBodyOf<typeof endpoint>>().toEqualTypeOf<z.output<typeof Issue>>();
    });

    it("see an endpoint that validates nothing as a plain h3 handler", () => {
      const bare = defineEndpoint({ handler: () => "ok" as const });
      const plain = defineHandler(() => "ok" as const);

      expectTypeOf<RequestBodyOf<typeof bare>>().toBeNever();
      expectTypeOf<RequestQueryOf<typeof bare>>().toBeNever();
      expectTypeOf<RequestHeadersOf<typeof bare>>().toEqualTypeOf<RequestHeadersOf<typeof plain>>();
      expectTypeOf<RequestBodyOf<typeof plain>>().toBeNever();
      expectTypeOf<RequestQueryOf<typeof plain>>().toBeNever();
      expectTypeOf<ResponseBodyOf<typeof bare>>().toEqualTypeOf<ResponseBodyOf<typeof plain>>();
    });

    it("see no body for a non-JSON body schema", () => {
      const form = defineEndpoint({
        method: "POST",
        validate: { body: { "multipart/form-data": z.object({ file: z.instanceof(File) }) } },

        handler: () => null,
      });

      expectTypeOf<RequestBodyOf<typeof form>>().toBeNever();
    });
  });

  describe("wire contract phantom", () => {
    it("is keyed by uppercase method, or `*` for a method-less endpoint", () => {
      const omitted = defineEndpoint({ handler: () => 1 });
      const get = defineEndpoint({ method: "get", handler: () => 1 });
      const many = defineEndpoint({ method: ["get", "QUERY"], handler: () => 1 });
      const multi = defineEndpoint({ get: { handler: () => 1 }, delete: { handler: () => 1 } });

      expectTypeOf<keyof WireOf<typeof omitted>>().toEqualTypeOf<"*">();
      expectTypeOf<keyof WireOf<typeof get>>().toEqualTypeOf<"GET">();
      expectTypeOf<keyof WireOf<typeof many>>().toEqualTypeOf<"GET" | "QUERY">();
      expectTypeOf<keyof WireOf<typeof multi>>().toEqualTypeOf<"GET" | "DELETE">();
      expectTypeOf<WireOf<typeof get>>().toEqualTypeOf<
        EndpointWire<TypesOf<typeof get>["operations"]>
      >();
    });

    it("types an empty return as the empty body h3 sends for it", () => {
      const empty = defineEndpoint({
        get: { handler: () => {} },
        post: { validate: { response: { 200: z.null(), 201: Issue } }, handler: () => null },
        put: { handler: async () => undefined },
        delete: { handler: () => null },
      });
      type Contract = WireOf<typeof empty>;

      expectTypeOf<Contract["GET"]["response"]>().toEqualTypeOf<{ default: "" }>();
      expectTypeOf<Contract["PUT"]["response"]>().toEqualTypeOf<{ default: "" }>();
      expectTypeOf<Contract["DELETE"]["response"]>().toEqualTypeOf<{ default: "" }>();
      expectTypeOf<Contract["POST"]["response"][200]>().toEqualTypeOf<"">();

      const maybe = defineEndpoint({
        method: "GET",

        handler: () => (Math.random() ? { a: 1 } : null),
      });

      expectTypeOf<WireOf<typeof maybe>["GET"]["response"]>().toEqualTypeOf<{
        default: { a: 1 } | "";
      }>();

      const nested = defineEndpoint({ method: "GET", handler: () => ({ a: null, b: undefined }) });

      expectTypeOf<WireOf<typeof nested>["GET"]["response"]>().toEqualTypeOf<{
        default: { a: null };
      }>();
    });

    it("carries the path-channel params, shared params included", () => {
      const endpoint = defineEndpoint({
        validate: { params: z.object({ id: z.string(), kind: z.enum(["bug", "task"]) }) },

        get: { handler: () => null },
      });
      type Params = WireOf<typeof endpoint>["GET"]["params"];

      expectTypeOf({ id: 1, kind: "bug" as const }).toExtend<Params>();
      expectTypeOf({ id: "1", kind: "epic" as const }).not.toExtend<Params>();

      const bare = defineEndpoint({ handler: () => null });

      expectTypeOf<WireOf<typeof bare>["*"]["params"]>().toBeUnknown();
    });

    it("carries the exact query, looser than the call signature", () => {
      const endpoint = defineEndpoint({
        method: "GET",
        validate: { query: ZQuery },

        handler: () => null,
      });
      type Query = WireOf<typeof endpoint>["GET"]["query"];

      expectTypeOf<Query>().toEqualTypeOf<ClientInput<z.input<typeof ZQuery>, "query">>();
      expectTypeOf({ sort: "a", limit: 10, page: 2, tags: ["a", "b"] as const }).toExtend<Query>();
      expectTypeOf({ sort: 1, status: "open" as const }).toExtend<Query>();
      expectTypeOf({ sort: "a", status: "pending" as const }).not.toExtend<Query>();
      expectTypeOf({ sort: "a", tags: ["a"] as const }).not.toExtend<Query>();
      expectTypeOf({ limit: 10 }).not.toExtend<Query>();
    });

    it("carries the headers-channel headers", () => {
      const endpoint = defineEndpoint({
        method: "GET",
        validate: { headers: ZHeaders },

        handler: () => null,
      });
      type Headers = WireOf<typeof endpoint>["GET"]["headers"];

      expectTypeOf({ "x-tenant": "acme", "x-limit": 10 }).toExtend<Headers>();
      expectTypeOf({ "x-limit": 10 }).not.toExtend<Headers>();
    });

    it("carries a content-type-aware body", () => {
      const Form = z.object({ file: z.instanceof(File), note: z.string().optional() });
      const Search = z.object({ q: z.string() });
      const endpoint = defineEndpoint({
        method: "POST",
        validate: {
          body: {
            "application/json": ZBody,
            "multipart/form-data": Form,
            "application/x-www-form-urlencoded": Search,
          },
        },

        handler: () => null,
      });
      type Body = WireOf<typeof endpoint>["POST"]["body"];

      expectTypeOf<Body>().toEqualTypeOf<{
        "application/json": ClientInput<z.input<typeof ZBody>, "json">;
        "multipart/form-data": TypedFormData<ClientInput<z.input<typeof Form>, "form-data">>;
        "application/x-www-form-urlencoded": TypedSearchParams<
          ClientInput<z.input<typeof Search>, "urlencoded">
        >;
      }>();
      expectTypeOf(new FormData()).toExtend<Body["multipart/form-data"]>();
      expectTypeOf(new URLSearchParams()).toExtend<Body["application/x-www-form-urlencoded"]>();
      expectTypeOf({
        title: "a",
        due: new Date(),
        status: "open" as const,
        estimate: 1,
      }).toExtend<Body["application/json"]>();
      expectTypeOf({ file: new Blob() }).not.toExtend<Body[keyof Body]>();
    });

    it("takes a bare body schema as JSON, raw bodies for other media types and streams", () => {
      const json = defineEndpoint({
        method: "POST",
        validate: { body: ZBody },

        handler: () => null,
      });

      expectTypeOf<WireOf<typeof json>["POST"]["body"]>().toEqualTypeOf<{
        "application/json": ClientInput<z.input<typeof ZBody>, "json">;
      }>();

      const text = defineEndpoint({
        method: "POST",
        validate: { body: { "text/plain": z.string() } },
        raw: { body: { "application/octet-stream": true } },

        handler: () => null,
      });

      expectTypeOf<WireOf<typeof text>["POST"]["body"]>().toEqualTypeOf<{
        "text/plain": BodyInit;
        "application/octet-stream": BodyInit;
      }>();

      const none = defineEndpoint({ method: "POST", handler: () => null });

      expectTypeOf<WireOf<typeof none>["POST"]["body"]>().toBeUnknown();
    });

    it("types each declared status as its response OUTPUT after JSON serialization", () => {
      const endpoint = defineEndpoint({
        validate: {
          response: {
            200: z.object({
              at: z.date(),
              counts: z.map(z.string(), z.number()),
              note: z.string().optional(),
              gone: z.undefined(),
              money: z.custom<{ toJSON(): { cents: number } }>(),
            }),
            404: NotFound,
          },
        },

        handler: () => ({ message: "Not found" }),
      });

      expectTypeOf<WireOf<typeof endpoint>["*"]["response"]>().toEqualTypeOf<{
        200: {
          at: string;
          counts: Record<string, never>;
          note?: string | undefined;
          money: { cents: number };
        };
        404: { message: string };
      }>();

      const one = defineEndpoint({
        validate: { response: Issue },

        handler: () => ({ id: 1, createdAt: new Date(), tags: [] }),
      });

      expectTypeOf<WireOf<typeof one>["*"]["response"]>().toEqualTypeOf<{
        200: { id: number; createdAt: string; tags: string[] };
      }>();
    });

    it("types raw statuses as their media types are read, next to the declared ones", () => {
      const endpoint = defineEndpoint({
        validate: { response: { 400: NotFound } },
        raw: { response: { 200: { "text/event-stream": true } } },

        handler: () => new ReadableStream(),
      });

      expectTypeOf<WireOf<typeof endpoint>["*"]["response"]>().toEqualTypeOf<{
        200: ReadableStream<Uint8Array>;
        400: { message: string };
      }>();
    });

    it("types a raw status of a JSON media type as unknown, which ofetch parses", () => {
      const endpoint = defineEndpoint({
        raw: {
          response: { 200: { "application/json": true }, 206: { "application/x-ndjson": true } },
        },

        handler: () => new ReadableStream(),
      });

      expectTypeOf<WireOf<typeof endpoint>["*"]["response"]>().toEqualTypeOf<{
        200: unknown;
        206: Blob;
        default: unknown;
      }>();
    });

    it("types a non-JSON raw status as ofetch detects its response type", () => {
      const endpoint = defineEndpoint({
        raw: {
          response: {
            200: { "text/event-stream": true },
            201: { "text/csv": true },
            202: { "application/xml": true },
            203: { "application/octet-stream": true },
            206: { "text/*": true },
            207: { "text/csv": true, "image/png": true },
          },
        },

        handler: () => new ReadableStream(),
      });

      expectTypeOf<WireOf<typeof endpoint>["*"]["response"]>().toEqualTypeOf<{
        200: ReadableStream<Uint8Array>;
        201: string;
        202: string;
        203: Blob;
        206: string | ReadableStream<Uint8Array>;
        207: string | Blob;
        default: unknown;
      }>();
    });

    it("types the handler return under `default` without a response schema", () => {
      const endpoint = defineEndpoint({ handler: () => ({ at: new Date(), tags: ["a"] }) });

      expectTypeOf<WireOf<typeof endpoint>["*"]["response"]>().toEqualTypeOf<{
        default: { at: string; tags: ["a"] };
      }>();

      const raw = defineEndpoint({ handler: () => new Response("ok") });

      expectTypeOf<WireOf<typeof raw>["*"]["response"]>().toEqualTypeOf<{ default: unknown }>();

      const bytes = defineEndpoint({ handler: () => new Blob(["x"]) });

      expectTypeOf<WireOf<typeof bytes>["*"]["response"]>().toEqualTypeOf<{ default: unknown }>();
    });

    it("types an h3 HTTPResponse return as unknown, like a Response", () => {
      const page = defineEndpoint({ handler: () => html("<p>hi</p>") });

      expectTypeOf<WireOf<typeof page>["*"]["response"]>().toEqualTypeOf<{ default: unknown }>();

      const moved = defineEndpoint({ handler: () => redirect("/next") });

      expectTypeOf<WireOf<typeof moved>["*"]["response"]>().toEqualTypeOf<{ default: unknown }>();

      const empty = defineEndpoint({ handler: () => noContent() });

      expectTypeOf<WireOf<typeof empty>["*"]["response"]>().toEqualTypeOf<{ default: unknown }>();
      expectTypeOf<ResponseWire<HTTPResponse>>().toBeUnknown();
    });

    it("types each method of a multi-form endpoint from its own contract", () => {
      const endpoint = defineEndpoint({
        validate: { params: z.object({ id: z.coerce.number() }) },

        get: {
          validate: { response: Issue },
          handler: () => ({ id: 1, createdAt: new Date(), tags: [] }),
        },
        patch: { validate: { body: z.object({ title: z.string() }) }, handler: () => null },
      });
      type Contract = WireOf<typeof endpoint>;

      expectTypeOf<Contract["GET"]["body"]>().toBeUnknown();
      expectTypeOf<Contract["GET"]["params"]>().toEqualTypeOf<{ id: unknown }>();
      expectTypeOf<Contract["PATCH"]["response"]>().toEqualTypeOf<{ default: "" }>();
      expectTypeOf({ title: "a" }).toExtend<Contract["PATCH"]["body"]["application/json"]>();
    });

    it("types the shared query and response statuses of a multi-form endpoint in every method", () => {
      const endpoint = defineEndpoint({
        validate: { query: z.object({ limit: z.coerce.number() }), response: { 404: NotFound } },

        get: {
          validate: { response: Issue },
          handler: () => ({ id: 1, createdAt: new Date(), tags: [] }),
        },
        put: {
          validate: { response: { 404: z.object({ code: z.number() }) } },
          handler: () => ({ code: 1 }),
        },
        delete: { handler: () => noContent() },
      });
      type Contract = WireOf<typeof endpoint>;

      expectTypeOf({ limit: 1 }).toExtend<Contract["DELETE"]["query"]>();
      expectTypeOf({}).not.toExtend<Contract["DELETE"]["query"]>();
      expectTypeOf<Contract["GET"]["response"]>().toEqualTypeOf<{
        200: { id: number; createdAt: string; tags: string[] };
        404: { message: string };
      }>();
      expectTypeOf<Contract["PUT"]["response"]>().toEqualTypeOf<{ 404: { code: number } }>();
      expectTypeOf<Contract["DELETE"]["response"]>().toEqualTypeOf<{ 404: { message: string } }>();
      expectTypeOf<keyof Contract["DELETE"]["errors"]>().toEqualTypeOf<400>();

      const unvalidated = defineEndpoint({
        validate: { response: { 404: NotFound } },

        get: { handler: () => ({ message: "Not found" }) },
      });

      expectTypeOf<keyof WireOf<typeof unvalidated>["GET"]["errors"]>().toBeNever();
    });
  });

  describe("method casing", () => {
    it("accepts lowercase methods, alone and in lists", () => {
      const get = defineEndpoint({ method: "get", handler: () => 1 });
      const many = defineEndpoint({ method: ["post", "PUT"], handler: () => 1 });

      expectTypeOf<keyof TypesOf<typeof get>["operations"]>().toEqualTypeOf<"GET">();
      expectTypeOf<keyof TypesOf<typeof many>["operations"]>().toEqualTypeOf<"POST" | "PUT">();
      expect(() =>
        // @ts-expect-error methods are either uppercase or lowercase
        defineEndpoint({ method: "Get", handler: () => 1 }),
      ).toThrow(TypeError);
    });
  });

  describe("schema libraries", () => {
    it("valibot", () => {
      const Query = v.object({
        limit: v.optional(v.pipe(v.string(), v.toNumber()), "20"),
        status: v.optional(v.picklist(["open", "closed"])),
        tags: v.optional(v.array(v.string())),
      });
      const Body = v.object({ title: v.string(), due: v.pipe(v.string(), v.toDate()) });
      const endpoint = defineEndpoint({
        method: "POST",
        validate: {
          params: v.object({ id: v.pipe(v.string(), v.transform(Number)) }),
          query: Query,
          body: Body,
          response: v.object({ id: v.number(), at: v.date() }),
        },

        handler: () => ({ id: 1, at: new Date() }),
      });

      expectTypeOf<RequestQueryOf<typeof endpoint>>().toEqualTypeOf<{
        limit?: string;
        status?: "open" | "closed";
        tags?: [string, string, ...string[]];
      }>();
      expectTypeOf({ title: "a", due: new Date() }).toExtend<RequestBodyOf<typeof endpoint>>();

      type Post = WireOf<typeof endpoint>["POST"];

      expectTypeOf({ id: 1 }).toExtend<Post["params"]>();
      expectTypeOf({ limit: 20 }).toExtend<Post["query"]>();
      expectTypeOf<Post["response"]>().toEqualTypeOf<{ 200: { id: number; at: string } }>();
    });

    it("arktype", () => {
      const endpoint = defineEndpoint({
        method: "POST",
        validate: {
          params: type({ id: "string.integer.parse" }),
          query: type({ "limit?": "string.numeric.parse", "status?": "'open' | 'closed'" }),
          body: type({ title: "string", due: "string.date.parse" }),
          response: type({ id: "number", at: "Date" }),
        },

        handler: () => ({ id: 1, at: new Date() }),
      });

      expectTypeOf<RequestQueryOf<typeof endpoint>>().toEqualTypeOf<{
        limit?: string;
        status?: "open" | "closed";
      }>();
      // limitation: ArkType input types drop string refinements, so a non-numeric string passes
      expectTypeOf<{ limit: "abc" }>().toExtend<RequestQueryOf<typeof endpoint>>();
      expectTypeOf<{ limit: "abc" }>().toExtend<WireOf<typeof endpoint>["POST"]["query"]>();
      expectTypeOf({ title: "a", due: new Date() }).toExtend<RequestBodyOf<typeof endpoint>>();

      type Post = WireOf<typeof endpoint>["POST"];

      expectTypeOf({ id: 1 }).toExtend<Post["params"]>();
      expectTypeOf({ limit: 1 }).toExtend<Post["query"]>();
      expectTypeOf<Post["response"]>().toEqualTypeOf<{ 200: { id: number; at: string } }>();
    });
  });
});
