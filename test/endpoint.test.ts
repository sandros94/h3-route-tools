import type { StandardSchemaV1 } from "@standard-schema/spec";
import { type } from "arktype";
import {
  H3,
  assertBodySize,
  defineHandler,
  defineValidatedHandler,
  EventStream,
  getQuery,
  getRouterParam,
  getRouterParams,
  getValidatedRouterParams,
  html,
  HTTPError,
  HTTPResponse,
  noContent,
  readBody,
  redirect,
  redirectBack,
  setCookie,
} from "h3";
import type {
  EventHandlerRequest,
  EventHandlerWithFetch,
  H3Event,
  HTTPMethod,
  Middleware,
} from "h3";
import { noContent as otherNoContent } from "h3-copy";
import * as v from "valibot";
import { describe, expect, expectTypeOf, it, vi } from "vitest";
import { z } from "zod";

import { parseEndpointDefinition } from "../src/definition.ts";
import {
  defineEndpoint,
  defineEndpoints,
  getEndpointDefinition,
  getEndpointInput,
} from "../src/index.ts";
import type {
  AnyEndpoint,
  ClientInput,
  EndpointClientRequest,
  EndpointEvent,
  EndpointWire,
  InvalidBodyErrorWire,
  MultiEndpointDefinition,
  OpenAPIOperationOverride,
  ResponseWire,
  TypedFormData,
  TypedSearchParams,
  ValidationErrorHook,
  ValidationErrorWire,
} from "../src/index.ts";
import type { OperationObject, OperationPatch } from "../src/openapi/index.ts";
import type {
  OperationsOf,
  RequestOf,
  ResponseOf,
  TypesOf,
  WireOf,
} from "./fixtures/endpoint-types.ts";
import {
  Body,
  Headers,
  Issue,
  NewIssue,
  NotFound,
  Params,
  ping,
  ProjectParams,
} from "./fixtures/issue-api.ts";
import type {
  RequestBodyOf,
  RequestHeadersOf,
  RequestQueryOf,
  ResponseBodyOf,
} from "./fixtures/nuxt-request-types.ts";

declare module "h3" {
  interface H3EventContext {
    user?: { id: string; role: "admin" | "member" };
  }
}

const Query = z.object({
  limit: z.coerce.number().max(50).default(20),
  since: z.iso.datetime().optional(),
});
const Status = z.enum(["open", "closed"]);
const TaggedIssue = z.object({ id: z.number(), status: Status, tags: z.array(z.string()) });

const ListQuery = z.object({
  limit: z.coerce.number().default(20),
  page: z.coerce.number().optional(),
  sort: z.string().transform((s) => s.split(",")),
  status: z.enum(["open", "closed"]).optional(),
  since: z.iso.datetime().optional(),
  tags: z.array(z.string()).optional(),
});
const IssueBody = z.object({
  title: z.string(),
  due: z.iso.date().transform((s) => new Date(s)),
  status: z.enum(["open", "closed"]),
  labels: z.array(z.string()).optional(),
  estimate: z.number().nullable(),
});
const TenantHeaders = z.object({ "x-tenant": z.string(), "x-limit": z.coerce.number().optional() });
const DatedIssue = z.object({ id: z.number(), createdAt: z.date(), tags: z.array(z.string()) });

const URL_BASE = "http://localhost";
const DUE_DATE = "2026-03-01";

describe("defineEndpoint", () => {
  describe("method", () => {
    it("answers only the declared methods, others get 405 with Allow", async () => {
      const endpoint = defineEndpoint({
        method: ["POST", "put"],

        handler: (event) => event.req.method,
      });

      expect(await (await endpoint.fetch(toRequest("/", { method: "POST" }))).text()).toBe("POST");
      expect(await (await endpoint.fetch(toRequest("/", { method: "PUT" }))).text()).toBe("PUT");
      expectTypeOf<keyof OperationsOf<typeof endpoint>>().toEqualTypeOf<"POST" | "PUT">();

      const response = await endpoint.fetch(toRequest("/", { method: "DELETE" }));

      expect(response.status).toBe(405);
      expect(response.headers.get("allow")).toBe("POST, PUT");
    });

    it("answers HEAD with the GET operation and lists HEAD in Allow", async () => {
      const handler = vi.fn<(event: H3Event) => string>((event) => {
        event.res.headers.set("x-ran", "1");
        return "body";
      });
      const endpoint = defineEndpoint({ method: "GET", handler });

      const head = await endpoint.fetch(toRequest("/", { method: "HEAD" }));

      expect(head.status).toBe(200);
      expect(head.headers.get("x-ran")).toBe("1");
      expect(await head.text()).toBe("");
      expect(handler).toHaveBeenCalledOnce();

      const post = await endpoint.fetch(toRequest("/", { method: "POST" }));

      expect(post.status).toBe(405);
      expect(post.headers.get("allow")).toBe("GET, HEAD");
    });

    it("answers OPTIONS only when declared", async () => {
      const get = defineEndpoint({ method: "GET", handler: () => "ok" });

      const undeclared = await get.fetch(toRequest("/", { method: "OPTIONS" }));

      expect(undeclared.status).toBe(405);
      expect(undeclared.headers.get("allow")).toBe("GET, HEAD");

      const withOptions = defineEndpoint({ method: ["GET", "OPTIONS"], handler: () => "ok" });

      expect((await withOptions.fetch(toRequest("/", { method: "OPTIONS" }))).status).toBe(200);

      const post = await withOptions.fetch(toRequest("/", { method: "POST" }));

      expect(post.headers.get("allow")).toBe("GET, OPTIONS, HEAD");
    });

    it("answers every method without a method", async () => {
      const endpoint = defineEndpoint({ handler: (event) => event.req.method });

      for (const method of ["GET", "DELETE", "OPTIONS", "QUERY"]) {
        expect(await (await endpoint.fetch(toRequest("/", { method }))).text()).toBe(method);
      }

      expectTypeOf<keyof OperationsOf<typeof endpoint>>().toEqualTypeOf<"*">();
    });

    it("gates a method-specific endpoint mounted on every method", async () => {
      const app = new H3().all("/issues", defineEndpoint({ method: "GET", handler: () => "ok" }));

      expect((await fetchApp(app, "/issues")).status).toBe(200);
      expect((await fetchApp(app, "/issues", { method: "PATCH" })).status).toBe(405);
    });

    it("keys the operations and the wire by uppercase method, `*` without one", () => {
      const omitted = defineEndpoint({ handler: () => 1 });
      const get = defineEndpoint({ method: "get", handler: () => 1 });
      const many = defineEndpoint({ method: ["get", "QUERY"], handler: () => 1 });
      const multi = defineEndpoint({ get: { handler: () => 1 }, delete: { handler: () => 1 } });

      expectTypeOf<keyof OperationsOf<typeof omitted>>().toEqualTypeOf<"*">();
      expectTypeOf<keyof OperationsOf<typeof get>>().toEqualTypeOf<"GET">();
      expectTypeOf<keyof OperationsOf<typeof many>>().toEqualTypeOf<"GET" | "QUERY">();
      expectTypeOf(many).toExtend<AnyEndpoint>();
      expectTypeOf<keyof WireOf<typeof omitted>>().toEqualTypeOf<"*">();
      expectTypeOf<keyof WireOf<typeof get>>().toEqualTypeOf<"GET">();
      expectTypeOf<keyof WireOf<typeof many>>().toEqualTypeOf<"GET" | "QUERY">();
      expectTypeOf<keyof WireOf<typeof multi>>().toEqualTypeOf<"GET" | "DELETE">();
    });

    it("accepts every h3 method in either case", () => {
      const query = defineEndpoint({ method: "QUERY", handler: () => 1 });
      const lower = defineEndpoint({ method: ["post", "PUT"], handler: () => 1 });

      expect(Object.keys(getEndpointDefinition(query).operations)).toEqual(["QUERY"]);
      expect(Object.keys(getEndpointDefinition(lower).operations)).toEqual(["POST", "PUT"]);
      expectTypeOf<keyof OperationsOf<typeof query>>().toEqualTypeOf<"QUERY">();
      expectTypeOf<keyof OperationsOf<typeof lower>>().toEqualTypeOf<"POST" | "PUT">();
    });

    it("types an endpoint whose handler is any by its schemas, with an unknown return", () => {
      // As Nuxt's auto-imported `defineEventHandler` returns it
      const untyped: any = () => "ok";
      const note = defineEndpoint({
        method: "POST",
        validate: { body: z.object({ text: z.string() }) },

        handler: untyped,
      });

      expectTypeOf<keyof OperationsOf<typeof note>>().toEqualTypeOf<"POST">();
      expectTypeOf<ResponseOf<typeof note>>().toEqualTypeOf<unknown>();
    });
  });

  describe("middleware", () => {
    it("runs around the whole operation, before the method gate", async () => {
      const calls: string[] = [];
      const seen: unknown[] = [];
      const outer: Middleware = async (event, next) => {
        calls.push("outer:in");
        seen.push(event.context.validated);

        try {
          return await next();
        } finally {
          calls.push("outer:out");
        }
      };

      const inner: Middleware = () => {
        calls.push("inner");
      };

      const endpoint = defineEndpoint({
        method: "GET",
        validate: { query: Query },

        middleware: [outer, inner],

        handler: () => {
          calls.push("handler");
          return "ok";
        },
      });

      await endpoint.fetch(toRequest("/?limit=5"));

      expect(calls).toEqual(["outer:in", "inner", "handler", "outer:out"]);
      expect(seen).toEqual([undefined]);

      calls.length = 0;

      expect((await endpoint.fetch(toRequest("/", { method: "POST" }))).status).toBe(405);
      expect(calls).toEqual(["outer:in", "inner", "outer:out"]);
    });

    it("can answer instead of the handler", async () => {
      const handler = vi.fn<() => string>(() => "handler");
      const endpoint = defineEndpoint({ middleware: [() => "middleware"], handler });

      expect(await (await endpoint.fetch(toRequest("/"))).text()).toBe("middleware");
      expect(handler).not.toHaveBeenCalled();
    });

    it("carries the H3EventContext augmentation a middleware sets", async () => {
      const auth: Middleware = (event) => {
        event.context.user = { id: "giulia", role: "admin" };
      };

      const single = defineEndpoint({
        middleware: [auth],

        handler: (event) => {
          expectTypeOf(event.context.user).toEqualTypeOf<
            { id: string; role: "admin" | "member" } | undefined
          >();
          return event.context.user?.id;
        },
      });
      const multi = defineEndpoint({
        middleware: [auth],

        get: {
          middleware: [auth],
          handler: (event) => event.context.user?.role,
        },
      });

      expect(await (await single.fetch(toRequest("/"))).text()).toBe("giulia");
      expect(await (await multi.fetch(toRequest("/"))).text()).toBe("admin");
    });
  });

  describe("content-type gate", () => {
    it("refuses an undeclared media type with 415 before the handler runs", async () => {
      const handler = vi.fn<() => string>(() => "ok");
      const endpoint = defineEndpoint({ method: "POST", validate: { body: Body }, handler });

      const response = await endpoint.fetch(
        toRequest("/", { method: "POST", headers: { "content-type": "text/plain" }, body: "hi" }),
      );

      expect(response.status).toBe(415);
      expect(await response.json()).toMatchObject({
        status: 415,
        statusText: "Unsupported Media Type",
        message: "Unsupported Content-Type: text/plain. Expected one of: application/json",
      });
      expect(handler).not.toHaveBeenCalled();
    });

    it("ignores media-type parameters", async () => {
      const endpoint = defineEndpoint({
        method: "POST",
        validate: { body: Body },

        handler: async (event) => (await event.req.json()).title,
      });
      const init = toJSONInit(
        { title: "a", due: "2026-01-01" },
        { headers: { "content-type": "Application/JSON; charset=utf-8" } },
      );

      expect(await (await endpoint.fetch(toRequest("/", init))).text()).toBe("a");
    });

    it("validates against the most specific declared media type", async () => {
      const endpoint = defineEndpoint({
        method: "POST",
        validate: {
          body: {
            "*/*": z.string().transform(() => "any"),
            "application/*": z.string().transform(() => "application"),
            "application/merge-patch+json": z.object({ title: z.string() }),
          },
        },

        handler: async (event) => {
          const type = event.req.headers.get("content-type");
          return type === "application/merge-patch+json"
            ? event.req.json()
            : { text: await event.req.text(), type };
        },
      });
      const patch = toJSONInit(
        { title: "a" },
        { headers: { "content-type": "application/merge-patch+json" } },
      );

      expect(await (await endpoint.fetch(toRequest("/", patch))).json()).toEqual({ title: "a" });

      const xml = { method: "POST", headers: { "content-type": "application/xml" }, body: "<a/>" };

      expect(await (await endpoint.fetch(toRequest("/", xml))).json()).toEqual({
        text: "application",
        type: "application/xml",
      });
    });

    it("validates a request without body and content-type as undefined", async () => {
      const required = defineEndpoint({
        method: "POST",
        validate: { body: Body },

        handler: (event) => event.req.json(),
      });

      expect((await required.fetch(toRequest("/", { method: "POST" }))).status).toBe(400);

      const optional = defineEndpoint({
        method: "POST",
        validate: { body: z.object({ title: z.string() }).default({ title: "none" }) },

        handler: async (event) => (await event.req.json()).title,
      });

      expect(await (await optional.fetch(toRequest("/", { method: "POST" }))).text()).toBe("none");

      const announcedEmpty = await optional.fetch(
        toRequest("/", { method: "POST", headers: { "content-length": "0" } }),
      );

      expect(await announcedEmpty.text()).toBe("none");
    });

    it("refuses a body without content-type with 415", async () => {
      const reading = defineEndpoint({
        method: "POST",
        validate: { body: Body },

        handler: (event) => event.req.json(),
      });

      const response = await reading.fetch(
        toRequest("/", { method: "POST", body: new TextEncoder().encode("{}") }),
      );

      expect(response.status).toBe(415);

      const handler = vi.fn<() => string>(() => "ok");
      const ignoring = defineEndpoint({ method: "POST", validate: { body: Body }, handler });

      const announced = await ignoring.fetch(
        toRequest("/", {
          method: "POST",
          headers: { "content-length": "2" },
          body: new TextEncoder().encode("{}"),
        }),
      );

      expect(announced.status).toBe(415);
      expect(await announced.json()).toMatchObject({
        statusText: "Unsupported Media Type",
        message: "Missing Content-Type. Expected one of: application/json",
      });

      const chunked = await ignoring.fetch(
        toRequest("/", {
          method: "POST",
          headers: { "transfer-encoding": "chunked" },
          body: new TextEncoder().encode("{}"),
        }),
      );

      expect(chunked.status).toBe(415);
      expect(handler).not.toHaveBeenCalled();
    });

    it("passes raw media types through unvalidated", async () => {
      const endpoint = defineEndpoint({
        method: "POST",
        validate: { body: Body },
        raw: { body: { "application/octet-stream": true } },

        handler: async (event) => new Uint8Array(await event.req.arrayBuffer()).length,
      });
      const octetStream = {
        method: "POST",
        headers: { "content-type": "application/octet-stream" },
      };

      const response = await endpoint.fetch(
        toRequest("/", { ...octetStream, body: new Uint8Array([1, 2, 3]) }),
      );

      expect(await response.text()).toBe("3");

      const plainText = { method: "POST", headers: { "content-type": "text/plain" }, body: "x" };

      expect((await endpoint.fetch(toRequest("/", plainText))).status).toBe(415);
    });

    it("refuses json(), text() and formData() on a raw media type with 415", async () => {
      const readers = ["json", "text", "formData"] as const;

      for (const reader of readers) {
        const endpoint = defineEndpoint({
          method: "POST",
          validate: { body: Body },
          raw: { body: { "application/octet-stream": true } },

          handler: (event) => event.req[reader](),
        });

        const response = await endpoint.fetch(
          toRequest("/", {
            method: "POST",
            headers: { "content-type": "application/octet-stream" },
            body: JSON.stringify({ title: 1, due: "never" }),
          }),
        );

        expect(response.status).toBe(415);
        expect(await response.json()).toMatchObject({
          statusText: "Unsupported Media Type",
          message:
            "Unsupported Content-Type: application/octet-stream. Expected one of: application/json",
        });
      }
    });

    it("leaves requests alone without a body schema", async () => {
      const endpoint = defineEndpoint({ method: "POST", handler: (event) => readBody(event) });

      const response = await endpoint.fetch(toRequest("/", toJSONInit({ anything: true })));

      expect(await response.json()).toEqual({ anything: true });
    });
  });

  describe("params, query and headers", () => {
    it("stores each declared part's OUTPUT on context.validated", async () => {
      let context: H3Event["context"] | undefined;
      const endpoint = defineEndpoint({
        validate: { params: Params, query: Query, headers: Headers },

        handler: (event) => {
          expectTypeOf(event.context.validated).toEqualTypeOf<{
            params: { id: number };
            query: { limit: number; since?: string | undefined };
            headers: { "x-tenant": string };
          }>();
          context = event.context;
          return null;
        },
      });
      const app = new H3().get("/issues/:id", endpoint);

      await fetchApp(app, "/issues/7?limit=5", { headers: { "X-Tenant": "acme" } });

      expect(context?.validated).toEqual({
        params: { id: 7 },
        query: { limit: 5 },
        headers: { "x-tenant": "ACME" },
      });
      expect(context?.params).toEqual({ id: "7" });
    });

    it("stores only the declared parts", async () => {
      let validated: unknown;
      let bare: unknown;
      const endpoint = defineEndpoint({
        validate: { query: Query },

        handler: (event) => {
          expectTypeOf(event.context.validated).toEqualTypeOf<{
            query: { limit: number; since?: string | undefined };
          }>();
          validated = event.context.validated;
          return null;
        },
      });
      const unvalidated = defineEndpoint({
        handler: (event) => {
          expectTypeOf(event).not.toBeAny();
          expectTypeOf(event.context.validated).toEqualTypeOf<{}>();
          expectTypeOf(event.context.params).toEqualTypeOf<Record<string, string> | undefined>();
          bare = event.context.validated;
          return null;
        },
      });

      await endpoint.fetch(toRequest("/"));
      await unvalidated.fetch(toRequest("/"));

      expect(validated).toEqual({ query: { limit: 20 } });
      expect(bare).toEqual({});
    });

    it("reads parts the way h3 does", async () => {
      let validated: unknown;
      const endpoint = defineEndpoint({
        validate: {
          params: z.object({ name: z.string() }),
          query: z.object({ tag: z.array(z.string()) }),
        },

        handler: (event) => {
          validated = event.context.validated;
          return null;
        },
      });

      await fetchApp(new H3().get("/files/:name", endpoint), "/files/a%20b?tag=x&tag=y");

      expect(validated).toEqual({ params: { name: "a%20b" }, query: { tag: ["x", "y"] } });
    });

    it("refuses invalid parts with the same 400 as h3's validated handler", async () => {
      const endpoint = defineEndpoint({ validate: { query: Query }, handler: () => null });
      const h3Handler = defineValidatedHandler({ validate: { query: Query }, handler: () => null });

      const [ours, theirs] = await Promise.all([
        endpoint.fetch(toRequest("/?limit=99")),
        h3Handler.fetch(toRequest("/?limit=99")),
      ]);

      expect(ours.status).toBe(400);
      expect(ours.statusText).toBe(theirs.statusText);

      const errorBody = await ours.json();

      expect(errorBody).toEqual(await theirs.json());
      expect(errorBody).toMatchObject({
        statusText: "Validation failed",
        data: { message: "Validation failed" },
      });
      expect(errorBody).not.toHaveProperty("stack");
    });

    it("validates params, then query, then headers, before the handler", async () => {
      const handler = vi.fn<() => null>(() => null);
      const sources: unknown[] = [];
      const endpoint = defineEndpoint({
        validate: {
          params: Params,
          query: Query,
          headers: Headers,
          onError: (result) => {
            sources.push(result._source);
            return { status: 400 };
          },
        },

        handler,
      });
      const app = new H3().get("/issues/:id", endpoint);

      expect((await fetchApp(app, "/issues/x?limit=99")).status).toBe(400);
      expect((await fetchApp(app, "/issues/1?limit=99")).status).toBe(400);
      expect((await fetchApp(app, "/issues/1")).status).toBe(400);
      expect(sources).toEqual(["params", "query", "headers"]);
      expect(handler).not.toHaveBeenCalled();
    });

    it("throws an HTTPError validate.onError returns as is", async () => {
      const endpoint = defineEndpoint({
        validate: {
          query: Query,
          onError: () =>
            new HTTPError({ status: 422, message: "Bad limit", data: { field: "limit" } }),
        },

        handler: () => null,
      });

      const response = await endpoint.fetch(toRequest("/?limit=99"));

      expect(response.status).toBe(422);
      expect(await response.json()).toMatchObject({
        message: "Bad limit",
        data: { field: "limit" },
      });
    });

    it("reads an absent header named after an Object.prototype member as absent", async () => {
      const endpoint = defineEndpoint({
        validate: { headers: z.object({ constructor: z.string().optional() }) },

        handler: () => null,
      });

      const response = await endpoint.fetch(toRequest("/"));

      expect(response.status).toBe(200);
    });

    it("reads an absent param named after an Object.prototype member as absent", async () => {
      const endpoint = defineEndpoint({
        validate: { params: z.object({ id: z.string(), toString: z.string().optional() }) },

        handler: () => null,
      });

      const response = await fetchApp(new H3().get("/issues/:id", endpoint), "/issues/1");

      expect(response.status).toBe(200);
    });

    it("builds the error from validate.onError, typed as h3's validation error hook", async () => {
      const endpoint = defineEndpoint({
        validate: {
          headers: Headers,
          onError: (result) => {
            expectTypeOf(result.issues).toExtend<readonly unknown[]>();
            return {
              status: 422,
              statusText: "Unprocessable",
              message: `${result._source}: ${result.issues.length} issue`,
            };
          },
        },

        handler: () => null,
      });
      const h3Handler = defineValidatedHandler({
        validate: {
          headers: Headers,
          onError: (result) => ({
            status: 422,
            statusText: "Unprocessable",
            message: `${result._source}: ${result.issues.length} issue`,
          }),
        },
        handler: () => null,
      });

      const [ours, theirs] = await Promise.all([
        endpoint.fetch(toRequest("/")),
        h3Handler.fetch(toRequest("/")),
      ]);

      expect(ours.status).toBe(422);

      const errorBody = await ours.json();

      expect(errorBody).toEqual(await theirs.json());
      expect(errorBody).toMatchObject({ message: "headers: 1 issue" });
    });
  });

  describe("body", () => {
    it("resolves req.json() to the validated OUTPUT, as often as read", async () => {
      const endpoint = defineEndpoint({
        method: "POST",
        validate: { body: Body },

        handler: async (event) => {
          const first = await event.req.json();
          const second = await event.req.json();
          expectTypeOf(first).toEqualTypeOf<{ title: string; due: Date }>();
          return {
            first: first.due instanceof Date,
            same: first.due.getTime() === second.due.getTime(),
          };
        },
      });

      expect(
        await (
          await endpoint.fetch(toRequest("/", toJSONInit({ title: "a", due: DUE_DATE })))
        ).json(),
      ).toEqual({
        first: true,
        same: true,
      });
    });

    it("types req.json() as declared for an optional or nullable body, keeping the event an H3Event", async () => {
      const optional = defineEndpoint({
        method: "POST",
        validate: { body: Body.optional() },

        handler: async (event) => {
          const base: H3Event = event;
          const body = await event.req.json();
          expectTypeOf(body).toEqualTypeOf<{ title: string; due: Date } | undefined>();
          return body === undefined ? base.url.pathname : "read";
        },
      });
      const nullable = defineEndpoint({
        method: "POST",
        validate: { body: Body.nullable() },

        handler: async (event) => {
          const base: H3Event = event;
          expectTypeOf(await event.req.json()).toEqualTypeOf<{ title: string; due: Date } | null>();
          expectTypeOf(() => event.req.clone().json()).returns.resolves.toEqualTypeOf<{
            title: string;
            due: Date;
          } | null>();
          return base.url.pathname;
        },
      });

      expect(await (await optional.fetch(toRequest("/a", { method: "POST" }))).text()).toBe("/a");
      expect(
        await (await optional.fetch(toRequest("/a", { ...toJSONInit(null), body: "" }))).text(),
      ).toBe("/a");
      expect(await (await nullable.fetch(toRequest("/b", toJSONInit(null)))).text()).toBe("/b");
    });

    it("refuses an invalid body with the same 400 as h3's validated handler", async () => {
      const endpoint = defineEndpoint({
        method: "POST",
        validate: { body: Body },

        handler: (event) => event.req.json(),
      });
      const h3Handler = defineValidatedHandler({
        validate: { body: Body },
        handler: (event) => event.req.json(),
      });

      const [ours, theirs] = await Promise.all([
        endpoint.fetch(toRequest("/", toJSONInit({ title: 1 }))),
        h3Handler.fetch(toRequest("/", toJSONInit({ title: 1 }))),
      ]);

      expect(ours.status).toBe(400);
      expect(await ours.json()).toEqual(await theirs.json());
    });

    it("passes the body source to validate.onError", async () => {
      const endpoint = defineEndpoint({
        method: "POST",
        validate: {
          body: Body,
          onError: (result) => ({ status: 422, message: `${result._source}` }),
        },

        handler: (event) => event.req.json(),
      });

      const response = await endpoint.fetch(toRequest("/", toJSONInit({ title: 1 })));

      expect(response.status).toBe(422);
      expect(await response.json()).toMatchObject({ message: "body" });
    });

    it("refuses malformed JSON like h3", async () => {
      const endpoint = defineEndpoint({
        method: "POST",
        validate: { body: Body },

        handler: (event) => event.req.json(),
      });

      const response = await endpoint.fetch(toRequest("/", { ...toJSONInit(null), body: "{" }));

      expect(response.status).toBe(400);
      expect(await response.json()).toMatchObject({
        statusText: "Bad Request",
        message: "Invalid JSON body",
      });
    });

    it("returns the original text from req.text(), once the body is valid", async () => {
      const raw = `{ "title" : "caffè ☕",\n  "due": "${DUE_DATE}" }  `;
      const endpoint = defineEndpoint({
        method: "POST",
        validate: { body: Body },

        handler: async (event) => ({ text: await event.req.text(), json: await event.req.json() }),
      });

      const response = await endpoint.fetch(toRequest("/", { ...toJSONInit(null), body: raw }));

      expect(await response.json()).toEqual({
        text: raw,
        json: { title: "caffè ☕", due: `${DUE_DATE}T00:00:00.000Z` },
      });

      const invalid = await endpoint.fetch(
        toRequest("/", { ...toJSONInit(null), body: `{ "title": 1 }` }),
      );

      expect(invalid.status).toBe(400);
    });

    it("returns validated but untransformed data from h3's readBody, typed unknown", async () => {
      const endpoint = defineEndpoint({
        method: "POST",
        validate: { body: Body },

        handler: async (event) => {
          const body = await readBody(event);
          expectTypeOf(body).toBeUnknown();
          expectTypeOf(() => readBody<z.input<typeof Body>>(event)).returns.resolves.toEqualTypeOf<
            { title: string; due: string } | undefined
          >();
          return body;
        },
      });

      expect(
        await (
          await endpoint.fetch(toRequest("/", toJSONInit({ title: "a", due: DUE_DATE })))
        ).json(),
      ).toEqual({
        title: "a",
        due: DUE_DATE,
      });
      expect((await endpoint.fetch(toRequest("/", toJSONInit({ title: "a" })))).status).toBe(400);
    });

    it("validates multipart bodies as h3 parses them and returns the FormData", async () => {
      const Upload = z.object({
        title: z.string(),
        tags: z.array(z.string()),
        file: z.instanceof(File),
      });
      const endpoint = defineEndpoint({
        method: "POST",
        validate: { body: { "multipart/form-data": Upload } },

        handler: async (event) => {
          const form = await event.req.formData();
          const file = form.get("file") as File;
          return { tags: form.getAll("tags"), file: [file.name, await file.text()] };
        },
      });
      const form = new FormData();
      form.append("title", "a");
      form.append("tags", "x");
      form.append("tags", "y");
      form.append("file", new Blob(["hello"]), "hello.txt");

      const response = await endpoint.fetch(toRequest("/", { method: "POST", body: form }));

      expect(await response.json()).toEqual({ tags: ["x", "y"], file: ["hello.txt", "hello"] });

      form.delete("tags");
      form.append("tags", "x");

      expect((await endpoint.fetch(toRequest("/", { method: "POST", body: form }))).status).toBe(
        400,
      );
    });

    it("validates urlencoded bodies as h3 parses them, whichever reader", async () => {
      const createUrlencodedEndpoint = (handler: (event: H3Event) => unknown) =>
        defineEndpoint({
          method: "POST",
          validate: {
            body: { "application/x-www-form-urlencoded": z.object({ tag: z.array(z.string()) }) },
          },

          handler,
        });
      const toUrlencodedRequest = (body: string) =>
        toRequest("/", { method: "POST", body: new URLSearchParams(body) });
      const text = createUrlencodedEndpoint((event) => event.req.text());
      const parsed = createUrlencodedEndpoint((event) => readBody(event));
      const form = createUrlencodedEndpoint(async (event) =>
        (await event.req.formData()).getAll("tag"),
      );

      expect(await (await text.fetch(toUrlencodedRequest("tag=a&tag=b"))).text()).toBe(
        "tag=a&tag=b",
      );
      expect(await (await parsed.fetch(toUrlencodedRequest("tag=a&tag=b"))).json()).toEqual({
        tag: ["a", "b"],
      });
      expect(await (await form.fetch(toUrlencodedRequest("tag=a&tag=b"))).json()).toEqual([
        "a",
        "b",
      ]);

      for (const endpoint of [text, parsed, form]) {
        expect((await endpoint.fetch(toUrlencodedRequest("tag=a"))).status).toBe(400);
      }
    });

    it("returns the OUTPUT of a text body from req.text(), the bytes as sent from arrayBuffer()", async () => {
      const Comment = z.string().trim().min(1);
      const endpoint = defineEndpoint({
        method: "POST",
        validate: { body: { "text/plain": Comment } },

        handler: async (event) => [
          await event.req.text(),
          new TextDecoder().decode(await event.req.arrayBuffer()),
        ],
      });

      const response = await endpoint.fetch(toRequest("/", { method: "POST", body: "  hello  " }));

      expect(await response.json()).toEqual(["hello", "  hello  "]);
      expect((await endpoint.fetch(toRequest("/", { method: "POST", body: "  " }))).status).toBe(
        400,
      );
    });

    it("refuses req.text() with a 500 when the text OUTPUT is no string", async () => {
      const Csv = z.string().transform((csv) => csv.split(","));
      const createCsvEndpoint = (handler: (event: H3Event) => unknown) =>
        defineEndpoint({ method: "POST", validate: { body: { "text/csv": Csv } }, handler });
      const createCsvRequest = () =>
        toRequest("/", { method: "POST", headers: { "content-type": "text/csv" }, body: "a,b" });

      const { app, errors } = createCapturingApp(createCsvEndpoint((event) => event.req.text()));

      const textResponse = await app.fetch(createCsvRequest());

      expect(textResponse.status).toBe(500);
      expect(errors[0]?.message).toBe(
        "req.text(): the body OUTPUT is not a string: read it with getEndpointInput(event).body()",
      );

      const bodyResponse = await createCsvEndpoint((event) => getEndpointInput(event).body()).fetch(
        createCsvRequest(),
      );

      expect(await bodyResponse.json()).toEqual(["a", "b"]);
    });

    it("returns a FormData of the OUTPUT of a form body from req.formData()", async () => {
      const Upload = z.object({
        title: z.string().trim(),
        note: z.string().optional(),
        tags: z.array(z.string().toUpperCase()),
        file: z.instanceof(File),
      });
      const endpoint = defineEndpoint({
        method: "POST",
        validate: { body: { "multipart/form-data": Upload } },

        handler: async (event) => {
          const form = await event.req.formData();
          const file = form.get("file") as File;
          return {
            keys: [...form.keys()],
            title: form.get("title"),
            tags: form.getAll("tags"),
            file: [file.name, await file.text()],
            fresh: form !== (await event.req.formData()),
          };
        },
      });
      const form = new FormData();
      form.append("title", "  a  ");
      form.append("tags", "x");
      form.append("tags", "y");
      form.append("file", new Blob(["hello"]), "hello.txt");

      const response = await endpoint.fetch(toRequest("/", { method: "POST", body: form }));

      expect(await response.json()).toEqual({
        keys: ["title", "tags", "tags", "file"],
        title: "a",
        tags: ["X", "Y"],
        file: ["hello.txt", "hello"],
        fresh: true,
      });
    });

    it("returns a FormData of the OUTPUT of a urlencoded body, empty for an absent one", async () => {
      const endpoint = defineEndpoint({
        method: "POST",
        validate: {
          body: {
            "application/x-www-form-urlencoded": z.object({ q: z.string().trim() }).optional(),
          },
        },

        handler: async (event) => [...(await event.req.formData()).entries()],
      });
      const toUrlencodedRequest = (body: string) =>
        toRequest("/", {
          method: "POST",
          headers: { "content-type": "application/x-www-form-urlencoded" },
          body,
        });

      expect(await (await endpoint.fetch(toUrlencodedRequest("q=%20a%20"))).json()).toEqual([
        ["q", "a"],
      ]);
      expect(await (await endpoint.fetch(toUrlencodedRequest(""))).json()).toEqual([]);
    });

    it("refuses req.formData() with a 500 when the form OUTPUT is no form fields", async () => {
      const createFormApp = (schema: StandardSchemaV1) =>
        createCapturingApp(
          defineEndpoint({
            method: "POST",
            validate: { body: { "multipart/form-data": schema } },

            handler: async (event) => [...(await event.req.formData()).keys()],
          }),
        );

      const createQuantityRequest = () => {
        const form = new FormData();
        form.set("quantity", "3");
        return toRequest("/", { method: "POST", body: form });
      };

      const Quantity = z.object({ quantity: z.string() });
      class Fields {
        constructor(readonly quantity: string) {}
      }
      const refused = [
        z.object({ quantity: z.coerce.number() }),
        Quantity.transform((fields) => [fields]),
        z.object({ quantity: z.string().transform((n) => ({ n })) }),
        Quantity.transform((fields) => new Fields(fields.quantity)),
        Quantity.transform(() => null),
      ];
      const accepted = [
        Quantity,
        Quantity.transform((fields) => Object.assign(Object.create(null), fields)),
        Quantity.transform((fields) => ({ ...fields, note: undefined })),
      ];

      for (const schema of refused) {
        const { app, errors } = createFormApp(schema);

        expect((await app.fetch(createQuantityRequest())).status).toBe(500);
        expect(errors[0]?.message).toBe(
          "req.formData(): the body OUTPUT is not form fields (strings, files or lists of them): read it with getEndpointInput(event).body()",
        );
      }

      for (const schema of accepted) {
        const { app } = createFormApp(schema);

        expect(await (await app.fetch(createQuantityRequest())).json()).toEqual(["quantity"]);
      }
    });

    it("hands a form body schema exactly the fields sent, a repeated one as a list", async () => {
      const received: unknown[] = [];
      const Received: StandardSchemaV1 = {
        "~standard": {
          version: 1,
          vendor: "test",
          validate: (value) => {
            received.push(value);
            return { value };
          },
        },
      };
      const endpoint = defineEndpoint({
        method: "POST",
        validate: {
          body: { "application/x-www-form-urlencoded": Received, "multipart/form-data": Received },
        },

        handler: (event) => getEndpointInput(event).body(),
      });
      const form = new FormData();
      form.append("tag", "a");
      form.append("tag", "b");
      form.append("q", "x");

      await endpoint.fetch(
        toRequest("/", { method: "POST", body: new URLSearchParams("tag=a&tag=b&tag=c&q=x") }),
      );
      await endpoint.fetch(toRequest("/", { method: "POST", body: form }));

      expect(received).toEqual([
        { tag: ["a", "b", "c"], q: "x" },
        { tag: ["a", "b"], q: "x" },
      ]);
    });

    it("types req.json() per declared JSON media type, req.formData() and req.text() as h3 does", () => {
      const Form = z.object({ file: z.instanceof(File) });

      defineEndpoint({
        method: "POST",
        validate: {
          body: {
            "application/json": Body,
            "application/merge-patch+json": z.object({ title: z.string().optional() }),
            "multipart/form-data": Form,
          },
        },

        handler: async (event) => {
          expectTypeOf(await event.req.json()).toEqualTypeOf<
            { title: string; due: Date } | { title?: string | undefined }
          >();
          expectTypeOf(await event.req.formData()).toEqualTypeOf<FormData>();
          expectTypeOf(await event.req.text()).toEqualTypeOf<string>();
          return null;
        },
      });
    });

    it("refuses req.json() on a body of another media type, typed as h3 does", async () => {
      const endpoint = defineEndpoint({
        method: "POST",
        validate: { body: { "text/plain": z.string() } },

        handler: async (event) => {
          const body = await event.req.json();
          expectTypeOf(body).toEqualTypeOf<Awaited<ReturnType<H3Event["req"]["json"]>>>();
          return body;
        },
      });
      const form = defineEndpoint({
        method: "POST",
        validate: { body: { "multipart/form-data": z.object({ file: z.instanceof(File) }) } },

        handler: async (event) => {
          expectTypeOf(await event.req.json()).toEqualTypeOf<
            Awaited<ReturnType<H3Event["req"]["json"]>>
          >();
          return null;
        },
      });

      const response = await endpoint.fetch(toRequest("/", { method: "POST", body: "{}" }));

      expect(response.status).toBe(400);
      expect(await response.json()).toMatchObject({ message: "Invalid JSON body" });
      expectTypeOf(form).toExtend<AnyEndpoint>();
    });

    it("keeps arrayBuffer(), bytes() and blob() raw and unvalidated", async () => {
      const endpoint = defineEndpoint({
        method: "POST",
        validate: { body: Body },

        handler: async (event) => [
          new Uint8Array(await event.req.arrayBuffer()).length,
          (await event.req.bytes()).length,
          (await event.req.blob()).size,
        ],
      });

      const response = await endpoint.fetch(toRequest("/", { ...toJSONInit(null), body: "{}" }));

      expect(await response.json()).toEqual([2, 2, 2]);
    });

    it("hands each raw reader its own copy of the bytes, a blob typed as sent", async () => {
      const endpoint = defineEndpoint({
        method: "POST",
        validate: { body: Body.optional() },

        handler: async (event) => {
          new Uint8Array(await event.req.arrayBuffer()).fill(0);
          (await event.req.bytes()).fill(0);
          return {
            arrayBuffer: [...new Uint8Array(await event.req.arrayBuffer())],
            bytes: [...(await event.req.bytes())],
            type: (await event.req.blob()).type,
          };
        },
      });

      const sent = await endpoint.fetch(toRequest("/", { ...toJSONInit(null), body: "{}" }));
      const empty = await endpoint.fetch(toRequest("/", { method: "POST" }));

      expect(await sent.json()).toEqual({
        arrayBuffer: [123, 125],
        bytes: [123, 125],
        type: "application/json",
      });
      expect(await empty.json()).toEqual({ arrayBuffer: [], bytes: [], type: "" });
    });

    it("refuses req.formData() on a body of another media type or a malformed form like h3", async () => {
      const json = defineEndpoint({
        method: "POST",
        validate: { body: z.object({ title: z.string() }) },

        handler: async (event) => [...(await event.req.formData()).keys()],
      });
      const form = defineEndpoint({
        method: "POST",
        validate: { body: { "multipart/form-data": z.object({ title: z.string() }) } },

        handler: async (event) => [...(await event.req.formData()).keys()],
      });

      const fromJSON = await json.fetch(toRequest("/", toJSONInit({ title: "a" })));
      const malformed = await form.fetch(
        toRequest("/", {
          method: "POST",
          headers: { "content-type": "multipart/form-data; boundary=x" },
          body: "not a form",
        }),
      );

      for (const response of [fromJSON, malformed]) {
        expect(response.status).toBe(400);
        expect(await response.json()).toMatchObject({
          statusText: "Bad Request",
          message: "Invalid form data body",
        });
      }
    });

    it("keeps the rest of the request working", async () => {
      let seen: unknown;
      const endpoint = defineEndpoint({
        method: "POST",
        validate: { body: Body },

        handler: async (event) => {
          const clone = event.req.clone();
          const tagged = event.req as Request & { tag?: string };
          tagged.tag = "x";
          seen = {
            request: event.req instanceof Request,
            url: event.req.url,
            method: event.req.method,
            header: event.req.headers.get("content-type"),
            signal: event.req.signal instanceof AbortSignal,
            clone: await clone.text(),
            enumerable: Object.keys(event).includes("req"),
            tag: tagged.tag,
          };
          return event.req.json();
        },
      });

      const response = await endpoint.fetch(
        toRequest("/x", toJSONInit({ title: "a", due: DUE_DATE })),
      );

      expect(response.status).toBe(200);
      expect(seen).toEqual({
        request: true,
        url: `${URL_BASE}/x`,
        method: "POST",
        header: "application/json",
        signal: true,
        clone: JSON.stringify({ title: "a", due: DUE_DATE }),
        enumerable: true,
        tag: "x",
      });
    });

    it("accepts a body on an operation answering a method with one", () => {
      expect(() =>
        defineEndpoint({ method: ["GET", "POST"], validate: { body: Body }, handler: () => null }),
      ).not.toThrow();
      expect(() => defineEndpoint({ validate: { body: Body }, handler: () => null })).not.toThrow();
      expect(() =>
        defineEndpoint({ method: "DELETE", validate: { body: Body }, handler: () => null }),
      ).not.toThrow();
    });
  });

  describe("event.req replaced in the handler", () => {
    const Strict = z.object({ n: z.number() }).strict();

    const limited = defineEndpoint({
      method: "POST",
      validate: { body: Strict },

      handler: async (event) => {
        assertBodySize(event, 64);
        return event.req.json();
      },
    });

    it("keeps validating the body behind h3's assertBodySize", async () => {
      const valid = await limited.fetch(toRequest("/", toJSONInit({ n: 1 })));

      expect(await valid.json()).toEqual({ n: 1 });

      const invalid = await limited.fetch(toRequest("/", toJSONInit({ n: "evil", admin: true })));

      expect(invalid.status).toBe(400);
      expect(await invalid.json()).toMatchObject({ message: "Validation failed" });
    });

    it("keeps h3's body size limit", async () => {
      const padded = `{"n":1${" ".repeat(100)}}`;

      const form = defineEndpoint({
        method: "POST",
        validate: { body: { "application/x-www-form-urlencoded": z.object({ a: z.string() }) } },

        handler: async (event) => {
          assertBodySize(event, 2);
          return Object.fromEntries(await event.req.formData());
        },
      });
      const formInit = {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: "a=1&b=2",
      };

      const response = await limited.fetch(toRequest("/", { ...toJSONInit(null), body: padded }));
      const formResponse = await form.fetch(toRequest("/", formInit));

      expect(response.status).toBe(413);
      expect(formResponse.status).toBe(413);
    });

    it("validates the body of a request assigned to event.req", async () => {
      const endpoint = defineEndpoint({
        method: "POST",
        validate: { body: Strict },

        handler: (event) => {
          const { url, headers } = event.req;
          const body = JSON.stringify({ n: "evil" });
          (event as { req: Request }).req = new Request(url, { method: "POST", headers, body });
          return event.req.json();
        },
      });

      const response = await endpoint.fetch(toRequest("/", toJSONInit({ n: 1 })));

      expect(response.status).toBe(400);
    });
  });

  describe("req.clone()", () => {
    it("validates the body read from a clone, like the request itself, typed alike", async () => {
      const endpoint = defineEndpoint({
        method: "POST",
        validate: { body: Body },

        handler: async (event) => {
          const body = await event.req.clone().clone().json();
          expectTypeOf(body).toEqualTypeOf<{ title: string; due: Date }>();
          return { due: body.due instanceof Date, original: (await event.req.json()).title };
        },
      });

      const valid = await endpoint.fetch(toRequest("/", toJSONInit({ title: "a", due: DUE_DATE })));

      expect(await valid.json()).toEqual({ due: true, original: "a" });

      const invalid = await endpoint.fetch(toRequest("/", toJSONInit({ title: 1, due: DUE_DATE })));

      expect(invalid.status).toBe(400);
    });

    it("refuses an invalid body read as text from a clone", async () => {
      const endpoint = defineEndpoint({
        method: "POST",
        validate: { body: Body },

        handler: async (event) => event.req.clone().text(),
      });

      const response = await endpoint.fetch(
        toRequest("/", toJSONInit({ title: 1, due: DUE_DATE })),
      );

      expect(response.status).toBe(400);
    });
  });

  describe("decodeParams", () => {
    const Name = z.object({ name: z.string() });

    it("validates the raw params by default, as h3's getRouterParams reads them", async () => {
      const { validated, handler } = createValidatedProbe();
      let h3Params: unknown;
      const endpoint = defineEndpoint({
        validate: { params: Name },

        handler: (event) => {
          h3Params = getRouterParams(event);
          return handler(event);
        },
      });

      await fetchApp(new H3().get("/files/:name", endpoint), "/files/a%20b%252e%C3%A9");

      expect(validated()).toEqual({ params: { name: "a%20b%252e%C3%A9" } });
      expect(validated()).toEqual({ params: h3Params });
    });

    it("decodes params once with decodeParams: true, as h3's getRouterParams with decode", async () => {
      const { validated, handler } = createValidatedProbe();
      let rawParams: unknown;
      let h3Params: unknown;
      const endpoint = defineEndpoint({
        validate: { params: Name },
        decodeParams: true,

        handler: (event) => {
          rawParams = event.context.params;
          h3Params = getRouterParams(event, { decode: true });
          return handler(event);
        },
      });

      await fetchApp(new H3().get("/files/:name", endpoint), "/files/a%20b%252e%C3%A9");

      expect(validated()).toEqual({ params: { name: "a b%2eé" } });
      expect(validated()).toEqual({ params: h3Params });
      expect(rawParams).toEqual({ name: "a%20b%252e%C3%A9" });
    });

    it("keeps encoded path separators encoded", async () => {
      const { validated, handler } = createValidatedProbe();
      const endpoint = defineEndpoint({ validate: { params: Name }, decodeParams: true, handler });

      await fetchApp(new H3().get("/files/:name", endpoint), "/files/a%2Fb%5cc%20d");

      expect(validated()).toEqual({ params: { name: "a%2Fb%5cc d" } });
    });

    it("refuses a malformed escape as h3 does", async () => {
      const handler = vi.fn<() => null>(() => null);
      const endpoint = defineEndpoint({ validate: { params: Name }, decodeParams: true, handler });

      const strict = await fetchApp(new H3().get("/files/:name", endpoint), "/files/%E0");

      expect(strict.status).toBe(400);

      const ourApp = new H3({ allowMalformedURL: true, silent: true }).get(
        "/files/:name",
        endpoint,
      );
      const theirApp = new H3({ allowMalformedURL: true, silent: true }).get(
        "/files/:name",
        async (event) => {
          await getValidatedRouterParams(event, Name, { decode: true });
          return null;
        },
      );

      const [ours, theirs] = await Promise.all([
        fetchApp(ourApp, "/files/%E0"),
        fetchApp(theirApp, "/files/%E0"),
      ]);

      expect(ours.status).toBe(theirs.status);
      expect(await ours.json()).toEqual(await theirs.json());
      expect(handler).not.toHaveBeenCalled();
    });

    it("validates the raw params with decodeParams: false", async () => {
      const { validated, handler } = createValidatedProbe();
      const endpoint = defineEndpoint({ validate: { params: Name }, decodeParams: false, handler });

      await fetchApp(new H3().get("/files/:name", endpoint), "/files/a%20b");

      expect(validated()).toEqual({ params: { name: "a%20b" } });
    });

    it("applies the multi-form setting to every method", async () => {
      const decoded = createValidatedProbe();
      const raw = createValidatedProbe();
      const app = new H3()
        .all(
          "/decoded/:name",
          defineEndpoint({
            validate: { params: Name },
            decodeParams: true,

            get: { handler: decoded.handler },
            delete: { handler: decoded.handler },
          }),
        )
        .all(
          "/raw/:name",
          defineEndpoint({ validate: { params: Name }, get: { handler: raw.handler } }),
        );

      await fetchApp(app, "/decoded/a%20b");

      expect(decoded.validated()).toEqual({ params: { name: "a b" } });

      await fetchApp(app, "/decoded/c%20d", { method: "DELETE" });

      expect(decoded.validated()).toEqual({ params: { name: "c d" } });

      await fetchApp(app, "/raw/a%20b");

      expect(raw.validated()).toEqual({ params: { name: "a%20b" } });
    });
  });

  describe("multi form", () => {
    it("runs the operation of the request method, whatever its case", async () => {
      const endpoint = defineEndpoint({
        get: { handler: () => "get" },
        patch: { handler: () => "patch" },
      });

      expect(await (await endpoint.fetch(toRequest("/"))).text()).toBe("get");
      expect(await (await endpoint.fetch(toRequest("/", { method: "patch" }))).text()).toBe(
        "patch",
      );
    });

    it("answers undeclared methods with 405 and Allow", async () => {
      const endpoint = defineEndpoint({ post: { handler: () => 1 }, get: { handler: () => 1 } });

      for (const method of ["PUT", "OPTIONS", "QUERY"]) {
        const response = await endpoint.fetch(toRequest("/", { method }));

        expect(response.status).toBe(405);
        expect(response.headers.get("allow")).toBe("POST, GET, HEAD");
      }

      const withOptions = defineEndpoint({
        options: { handler: () => 1 },
        put: { handler: () => 1 },
      });

      const response = await withOptions.fetch(toRequest("/", { method: "HEAD" }));

      expect(response.status).toBe(405);
      expect(response.headers.get("allow")).toBe("OPTIONS, PUT");
    });

    it("answers HEAD with GET unless HEAD is declared", async () => {
      const get = vi.fn<(event: H3Event) => string>((event) => {
        event.res.headers.set("x-ran", "get");
        return "body";
      });

      const head = await defineEndpoint({ get: { handler: get } }).fetch(
        toRequest("/", { method: "HEAD" }),
      );

      expect(head.status).toBe(200);
      expect(head.headers.get("x-ran")).toBe("get");
      expect(await head.text()).toBe("");
      expect(get).toHaveBeenCalledOnce();

      const declared = defineEndpoint({
        get: { handler: get },
        head: {
          handler: (event) => {
            event.res.headers.set("x-ran", "head");
            return null;
          },
        },
      });

      const own = await declared.fetch(toRequest("/", { method: "HEAD" }));

      expect(own.headers.get("x-ran")).toBe("head");

      const post = await declared.fetch(toRequest("/", { method: "POST" }));

      expect(post.headers.get("allow")).toBe("GET, HEAD");
    });

    it("runs top-level middleware, then dispatches, then the method's middleware and validation", async () => {
      const calls: string[] = [];
      const createLayer =
        (name: string): Middleware =>
        async (event, next) => {
          calls.push(`${name}:${event.context.validated === undefined ? "raw" : "validated"}`);
          return next();
        };
      const endpoint = defineEndpoint({
        middleware: [createLayer("top")],

        get: {
          validate: { query: Query },
          middleware: [createLayer("get")],
          handler: (event) => {
            calls.push(`handler:${event.context.validated.query.limit}`);
            return "ok";
          },
        },
      });

      await endpoint.fetch(toRequest("/?limit=5"));

      expect(calls).toEqual(["top:raw", "get:raw", "handler:5"]);

      calls.length = 0;

      expect((await endpoint.fetch(toRequest("/", { method: "POST" }))).status).toBe(405);
      expect(calls).toEqual(["top:raw"]);

      calls.length = 0;

      expect((await endpoint.fetch(toRequest("/?limit=500"))).status).toBe(400);
      expect(calls).toEqual(["top:raw", "get:raw"]);
    });

    it("validates the shared params and each method's own parts", async () => {
      const endpoint = defineEndpoint({
        validate: { params: Params },

        get: { handler: (event) => event.context.validated.params },
        put: {
          validate: { body: Body, onError: () => ({ status: 422 }) },
          handler: async (event) => {
            expectTypeOf(event.context.validated).toEqualTypeOf<{
              params: { id: number };
              body: () => Promise<{ title: string; due: Date }>;
            }>();
            return {
              params: event.context.validated.params,
              due: (await event.req.json()).due instanceof Date,
            };
          },
        },
      });
      const app = new H3().all("/issues/:id", endpoint);

      expect(await (await fetchApp(app, "/issues/7")).json()).toEqual({ id: 7 });
      expect((await fetchApp(app, "/issues/x")).status).toBe(400);

      const put = await fetchApp(
        app,
        "/issues/7",
        toJSONInit({ title: "a", due: DUE_DATE }, { method: "PUT" }),
      );

      expect(await put.json()).toEqual({ params: { id: 7 }, due: true });

      const invalid = await fetchApp(app, "/issues/7", toJSONInit({ title: 1 }, { method: "PUT" }));

      expect(invalid.status).toBe(422);
    });

    it("types each method from its own validate plus the shared params", () => {
      const endpoint = defineEndpoint({
        validate: { params: Params },

        get: {
          validate: { query: Query },
          handler: (event) => {
            expectTypeOf(event.context.validated).toEqualTypeOf<{
              params: { id: number };
              query: { limit: number; since?: string | undefined };
            }>();
            return { id: event.context.validated.params.id };
          },
        },
        patch: {
          validate: { body: Body, response: TaggedIssue },
          handler: async (event) => {
            expectTypeOf(await event.req.json()).toEqualTypeOf<{ title: string; due: Date }>();
            expectTypeOf(event.context.validated).toEqualTypeOf<{
              params: { id: number };
              body: () => Promise<{ title: string; due: Date }>;
            }>();
            return { id: 1, status: "closed", tags: [] };
          },
        },
        delete: { handler: () => null },
      });

      expectTypeOf<keyof OperationsOf<typeof endpoint>>().toEqualTypeOf<
        "GET" | "PATCH" | "DELETE"
      >();
      expectTypeOf<ResponseOf<typeof endpoint>>().toEqualTypeOf<
        { id: number } | { id: number; status: "open" | "closed"; tags: string[] } | null
      >();
    });

    it("keys an operation for every h3 method slot", () => {
      const endpoint = defineEndpoint({
        get: { handler: () => 1 },
        head: { handler: () => 1 },
        post: { handler: () => 1 },
        put: { handler: () => 1 },
        patch: { handler: () => 1 },
        delete: { handler: () => 1 },
        connect: { handler: () => 1 },
        options: { handler: () => 1 },
        trace: { handler: () => 1 },
        query: { handler: () => 1 },
      });

      expectTypeOf<keyof OperationsOf<typeof endpoint>>().toEqualTypeOf<HTTPMethod>();
    });

    it("checks literal returns against per-method response schemas", async () => {
      const endpoint = defineEndpoint({
        get: {
          validate: { response: z.object({ ok: z.literal(true) }) },
          handler: () => ({ ok: true }),
        },
      });
      defineEndpoint({
        get: {
          validate: { response: z.object({ ok: z.literal(true) }) },
          // @ts-expect-error false is not the declared literal
          handler: () => ({ ok: false }),
        },
      });

      expect(await (await endpoint.fetch(toRequest("/"))).json()).toEqual({ ok: true });
    });

    it("keeps a method whose handler returns any or only throws", () => {
      const endpoint = defineEndpoint({
        get: { handler: (): any => JSON.parse("1") },
        post: {
          handler: () => {
            throw new Error("not yet");
          },
        },
        delete: { handler: () => null },
      });

      expectTypeOf<keyof OperationsOf<typeof endpoint>>().toEqualTypeOf<
        "GET" | "POST" | "DELETE"
      >();
      expectTypeOf(endpoint["~endpoint"].form).toEqualTypeOf<"multi">();
    });
  });

  describe("multi-form shared validate", () => {
    const Page = z.object({ page: z.coerce.number().int() });
    const User = z.object({ id: z.number(), name: z.string() });
    const Gone = z.object({ code: z.number() });

    it("validates the shared query and headers for a method without its own", async () => {
      const endpoint = defineEndpoint({
        validate: { query: Query, headers: Headers },

        get: {
          handler: (event) => {
            const { query, headers } = getEndpointInput(event);
            return { query, headers };
          },
        },
      });

      const valid = await endpoint.fetch(
        toRequest("/?limit=5", { headers: { "x-tenant": "acme" } }),
      );

      expect(await valid.json()).toEqual({ query: { limit: 5 }, headers: { "x-tenant": "ACME" } });

      const tooMany = await endpoint.fetch(
        toRequest("/?limit=500", { headers: { "x-tenant": "a" } }),
      );

      expect(tooMany.status).toBe(400);
      expect((await endpoint.fetch(toRequest("/?limit=5"))).status).toBe(400);
    });

    it("types the shared query and headers in each method without its own", () => {
      defineEndpoint({
        validate: { params: Params, query: Query, headers: Headers },

        get: {
          handler: (event) => {
            expectTypeOf(getEndpointInput(event).params).toEqualTypeOf<{ id: number }>();
            expectTypeOf(getEndpointInput(event).query).toEqualTypeOf<{
              limit: number;
              since?: string | undefined;
            }>();
            expectTypeOf(getEndpointInput(event).headers).toEqualTypeOf<{ "x-tenant": string }>();
            return null;
          },
        },
        delete: {
          handler: (event) => {
            expectTypeOf(event.context.validated).toEqualTypeOf<{
              params: { id: number };
              query: { limit: number; since?: string | undefined };
              headers: { "x-tenant": string };
            }>();
            return null;
          },
        },
      });
    });

    it("replaces the shared query with a method's own", async () => {
      const endpoint = defineEndpoint({
        validate: { query: Query },

        get: { handler: (event) => getEndpointInput(event).query },
        delete: {
          validate: { query: Page },
          handler: (event) => {
            expectTypeOf(getEndpointInput(event).query).toEqualTypeOf<{ page: number }>();
            return getEndpointInput(event).query;
          },
        },
      });

      expect(await (await endpoint.fetch(toRequest("/?limit=5"))).json()).toEqual({ limit: 5 });

      const own = await endpoint.fetch(toRequest("/?page=2&limit=500", { method: "DELETE" }));

      expect(own.status).toBe(200);
      expect(await own.json()).toEqual({ page: 2 });
      expect((await endpoint.fetch(toRequest("/?limit=5", { method: "DELETE" }))).status).toBe(400);
      expectTypeOf<OperationsOf<typeof endpoint>["DELETE"]["validate"]["query"]>().toEqualTypeOf<
        typeof Page
      >();
    });

    it("types a method's own query in place of the shared one, the shared params kept", () => {
      const endpoint = defineEndpoint({
        validate: { params: Params, query: Query },

        get: {
          validate: { query: Page },
          handler: (event) => {
            expectTypeOf(getEndpointInput(event).query).toEqualTypeOf<{ page: number }>();
            expectTypeOf(event.context.validated).toEqualTypeOf<{
              params: { id: number };
              query: { page: number };
            }>();
            return null;
          },
        },
      });
      type Get = OperationsOf<typeof endpoint>["GET"]["validate"];

      expectTypeOf<Get["query"]>().toEqualTypeOf<typeof Page>();
      expectTypeOf<Get["params"]>().toEqualTypeOf<typeof Params>();
    });

    it("answers with the shared onError, a method's own one winning", async () => {
      const endpoint = defineEndpoint({
        validate: { query: Query, onError: () => ({ status: 422 }) },

        get: { handler: () => null },
        put: { validate: { onError: () => ({ status: 409 }) }, handler: () => null },
      });

      const shared = await endpoint.fetch(toRequest("/?limit=500"));

      expect(shared.status).toBe(422);
      expect(await shared.json()).toMatchObject({
        message: "Validation failed",
        data: { message: "Validation failed" },
      });
      expect((await endpoint.fetch(toRequest("/?limit=500", { method: "PUT" }))).status).toBe(409);
    });

    it("validates the response against the merged statuses, the method's schema winning", async () => {
      const handler = (event: H3Event) => {
        const missing = event.url.searchParams.has("missing");
        event.res.status = missing ? 404 : 200;
        return missing
          ? { message: "Not found", code: 1, extra: "dropped" }
          : { id: 1, name: "ada", extra: "dropped" };
      };

      const endpoint = defineEndpoint({
        validate: { response: { 404: NotFound } },

        get: { validate: { response: User }, handler },
        put: { validate: { response: { 200: User, 404: Gone } }, handler },
      });

      expect(await (await endpoint.fetch(toRequest("/"))).json()).toEqual({ id: 1, name: "ada" });

      const missing = await endpoint.fetch(toRequest("/?missing"));

      expect(missing.status).toBe(404);
      expect(await missing.json()).toEqual({ message: "Not found" });

      const own = await endpoint.fetch(toRequest("/?missing", { method: "PUT" }));

      expect(own.status).toBe(404);
      expect(await own.json()).toEqual({ code: 1 });
    });

    it("constrains each handler return by the merged response", () => {
      const endpoint = defineEndpoint({
        validate: { response: { 404: NotFound } },

        get: {
          validate: { response: TaggedIssue },
          handler: () => ({ message: "Not found" }),
        },
        put: {
          validate: { response: { 201: TaggedIssue } },
          handler: () => new Response(null, { status: 204 }),
        },
        delete: { handler: () => ({ message: "Not found" }) },
      });

      expectTypeOf<ResponseOf<typeof endpoint>>().toEqualTypeOf<
        { message: string } | { id: number; status: "open" | "closed"; tags: string[] }
      >();
      defineEndpoint({
        validate: { response: { 404: NotFound } },

        get: {
          validate: { response: TaggedIssue },
          // @ts-expect-error neither the own 200 nor the shared 404 shape
          handler: () => ({ nope: true }),
        },
      });
      defineEndpoint({
        validate: { response: { 404: NotFound } },

        // @ts-expect-error not the shared 404 shape
        delete: { handler: () => ({ nope: true }) },
      });
    });

    it("keeps the shared response for a method without its own", () => {
      const endpoint = defineEndpoint({
        validate: { response: TaggedIssue },

        get: { handler: () => ({ id: 1, status: "open", tags: [] }) },
      });

      expectTypeOf<OperationsOf<typeof endpoint>["GET"]["validate"]["response"]>().toEqualTypeOf<
        typeof TaggedIssue
      >();
    });

    it("merges the response per status, the method's schema winning", () => {
      const endpoint = defineEndpoint({
        validate: { response: { 200: TaggedIssue, 404: NotFound } },

        get: {
          validate: { response: { 404: Gone } },
          handler: () => ({ code: 1 }),
        },
      });
      type Responses = OperationsOf<typeof endpoint>["GET"]["validate"]["response"];

      expectTypeOf<Responses[200]>().toEqualTypeOf<typeof TaggedIssue>();
      expectTypeOf<Responses[404]>().toEqualTypeOf<typeof Gone>();
      defineEndpoint({
        validate: { response: { 200: TaggedIssue, 404: NotFound } },

        get: {
          validate: { response: { 404: Gone } },
          // @ts-expect-error the shared 404 shape is replaced by the method's own
          handler: () => ({ message: "Not found" }),
        },
      });
    });

    it("merges a string status key with the same numeric one", () => {
      const endpoint = defineEndpoint({
        validate: { response: { "404": NotFound } },

        get: {
          validate: { response: { 404: Gone } },
          handler: () => ({ code: 1 }),
        },
      });
      type Responses = OperationsOf<typeof endpoint>["GET"]["validate"]["response"];

      expectTypeOf<keyof Responses>().toEqualTypeOf<404>();
      expectTypeOf<Responses[404]>().toEqualTypeOf<typeof Gone>();
    });

    it("merges a bare shared and a bare own response at status 200, the method's winning", () => {
      const endpoint = defineEndpoint({
        validate: { response: TaggedIssue },

        get: {
          validate: { response: NotFound },
          handler: () => ({ message: "Not found" }),
        },
      });
      type Responses = OperationsOf<typeof endpoint>["GET"]["validate"]["response"];

      expectTypeOf<keyof Responses>().toEqualTypeOf<200>();
      expectTypeOf<Responses[200]>().toEqualTypeOf<typeof NotFound>();
      defineEndpoint({
        validate: { response: TaggedIssue },

        get: {
          validate: { response: NotFound },
          handler: () => new Response(null, { status: 204 }),
        },
      });
      defineEndpoint({
        validate: { response: TaggedIssue },

        get: {
          validate: { response: NotFound },
          // @ts-expect-error the shared shape is replaced by the method's own
          handler: () => ({ id: 1, status: "open", tags: [] }),
        },
      });
    });

    it("takes a Response for an undeclared status under a bare response, shared or own", async () => {
      const single = defineEndpoint({
        validate: { response: TaggedIssue },
        handler: () => noContent(),
      });
      const multi = defineEndpoint({
        validate: { response: TaggedIssue },

        get: { handler: () => ({ id: 1, status: "open" as const, tags: [] }) },
        delete: { handler: () => noContent() },
      });

      expect((await single.fetch(toRequest("/"))).status).toBe(204);
      expect((await multi.fetch(toRequest("/", { method: "DELETE" }))).status).toBe(204);
    });
  });

  describe("handler return", () => {
    it("is checked against the response schema INPUT, keeping literals without `as const`", async () => {
      const plain = defineEndpoint({
        validate: { response: TaggedIssue },

        handler: () => ({ id: 1, status: "open", tags: ["a11y"] }),
      });
      const awaited = defineEndpoint({
        validate: { response: TaggedIssue },

        handler: async () => ({ id: 1, status: "closed", tags: [] }),
      });
      const method = defineEndpoint({
        validate: { params: Params, response: TaggedIssue },

        handler(event) {
          return { id: event.context.validated.params.id, status: "open", tags: [] };
        },
      });
      defineEndpoint({
        validate: { response: TaggedIssue },

        // @ts-expect-error "pending" is not a declared status
        handler: () => ({ id: 1, status: "pending", tags: [] }),
      });

      expect(await (await plain.fetch(toRequest("/"))).json()).toEqual({
        id: 1,
        status: "open",
        tags: ["a11y"],
      });
      expect(await (await awaited.fetch(toRequest("/"))).json()).toEqual({
        id: 1,
        status: "closed",
        tags: [],
      });
      expect(
        await (await fetchApp(new H3().get("/issues/:id", method), "/issues/4")).json(),
      ).toEqual({ id: 4, status: "open", tags: [] });
    });

    it("types the response as the schema OUTPUT", async () => {
      const endpoint = defineEndpoint({
        validate: { response: z.object({ at: z.date().transform((d) => d.getTime()) }) },

        handler: () => ({ at: new Date(0) }),
      });

      expectTypeOf<ResponseOf<typeof endpoint>>().toEqualTypeOf<{ at: number }>();
      expect(await (await endpoint.fetch(toRequest("/"))).json()).toEqual({ at: 0 });
    });

    it("accepts any declared status INPUT, or a Response, with a status map", () => {
      const endpoint = defineEndpoint({
        validate: { params: Params, response: { 200: TaggedIssue, 404: NotFound } },

        handler: (event) => {
          if (event.context.validated.params.id === 0) return { message: "Issue not found" };
          if (event.context.validated.params.id < 0) return new Response(null, { status: 410 });
          return { id: 1, status: "open", tags: [] };
        },
      });

      expectTypeOf<ResponseOf<typeof endpoint>>().toEqualTypeOf<
        { id: number; status: "open" | "closed"; tags: string[] } | { message: string }
      >();
      defineEndpoint({
        validate: { response: { 200: TaggedIssue, 404: NotFound } },

        // @ts-expect-error neither the 200 nor the 404 shape
        handler: () => ({ nope: true }),
      });
    });

    it("is the response OUTPUT across statuses, or the inferred handler return", () => {
      const one = defineEndpoint({
        validate: { response: DatedIssue },

        handler: () => ({ id: 1, createdAt: new Date(), tags: [] }),
      });

      expectTypeOf<ResponseOf<typeof one>>().toEqualTypeOf<z.output<typeof DatedIssue>>();

      const many = defineEndpoint({
        validate: { response: { 200: DatedIssue, 404: NotFound } },

        handler: () => ({ message: "Not found" }),
      });

      expectTypeOf<ResponseOf<typeof many>>().toEqualTypeOf<
        z.output<typeof DatedIssue> | { message: string }
      >();

      const plain = defineEndpoint({ handler: () => ({ at: new Date() }) });

      expectTypeOf<ResponseOf<typeof plain>>().toEqualTypeOf<{ at: Date }>();
    });

    it("is inferred without a response schema, literals kept and readonly stripped", () => {
      const endpoint = defineEndpoint({ handler: () => ({ ok: true, items: [{ id: 1 }] }) });

      expectTypeOf<ResponseOf<typeof endpoint>>().toEqualTypeOf<{ ok: true; items: [{ id: 1 }] }>();

      const fromStore = defineEndpoint({
        handler: () => ({ status: "open" as "open" | "closed", count: 2 as number }),
      });

      expectTypeOf<ResponseOf<typeof fromStore>>().toEqualTypeOf<{
        status: "open" | "closed";
        count: number;
      }>();
    });

    it("keeps the single form for a handler returning any or only throwing", () => {
      const loose = defineEndpoint({ handler: (): any => JSON.parse("1") });

      expectTypeOf(loose["~endpoint"].form).toEqualTypeOf<"single">();
      expectTypeOf<keyof OperationsOf<typeof loose>>().toEqualTypeOf<"*">();

      const throwing = defineEndpoint({
        method: "GET",

        handler: () => {
          throw new Error("not yet");
        },
      });

      expectTypeOf(throwing["~endpoint"].form).toEqualTypeOf<"single">();
      expectTypeOf<keyof OperationsOf<typeof throwing>>().toEqualTypeOf<"GET">();
    });
  });

  describe("response validation", () => {
    const User = z.object({ id: z.number().max(10), name: z.string() });
    const Created = z.object({ id: z.number(), created: z.literal(true) });

    it("sends the OUTPUT of the schema of the responded status", async () => {
      const endpoint = defineEndpoint({
        method: "GET",
        validate: { response: User },

        handler: () => ({ id: 1, name: "ada", password: "secret" }),
      });

      expect(await (await endpoint.fetch(toRequest("/"))).json()).toEqual({ id: 1, name: "ada" });
    });

    it("validates against the status set on event.res, and refuses a plain value for an undeclared one", async () => {
      const { app, errors } = createCapturingApp(
        defineEndpoint({
          method: "POST",
          validate: { response: { 201: Created } },

          handler: (event) => {
            const missing = event.url.searchParams.has("missing");
            event.res.status = missing ? 404 : 201;
            return { id: 1, created: true as const, extra: "dropped" };
          },
        }),
      );

      const created = await fetchApp(app, "/", { method: "POST" });

      expect(created.status).toBe(201);
      expect(await created.json()).toEqual({ id: 1, created: true });

      const missing = await fetchApp(app, "/?missing", { method: "POST" });

      expect(missing.status).toBe(500);
      expect(JSON.stringify(await missing.json())).not.toContain("dropped");
      expect(errors[0]?.message).toMatch(
        /returned a plain value for status 404, which validate\.response does not declare/,
      );
    });

    it("passes a Response for an undeclared status, and anything for a raw one", async () => {
      const endpoint = defineEndpoint({
        method: "GET",
        validate: { response: { 200: Created } },
        raw: { response: { 202: { "text/plain": true } } },

        handler: (event) => {
          const mode = event.url.searchParams.get("mode");
          if (mode === "response") return new Response("gone", { status: 410 });

          event.res.status = 202;

          return "chunk" as never;
        },
      });

      const gone = await endpoint.fetch(toRequest("/?mode=response"));

      expect(gone.status).toBe(410);
      expect(await gone.text()).toBe("gone");

      const streamed = await endpoint.fetch(toRequest("/"));

      expect(streamed.status).toBe(202);
      expect(await streamed.text()).toBe("chunk");
    });

    it("passes a returned error through unvalidated, as h3 answers it", async () => {
      const endpoint = defineEndpoint({
        method: "GET",
        validate: { response: User },

        handler: () => new HTTPError({ status: 418, message: "Short and stout" }) as never,
      });

      const response = await endpoint.fetch(toRequest("/"));

      expect(response.status).toBe(418);
      expect(await response.json()).toMatchObject({ message: "Short and stout" });
    });

    it("answers an invalid response with an opaque 500, keeping the issues server-side", async () => {
      const onError = vi.fn<ValidationErrorHook>(() => ({ status: 422 }));
      const { app, errors } = createCapturingApp(
        defineEndpoint({
          method: "GET",
          validate: { response: User, onError },

          handler: () => ({ id: 99, name: "ada" }),
        }),
      );

      const response = await fetchApp(app, "/");

      expect(response.status).toBe(500);
      expect(await response.json()).toEqual({ status: 500, unhandled: true, message: "HTTPError" });
      expect(onError).not.toHaveBeenCalled();
      expect(errors[0]?.message).toBe("Response validation failed");
      expect(errors[0]?.data).toMatchObject({
        status: 200,
        part: "body",
        issues: [{ path: ["id"] }],
      });
    });

    it("validates the value a thenable handler return resolves to", async () => {
      const thenable = { then: (resolve: (value: unknown) => void) => resolve({ id: "x" }) };
      const endpoint = defineEndpoint({
        method: "GET",
        validate: { response: User },

        handler: () => thenable as never,
      });

      expect((await endpoint.fetch(toRequest("/"))).status).toBe(500);
    });

    it("refuses a Response for a validated status, and passes others through", async () => {
      const endpoint = defineEndpoint({
        method: "GET",
        validate: { response: { 200: User, 201: User } },
        raw: { response: { 201: { "application/x-ndjson": true } } },

        handler: (event) => {
          const status = Number(event.url.searchParams.get("status"));
          return new Response("{}", { status, headers: { "content-type": "application/json" } });
        },
      });
      const { app, errors } = createCapturingApp(endpoint);

      const response = await fetchApp(app, "/?status=200");

      expect(response.status).toBe(500);
      expect(errors[0]?.message).toMatch(
        /returned a Response for status 200, which validate\.response declares/,
      );
      expect((await fetchApp(app, "/?status=201")).status).toBe(201);
      expect((await fetchApp(app, "/?status=302")).status).toBe(302);
    });

    it("refuses a stream for a validated status, and passes raw statuses through", async () => {
      const ndjson = () =>
        new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(new TextEncoder().encode('{"id":99}\n'));
            controller.close();
          },
        });

      async function* lines() {
        yield new TextEncoder().encode("a\n");
      }

      const sources = {
        stream: ndjson,
        blob: () => new Blob(["x"]),
        iterable: lines,
        pipeable: () => ({ pipe: () => undefined }),
        pipeableTo: () => ({ pipeTo: () => undefined }),
      } as const;
      const endpoint = defineEndpoint({
        method: "GET",
        validate: { response: { 200: User } },
        raw: { response: { 206: { "application/x-ndjson": true } } },

        handler: (event) => {
          event.res.status = Number(event.url.searchParams.get("status"));
          return sources[event.url.searchParams.get("kind") as keyof typeof sources]();
        },
      });
      const { app, errors } = createCapturingApp(endpoint);

      for (const kind of Object.keys(sources)) {
        expect((await fetchApp(app, `/?status=200&kind=${kind}`)).status).toBe(500);
      }

      expect(errors.map((error) => error.message)).toEqual(
        Array(5).fill(
          "defineEndpoint: the handler returned a stream for status 200, which validate.response declares: return a plain value, or declare the status under raw.response",
        ),
      );

      const streamed = await fetchApp(app, "/?status=206&kind=stream");

      expect(streamed.status).toBe(206);
      expect(await streamed.text()).toBe('{"id":99}\n');
      expect(await (await fetchApp(app, "/?status=202&kind=blob")).text()).toBe("x");
    });

    it("accepts h3's noContent() for a declared 204 whose schema accepts no body", async () => {
      const endpoint = defineEndpoint({
        method: "DELETE",
        validate: { response: { 200: User, 204: z.null() } },

        handler: () => noContent(),
      });

      const response = await endpoint.fetch(toRequest("/", { method: "DELETE" }));

      expect(response.status).toBe(204);
      expect(await response.text()).toBe("");
    });

    it("validates a Response without body as null, as Fetch reads its body", async () => {
      const createAcceptedEndpoint = (schema: StandardSchemaV1) =>
        defineEndpoint({
          method: "POST",
          validate: { response: { 202: schema } },

          handler: () => new Response(null, { status: 202 }),
        });

      expect(
        (await createAcceptedEndpoint(z.null()).fetch(toRequest("/", { method: "POST" }))).status,
      ).toBe(202);
      expect(
        (await createAcceptedEndpoint(z.undefined()).fetch(toRequest("/", { method: "POST" })))
          .status,
      ).toBe(500);
    });

    it("validates a redirect's body as null: h3's redirect() note, Response.redirect(), a bare 302", async () => {
      const endpoint = defineEndpoint({
        method: "GET",
        validate: { response: { 200: User, 302: z.null(), 303: z.object({ to: z.string() }) } },

        handler: (event) => {
          const kind = event.url.searchParams.get("kind");
          if (kind === "h3") return redirect("/next");
          if (kind === "fetch") return Response.redirect("http://localhost/next", 302);
          if (kind === "data") return redirect("/next", 303);
          if (kind === "unlocated") return new Response("<p>moved</p>", { status: 302 });

          event.res.status = 302;
          event.res.headers.set("location", "/next");

          return null;
        },
      });
      const { app, errors } = createCapturingApp(endpoint);

      for (const kind of ["h3", "fetch", "bare"]) {
        const response = await fetchApp(app, `/?kind=${kind}`);

        expect(response.status).toBe(302);
        expect(response.headers.get("location")).toMatch(/\/next$/);
      }

      expect((await fetchApp(app, "/?kind=data")).status).toBe(500);
      expect((await fetchApp(app, "/?kind=unlocated")).status).toBe(500);
      expect(errors.map((error) => error.message)).toEqual([
        "Response validation failed",
        expect.stringMatching(
          /returned a Response for status 302, which validate\.response declares/,
        ),
      ]);
    });

    it("reads the status of an HTTPResponse from another h3 copy, as h3 does", async () => {
      const endpoint = defineEndpoint({
        method: "DELETE",
        validate: { response: { 200: User } },

        // The `#private` field of h3's HTTPResponse type tells the copies apart, its runtime marker does not.
        handler: () => otherNoContent() as unknown as HTTPResponse,
      });

      const response = await endpoint.fetch(toRequest("/", { method: "DELETE" }));

      expect(response.status).toBe(204);
      expect(await response.text()).toBe("");
    });

    it("validates a bodyless Response against the schema of its status", async () => {
      const { app, errors } = createCapturingApp(
        defineEndpoint({
          method: "GET",
          validate: { response: { 200: User } },

          handler: () => new Response(null),
        }),
      );

      expect((await fetchApp(app, "/")).status).toBe(500);
      expect(errors[0]?.message).toBe("Response validation failed");
    });

    it("validates the response of each multi-form operation", async () => {
      const endpoint = defineEndpoint({
        get: { validate: { response: User }, handler: () => ({ id: 1, name: "a", role: "x" }) },
        post: { handler: () => ({ id: 1, name: "a", role: "x" }) },
      });

      expect(await (await endpoint.fetch(toRequest("/"))).json()).toEqual({ id: 1, name: "a" });
      expect(await (await endpoint.fetch(toRequest("/", { method: "POST" }))).json()).toEqual({
        id: 1,
        name: "a",
        role: "x",
      });
    });
  });

  describe.each<[string, (key: string) => StandardSchemaV1]>([
    [
      "zod",
      (key) => z.object({ [key]: z.string() }).refine(async (value) => value[key] !== "bad", key),
    ],
    [
      "valibot",
      (key) =>
        v.objectAsync({
          [key]: v.pipeAsync(
            v.string(),
            v.checkAsync(async (value) => value !== "bad", key),
          ),
        }),
    ],
  ])("async %s schemas", (_, schema) => {
    const app = new H3({ silent: true }).all(
      "/items/:id",
      defineEndpoint({
        validate: {
          params: schema("id"),
          query: schema("q"),
          headers: schema("x-tag"),
          body: schema("title"),
          response: schema("title"),
        },

        handler: async (event) => {
          const { title } = (await event.req.json()) as { title: string };
          return { title: title === "sent" ? "bad" : title };
        },
      }),
    );
    const postItem = (
      path: string,
      { tag = "ok", title = "ok" }: { tag?: string; title?: string } = {},
    ) =>
      fetchApp(
        app,
        path,
        toJSONInit({ title }, { headers: { "content-type": "application/json", "x-tag": tag } }),
      );

    it("passes every part that resolves valid", async () => {
      const response = await postItem("/items/ok?q=ok");

      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ title: "ok" });
    });

    it.each([
      ["params", "/items/bad?q=ok", {}],
      ["query", "/items/ok?q=bad", {}],
      ["headers", "/items/ok?q=ok", { tag: "bad" }],
      ["body", "/items/ok?q=ok", { title: "bad" }],
    ] as const)("refuses %s that resolve invalid with a 400", async (_part, path, init) => {
      const response = await postItem(path, init);

      expect(response.status).toBe(400);
      expect(await response.json()).toMatchObject({ data: { message: "Validation failed" } });
    });

    it("answers an invalid response with the opaque 500", async () => {
      const response = await postItem("/items/ok?q=ok", { title: "sent" });

      expect(response.status).toBe(500);
      expect(await response.json()).not.toHaveProperty("data");
    });

    it("dispatches multi-form methods validated by async schemas", async () => {
      const multi = new H3().all(
        "/items/:id",
        defineEndpoint({
          validate: { params: schema("id") },

          get: {
            validate: { query: schema("q") },
            handler: (event) => event.context.validated,
          },
          post: {
            validate: { body: schema("title") },
            handler: async (event) => event.req.json(),
          },
        }),
      );

      const get = await fetchApp(multi, "/items/ok?q=ok");

      expect(await get.json()).toEqual({ params: { id: "ok" }, query: { q: "ok" } });
      expect((await fetchApp(multi, "/items/ok?q=bad")).status).toBe(400);
      expect((await fetchApp(multi, "/items/bad?q=ok")).status).toBe(400);

      const post = await fetchApp(multi, "/items/ok", toJSONInit({ title: "ok" }));

      expect(await post.json()).toEqual({ title: "ok" });
      expect((await fetchApp(multi, "/items/ok", toJSONInit({ title: "bad" }))).status).toBe(400);
    });
  });

  describe("response headers", () => {
    const Location = z.object({ location: z.string().min(1) });
    const Item = z.object({ id: z.number() });

    it("validates the Location of every redirect form", async () => {
      const endpoint = defineEndpoint({
        method: "GET",
        validate: { response: { 302: { headers: Location, body: z.null() } } },

        handler: (event) => {
          switch (event.url.searchParams.get("kind")) {
            case "h3":
              return redirect("/next");
            case "back":
              return redirectBack(event, { fallback: "/next" });
            case "fetch":
              return Response.redirect("http://localhost/next", 302);
            case "empty":
              event.res.headers.set("location", "");
              return new Response(null, { status: 302 });
            case "unlocated":
              return noContent(302);
          }

          event.res.status = 302;
          event.res.headers.set("location", "/next");

          return null;
        },
      });
      const { app, errors } = createCapturingApp(endpoint);

      for (const kind of ["h3", "back", "fetch", "plain"]) {
        expect((await fetchApp(app, `/?kind=${kind}`)).status).toBe(302);
      }

      for (const kind of ["empty", "unlocated"]) {
        expect((await fetchApp(app, `/?kind=${kind}`)).status).toBe(500);
      }

      expect(errors.map(({ data }) => (data as { part: string }).part)).toEqual([
        "headers",
        "headers",
      ]);
    });

    it("types the body of a { headers, body } status as a bare schema", () => {
      const endpoint = defineEndpoint({
        method: "GET",
        validate: {
          response: {
            200: { headers: z.object({ etag: z.string() }), body: Item },
            302: { headers: Location, body: z.null() },
          },
        },

        handler: () => (Math.random() ? { id: 1 } : null),
      });

      expectTypeOf<WireOf<typeof endpoint>["GET"]["response"]>().toEqualTypeOf<{
        200: { id: number };
        302: "";
      }>();
    });

    it("validates the headers a plain value is sent with, without changing them", async () => {
      const endpoint = defineEndpoint({
        method: "GET",
        validate: {
          response: {
            200: {
              headers: z.object({ etag: z.string().transform((etag) => etag.toUpperCase()) }),
              body: Item,
            },
          },
        },

        handler: (event) => {
          if (event.url.searchParams.has("tagged")) event.res.headers.set("etag", '"v1"');
          return { id: 1 };
        },
      });

      const tagged = await endpoint.fetch(toRequest("/?tagged"));

      expect([tagged.status, tagged.headers.get("etag")]).toEqual([200, '"v1"']);
      expect((await endpoint.fetch(toRequest("/"))).status).toBe(500);
    });

    it("hands the headers schema exactly the headers h3 sends, a Response's own ones overridden", async () => {
      const received: unknown[] = [];
      const Received: StandardSchemaV1<Record<string, string>> = {
        "~standard": {
          version: 1,
          vendor: "test",
          validate: (value) => {
            received.push(value);
            return { value: value as Record<string, string> };
          },
        },
      };
      const endpoint = defineEndpoint({
        method: "GET",
        validate: {
          response: { 200: { headers: Received, body: Item }, 202: { headers: Received } },
        },

        handler: (event) => {
          event.res.headers.set("etag", '"v2"');
          if (!event.url.searchParams.has("response")) return { id: 1 };
          event.res.headers.append("set-cookie", "b=2");
          return Response.json(
            { id: 1 },
            { status: 202, headers: { "etag": '"v1"', "set-cookie": "a=1" } },
          );
        },
      });

      const plain = await endpoint.fetch(toRequest("/"));
      const response = await endpoint.fetch(toRequest("/?response"));

      expect(plain.headers.get("etag")).toBe('"v2"');
      expect(response.headers.get("etag")).toBe('"v2"');
      expect(response.headers.getSetCookie()).toEqual(["a=1", "b=2"]);
      expect(received).toEqual([
        { etag: '"v2"' },
        { "content-type": "application/json", "etag": '"v2"', "set-cookie": ["a=1", "b=2"] },
      ]);
    });

    it("validates set-cookie as the list of cookies sent", async () => {
      const endpoint = defineEndpoint({
        method: "GET",
        validate: {
          response: {
            200: { headers: z.object({ "set-cookie": z.array(z.string()).length(2) }), body: Item },
          },
        },

        handler: (event) => {
          event.res.headers.append("set-cookie", "a=1");
          event.res.headers.append("set-cookie", "b=2");
          return { id: 1 };
        },
      });

      expect((await endpoint.fetch(toRequest("/"))).headers.getSetCookie()).toEqual(["a=1", "b=2"]);
    });

    it("validates a header named __proto__ as any other header", async () => {
      const ProtoHeader: StandardSchemaV1<Record<string, string>> = {
        "~standard": {
          version: 1,
          vendor: "test",
          validate: (value) =>
            Object.hasOwn(value as object, "__proto__")
              ? { value: value as Record<string, string> }
              : { issues: [{ message: "no __proto__ header" }] },
        },
      };
      const endpoint = defineEndpoint({
        method: "GET",
        validate: {
          response: {
            200: { headers: ProtoHeader, body: Item },
          },
        },

        handler: (event) => {
          if (event.url.searchParams.has("sent")) event.res.headers.set("__proto__", "x");
          return { id: 1 };
        },
      });

      const sent = await endpoint.fetch(toRequest("/?sent"));
      const missing = await endpoint.fetch(toRequest("/"));

      expect(sent.status).toBe(200);
      expect(missing.status).toBe(500);
    });

    it("reads an absent response header named after an Object.prototype member as absent", async () => {
      const endpoint = defineEndpoint({
        method: "GET",
        validate: {
          response: {
            200: { headers: z.object({ constructor: z.string().optional() }), body: Item },
          },
        },

        handler: () => ({ id: 1 }),
      });

      const response = await endpoint.fetch(toRequest("/"));

      expect(response.status).toBe(200);
    });

    it("reads a Response from status 400 with event.res.errHeaders, as h3 sends it", async () => {
      const endpoint = defineEndpoint({
        method: "GET",
        validate: {
          response: {
            400: { headers: z.object({ "retry-after": z.coerce.number().int().positive() }) },
            429: { headers: z.object({ "retry-after": z.coerce.number().int().positive() }) },
          },
        },

        handler: (event) => {
          const kind = event.url.searchParams.get("kind");
          const status = Number(event.url.searchParams.get("status") ?? 429);
          if (kind === "err") event.res.errHeaders.set("retry-after", "120");
          else event.res.headers.set("retry-after", "120");
          return kind === "http"
            ? new HTTPResponse(null, { status })
            : new Response(null, { status });
        },
      });
      const { app } = createCapturingApp(endpoint);

      expect((await fetchApp(app, "/?kind=err")).status).toBe(429);
      expect((await fetchApp(app, "/?kind=http")).status).toBe(429);
      expect((await fetchApp(app, "/?kind=res")).status).toBe(500);
      expect((await fetchApp(app, "/?kind=err&status=400")).status).toBe(400);
      expect((await fetchApp(app, "/?kind=res&status=400")).status).toBe(500);
    });

    it("refuses a plain value for a status declaring headers without a body", async () => {
      const endpoint = defineEndpoint({
        method: "GET",
        validate: { response: { 200: { headers: z.object({ etag: z.string() }) } } },

        handler: (event) => {
          event.res.headers.set("etag", '"v1"');
          return (
            event.url.searchParams.has("plain") ? { id: 1 } : Response.json({ id: 1 })
          ) as Response;
        },
      });
      const { app, errors } = createCapturingApp(endpoint);

      expect((await fetchApp(app, "/")).status).toBe(200);
      expect((await fetchApp(app, "/?plain")).status).toBe(500);
      expect(errors[0]?.message).toMatch(/declares without a body schema: declare its body/);
    });

    it("types a status without body schema as a Response of any body, refusing a plain value", () => {
      const endpoint = defineEndpoint({
        method: "GET",
        validate: { response: { 302: { headers: Location } } },

        handler: () => redirect("/next"),
      });

      expectTypeOf<WireOf<typeof endpoint>["GET"]["response"]>().toEqualTypeOf<{ 302: unknown }>();
      defineEndpoint({
        validate: { response: { 302: { headers: Location } } },

        // @ts-expect-error a plain value needs a body schema for its status
        handler: () => null,
      });
      defineEndpoint({
        validate: { response: { 200: { headers: z.object({ etag: z.string() }) } } },

        handler: () => (Math.random() ? new Blob(["x"]) : new ReadableStream()),
      });
    });

    it("takes any body with an unknown schema, and none with a never schema", async () => {
      const createEtagApp = (body: StandardSchemaV1) =>
        createCapturingApp(
          defineEndpoint({
            method: "GET",
            validate: { response: { 200: { headers: z.object({ etag: z.string() }), body } } },

            handler: (event) => {
              event.res.headers.set("etag", '"v1"');
              return { anything: true } as never;
            },
          }),
        ).app;

      expect((await fetchApp(createEtagApp(z.unknown()), "/")).status).toBe(200);
      expect((await fetchApp(createEtagApp(z.never()), "/")).status).toBe(500);

      const migrating = defineEndpoint({
        method: "GET",
        validate: {
          response: { 200: { headers: z.object({ etag: z.string() }), body: z.unknown() } },
        },

        handler: () => ({ anything: true }),
      });

      expectTypeOf<WireOf<typeof migrating>["GET"]["response"]>().toEqualTypeOf<{ 200: unknown }>();
      defineEndpoint({
        validate: {
          response: { 200: { headers: z.object({ etag: z.string() }), body: z.never() } },
        },

        // @ts-expect-error a never schema takes no body
        handler: () => ({ anything: true }),
      });
    });

    it("accepts headers schemas of lowercase string headers, refuses ones that cannot match the sent headers", () => {
      const endpoint = defineEndpoint({
        validate: {
          response: {
            200: {
              headers: z.object({
                "cache-control": z.literal("no-store"),
                "retry-after": z.coerce.number().optional(),
                "set-cookie": z.array(z.string()).optional(),
              }),
              body: Item,
            },
            302: { headers: z.record(z.string(), z.string()) },
          },
        },

        handler: () => ({ id: 1 }),
      });

      expectTypeOf<WireOf<typeof endpoint>["*"]["response"]>().toEqualTypeOf<{
        200: { id: number };
        302: unknown;
      }>();
      defineEndpoint({
        // @ts-expect-error a headers schema takes an object of header names
        validate: { response: { 302: { headers: z.string() } } },

        handler: () => redirect("/next"),
      });
      defineEndpoint({
        // @ts-expect-error header names are lowercase
        validate: { response: { 302: { headers: z.object({ Location: z.string() }) } } },

        handler: () => redirect("/next"),
      });
      defineEndpoint({
        validate: {
          // @ts-expect-error content-type is derived from the body
          response: { 200: { headers: z.object({ "content-type": z.string() }), body: Item } },
        },

        handler: () => ({ id: 1 }),
      });
      defineEndpoint({
        validate: {
          // @ts-expect-error content-length is derived from the body
          response: { 200: { headers: z.object({ "content-length": z.string() }), body: Item } },
        },

        handler: () => ({ id: 1 }),
      });
      defineEndpoint({
        // @ts-expect-error a header value is a string
        validate: { response: { 429: { headers: z.object({ "retry-after": z.number() }) } } },

        handler: () => new Response(null, { status: 429 }),
      });
      defineEndpoint({
        validate: {
          // @ts-expect-error set-cookie is a list of strings
          response: { 200: { headers: z.object({ "set-cookie": z.string() }), body: Item } },
        },

        handler: () => ({ id: 1 }),
      });
    });

    it("replaces a shared status whole with the method's own", async () => {
      const endpoint = defineEndpoint({
        validate: { response: { 302: { headers: Location, body: z.null() } } },

        get: { validate: { response: { 302: z.null() } }, handler: () => noContent(302) },
        post: { handler: () => noContent(302) },
      });
      const { app } = createCapturingApp(endpoint);

      expect((await fetchApp(app, "/")).status).toBe(302);
      expect((await fetchApp(app, "/", { method: "POST" })).status).toBe(500);

      const typed = defineEndpoint({
        validate: { response: { 302: { headers: Location, body: z.null() } } },

        get: { validate: { response: { 302: z.null() } }, handler: () => null },
        post: {
          validate: { response: { 302: { headers: Location } } },
          handler: () => redirect("/n"),
        },
      });

      expectTypeOf<WireOf<typeof typed>["GET"]["response"]>().toEqualTypeOf<{ 302: "" }>();
      expectTypeOf<WireOf<typeof typed>["POST"]["response"]>().toEqualTypeOf<{ 302: unknown }>();
    });
  });

  describe("raw", () => {
    it("answers 415 for a body outside the raw media types, reading the raw one", async () => {
      const endpoint = defineEndpoint({
        method: "PUT",
        validate: { response: { 201: z.object({ size: z.number() }) } },
        raw: { body: { "image/*": true } },

        handler: async (event) => {
          event.res.status = 201;
          return { size: (await event.req.arrayBuffer()).byteLength };
        },
      });

      const image = await endpoint.fetch(
        toRequest("/", { method: "PUT", headers: { "content-type": "image/png" }, body: "png" }),
      );

      expect([image.status, await image.json()]).toEqual([201, { size: 3 }]);
      expect(
        (await endpoint.fetch(toRequest("/", { ...toJSONInit({}), method: "PUT" }))).status,
      ).toBe(415);
    });

    it("sends h3's event stream for a raw text/event-stream status", async () => {
      const endpoint = defineEndpoint({
        method: "GET",
        raw: { response: { 200: { "text/event-stream": true } } },

        handler: (event) => {
          const stream = new EventStream(event);
          void stream.push({ event: "tick", data: "1" }).then(() => stream.close());
          return stream;
        },
      });

      const response = await endpoint.fetch(toRequest("/"));

      expect([response.status, response.headers.get("content-type")]).toEqual([
        200,
        "text/event-stream",
      ]);
      expect(await response.text()).toBe("event: tick\ndata: 1\n\n");
    });

    it("documents raw bodies and responses on the wire", () => {
      const endpoint = defineEndpoint({
        method: "POST",
        raw: {
          body: { "application/jsonl": { type: "object" } },
          response: { 200: { "text/event-stream": true } },
        },

        handler: () => new ReadableStream(),
      });

      expectTypeOf<WireOf<typeof endpoint>["POST"]["body"]>().toEqualTypeOf<{
        "application/jsonl": BodyInit;
      }>();
      expectTypeOf<WireOf<typeof endpoint>["POST"]["response"]>().toEqualTypeOf<{
        200: ReadableStream<Uint8Array>;
        default: unknown;
      }>();
    });

    it("types raw statuses as their media types are read, unconstrained by response schemas", () => {
      const endpoint = defineEndpoint({
        validate: { response: { 400: NotFound } },
        raw: { response: { 200: { "text/event-stream": true } } },

        handler: () => new ReadableStream(),
      });

      expectTypeOf<ResponseOf<typeof endpoint>>().toEqualTypeOf<
        { message: string } | ReadableStream<Uint8Array>
      >();
      expectTypeOf<WireOf<typeof endpoint>["*"]["response"]>().toEqualTypeOf<{
        200: ReadableStream<Uint8Array>;
        400: { message: string };
      }>();

      // a stream for a status the schemas do not declare is sent as is, as a Response is
      const undeclared = defineEndpoint({
        validate: { response: { 400: NotFound } },

        handler: () => new ReadableStream(),
      });

      expectTypeOf<WireOf<typeof undeclared>["*"]["response"]>().toEqualTypeOf<{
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
  });

  describe("openapi", () => {
    it("accepts an operation object or a function of the generated one, refuses unknown fields", () => {
      defineEndpoint({
        openapi: { operationId: "listIssues", tags: ["issues"] },

        handler: () => 1,
      });
      defineEndpoint({
        openapi: (generated) => {
          expectTypeOf(generated).toEqualTypeOf<OperationObject>();
          return { ...generated, deprecated: true };
        },

        handler: () => 1,
      });
      defineEndpoint({
        openapi: { tags: ["issues"] },

        get: { openapi: { operationId: "getIssue" }, handler: () => 1 },
        patch: {
          openapi: (generated) => {
            expectTypeOf(generated).toEqualTypeOf<OperationObject>();
            return generated;
          },
          handler: () => 1,
        },
      });
      defineEndpoint({
        openapi: (generated) => {
          expectTypeOf(generated).toEqualTypeOf<OperationObject>();
          return generated;
        },

        get: { handler: () => 1 },
      });
      // @ts-expect-error operationID
      defineEndpoint({ openapi: { operationID: "x" }, handler: () => 1 });
    });
  });

  describe("schema libraries", () => {
    it("types every part from valibot schemas", () => {
      const endpoint = defineEndpoint({
        validate: {
          params: v.object({ id: v.pipe(v.string(), v.transform(Number)) }),
          query: v.object({ status: v.optional(v.picklist(["open", "closed"])) }),
          body: v.object({ title: v.string() }),
          response: v.object({ id: v.number(), status: v.picklist(["open", "closed"]) }),
        },

        handler: async (event) => {
          expectTypeOf(event.context.validated).toEqualTypeOf<{
            params: { id: number };
            query: { status?: "open" | "closed" | undefined };
            body: () => Promise<{ title: string }>;
          }>();
          expectTypeOf(await event.req.json()).toEqualTypeOf<{ title: string }>();
          return { id: event.context.validated.params.id, status: "open" };
        },
      });

      expectTypeOf<ResponseOf<typeof endpoint>>().toEqualTypeOf<{
        id: number;
        status: "open" | "closed";
      }>();

      const Search = v.object({
        limit: v.optional(v.pipe(v.string(), v.toNumber()), "20"),
        status: v.optional(v.picklist(["open", "closed"])),
        tags: v.optional(v.array(v.string())),
      });
      const Draft = v.object({ title: v.string(), due: v.pipe(v.string(), v.toDate()) });
      const posted = defineEndpoint({
        method: "POST",
        validate: {
          params: v.object({ id: v.pipe(v.string(), v.transform(Number)) }),
          query: Search,
          body: Draft,
          response: v.object({ id: v.number(), at: v.date() }),
        },

        handler: () => ({ id: 1, at: new Date() }),
      });
      type Post = WireOf<typeof posted>["POST"];

      expectTypeOf<RequestQueryOf<typeof posted>>().toEqualTypeOf<{
        limit?: string;
        status?: "open" | "closed";
        tags?: [string, string, ...string[]];
      }>();
      expectTypeOf({ title: "a", due: new Date() }).toExtend<RequestBodyOf<typeof posted>>();
      expectTypeOf({ id: 1 }).toExtend<Post["params"]>();
      expectTypeOf({ limit: 20 }).toExtend<Post["query"]>();
      expectTypeOf<Post["response"]>().toEqualTypeOf<{ 200: { id: number; at: string } }>();
    });

    it("types every part from arktype schemas", () => {
      const endpoint = defineEndpoint({
        validate: {
          params: type({ id: "string.integer.parse" }),
          query: type({ "status?": "'open' | 'closed'" }),
          body: type({ title: "string" }),
          response: type({ id: "number", status: "'open' | 'closed'" }),
        },

        handler: async (event) => {
          expectTypeOf(event.context.validated.params.id).toEqualTypeOf<number>();
          expectTypeOf(event.context.validated.query.status).toEqualTypeOf<
            "open" | "closed" | undefined
          >();
          expectTypeOf((await event.req.json()).title).toEqualTypeOf<string>();
          return { id: event.context.validated.params.id, status: "closed" };
        },
      });

      expectTypeOf<ResponseOf<typeof endpoint>>().toEqualTypeOf<{
        id: number;
        status: "open" | "closed";
      }>();

      const posted = defineEndpoint({
        method: "POST",
        validate: {
          params: type({ id: "string.integer.parse" }),
          query: type({ "limit?": "string.numeric.parse", "status?": "'open' | 'closed'" }),
          body: type({ title: "string", due: "string.date.parse" }),
          response: type({ id: "number", at: "Date" }),
        },

        handler: () => ({ id: 1, at: new Date() }),
      });
      type Post = WireOf<typeof posted>["POST"];

      expectTypeOf<RequestQueryOf<typeof posted>>().toEqualTypeOf<{
        limit?: string;
        status?: "open" | "closed";
      }>();
      // limitation: ArkType input types drop string refinements, so a non-numeric string passes
      expectTypeOf<{ limit: "abc" }>().toExtend<RequestQueryOf<typeof posted>>();
      expectTypeOf<{ limit: "abc" }>().toExtend<Post["query"]>();
      expectTypeOf({ title: "a", due: new Date() }).toExtend<RequestBodyOf<typeof posted>>();
      expectTypeOf({ id: 1 }).toExtend<Post["params"]>();
      expectTypeOf({ limit: 1 }).toExtend<Post["query"]>();
      expectTypeOf<Post["response"]>().toEqualTypeOf<{ 200: { id: number; at: string } }>();
    });
  });

  describe("contextual types", () => {
    it("leave the operations of a multi-form endpoint as declared", () => {
      const bound = defineEndpoint({
        validate: { params: Params },

        get: { validate: { query: Query }, handler: () => [] },
        post: {
          validate: { body: Body, response: TaggedIssue },
          handler: () => ({ id: 1, status: "open", tags: [] }),
        },
      });
      const satisfied = defineEndpoint({
        validate: { params: Params },

        get: { validate: { query: Query }, handler: () => [] },
        post: {
          validate: { body: Body, response: TaggedIssue },
          handler: () => ({ id: 1, status: "open", tags: [] }),
        },
      }) satisfies AnyEndpoint;
      const passed = passAsAnyEndpoint(
        defineEndpoint({
          validate: { params: Params },

          get: { validate: { query: Query }, handler: () => [] },
          post: {
            validate: { body: Body, response: TaggedIssue },
            handler: () => ({ id: 1, status: "open", tags: [] }),
          },
        }),
      );

      expectTypeOf<keyof OperationsOf<typeof satisfied>>().toEqualTypeOf<"GET" | "POST">();
      expectTypeOf(satisfied).toEqualTypeOf(bound);
      expectTypeOf(passed).toEqualTypeOf(bound);
    });

    it("leave the operations of a single-form endpoint as declared", () => {
      const bound = defineEndpoint({ handler: () => 1 });
      const satisfied = defineEndpoint({ handler: () => 1 }) satisfies AnyEndpoint;

      expectTypeOf<keyof OperationsOf<typeof satisfied>>().toEqualTypeOf<"*">();
      expectTypeOf(satisfied).toEqualTypeOf(bound);
      expectTypeOf(passAsAnyEndpoint(defineEndpoint({ handler: () => 1 }))).toEqualTypeOf(bound);
    });
  });

  describe("handler event", () => {
    it("stays an H3Event that every h3 util accepts", async () => {
      const endpoint = defineEndpoint({
        validate: { params: Params, query: Query, body: Body },

        handler: (event) => {
          const base: H3Event = event;
          setCookie(event, "seen", "1");
          expectTypeOf(getRouterParam(event, "id")).toEqualTypeOf<string | undefined>();
          expectTypeOf(getQuery(event)).toEqualTypeOf<Partial<Record<string, string | string[]>>>();
          return base.url.pathname;
        },
      });

      const response = await fetchApp(
        new H3().post("/issues/:id", endpoint),
        "/issues/7",
        toJSONInit({ title: "a", due: DUE_DATE }),
      );

      expect(await response.text()).toBe("/issues/7");
      expect(response.headers.getSetCookie()).toEqual(["seen=1; Path=/"]);
    });
  });

  describe("request type", () => {
    it("types the query string-only: coerced numbers become numeric strings, optionality kept", () => {
      const endpoint = defineEndpoint({
        method: "GET",
        validate: { query: ListQuery },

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

    it("types the body as the JSON-channel input of the JSON body schema", () => {
      const endpoint = defineEndpoint({
        method: "POST",
        validate: { body: IssueBody },

        handler: () => null,
      });
      type Sent = RequestOf<typeof endpoint>["body"];

      expectTypeOf<Sent>().toEqualTypeOf<ClientInput<z.input<typeof IssueBody>, "json">>();
      expectTypeOf<{ title: "a"; due: Date; status: "open"; estimate: null }>().toExtend<Sent>();
      expectTypeOf<{
        title: "a";
        due: "2026-01-01";
        status: "open";
        estimate: 1;
      }>().toExtend<Sent>();
      expectTypeOf<{ title: "a"; due: 1; status: "open"; estimate: null }>().not.toExtend<Sent>();
      expectTypeOf<{ title: "a"; due: Date; status: Date; estimate: null }>().not.toExtend<Sent>();
    });

    it("keeps only the JSON media types of a media-type map in the body", () => {
      const endpoint = defineEndpoint({
        method: "POST",
        validate: {
          body: {
            "application/json": IssueBody,
            "application/merge-patch+json": z.object({ title: z.string().optional() }),
            "multipart/form-data": z.object({ file: z.instanceof(File) }),
          },
        },

        handler: () => null,
      });

      expectTypeOf<RequestOf<typeof endpoint>["body"]>().toEqualTypeOf<
        ClientInput<z.input<typeof IssueBody> | { title?: string | undefined }, "json">
      >();

      const form = defineEndpoint({
        method: "POST",
        validate: { body: { "multipart/form-data": z.object({ file: z.instanceof(File) }) } },

        handler: () => null,
      });

      expectTypeOf<RequestOf<typeof form>["body"]>().toBeUnknown();
    });

    it("types the headers as the headers-channel input", () => {
      const endpoint = defineEndpoint({
        validate: { headers: TenantHeaders },
        handler: () => null,
      });

      expectTypeOf<RequestOf<typeof endpoint>["headers"]>().toEqualTypeOf<
        ClientInput<z.input<typeof TenantHeaders>, "headers">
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

    it("holds its definition in an own read-only `~endpoint`, and stays its own h3 handler", () => {
      const handler = () => "ok";

      const endpoint = defineEndpoint({ handler });

      expect(Object.getOwnPropertyDescriptor(endpoint, "~endpoint")).toMatchObject({
        enumerable: true,
        writable: false,
        configurable: false,
      });
      expect(endpoint["~endpoint"]).toEqual(parseEndpointDefinition({ handler }));
      expect(endpoint["~endpoint"]).toBe(getEndpointDefinition(endpoint));
      expect(endpoint.fetch).toBeTypeOf("function");
      expect(defineHandler(endpoint)).toBe(endpoint);
    });

    it("stays an h3 EventHandlerWithFetch that every router method mounts", async () => {
      const endpoint = defineEndpoint({
        validate: {
          query: ListQuery,
          headers: TenantHeaders,
          body: IssueBody,
          response: DatedIssue,
        },

        handler: () => ({ id: 1, createdAt: new Date(), tags: [] }),
      });
      const multi = defineEndpoint({ get: { handler: () => 1 } });

      expectTypeOf(endpoint).toExtend<
        EventHandlerWithFetch<RequestOf<typeof endpoint>, ResponseOf<typeof endpoint>>
      >();
      new H3()
        .get("/a", endpoint)
        .all("/b", endpoint)
        .on("QUERY", "/c", endpoint)
        .on("post", "/d", endpoint);

      const app = new H3().get("/a", multi).all("/b", multi).on("QUERY", "/c", multi);

      expect(await (await fetchApp(app, "/a")).text()).toBe("1");
      expect(await (await fetchApp(app, "/b")).text()).toBe("1");
      expect((await fetchApp(app, "/c", { method: "QUERY" })).status).toBe(405);
    });
  });

  describe("stock Nuxt extractors", () => {
    it("read the request type and the response", () => {
      const endpoint = defineEndpoint({
        method: "POST",
        validate: {
          query: ListQuery,
          headers: TenantHeaders,
          body: IssueBody,
          response: DatedIssue,
        },

        handler: () => ({ id: 1, createdAt: new Date(), tags: [] }),
      });

      expectTypeOf<RequestBodyOf<typeof endpoint>>().toEqualTypeOf<
        RequestOf<typeof endpoint>["body"]
      >();
      expectTypeOf<RequestQueryOf<typeof endpoint>>().toEqualTypeOf<
        RequestOf<typeof endpoint>["query"]
      >();
      expectTypeOf<RequestHeadersOf<typeof endpoint>>().toEqualTypeOf<
        RequestOf<typeof endpoint>["headers"]
      >();
      expectTypeOf<ResponseBodyOf<typeof endpoint>>().toEqualTypeOf<z.output<typeof DatedIssue>>();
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

  describe("wire", () => {
    it("types an empty return as the empty body h3 sends for it", () => {
      const empty = defineEndpoint({
        get: { handler: () => {} },
        post: { validate: { response: { 200: z.null(), 201: DatedIssue } }, handler: () => null },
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
      type Sent = WireOf<typeof endpoint>["GET"]["params"];

      expectTypeOf({ id: 1, kind: "bug" as const }).toExtend<Sent>();
      expectTypeOf({ id: "1", kind: "epic" as const }).not.toExtend<Sent>();

      const bare = defineEndpoint({ handler: () => null });

      expectTypeOf<WireOf<typeof bare>["*"]["params"]>().toBeUnknown();
    });

    it("carries the exact query, looser than the request type", () => {
      const endpoint = defineEndpoint({
        method: "GET",
        validate: { query: ListQuery },

        handler: () => null,
      });
      type Sent = WireOf<typeof endpoint>["GET"]["query"];

      expectTypeOf<Sent>().toEqualTypeOf<ClientInput<z.input<typeof ListQuery>, "query">>();
      expectTypeOf({ sort: "a", limit: 10, page: 2, tags: ["a", "b"] as const }).toExtend<Sent>();
      expectTypeOf({ sort: 1, status: "open" as const }).toExtend<Sent>();
      expectTypeOf({ sort: "a", status: "pending" as const }).not.toExtend<Sent>();
      expectTypeOf({ sort: "a", tags: ["a"] as const }).not.toExtend<Sent>();
      expectTypeOf({ limit: 10 }).not.toExtend<Sent>();
    });

    it("carries the headers-channel headers", () => {
      const endpoint = defineEndpoint({
        method: "GET",
        validate: { headers: TenantHeaders },

        handler: () => null,
      });
      type Sent = WireOf<typeof endpoint>["GET"]["headers"];

      expectTypeOf({ "x-tenant": "acme", "x-limit": 10 }).toExtend<Sent>();
      expectTypeOf({ "x-limit": 10 }).not.toExtend<Sent>();
    });

    it("carries a content-type-aware body", () => {
      const Form = z.object({ file: z.instanceof(File), note: z.string().optional() });
      const Search = z.object({ q: z.string() });
      const endpoint = defineEndpoint({
        method: "POST",
        validate: {
          body: {
            "application/json": IssueBody,
            "multipart/form-data": Form,
            "application/x-www-form-urlencoded": Search,
          },
        },

        handler: () => null,
      });
      type Sent = WireOf<typeof endpoint>["POST"]["body"];

      expectTypeOf<Sent>().toEqualTypeOf<{
        "application/json": ClientInput<z.input<typeof IssueBody>, "json">;
        "multipart/form-data": TypedFormData<ClientInput<z.input<typeof Form>, "form-data">>;
        "application/x-www-form-urlencoded": TypedSearchParams<
          ClientInput<z.input<typeof Search>, "urlencoded">
        >;
      }>();
      expectTypeOf(new FormData()).toExtend<Sent["multipart/form-data"]>();
      expectTypeOf(new URLSearchParams()).toExtend<Sent["application/x-www-form-urlencoded"]>();
      expectTypeOf({
        title: "a",
        due: new Date(),
        status: "open" as const,
        estimate: 1,
      }).toExtend<Sent["application/json"]>();
      expectTypeOf({ file: new Blob() }).not.toExtend<Sent[keyof Sent]>();
    });

    it("takes a bare body schema as JSON, raw bodies for other media types and streams", () => {
      const json = defineEndpoint({
        method: "POST",
        validate: { body: IssueBody },

        handler: () => null,
      });

      expectTypeOf<WireOf<typeof json>["POST"]["body"]>().toEqualTypeOf<{
        "application/json": ClientInput<z.input<typeof IssueBody>, "json">;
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
        validate: { response: DatedIssue },

        handler: () => ({ id: 1, createdAt: new Date(), tags: [] }),
      });

      expectTypeOf<WireOf<typeof one>["*"]["response"]>().toEqualTypeOf<{
        200: { id: number; createdAt: string; tags: string[] };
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
          validate: { response: DatedIssue },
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
          validate: { response: DatedIssue },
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

    it("types the 400 by its cause, leaving the error of validate.onError to the endpoint", async () => {
      const plain = defineEndpoint({
        method: "POST",
        validate: {
          query: z.object({ limit: z.coerce.number() }),
          body: z.object({ title: z.string() }),
        },

        handler: () => null,
      });
      const hooked = defineEndpoint({
        method: "POST",
        validate: {
          query: z.object({ limit: z.coerce.number() }),
          body: z.object({ title: z.string() }),
          response: { 200: z.null(), 422: z.object({ message: z.string() }) },
          onError: () => ({ status: 422, message: "Unprocessable Content" }),
        },

        handler: async (event) => {
          await event.req.json();
          return null;
        },
      });
      const send = (endpoint: typeof plain | typeof hooked, query: string, body: string) =>
        endpoint.fetch(
          toRequest(`/?${query}`, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body,
          }),
        );

      const invalid = await send(plain, "limit=a", '{"title":"a"}');
      const unreadable = await send(hooked, "limit=1", "{");
      const unprocessable = await send(hooked, "limit=a", '{"title":"a"}');

      expect(invalid.status).toBe(400);
      expect(await invalid.json()).toMatchObject({
        status: 400,
        message: "Validation failed",
        data: {
          message: "Validation failed",
          issues: [{ message: expect.any(String), path: ["limit"] }],
        },
      });
      expect(unreadable.status).toBe(400);
      expect(await unreadable.json()).not.toHaveProperty("data");
      expect(unprocessable.status).toBe(422);
      expectTypeOf<WireOf<typeof plain>["POST"]["errors"][400]>().toEqualTypeOf<
        ValidationErrorWire | InvalidBodyErrorWire
      >();
      expectTypeOf<
        WireOf<typeof hooked>["POST"]["errors"][400]
      >().toEqualTypeOf<InvalidBodyErrorWire>();
      expectTypeOf<WireOf<typeof hooked>["POST"]["response"][422]>().toEqualTypeOf<{
        message: string;
      }>();
    });

    it("carries only the declared inputs, the body checked against its schema INPUT", () => {
      const createIssue = defineEndpoint({
        method: "POST",
        validate: {
          params: ProjectParams,
          body: NewIssue,
          response: { 201: Issue, 404: NotFound },
        },

        handler: () => ({ id: 1, title: "", createdAt: new Date() }),
      });
      type Post = WireOf<typeof createIssue>["POST"];

      expectTypeOf<Post["query"]>().toBeUnknown();
      expectTypeOf<Post["headers"]>().toBeUnknown();
      expectTypeOf({ id: "web" }).toExtend<Post["params"]>();
      expectTypeOf({ title: "Bug" }).toExtend<Post["body"]["application/json"]>();
      expectTypeOf({}).not.toExtend<Post["body"]["application/json"]>();
      expectTypeOf({ title: "Bug", priority: "mid" }).not.toExtend<
        Post["body"]["application/json"]
      >();
      expectTypeOf<Post["response"]>().toEqualTypeOf<{
        201: { id: number; title: string; createdAt: string };
        404: { message: string };
      }>();
      expectTypeOf<WireOf<typeof ping>["*"]["response"]>().toEqualTypeOf<{ default: "pong" }>();
    });
  });

  describe("refusals", () => {
    const handler = () => null;
    const auth: Middleware = () => {};

    it.each<[string, () => unknown, string]>([
      // @ts-expect-error an input that is no object
      ["an input that is no object", () => defineEndpoint([]), "is not an object"],
      [
        "a method of the wrong kind",
        // @ts-expect-error a method of the wrong kind
        () => defineEndpoint({ method: 1, handler }),
        "method: is not a method or a list of methods",
      ],
      [
        "an unknown method",
        // @ts-expect-error an unknown method
        () => defineEndpoint({ method: "GETT", handler }),
        "method: 'GETT' is not an HTTP method",
      ],
      [
        "a mixed-case method",
        // @ts-expect-error a mixed-case method
        () => defineEndpoint({ method: "Get", handler }),
        "method: 'Get' is not an HTTP method",
      ],
      [
        "a method that is no string",
        // @ts-expect-error a method that is no string
        () => defineEndpoint({ method: [1], handler }),
        "method: '1' is not an HTTP method",
      ],
      [
        "an empty method list",
        // @ts-expect-error an empty method list
        () => defineEndpoint({ method: [], handler }),
        "method: lists no method",
      ],
      [
        "a repeated method",
        () => defineEndpoint({ method: ["GET", "get"], handler }),
        "method: lists 'GET' twice",
      ],
      [
        "a handler that is no function",
        // @ts-expect-error a handler that is no function
        () => defineEndpoint({ handler: "ok" }),
        "handler: is not a function",
      ],
      [
        "an unknown key",
        // @ts-expect-error an unknown key
        () => defineEndpoint({ valdiate: {}, handler }),
        "'valdiate' is not an endpoint key",
      ],
      [
        "a slot next to a handler",
        // @ts-expect-error a slot next to a handler
        () => defineEndpoint({ handler, get: { handler } }),
        "'get' is not an endpoint key",
      ],
      [
        "an unknown slot",
        // @ts-expect-error an unknown slot
        () => defineEndpoint({ gett: { handler } }),
        "'gett' is not an endpoint key",
      ],
      [
        "a multi form without methods",
        () => defineEndpoint({ validate: { params: Params } }),
        "declares no method",
      ],
      [
        "a decodeParams that is no boolean",
        // @ts-expect-error a decodeParams that is no boolean
        () => defineEndpoint({ decodeParams: "yes", handler }),
        "decodeParams: is not a boolean",
      ],
      [
        "a multi-form decodeParams that is no boolean",
        // @ts-expect-error a multi-form decodeParams that is no boolean
        () => defineEndpoint({ decodeParams: 0, get: { handler } }),
        "decodeParams: is not a boolean",
      ],
      [
        "decodeParams inside a method",
        // @ts-expect-error decodeParams inside a method
        () => defineEndpoint({ get: { decodeParams: false, handler } }),
        "get: 'decodeParams' is not an endpoint key",
      ],
      [
        "a validate that is no object",
        () => defineEndpoint({ validate: "query", handler }),
        "validate: is not an object",
      ],
      [
        "an unknown validate key",
        // @ts-expect-error an unknown validate key
        () => defineEndpoint({ validate: { qeury: Query }, handler }),
        "validate: 'qeury' is not a validate key",
      ],
      [
        "a shared validate that is no object",
        () => defineEndpoint({ validate: "query", get: { handler } }),
        "validate: is not an object",
      ],
      [
        "a shared body",
        // @ts-expect-error a shared body
        () => defineEndpoint({ validate: { body: Body }, get: { handler } }),
        "validate: 'body' is not a shared validate key",
      ],
      [
        "shared params that are no schema",
        // @ts-expect-error shared params that are no schema
        () => defineEndpoint({ validate: { params: {} }, get: { handler } }),
        "validate.params: is not a Standard Schema",
      ],
      [
        "a shared value that is no schema",
        // @ts-expect-error a shared value that is no schema
        () => defineEndpoint({ validate: { query: {} }, get: { handler } }),
        "validate.query: is not a Standard Schema",
      ],
      [
        "shared headers that are no schema",
        // @ts-expect-error shared headers that are no schema
        () => defineEndpoint({ validate: { headers: {} }, get: { handler } }),
        "validate.headers: is not a Standard Schema",
      ],
      [
        "a shared response key that is no status code",
        // @ts-expect-error a shared response key that is no status code
        () => defineEndpoint({ validate: { response: { ok: Issue } }, get: { handler } }),
        "validate.response: 'ok' is not a status code",
      ],
      [
        "a shared onError that is no function",
        // @ts-expect-error a shared onError that is no function
        () => defineEndpoint({ validate: { onError: {} }, get: { handler } }),
        "validate.onError: is not a function",
      ],
      [
        "a shared openapi value of the wrong kind",
        // @ts-expect-error a shared openapi value of the wrong kind
        () => defineEndpoint({ openapi: "x", get: { handler } }),
        "openapi: is not an object or a function",
      ],
      [
        "shared middleware that is no list",
        // @ts-expect-error shared middleware that is no list
        () => defineEndpoint({ middleware: auth, get: { handler } }),
        "middleware: is not a list of functions",
      ],
      [
        "params inside a method",
        // @ts-expect-error params inside a method
        () => defineEndpoint({ get: { validate: { params: Params }, handler } }),
        "get.validate: 'params' is not a validate key",
      ],
      [
        "params that are no schema",
        // @ts-expect-error params that are no schema
        () => defineEndpoint({ validate: { params: {} }, handler }),
        "validate.params: is not a Standard Schema",
      ],
      [
        "a value that is no schema",
        // @ts-expect-error a value that is no schema
        () => defineEndpoint({ validate: { query: {} }, handler }),
        "validate.query: is not a Standard Schema",
      ],
      [
        "headers that are no schema",
        // @ts-expect-error headers that are no schema
        () => defineEndpoint({ validate: { headers: {} }, handler }),
        "validate.headers: is not a Standard Schema",
      ],
      [
        "a body that is no schema or object",
        // @ts-expect-error a body that is no schema or object
        () => defineEndpoint({ validate: { body: "json" }, handler }),
        "validate.body: is not an object",
      ],
      [
        "a null body",
        // @ts-expect-error a null body
        () => defineEndpoint({ validate: { body: null }, handler }),
        "validate.body: is not an object",
      ],
      [
        "a body key that is no media type",
        // @ts-expect-error a body key that is no media type
        () => defineEndpoint({ validate: { body: { json: Body } }, handler }),
        "validate.body: 'json' is not a media type",
      ],
      [
        "a body media type with parameters",
        () =>
          defineEndpoint({
            // @ts-expect-error a body media type with parameters
            validate: { body: { "application/json;charset=utf-8": Body } },
            handler,
          }),
        "validate.body: 'application/json;charset=utf-8' is not a media type: declare it without parameters or whitespace",
      ],
      [
        "a body media type with whitespace",
        // @ts-expect-error a body media type with whitespace
        () => defineEndpoint({ validate: { body: { "application/json ": Body } }, handler }),
        "validate.body: 'application/json ' is not a media type: declare it without parameters or whitespace",
      ],
      [
        "a body media range with a wildcard subtype suffix",
        // @ts-expect-error a body media range with a wildcard subtype suffix
        () => defineEndpoint({ validate: { body: { "application/*+json": Body } }, handler }),
        "validate.body: 'application/*+json' is not a media type: `*` stands only for a whole subtype (type/*) or for both (*/*)",
      ],
      [
        "a body media range with a wildcard type",
        // @ts-expect-error a body media range with a wildcard type
        () => defineEndpoint({ validate: { body: { "*/json": Body } }, handler }),
        "validate.body: '*/json' is not a media type: `*` stands only for a whole subtype (type/*) or for both (*/*)",
      ],
      [
        "a raw media range with a partial wildcard",
        // @ts-expect-error a raw media range with a partial wildcard
        () => defineEndpoint({ raw: { response: { 200: { "text/event-*": true } } }, handler }),
        "raw.response.200: 'text/event-*' is not a media type: `*` stands only for a whole subtype (type/*) or for both (*/*)",
      ],
      [
        "a raw body media type with parameters",
        // @ts-expect-error a raw body media type with parameters
        () => defineEndpoint({ raw: { body: { "text/plain; charset=utf-8": true } }, handler }),
        "raw.body: 'text/plain; charset=utf-8' is not a media type: declare it without parameters or whitespace",
      ],
      [
        "a raw that is no object",
        () => defineEndpoint({ raw: "text/plain", handler }),
        "raw: is not an object",
      ],
      [
        "a raw response key that is no status code",
        // @ts-expect-error a raw response key that is no status code
        () => defineEndpoint({ raw: { response: { ok: { "text/plain": true } } }, handler }),
        "raw.response: 'ok' is not a status code",
      ],
      [
        "a raw media type that is neither true nor a JSON Schema",
        // @ts-expect-error a raw media type that is neither true nor a JSON Schema
        () => defineEndpoint({ raw: { body: { "text/plain": false } }, handler }),
        "raw.body.text/plain: is not true or a JSON Schema",
      ],
      [
        "a body on GET",
        // @ts-expect-error a body on GET
        () => defineEndpoint({ method: "GET", validate: { body: Body }, handler }),
        "validate.body: is never sent: Fetch sends no body with GET or HEAD",
      ],
      [
        "a body on GET and HEAD",
        () =>
          defineEndpoint({
            method: ["get", "HEAD"],
            // @ts-expect-error a body on GET and HEAD
            validate: { body: { "text/plain": Body } },
            handler,
          }),
        "validate.body: is never sent: Fetch sends no body with GET or HEAD",
      ],
      [
        "a raw body on HEAD",
        () =>
          defineEndpoint({
            method: "HEAD",
            // @ts-expect-error a raw body on HEAD
            raw: { body: { "application/octet-stream": true } },
            handler,
          }),
        "raw.body: is never sent: Fetch sends no body with GET or HEAD",
      ],
      [
        "a body in a GET slot",
        // @ts-expect-error a body in a GET slot
        () => defineEndpoint({ get: { validate: { body: Body }, handler } }),
        "get.validate.body: is never sent: Fetch sends no body with GET or HEAD",
      ],
      [
        "a raw body in a HEAD slot",
        () =>
          defineEndpoint({
            // @ts-expect-error a raw body in a HEAD slot
            head: { raw: { body: { "image/*": true } }, handler },
            post: { handler },
          }),
        "head.raw.body: is never sent: Fetch sends no body with GET or HEAD",
      ],
      [
        "a response key that is no status code",
        // @ts-expect-error a response key that is no status code
        () => defineEndpoint({ validate: { response: { ok: Issue } }, handler }),
        "validate.response: 'ok' is not a status code",
      ],
      [
        "a response key with a status code inside",
        // @ts-expect-error a response key with a status code inside
        () => defineEndpoint({ validate: { response: { 1200: Issue } }, handler }),
        "validate.response: '1200' is not a status code",
      ],
      [
        "a response status that is no schema or descriptor",
        // @ts-expect-error a response status that is no schema or descriptor
        () => defineEndpoint({ validate: { response: { 200: "json" } }, handler }),
        "validate.response.200: is not a Standard Schema or a { headers, body } object",
      ],
      [
        "an unknown response descriptor key",
        () =>
          defineEndpoint({
            // @ts-expect-error an unknown response descriptor key
            validate: { response: { 200: { body: Issue, status: 200 } } },
            // @ts-expect-error the handler of a refused definition
            handler,
          }),
        "validate.response.200: 'status' is not a response key",
      ],
      [
        "response headers that are no schema",
        // @ts-expect-error response headers that are no schema
        () => defineEndpoint({ validate: { response: { 200: { headers: {} } } }, handler }),
        "validate.response.200.headers: is not a Standard Schema",
      ],
      [
        "a response body that is no schema",
        // @ts-expect-error a response body that is no schema
        () => defineEndpoint({ validate: { response: { 200: { body: {} } } }, handler }),
        "validate.response.200.body: is not a Standard Schema",
      ],
      [
        "a response status declaring neither headers nor body",
        // @ts-expect-error a response status declaring neither headers nor body
        () => defineEndpoint({ validate: { response: { 204: {} } }, handler }),
        "validate.response.204: declares neither headers nor body",
      ],
      [
        "an unknown raw key",
        // @ts-expect-error an unknown raw key
        () => defineEndpoint({ raw: { reply: {} }, handler }),
        "raw: 'reply' is not a raw key",
      ],
      [
        "a raw key that is no media type",
        // @ts-expect-error a raw key that is no media type
        () => defineEndpoint({ raw: { response: { 200: { sse: true } } }, handler }),
        "raw.response.200: 'sse' is not a media type",
      ],
      [
        "middleware that is no list",
        // @ts-expect-error middleware that is no list
        () => defineEndpoint({ middleware: auth, handler }),
        "middleware: is not a list of functions",
      ],
      [
        "middleware listing a value that is no function",
        // @ts-expect-error middleware listing a value that is no function
        () => defineEndpoint({ middleware: [auth, "audit"], handler }),
        "middleware: is not a list of functions",
      ],
      [
        "an openapi value of the wrong kind",
        // @ts-expect-error an openapi value of the wrong kind
        () => defineEndpoint({ openapi: "x", handler }),
        "openapi: is not an object or a function",
      ],
      [
        "a plain h3 handler as a slot",
        // @ts-expect-error a plain h3 handler as a slot
        () => defineEndpoint({ get: defineHandler(handler) }),
        "get: is not an object",
      ],
      [
        "an endpoint as a slot",
        // @ts-expect-error an endpoint as a slot
        () => defineEndpoint({ get: defineEndpoint({ handler }) }),
        "get: is not an object",
      ],
      [
        "a slot without a handler",
        // @ts-expect-error a slot without a handler
        () => defineEndpoint({ get: { hander: handler } }),
        "get: 'hander' is not an endpoint key",
      ],
    ])("refuses %s", (_, define, reason) => {
      expect(define).toThrow(TypeError);
      expect(define).toThrow(`defineEndpoint: ${reason}`);
    });
  });
});

describe("getEndpointInput", () => {
  it("reads the validated parts, h3's raw values otherwise, and the request", async () => {
    let input: unknown;
    let req: unknown;
    const endpoint = defineEndpoint({
      validate: { params: Params },

      handler: (event) => {
        const endpointInput = getEndpointInput(event);
        expectTypeOf(endpointInput.params).toEqualTypeOf<{ id: number }>();
        expectTypeOf(endpointInput.query).toEqualTypeOf<
          Partial<Record<string, string | string[]>>
        >();
        expectTypeOf(endpointInput.headers).toEqualTypeOf<Record<string, string>>();
        expectTypeOf(endpointInput.req).toEqualTypeOf(event.req);
        req = event.req;
        input = endpointInput;
        return null;
      },
    });

    await fetchApp(new H3().get("/issues/:id", endpoint), "/issues/3?tag=a&tag=b", {
      headers: { "X-Tenant": "acme" },
    });

    expect(input).toEqual({
      params: { id: 3 },
      query: { tag: ["a", "b"] },
      headers: { "x-tenant": "acme" },
      body: expect.any(Function),
      req,
    });
  });

  it("types the validated parts, the body reader and the request", () => {
    defineEndpoint({
      validate: { params: Params, headers: Headers, body: Body },

      handler: async (event) => {
        const input = getEndpointInput(event);
        expectTypeOf(input.params).toEqualTypeOf<{ id: number }>();
        expectTypeOf(input.headers).toEqualTypeOf<{ "x-tenant": string }>();
        expectTypeOf(input.query).toEqualTypeOf<Partial<Record<string, string | string[]>>>();
        expectTypeOf(input.req).toEqualTypeOf(event.req);
        expectTypeOf(await input.req.json()).toEqualTypeOf<{ title: string; due: Date }>();
        expectTypeOf(await input.body()).toEqualTypeOf<{ title: string; due: Date }>();
        return null;
      },
    });
  });

  it("reads h3's raw headers without inherited keys", async () => {
    let headers: Record<string, string> | undefined;
    const endpoint = defineEndpoint({
      handler: (event) => {
        headers = getEndpointInput(event).headers;
        return null;
      },
    });

    await endpoint.fetch(toRequest("/"));

    expect("constructor" in headers!).toBe(false);
  });

  it("falls back to h3's raw shapes for a plain event", () => {
    type Input = ReturnType<typeof getEndpointInput<H3Event>>;

    expectTypeOf<Input["params"]>().toEqualTypeOf<Record<string, string>>();
    expectTypeOf<Input["headers"]>().toEqualTypeOf<Record<string, string>>();
    expectTypeOf<Input["body"]>().toEqualTypeOf<() => Promise<unknown>>();
  });

  describe("body", () => {
    it("resolves to the OUTPUT of the matched schema, validated once with req.json()", async () => {
      const validate = vi.spyOn(Body["~standard"], "validate");
      const endpoint = defineEndpoint({
        method: "POST",
        validate: { body: Body },

        handler: async (event) => {
          const output = await getEndpointInput(event).body();
          expectTypeOf(output).toEqualTypeOf<{ title: string; due: Date }>();

          expect(await event.req.json()).toBe(output);
          expect(await getEndpointInput(event).body()).toBe(output);

          return { isDate: output.due instanceof Date };
        },
      });

      const response = await endpoint.fetch(
        toRequest("/", toJSONInit({ title: "a", due: DUE_DATE })),
      );

      expect(await response.json()).toEqual({ isDate: true });
      expect(validate).toHaveBeenCalledTimes(1);

      validate.mockRestore();

      expect((await endpoint.fetch(toRequest("/", toJSONInit({ title: 1 })))).status).toBe(400);
    });

    it("resolves to the OUTPUT of any media type, whatever its shape, typed as their union", async () => {
      const endpoint = defineEndpoint({
        method: "POST",
        validate: {
          body: {
            "text/csv": z.string().transform((csv) => csv.trim().split(",")),
            "multipart/form-data": z.object({ quantity: z.coerce.number() }),
            "application/x-www-form-urlencoded": z.object({ tag: z.array(z.string()) }),
          },
        },

        handler: async (event) => {
          const body = await getEndpointInput(event).body();
          expectTypeOf(body).toEqualTypeOf<string[] | { quantity: number } | { tag: string[] }>();
          return body;
        },
      });

      const csv = await endpoint.fetch(
        toRequest("/", { method: "POST", headers: { "content-type": "text/csv" }, body: " a,b " }),
      );

      expect(await csv.json()).toEqual(["a", "b"]);

      const form = new FormData();
      form.set("quantity", "3");

      const multipart = await endpoint.fetch(toRequest("/", { method: "POST", body: form }));

      expect(await multipart.json()).toEqual({ quantity: 3 });

      const urlencoded = await endpoint.fetch(
        toRequest("/", {
          method: "POST",
          body: new URLSearchParams([
            ["tag", "a"],
            ["tag", "b"],
            ["tag", "c"],
          ]),
        }),
      );

      expect(await urlencoded.json()).toEqual({ tag: ["a", "b", "c"] });
    });

    it("types body() as the union of every body schema's OUTPUT", () => {
      defineEndpoint({
        method: "POST",
        validate: {
          body: {
            "application/json": Body,
            "text/csv": z.string().transform((csv) => csv.split(",")),
            "multipart/form-data": z.object({ quantity: z.coerce.number() }),
          },
        },

        handler: async (event) => {
          expectTypeOf(await getEndpointInput(event).body()).toEqualTypeOf<
            { title: string; due: Date } | string[] | { quantity: number }
          >();
          return null;
        },
      });
      defineEndpoint({
        post: {
          validate: { body: Body.optional() },
          handler: async (event) => {
            expectTypeOf(await getEndpointInput(event).body()).toEqualTypeOf<
              { title: string; due: Date } | undefined
            >();
            return null;
          },
        },
      });
    });

    it("types body() as one shape when every media type's schema outputs it", () => {
      const Title = z.object({ title: z.string().min(1) });

      defineEndpoint({
        method: "POST",
        validate: {
          body: {
            "application/json": Title,
            "multipart/form-data": z.object({ title: z.string().trim() }).pipe(Title),
            "text/plain": z
              .string()
              .transform((title) => ({ title }))
              .pipe(Title),
          },
        },

        handler: async (event) => {
          expectTypeOf(await getEndpointInput(event).body()).toEqualTypeOf<{ title: string }>();
          return null;
        },
      });
    });

    it("rejects a media type declared under raw.body with a 415", async () => {
      const endpoint = defineEndpoint({
        method: "POST",
        validate: { body: Body },
        raw: { body: { "application/octet-stream": true } },

        handler: (event) => getEndpointInput(event).body(),
      });

      const response = await endpoint.fetch(
        toRequest("/", {
          method: "POST",
          headers: { "content-type": "application/octet-stream" },
          body: "x",
        }),
      );

      expect(response.status).toBe(415);
    });

    it("reads the request h3's assertBodySize assigns", async () => {
      const endpoint = defineEndpoint({
        method: "POST",
        validate: { body: z.object({ title: z.string() }) },

        handler: async (event) => {
          assertBodySize(event, 64);
          return getEndpointInput(event).body();
        },
      });

      expect(
        await (await endpoint.fetch(toRequest("/", toJSONInit({ title: "a" })))).json(),
      ).toEqual({
        title: "a",
      });
      expect(
        (await endpoint.fetch(toRequest("/", toJSONInit({ title: "a".repeat(100) })))).status,
      ).toBe(413);
    });

    it("reads as h3's readBody without a body schema", async () => {
      const endpoint = defineEndpoint({
        method: "POST",

        middleware: [
          async (event) => {
            event.context.early = await getEndpointInput(event).body();
          },
        ],

        handler: async (event) => ({ early: event.context.early }),
      });

      const response = await endpoint.fetch(toRequest("/", toJSONInit({ due: DUE_DATE })));

      expect(await response.json()).toEqual({ early: { due: DUE_DATE } });
    });

    it("reads as h3's readBody in a plain h3 handler", async () => {
      const app = new H3().post("/", (event) => getEndpointInput(event).body());

      const response = await fetchApp(app, "/", toJSONInit({ due: DUE_DATE }));

      expect(await response.json()).toEqual({ due: DUE_DATE });
    });

    it("rejects in a middleware before the body schema validates, leaving the body to it", async () => {
      const errors: unknown[] = [];
      const tap: Middleware = async (event) => {
        await getEndpointInput(event)
          .body()
          .catch((error: unknown) => errors.push(error));
      };

      const inner = defineEndpoints({
        "/own": defineEndpoint({
          method: "POST",
          validate: { body: Body },

          middleware: [tap],

          handler: async (event) => (await getEndpointInput(event).body()).title,
        }),
        "/multi": defineEndpoint({
          post: { validate: { body: Body }, handler: () => null },
          put: { handler: () => null },
        }),
      });
      const app = new H3().register(defineEndpoints({ "/r": inner }, { middleware: [tap] }));

      const response = await fetchApp(app, "/r/own", toJSONInit({ title: "a", due: DUE_DATE }));

      expect(await response.text()).toBe("a");

      await fetchApp(app, "/r/multi", toJSONInit({ title: "a", due: DUE_DATE }));

      expect(errors).toHaveLength(3);

      for (const error of errors) {
        expect(error).toBeInstanceOf(TypeError);
        expect(String(error)).toMatch(/getEndpointInput: body\(\) is read in the handler/);
      }

      errors.length = 0;

      await fetchApp(app, "/r/multi", toJSONInit({ title: "a" }, { method: "PUT" }));

      expect(errors).toEqual([]);
    });
  });

  describe("params without a params schema", () => {
    it("keeps them raw by default, as h3's getRouterParams reads them", async () => {
      const { params, read } = createParamsProbe();
      const endpoint = defineEndpoint({ handler: read });

      await fetchApp(new H3().get("/files/:name", endpoint), "/files/a%20b");

      expect(params()).toEqual({ name: "a%20b" });
    });

    it("decodes them with decodeParams: true, leaving context.params raw and context.validated without them", async () => {
      let context: H3Event["context"] | undefined;
      const endpoint = defineEndpoint({
        decodeParams: true,

        handler: (event) => {
          context = event.context;
          return getEndpointInput(event).params;
        },
      });

      const response = await fetchApp(new H3().get("/files/:name", endpoint), "/files/a%20b%2Fc");

      expect(await response.json()).toEqual({ name: "a b%2Fc" });
      expect(context?.params).toEqual({ name: "a%20b%2Fc" });
      expect(context?.validated).toEqual({});
    });

    it("keeps them raw with decodeParams: false", async () => {
      const { params, read } = createParamsProbe();
      const endpoint = defineEndpoint({ decodeParams: false, handler: read });

      await fetchApp(new H3().get("/files/:name", endpoint), "/files/a%20b");

      expect(params()).toEqual({ name: "a%20b" });
    });

    it("applies the multi-form setting to every method", async () => {
      const decoded = createParamsProbe();
      const raw = createParamsProbe();
      const app = new H3()
        .all(
          "/decoded/:name",
          defineEndpoint({
            decodeParams: true,

            get: { handler: decoded.read },
            put: { handler: decoded.read },
          }),
        )
        .all("/raw/:name", defineEndpoint({ decodeParams: false, get: { handler: raw.read } }));

      await fetchApp(app, "/decoded/a%20b");

      expect(decoded.params()).toEqual({ name: "a b" });

      await fetchApp(app, "/decoded/c%20d", { method: "PUT" });

      expect(decoded.params()).toEqual({ name: "c d" });

      await fetchApp(app, "/raw/a%20b");

      expect(raw.params()).toEqual({ name: "a%20b" });
    });

    it("reads them by the same rule from endpoint middleware, before validation", async () => {
      const reads: [string, unknown][] = [];
      const createTap =
        (label: string): Middleware =>
        (event) => {
          reads.push([label, getEndpointInput(event).params]);
        };
      const app = new H3()
        .get(
          "/single/:id",
          defineEndpoint({
            validate: { params: z.object({ id: z.string().transform((id) => id.toUpperCase()) }) },
            decodeParams: true,

            middleware: [createTap("single")],

            handler: (event) => {
              reads.push(["handler", getEndpointInput(event).params]);
              return null;
            },
          }),
        )
        .all(
          "/raw/:id",
          defineEndpoint({
            decodeParams: false,

            middleware: [createTap("raw:top")],

            get: { middleware: [createTap("raw:method")], handler: () => null },
          }),
        )
        .all(
          "/decoded/:id",
          defineEndpoint({
            decodeParams: true,

            middleware: [createTap("decoded:top")],

            put: { middleware: [createTap("decoded:method")], handler: () => null },
          }),
        );

      await fetchApp(app, "/single/a%20b");
      await fetchApp(app, "/raw/a%20b");
      await fetchApp(app, "/decoded/a%20b", { method: "PUT" });

      expect(reads).toEqual([
        ["single", { id: "a b" }],
        ["handler", { id: "A B" }],
        ["raw:top", { id: "a%20b" }],
        ["raw:method", { id: "a%20b" }],
        ["decoded:top", { id: "a b" }],
        ["decoded:method", { id: "a b" }],
      ]);
    });

    it("reads them by the endpoint's own rule from record middleware", async () => {
      const reads: unknown[] = [];
      const tap: Middleware = (event) => {
        reads.push(getEndpointInput(event).params);
      };

      const handler = () => null;
      const inner = defineEndpoints({
        "/own/:id": defineEndpoint({ decodeParams: true, handler }),
        "/unset/:id": defineEndpoint({ handler }),
        "/multi/:id": defineEndpoint({ get: { handler } }),
        "/multi-own/:id": defineEndpoint({ decodeParams: true, put: { handler } }),
      });
      const app = new H3().register(defineEndpoints({ "/r": inner }, { middleware: [tap] }));

      await fetchApp(app, "/r/own/a%20b");
      await fetchApp(app, "/r/unset/a%20b");
      await fetchApp(app, "/r/multi/a%20b");
      await fetchApp(app, "/r/multi/a%20b", { method: "HEAD" });
      await fetchApp(app, "/r/multi-own/a%20b", { method: "PUT" });

      expect(reads).toEqual([
        { id: "a b" },
        { id: "a%20b" },
        { id: "a%20b" },
        { id: "a%20b" },
        { id: "a b" },
      ]);
    });

    it("keeps them raw outside any endpoint, in a plain h3 handler or a global middleware", async () => {
      const app = new H3()
        .use((event) => {
          if (event.url.pathname === "/global/a%20b") return getEndpointInput(event).params;
        })
        .get("/files/:name", (event) => getEndpointInput(event).params);

      expect(await (await fetchApp(app, "/files/a%20b")).json()).toEqual({ name: "a%20b" });
      expect(await (await fetchApp(app, "/global/a%20b")).json()).toEqual({});
    });

    it("keeps them raw for a plain h3 handler", async () => {
      const { params, read } = createParamsProbe();

      await fetchApp(new H3().get("/files/:name", read), "/files/a%20b");

      expect(params()).toEqual({ name: "a%20b" });
    });
  });
});

describe("OpenAPIOperationOverride", () => {
  it("is an operation patch or a function of the generated operation", () => {
    expectTypeOf<OpenAPIOperationOverride>().toEqualTypeOf<
      OperationPatch | ((generated: OperationObject) => OperationObject)
    >();
  });
});

describe("EndpointEvent", () => {
  it("types a handler declared outside the call", async () => {
    type Validate = { params: typeof Params; body: typeof Body };
    const handler = async (event: EndpointEvent<Validate>) => ({
      id: event.context.validated.params.id,
      title: (await event.req.json()).title,
    });
    const endpoint = defineEndpoint({
      method: "PUT",
      validate: { params: Params, body: Body },

      handler,
    });

    const response = await fetchApp(
      new H3().put("/issues/:id", endpoint),
      "/issues/7",
      toJSONInit({ title: "a", due: DUE_DATE }, { method: "PUT" }),
    );

    expect(await response.json()).toEqual({ id: 7, title: "a" });
    expectTypeOf<ResponseOf<typeof endpoint>>().toEqualTypeOf<{ id: number; title: string }>();
  });
});

describe("EndpointWire", () => {
  it("is the wire of an endpoint's operations", () => {
    const get = defineEndpoint({ method: "get", handler: () => 1 });

    expectTypeOf<WireOf<typeof get>>().toEqualTypeOf<
      EndpointWire<TypesOf<typeof get>["operations"]>
    >();
  });
});

describe("EndpointClientRequest", () => {
  it("is the request type of an endpoint's operations", () => {
    const endpoint = defineEndpoint({
      validate: { query: ListQuery, headers: TenantHeaders, body: IssueBody, response: DatedIssue },

      handler: () => ({ id: 1, createdAt: new Date(), tags: [] }),
    });

    expectTypeOf<EndpointClientRequest<TypesOf<typeof endpoint>["operations"]>>().toEqualTypeOf<
      RequestOf<typeof endpoint>
    >();
  });
});

describe("MultiEndpointDefinition", () => {
  it("has one slot per h3 method", () => {
    type Slots = Extract<keyof MultiEndpointDefinition, Lowercase<HTTPMethod>>;

    expectTypeOf<Slots>().toEqualTypeOf<Lowercase<HTTPMethod>>();
  });
});

function toRequest(path: string, init?: RequestInit): Request {
  return new Request(new URL(path, URL_BASE), init);
}

function toJSONInit(body: unknown, init?: RequestInit): RequestInit {
  return {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
    ...init,
  };
}

async function fetchApp(app: H3, path: string, init?: RequestInit): Promise<Response> {
  return app.fetch(toRequest(path, init));
}

/** Mounts `handler` on every method of `/` in a silent app collecting the errors h3 reports. */
function createCapturingApp(handler: AnyEndpoint): { app: H3; errors: HTTPError[] } {
  const errors: HTTPError[] = [];
  const app = new H3({
    silent: true,
    onError: (error) => {
      errors.push(error);
    },
  }).all("/", handler);
  return { app, errors };
}

/** Returns a handler storing `event.context.validated`, and a getter for the last value it stored. */
function createValidatedProbe(): { validated: () => unknown; handler: (event: H3Event) => null } {
  let validated: unknown;
  return {
    validated: () => validated,
    handler: (event) => {
      validated = (event.context as { validated?: unknown }).validated;
      return null;
    },
  };
}

/** Returns a handler storing the params `getEndpointInput` reads, and a getter for the last value it stored. */
function createParamsProbe(): { params: () => unknown; read: (event: H3Event) => null } {
  let params: unknown;
  return {
    params: () => params,
    read: (event) => {
      params = getEndpointInput(event).params;
      return null;
    },
  };
}

function passAsAnyEndpoint<TEndpoint extends AnyEndpoint>(endpoint: TEndpoint): TEndpoint {
  return endpoint;
}
