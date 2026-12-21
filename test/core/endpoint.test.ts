import type {
  RequestBodyOf,
  RequestHeadersOf,
  RequestQueryOf,
  ResponseBodyOf,
} from "@nuxt/nitro-v3-server/request-types";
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
  onError,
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

import { parseEndpointDefinition } from "../../src/core/definition.ts";
import { createEndpointFetch } from "../../src/core/fetch/index.ts";
import type { EndpointFetchResponse } from "../../src/core/fetch/index.ts";
import {
  defineEndpoint,
  defineEndpoints,
  getEndpointDefinition,
  getEndpointInput,
  getValidationFailure,
} from "../../src/core/index.ts";
import type {
  AnyEndpoint,
  ClientInput,
  EndpointClientRequest,
  EndpointEvent,
  EndpointMiddleware,
  ValidatedEvent,
  EndpointWire,
  InferRoutes,
  ResponseWire,
  UnhandledErrorWire,
  ValidationErrorHook,
  ValidationErrorWire,
  ValidationFailure,
} from "../../src/core/index.ts";
import type {
  OperationsOf,
  RequestOf,
  ResponseOf,
  TypesOf,
  WireOf,
} from "./fixtures/endpoint-types.ts";
import { Body, Headers, Issue, NotFound, Params } from "./fixtures/issue-api.ts";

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
      expectTypeOf<keyof WireOf<typeof endpoint>>().toEqualTypeOf<"POST" | "PUT">();

      const response = await endpoint.fetch(toRequest("/", { method: "DELETE" }));
      const mounted = new H3().all("/issues", endpoint);

      expect(response.status).toBe(405);
      expect(response.headers.get("allow")).toBe("POST, PUT");
      expect((await fetchApp(mounted, "/issues", { method: "PUT" })).status).toBe(200);
      expect((await fetchApp(mounted, "/issues", { method: "PATCH" })).status).toBe(405);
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
      expectTypeOf<keyof WireOf<typeof endpoint>>().toEqualTypeOf<"*">();
    });

    it("accepts every h3 method in either case", () => {
      const query = defineEndpoint({ method: "QUERY", handler: () => 1 });
      const lower = defineEndpoint({ method: ["post", "PUT"], handler: () => 1 });

      expect(Object.keys(getEndpointDefinition(query).operations)).toEqual(["QUERY"]);
      expect(Object.keys(getEndpointDefinition(lower).operations)).toEqual(["POST", "PUT"]);
      expectTypeOf<keyof OperationsOf<typeof query>>().toEqualTypeOf<"QUERY">();
      expectTypeOf<keyof OperationsOf<typeof lower>>().toEqualTypeOf<"POST" | "PUT">();
    });

    it("types an endpoint whose handler is any by its schemas, with an unknown return", async () => {
      // As Nuxt's auto-imported `defineEventHandler` returns it
      const untyped: any = () => "ok";
      const note = defineEndpoint({
        method: "POST",
        validate: { body: z.object({ text: z.string() }) },

        handler: untyped,
      });

      const response = await note.fetch(toRequest("/", toJSONInit({ text: "hi" })));

      expect(await response.text()).toBe("ok");
      expectTypeOf<keyof OperationsOf<typeof note>>().toEqualTypeOf<"POST">();
      expectTypeOf<ResponseOf<typeof note>>().toEqualTypeOf<unknown>();
    });
  });

  describe("middleware", () => {
    it("runs after the method gate and non-body validation", async () => {
      const calls: string[] = [];
      const seen: unknown[] = [];
      const outer: EndpointMiddleware = async (event, next) => {
        calls.push("outer:in");
        seen.push(event.validated);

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
      expect(seen).toEqual([{ query: { limit: 5 } }]);

      calls.length = 0;

      expect((await endpoint.fetch(toRequest("/", { method: "POST" }))).status).toBe(405);
      expect(calls).toEqual([]);
    });

    it("types reusable middleware by the required outputs and leaves h3 transport unchanged", async () => {
      const authorize = (event: ValidatedEvent<{ params: { id: number } }>) => {
        expect(getRouterParam(event, "id")).toBe("7");
        expect(getQuery(event).limit).toBe("2");
        expect(event.req.headers.get("x-tenant")).toBe("acme");
        if (event.validated.params.id !== 7) throw new HTTPError({ status: 403 });
      };
      const endpoint = defineEndpoint({
        validate: { params: Params, query: Query, headers: Headers },

        middleware: [
          authorize,
          (event) => {
            expectTypeOf(event.validated.query.limit).toEqualTypeOf<number>();
            event.req.headers.set("x-tenant", "updated");
          },
        ],

        handler: (event) => [
          event.validated.headers["x-tenant"],
          event.req.headers.get("x-tenant"),
        ],
      });
      const response = await fetchApp(new H3().get("/:id", endpoint), "/7?limit=2", {
        headers: { "x-tenant": "acme" },
      });
      expect(await response.json()).toEqual(["ACME", "updated"]);
      defineEndpoint({
        validate: { params: z.object({ id: z.string() }) },
        // @ts-expect-error a string id cannot satisfy authorize
        middleware: [authorize],
        handler: () => null,
      });
      defineEndpoint({
        // @ts-expect-error neither method validates params
        middleware: [authorize],
        get: { handler: () => null },
        post: { handler: () => null },
      });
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

  describe("error reporting", () => {
    it.each(["throw", "rejection", "return"])(
      "lets h3 render an ordinary error's HTTP metadata on %s",
      async (part) => {
        const cause = Object.assign(new Error("Lookup failed"), {
          status: 401,
          statusText: "Unauthorized",
          headers: { "www-authenticate": "Bearer" },
          data: { id: 7 },
          body: { trace: "private" },
        });
        const report = vi.fn<(error: HTTPError) => void>();
        const endpoint = defineEndpoint({
          middleware: [
            onError((error) => report(error)),
            () => {
              if (part === "rejection") return Promise.reject(cause);
            },
          ],

          handler: () => {
            if (part === "return") return cause;
            throw cause;
          },
        });
        const { app, errors } = createCapturingApp(endpoint);

        const response = await fetchApp(app, "/");

        expect(response.status).toBe(401);
        expect(response.headers.get("www-authenticate")).toBe("Bearer");
        expect(await response.json()).toEqual({
          status: 401,
          statusText: "Unauthorized",
          unhandled: true,
          message: "HTTPError",
        });
        expect(errors[0]).toMatchObject({ status: 401, data: cause.data, body: cause.body });
        expect(errors[0]?.cause).toBe(cause);
        expect(report.mock.calls[0]?.[0]).toBe(part === "return" ? undefined : errors[0]);
      },
    );

    it("lets h3 interpret numeric rejections before and inside error middleware", async () => {
      const report = vi.fn<(error: HTTPError) => void>();
      const validate = vi
        .fn<StandardSchemaV1["~standard"]["validate"]>()
        .mockRejectedValueOnce(418)
        .mockReturnValue({ value: {} });
      const endpoint = defineEndpoint({
        validate: { query: { "~standard": { version: 1, vendor: "test", validate } } },

        middleware: [onError((error) => report(error))],

        handler: () => Promise.reject(418),
      });
      const { app, errors } = createCapturingApp(endpoint);

      const reject = () => Promise.reject(418);
      const native = new H3({ silent: true })
        .get("/before", reject)
        .get("/inside", defineHandler({ middleware: [onError(() => {})], handler: reject }));

      expect((await fetchApp(app, "/")).status).toBe((await fetchApp(native, "/before")).status);
      expect(report).not.toHaveBeenCalled();

      expect((await fetchApp(app, "/")).status).toBe((await fetchApp(native, "/inside")).status);
      expect(report.mock.calls[0]?.[0]).toBe(errors[1]);
    });

    it("keeps explicit HTTP errors even when marked unhandled", async () => {
      const cause = new HTTPError({
        status: 503,
        headers: { "retry-after": "5" },
        unhandled: true,
      });
      const { app, errors } = createCapturingApp(
        defineEndpoint({ handler: () => Promise.reject(cause) }),
      );

      const response = await fetchApp(app, "/");

      expect(response.status).toBe(503);
      expect(response.headers.get("retry-after")).toBe("5");
      expect(errors[0]).toBe(cause);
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

        handler: async (event) => (await event.validated.body()).title,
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
            ? event.validated.body()
            : { text: await event.validated.body(), type };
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

    it("matches a key with `*` inside its type or subtype as that exact media type, as h3 does", async () => {
      const endpoint = defineEndpoint({
        method: "POST",
        validate: { body: { "application/*+json": z.object({ title: z.string() }) } },

        handler: (event) => event.validated.body(),
      });
      const toTypedRequest = (type: string) =>
        toRequest("/", toJSONInit({ title: "a" }, { headers: { "content-type": type } }));

      expect(await (await endpoint.fetch(toTypedRequest("application/*+json"))).json()).toEqual({
        title: "a",
      });
      expect((await endpoint.fetch(toTypedRequest("application/merge-patch+json"))).status).toBe(
        415,
      );
    });

    it("validates a request without body and content-type as undefined", async () => {
      const required = defineEndpoint({
        method: "POST",
        validate: { body: Body },

        handler: (event) => event.validated.body(),
      });

      expect((await required.fetch(toRequest("/", { method: "POST" }))).status).toBe(400);

      const optional = defineEndpoint({
        method: "POST",
        validate: { body: z.object({ title: z.string() }).default({ title: "none" }) },

        handler: async (event) => (await event.validated.body()).title,
      });

      expect(await (await optional.fetch(toRequest("/", { method: "POST" }))).text()).toBe("none");

      const announcedEmpty = await optional.fetch(
        toRequest("/", { method: "POST", headers: { "content-length": "0" } }),
      );

      expect(await announcedEmpty.text()).toBe("none");
    });

    it("refuses announced bytes without content-type before the handler and unannounced bytes on validated reads", async () => {
      const unannounced = { method: "POST", body: new TextEncoder().encode("{}") };
      const reading = defineEndpoint({
        method: "POST",
        validate: { body: Body },

        handler: (event) => event.validated.body(),
      });
      const readingBytes = defineEndpoint({
        method: "POST",
        validate: { body: Body },

        handler: async (event) => (await event.req.arrayBuffer()).byteLength,
      });
      const upload = defineEndpoint({
        method: "POST",
        raw: { body: { "application/octet-stream": true } },

        handler: async (event) => (await event.req.arrayBuffer()).byteLength,
      });

      const response = await reading.fetch(toRequest("/", unannounced));

      expect(response.status).toBe(415);
      expect(await (await readingBytes.fetch(toRequest("/", unannounced))).text()).toBe("2");
      expect(await (await upload.fetch(toRequest("/", unannounced))).text()).toBe("2");
      expect(await (await upload.fetch(toRequest("/", { method: "POST" }))).text()).toBe("0");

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

    it("streams raw bodies without buffering and stops a validated read at the first unannounced bytes", async () => {
      const upload = defineEndpoint({
        method: "POST",
        raw: { body: { "application/octet-stream": true } },

        handler: async (event) => {
          const reader = event.req.body!.getReader();
          const { value } = await reader.read();
          return value?.byteLength ?? 0;
        },
      });
      // the upload stays open after its first chunk, so a reader buffering it would never answer
      const openUpload = (headers?: HeadersInit) =>
        toRequest("/", {
          method: "POST",
          headers,
          body: new ReadableStream({
            start: (controller) => controller.enqueue(new Uint8Array(3)),
          }),
          duplex: "half",
        } as RequestInit);

      const streamed = await upload.fetch(
        openUpload({ "content-type": "application/octet-stream" }),
      );
      const checked = defineEndpoint({
        method: "POST",
        validate: { body: Body },
        handler: (event) => event.validated.body(),
      });
      const unannounced = await checked.fetch(openUpload());

      expect(await streamed.text()).toBe("3");
      expect(unannounced.status).toBe(415);
      expect(await unannounced.json()).toMatchObject({
        message: "Missing Content-Type. Expected one of: application/json",
      });
    });

    it("passes raw media types and ranges through unvalidated", async () => {
      const endpoint = defineEndpoint({
        method: "POST",
        validate: { body: Body },
        raw: { body: { "application/octet-stream": true, "image/*": true } },

        handler: async (event) => new Uint8Array(await event.req.arrayBuffer()).length,
      });
      const octetStream = {
        method: "POST",
        headers: { "content-type": "application/octet-stream" },
      };

      const response = await endpoint.fetch(
        toRequest("/", { ...octetStream, body: new Uint8Array([1, 2, 3]) }),
      );

      const image = await endpoint.fetch(
        toRequest("/", { method: "POST", headers: { "content-type": "image/png" }, body: "png" }),
      );

      expect(await response.text()).toBe("3");
      expect(await image.text()).toBe("3");

      const plainText = { method: "POST", headers: { "content-type": "text/plain" }, body: "x" };

      expect((await endpoint.fetch(toRequest("/", plainText))).status).toBe(415);
    });

    it("keeps native readers available on a raw media type", async () => {
      const endpoint = defineEndpoint({
        method: "POST",
        validate: { body: Body },
        raw: { body: { "application/octet-stream": true } },

        handler: (event) => event.req.json(),
      });
      const response = await endpoint.fetch(
        toRequest(
          "/",
          toJSONInit({ raw: true }, { headers: { "content-type": "application/octet-stream" } }),
        ),
      );
      expect(await response.json()).toEqual({ raw: true });
    });

    it("leaves requests alone without a body schema", async () => {
      const endpoint = defineEndpoint({ method: "POST", handler: (event) => readBody(event) });

      const response = await endpoint.fetch(toRequest("/", toJSONInit({ anything: true })));

      expect(await response.json()).toEqual({ anything: true });
    });
  });

  describe("params, query and headers", () => {
    it("stores each declared part's OUTPUT on the event, not its context", async () => {
      let validated: unknown;
      let context: H3Event["context"] | undefined;
      const endpoint = defineEndpoint({
        validate: { params: Params, query: Query, headers: Headers },

        handler: (event) => {
          expectTypeOf(event.validated).toEqualTypeOf<{
            params: { id: number };
            query: { limit: number; since?: string | undefined };
            headers: { "x-tenant": string };
          }>();
          context = event.context;
          validated = event.validated;
          return null;
        },
      });
      const app = new H3().get("/issues/:id", endpoint);

      await fetchApp(app, "/issues/7?limit=5", { headers: { "X-Tenant": "acme" } });

      expect(context?.validated).toBeUndefined();
      expect(validated).toEqual({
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
          expectTypeOf(event.validated).toEqualTypeOf<{
            query: { limit: number; since?: string | undefined };
          }>();
          validated = event.validated;
          return null;
        },
      });
      const unvalidated = defineEndpoint({
        handler: (event) => {
          expectTypeOf(event).not.toBeAny();
          expectTypeOf(event.validated).toEqualTypeOf<{}>();
          expectTypeOf(event.context.params).toEqualTypeOf<Record<string, string> | undefined>();
          bare = event.validated;
          return null;
        },
      });

      await endpoint.fetch(toRequest("/"));
      await unvalidated.fetch(toRequest("/"));

      expect(validated).toEqual({ query: { limit: 20 } });
      expect(bare).toEqual({});
    });

    it("reads a repeated query key as a list, the way h3 does", async () => {
      let validated: unknown;
      const endpoint = defineEndpoint({
        validate: { query: z.object({ tag: z.array(z.string()) }) },

        handler: (event) => {
          validated = event.validated;
          return null;
        },
      });

      await endpoint.fetch(toRequest("/?tag=x&tag=y"));

      expect(validated).toEqual({ query: { tag: ["x", "y"] } });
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

    it("reports synchronous issues inline and keeps the source and public details chosen by the hook", async () => {
      const report = vi.fn<(source: string) => void>();
      const endpoint = defineEndpoint({
        validate: {
          query: {
            "~standard": {
              version: 1,
              vendor: "test",
              validate: () => ({
                issues: [{ message: "private" }],
                _source: "other",
              }),
            },
          },
          onError: (result) => {
            expect(result).not.toHaveProperty("source");
            expectTypeOf(result).not.toHaveProperty("source");
            expectTypeOf(result._source).toEqualTypeOf<"params" | "query" | "headers" | "body">();
            const { _source } = result;
            report(_source);
            return {
              statusCode: 422,
              statusMessage: "Invalid input",
              headers: { "x-source": _source },
              data: null,
              body: { field: _source },
            };
          },
        },

        handler: () => null,
      });

      const pending = endpoint.fetch(toRequest("/"));
      expect(report).toHaveBeenCalledWith("query");

      const response = await pending;
      expect(response.status).toBe(422);
      expect(response.statusText).toBe("Invalid input");
      expect(response.headers.get("x-source")).toBe("query");
      expect(await response.json()).toMatchObject({ field: "query", data: null });
    });

    it("handles returned errors and plain validation details like h3", async () => {
      const details = {
        status: 409,
        headers: { "x-reason": "conflict" },
        body: { trace: "private" },
        data: { id: 7 },
      };
      for (const cause of [
        Object.assign(new Error("Conflict"), details),
        Object.assign(new Error("Bad limit"), { statusCode: 422, statusMessage: "Invalid" }),
        { ...details, data: false },
      ]) {
        const validate = { query: Query, onError: () => cause };
        const native = defineValidatedHandler({ validate, handler: () => null });
        const endpoint = defineEndpoint({ validate, handler: () => null });
        const { app, failures } = createCapturingApp(endpoint);
        const ours = await fetchApp(app, "/?limit=99");
        const theirs = await native.fetch(toRequest("/?limit=99"));
        expect(ours.status).toBe(theirs.status);
        expect(ours.headers.get("x-reason")).toBe(theirs.headers.get("x-reason"));
        expect(await ours.json()).toEqual(await theirs.json());
        expect(failures[0]).toMatchObject({ source: "query", issues: [{ path: ["limit"] }] });
      }
    });

    it.each(["schema", "hook", "response"])(
      "passes thrown %s errors to h3 without recording schema issues",
      async (part) => {
        const cause = Object.assign(new Error("private"), {
          status: 401,
          headers: { "x-private": "secret" },
          issues: [{ message: "not a public issue" }],
          data: { id: 7 },
          body: { trace: "private" },
        });
        const fail = (): never => {
          throw cause;
        };
        const onError = vi.fn<ValidationErrorHook>(fail);
        const endpoint = defineEndpoint({
          validate: {
            query: part === "schema" ? z.unknown().transform(fail) : Query,
            response: {
              "~standard": { version: 1, vendor: "test", validate: () => Promise.reject(cause) },
            },
            onError,
          },

          handler: () => null,
        });
        const { app, errors, failures } = createCapturingApp(endpoint);
        const response = await fetchApp(app, part === "hook" ? "/?limit=99" : "/?limit=1");
        expect(failures).toEqual([undefined]);
        expect(response.status).toBe(401);
        expect(response.headers.get("x-private")).toBe("secret");
        expect(await response.json()).toEqual({
          status: 401,
          unhandled: true,
          message: "HTTPError",
        });
        expect(errors[0]).toMatchObject({ data: cause.data, body: cause.body });
        expect(errors[0]?.cause).toBe(cause);
        expect(onError).toHaveBeenCalledTimes(part === "hook" ? 1 : 0);
      },
    );

    it("assimilates a schema thenable once even when its then method returns nothing", async () => {
      let reads = 0;
      const endpoint = defineEndpoint({
        validate: {
          query: {
            "~standard": {
              version: 1,
              vendor: "test",
              validate: () =>
                ({
                  get then() {
                    reads++;
                    return (resolve: (result: { value: number }) => void) => resolve({ value: 42 });
                  },
                }) as never,
            },
          },
        },

        handler: (event) => getEndpointInput(event).query,
      });
      expect(await (await endpoint.fetch(toRequest("/"))).json()).toBe(42);
      expect(reads).toBe(1);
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
    it("shares the validated output across reads", async () => {
      const endpoint = defineEndpoint({
        method: "POST",
        validate: { body: Body },

        handler: async (event) => {
          const first = await event.validated.body();
          const second = await event.validated.body();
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
    it("types optional and nullable outputs while keeping the event assignable to H3Event", async () => {
      const optional = defineEndpoint({
        method: "POST",
        validate: { body: Body.optional() },

        handler: async (event) => {
          const base: H3Event = event;
          const body = await event.validated.body();
          expectTypeOf(body).toEqualTypeOf<{ title: string; due: Date } | undefined>();
          return body === undefined ? base.url.pathname : "read";
        },
      });
      const nullable = defineEndpoint({
        method: "POST",
        validate: { body: Body.nullable() },

        handler: async (event) => {
          const base: H3Event = event;
          expectTypeOf(await event.validated.body()).toEqualTypeOf<{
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

        handler: (event) => event.validated.body(),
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

        handler: (event) => event.validated.body(),
      });

      const response = await endpoint.fetch(toRequest("/", toJSONInit({ title: 1 })));

      expect(response.status).toBe(422);
      expect(await response.json()).toMatchObject({ message: "body" });
    });
    it("refuses malformed JSON like h3", async () => {
      const endpoint = defineEndpoint({
        method: "POST",
        validate: { body: Body },

        handler: (event) => event.validated.body(),
      });

      const response = await endpoint.fetch(toRequest("/", { ...toJSONInit(null), body: "{" }));

      expect(response.status).toBe(400);
      expect(await response.json()).toMatchObject({
        statusText: "Bad Request",
        message: "Invalid JSON body",
      });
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
          return event.validated.body();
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
        return event.validated.body();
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

    it("selects the parser for the current request at first read, not a previous request", async () => {
      const endpoint = defineEndpoint({
        method: "POST",
        validate: {
          body: {
            "application/json": Strict,
            "text/plain": { schema: z.string(), parse: (req) => req.text() },
          },
        },

        middleware: [
          (event) => {
            (event as { req: Request }).req = new Request(event.req.url, {
              method: "POST",
              body: "replacement",
            });
          },
        ],

        handler: (event) => event.validated.body(),
      });
      const response = await endpoint.fetch(toRequest("/", toJSONInit({ n: 1 })));
      expect(await response.text()).toBe("replacement");
    });

    it("validates the body of a request assigned to event.req", async () => {
      const endpoint = defineEndpoint({
        method: "POST",
        validate: { body: Strict },

        handler: (event) => {
          const { url, headers } = event.req;
          const body = JSON.stringify({ n: "evil" });
          (event as { req: Request }).req = new Request(url, { method: "POST", headers, body });
          return event.validated.body();
        },
      });

      const response = await endpoint.fetch(toRequest("/", toJSONInit({ n: 1 })));

      expect(response.status).toBe(400);
    });
  });

  describe("native body readers", () => {
    it("keeps the original request and clone unvalidated, even for an invalid payload", async () => {
      const endpoint = defineEndpoint({
        method: "POST",
        validate: { body: Body },

        handler: async (event) => {
          const clone = event.req.clone();
          expectTypeOf(event.req).toEqualTypeOf<H3Event["req"]>();
          const data = await event.req.json();
          expect(event.req.bodyUsed).toBe(true);
          await expect(event.req.text()).rejects.toBeInstanceOf(TypeError);
          await expect(event.validated.body()).rejects.toBeInstanceOf(TypeError);
          return { data, clone: await clone.json() };
        },
      });
      const response = await endpoint.fetch(toRequest("/", toJSONInit({ invalid: true })));
      expect(await response.json()).toEqual({ data: { invalid: true }, clone: { invalid: true } });
    });

    it("leaves h3's readBody and native text and form parsing independent of the schema", async () => {
      const endpoint = defineEndpoint({
        method: "POST",
        validate: { body: { "*/*": z.never() } },

        handler: async (event) => {
          switch (event.url.pathname) {
            case "/text":
              return event.req.text();
            case "/form":
              return Object.fromEntries(await event.req.formData());
            default:
              return readBody(event);
          }
        },
      });
      const form = new FormData();
      form.set("id", "5");
      expect(
        await (await endpoint.fetch(toRequest("/form", { method: "POST", body: form }))).json(),
      ).toEqual({ id: "5" });
      expect(
        await (await endpoint.fetch(toRequest("/text", { method: "POST", body: "raw" }))).text(),
      ).toBe("raw");
      expect(await (await endpoint.fetch(toRequest("/", toJSONInit({ id: 5 })))).json()).toEqual({
        id: 5,
      });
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
      expectTypeOf<keyof WireOf<typeof endpoint>>().toEqualTypeOf<"GET" | "PATCH">();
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

    it("dispatches and validates before running shared and method middleware", async () => {
      const calls: string[] = [];
      const createLayer =
        (name: string): EndpointMiddleware<EndpointEvent<{ query: typeof Query }>> =>
        async (event, next) => {
          calls.push(`${name}:${event.validated.query.limit}`);
          return next();
        };
      const endpoint = defineEndpoint({
        middleware: [createLayer("top")],

        get: {
          validate: { query: Query },
          middleware: [createLayer("get")],
          handler: (event) => {
            calls.push(`handler:${event.validated.query.limit}`);
            return "ok";
          },
        },
      });

      await endpoint.fetch(toRequest("/?limit=5"));

      expect(calls).toEqual(["top:5", "get:5", "handler:5"]);

      calls.length = 0;

      expect((await endpoint.fetch(toRequest("/", { method: "POST" }))).status).toBe(405);
      expect(calls).toEqual([]);

      calls.length = 0;

      expect((await endpoint.fetch(toRequest("/?limit=500"))).status).toBe(400);
      expect(calls).toEqual([]);
    });

    it("validates the shared params and each method's own parts", async () => {
      const endpoint = defineEndpoint({
        validate: { params: Params },

        get: { handler: (event) => event.validated.params },
        put: {
          validate: { body: Body, onError: () => ({ status: 422 }) },
          handler: async (event) => {
            expectTypeOf(event.validated).toEqualTypeOf<{
              params: { id: number };
              body: () => Promise<{ title: string; due: Date }>;
            }>();
            return {
              params: event.validated.params,
              due: (await event.validated.body()).due instanceof Date,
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

      expect(Object.keys(getEndpointDefinition(endpoint).operations)).toEqual([
        "GET",
        "HEAD",
        "POST",
        "PUT",
        "PATCH",
        "DELETE",
        "CONNECT",
        "OPTIONS",
        "TRACE",
        "QUERY",
      ]);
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

    it("keeps a method whose handler returns any or only throws", async () => {
      const endpoint = defineEndpoint({
        get: { handler: (): any => JSON.parse("1") },
        post: {
          handler: () => {
            throw new Error("not yet");
          },
        },
        delete: { handler: () => null },
      });

      expect(endpoint["~endpoint"].form).toBe("multi");
      expect(Object.keys(endpoint["~endpoint"].operations)).toEqual(["GET", "POST", "DELETE"]);
      expect(await (await endpoint.fetch(toRequest("/"))).json()).toBe(1);
      expect((await endpoint.fetch(toRequest("/", { method: "POST" }))).status).toBe(500);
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
            expectTypeOf(query).toEqualTypeOf<{ limit: number; since?: string | undefined }>();
            expectTypeOf(headers).toEqualTypeOf<{ "x-tenant": string }>();
            expectTypeOf(event.validated).toEqualTypeOf<{
              query: { limit: number; since?: string | undefined };
              headers: { "x-tenant": string };
            }>();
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

    it("replaces the shared query with a method's own", async () => {
      const endpoint = defineEndpoint({
        validate: { params: Params, query: Query },

        get: { handler: (event) => getEndpointInput(event).query },
        delete: {
          validate: { query: Page },
          handler: (event) => {
            expectTypeOf(getEndpointInput(event).query).toEqualTypeOf<{ page: number }>();
            expectTypeOf(event.validated).toEqualTypeOf<{
              params: { id: number };
              query: { page: number };
            }>();
            return event.validated;
          },
        },
      });
      const app = new H3().all("/issues/:id", endpoint);
      type Delete = OperationsOf<typeof endpoint>["DELETE"]["validate"];

      expect(await (await fetchApp(app, "/issues/1?limit=5")).json()).toEqual({ limit: 5 });

      const own = await fetchApp(app, "/issues/1?page=2&limit=500", { method: "DELETE" });

      expect(own.status).toBe(200);
      expect(await own.json()).toEqual({ params: { id: 1 }, query: { page: 2 } });
      expect((await fetchApp(app, "/issues/1?limit=5", { method: "DELETE" })).status).toBe(400);
      expectTypeOf<Delete["query"]>().toEqualTypeOf<typeof Page>();
      expectTypeOf<Delete["params"]>().toEqualTypeOf<typeof Params>();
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
      const unvalidated = defineEndpoint({
        get: { validate: { response: User }, handler: () => ({ id: 1, name: "ada" }) },
        post: { handler: () => ({ id: 1, name: "ada", extra: "kept" }) },
      });

      expect(await (await endpoint.fetch(toRequest("/"))).json()).toEqual({ id: 1, name: "ada" });
      expect(await (await unvalidated.fetch(toRequest("/", { method: "POST" }))).json()).toEqual({
        id: 1,
        name: "ada",
        extra: "kept",
      });

      const missing = await endpoint.fetch(toRequest("/?missing"));

      expect(missing.status).toBe(404);
      expect(await missing.json()).toEqual({ message: "Not found" });

      const own = await endpoint.fetch(toRequest("/?missing", { method: "PUT" }));

      expect(own.status).toBe(404);
      expect(await own.json()).toEqual({ code: 1 });
      expectTypeOf<ResponseOf<typeof endpoint>>().toEqualTypeOf<
        { id: number; name: string } | { message: string } | { code: number }
      >();
      defineEndpoint({
        validate: { response: { 404: NotFound } },

        get: {
          validate: { response: User },
          // @ts-expect-error neither the own 200 nor the shared 404 shape
          handler: () => ({ nope: true }),
        },
        put: {
          validate: { response: { 404: Gone } },
          // @ts-expect-error the shared 404 shape is replaced by the method's own
          handler: () => ({ message: "Not found" }),
        },
      });
      defineEndpoint({
        validate: { response: { 404: NotFound } },

        // @ts-expect-error not the shared 404 shape
        delete: { handler: () => ({ nope: true }) },
      });
    });

    it("merges a string status key with the same numeric one", () => {
      const endpoint = defineEndpoint({
        validate: { response: { "404": NotFound } },

        get: {
          validate: { response: { 404: Gone } },
          handler: (event) => {
            event.res.status = 404;
            return { code: 1 };
          },
        },
      });
      type Responses = OperationsOf<typeof endpoint>["GET"]["validate"]["response"];

      expectTypeOf<keyof Responses>().toEqualTypeOf<404>();
      expectTypeOf<Responses[404]>().toEqualTypeOf<typeof Gone>();
    });

    it("takes a Response for an undeclared status under a bare response, shared or own", async () => {
      const single = defineEndpoint({
        validate: { response: TaggedIssue },
        handler: () => noContent(),
      });
      const multi = defineEndpoint({
        validate: { response: TaggedIssue },

        get: { handler: () => ({ id: 1, status: "open" as const, tags: [] }) },
        put: {
          validate: { response: NotFound },
          handler: (event) =>
            event.url.searchParams.has("gone") ? noContent() : { message: "Moved", extra: 1 },
        },
        delete: { handler: () => noContent() },
      });
      type Put = OperationsOf<typeof multi>["PUT"]["validate"]["response"];

      expect((await single.fetch(toRequest("/"))).status).toBe(204);
      expect((await multi.fetch(toRequest("/", { method: "DELETE" }))).status).toBe(204);
      expect((await multi.fetch(toRequest("/?gone", { method: "PUT" }))).status).toBe(204);
      expect(await (await multi.fetch(toRequest("/", { method: "PUT" }))).json()).toEqual({
        message: "Moved",
      });
      expectTypeOf<keyof Put>().toEqualTypeOf<200>();
      expectTypeOf<Put[200]>().toEqualTypeOf<typeof NotFound>();
      defineEndpoint({
        validate: { response: TaggedIssue },

        get: {
          validate: { response: NotFound },
          // @ts-expect-error the shared shape is replaced by the method's own
          handler: () => ({ id: 1, status: "open", tags: [] }),
        },
      });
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
          return { id: event.validated.params.id, status: "open", tags: [] };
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

    it("accepts any declared status INPUT, or a Response, with a status map", async () => {
      const endpoint = defineEndpoint({
        validate: { params: Params, response: { 200: TaggedIssue, 404: NotFound } },

        handler: (event) => {
          if (event.validated.params.id === 0) {
            event.res.status = 404;
            return { message: "Issue not found" };
          }

          if (event.validated.params.id < 0) return new Response(null, { status: 410 });
          return { id: 1, status: "open", tags: [] };
        },
      });
      const app = new H3().get("/issues/:id", endpoint);

      const found = await fetchApp(app, "/issues/1");
      const missing = await fetchApp(app, "/issues/0");

      expect(await found.json()).toEqual({ id: 1, status: "open", tags: [] });
      expect([missing.status, await missing.json()]).toEqual([404, { message: "Issue not found" }]);
      expect((await fetchApp(app, "/issues/-1")).status).toBe(410);
      expectTypeOf<ResponseOf<typeof endpoint>>().toEqualTypeOf<
        { id: number; status: "open" | "closed"; tags: string[] } | { message: string }
      >();
      defineEndpoint({
        validate: { response: { 200: TaggedIssue, 404: NotFound } },

        // @ts-expect-error neither the 200 nor the 404 shape
        handler: () => ({ nope: true }),
      });
    });

    it("is inferred without a response schema, literals kept and readonly stripped", async () => {
      const endpoint = defineEndpoint({ handler: () => ({ ok: true, items: [{ id: 1 }] }) });
      const fromStore = defineEndpoint({
        handler: () => ({ status: "open" as "open" | "closed", count: 2 as number }),
      });

      expect(await (await endpoint.fetch(toRequest("/"))).json()).toEqual({
        ok: true,
        items: [{ id: 1 }],
      });
      expect(await (await fromStore.fetch(toRequest("/"))).json()).toEqual({
        status: "open",
        count: 2,
      });
      expectTypeOf<ResponseOf<typeof endpoint>>().toEqualTypeOf<{ ok: true; items: [{ id: 1 }] }>();
      expectTypeOf<ResponseOf<typeof fromStore>>().toEqualTypeOf<{
        status: "open" | "closed";
        count: number;
      }>();
    });

    it("keeps the single form for a handler returning any or only throwing", async () => {
      const loose = defineEndpoint({ handler: (): any => JSON.parse("1") });
      const throwing = defineEndpoint({
        method: "GET",

        handler: () => {
          throw new Error("not yet");
        },
      });

      expect([loose["~endpoint"].form, throwing["~endpoint"].form]).toEqual(["single", "single"]);
      expect(Object.keys(loose["~endpoint"].operations)).toEqual(["*"]);
      expect(Object.keys(throwing["~endpoint"].operations)).toEqual(["GET"]);
      expect(await (await loose.fetch(toRequest("/"))).json()).toBe(1);
      expect((await throwing.fetch(toRequest("/"))).status).toBe(500);
      expectTypeOf(loose["~endpoint"].form).toEqualTypeOf<"single">();
      expectTypeOf<keyof OperationsOf<typeof loose>>().toEqualTypeOf<"*">();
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
          "defineEndpoint: the handler returned a stream for status 200, which validate.response declares: return a plain value, or declare the status without a body schema or under raw.response",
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
      const { app, errors } = createCapturingApp(createAcceptedEndpoint(User));

      expect(
        (await createAcceptedEndpoint(z.undefined()).fetch(toRequest("/", { method: "POST" })))
          .status,
      ).toBe(500);
      expect((await fetchApp(app, "/", { method: "POST" })).status).toBe(500);
      expect(errors[0]?.message).toBe("Response validation failed");
    });

    it("accepts a redirect under a status declared by its headers alone, refusing h3's redirect() note under z.null()", async () => {
      const endpoint = defineEndpoint({
        method: "GET",
        validate: {
          response: { 302: { headers: z.object({ location: z.string() }) }, 303: z.null() },
        },

        handler: (event) => {
          const kind = event.url.searchParams.get("kind");
          if (kind === "h3") return redirect("/next");
          if (kind === "fetch") return Response.redirect("http://localhost/next", 302);
          if (kind === "bodyless") {
            return new Response(null, { status: 303, headers: { location: "/next" } });
          }
          if (kind === "note") return redirect("/next", 303);

          event.res.status = 302;
          event.res.headers.set("location", "/next");

          return null;
        },
      });
      const { app, errors } = createCapturingApp(endpoint);

      for (const [kind, status] of [
        ["h3", 302],
        ["fetch", 302],
        ["bodyless", 303],
      ] as const) {
        const response = await fetchApp(app, `/?kind=${kind}`);

        expect(response.status).toBe(status);
        expect(response.headers.get("location")).toMatch(/\/next$/);
      }

      expect((await fetchApp(app, "/?kind=note")).status).toBe(500);
      expect((await fetchApp(app, "/?kind=plain")).status).toBe(500);
      expect(errors.map((error) => error.message)).toEqual([
        "defineEndpoint: the handler returned a Response for status 303, which validate.response declares: return a plain value, or declare the status without a body schema or under raw.response",
        "defineEndpoint: the handler returned a plain value for status 302, which validate.response declares without a body schema: declare its body, or return a Response",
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
          const { title } = (await event.validated.body()) as { title: string };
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
            handler: (event) => event.validated,
          },
          post: {
            validate: { body: schema("title") },
            handler: async (event) => event.validated.body(),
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
        validate: { response: { 302: { headers: Location } } },

        handler: (event) => {
          switch (event.url.searchParams.get("kind")) {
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

          return redirect("/next");
        },
      });
      const { app, errors, failures } = createCapturingApp(endpoint);

      for (const kind of ["h3", "back", "fetch"]) {
        expect((await fetchApp(app, `/?kind=${kind}`)).status).toBe(302);
      }

      for (const kind of ["empty", "unlocated"]) {
        expect((await fetchApp(app, `/?kind=${kind}`)).status).toBe(500);
      }

      expect(errors.map(({ data }) => (data as { part: string }).part)).toEqual([
        "headers",
        "headers",
      ]);
      expect(failures[0]).toMatchObject({
        source: "response",
        status: 302,
        part: "headers",
        issues: [{ path: ["location"] }],
      });
    });

    it("sends the body of a { headers, body } status as its bare schema would", async () => {
      const endpoint = defineEndpoint({
        method: "GET",
        validate: { response: { 200: { headers: z.object({ etag: z.string() }), body: Item } } },

        handler: (event) => {
          event.res.headers.set("etag", '"v1"');
          return { id: 1, extra: true };
        },
      });

      const item = await createEndpointClient(endpoint)("/");

      expect(item).toEqual({ id: 1 });
      expectTypeOf(item).toEqualTypeOf<{ id: number }>();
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

    it.each([200, 401])("validates the list headers h3 merges at status %i", async (status) => {
      const received: unknown[] = [];
      const headers = z.record(z.string(), z.string()).transform((value) => received.push(value));
      const endpoint = defineEndpoint({
        validate: { response: { 200: { headers }, 401: { headers } } },

        handler: (event) => {
          const native = event.url.searchParams.has("native");
          const staged = native && status >= 400 ? event.res.errHeaders : event.res.headers;
          staged.set("vary", "accept");
          staged.set("server-timing", "handler");
          const init = { status, headers: { "vary": "origin", "server-timing": "lookup" } };
          return native ? new Response(null, init) : new HTTPResponse(null, init);
        },
      });

      for (const path of ["/", "/?native"]) {
        const response = await endpoint.fetch(toRequest(path));
        expect(response.status).toBe(status);
        expect(received.shift()).toEqual({
          "vary": response.headers.get("vary"),
          "server-timing": response.headers.get("server-timing"),
        });
      }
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
          const kind = event.url.searchParams.get("kind");
          if (kind === "blob") return new Blob(["x"]);
          if (kind === "plain") return { id: 1 } as unknown as Response;
          return Response.json({ id: 1 });
        },
      });
      const { app, errors } = createCapturingApp(endpoint);

      const json = await createEndpointClient(endpoint)("/");

      expect(json).toEqual({ id: 1 });
      expect(await (await fetchApp(app, "/?kind=blob")).text()).toBe("x");
      expect((await fetchApp(app, "/?kind=plain")).status).toBe(500);
      expect(errors[0]?.message).toMatch(/declares without a body schema: declare its body/);
      expectTypeOf(json).toBeUnknown();
      defineEndpoint({
        validate: { response: { 302: { headers: Location } } },

        // @ts-expect-error a plain value needs a body schema for its status
        handler: () => null,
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

      const migrating = defineEndpoint({
        method: "GET",
        validate: {
          response: { 200: { headers: z.object({ etag: z.string() }), body: z.unknown() } },
        },

        handler: (event) => {
          event.res.headers.set("etag", '"v1"');
          return { anything: true };
        },
      });

      const anything = await createEndpointClient(migrating)("/");

      expect(anything).toEqual({ anything: true });
      expect((await fetchApp(createEtagApp(z.never()), "/")).status).toBe(500);
      expectTypeOf(anything).toBeUnknown();
      defineEndpoint({
        validate: {
          response: { 200: { headers: z.object({ etag: z.string() }), body: z.never() } },
        },

        // @ts-expect-error a never schema takes no body
        handler: () => ({ anything: true }),
      });
    });

    it("accepts headers schemas of lowercase string headers, refuses ones that cannot match the sent headers", async () => {
      const endpoint = defineEndpoint({
        method: "GET",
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
          },
        },

        handler: (event) => {
          event.res.headers.set("cache-control", "no-store");
          setCookie(event, "a", "1");
          setCookie(event, "b", "2");
          return { id: 1 };
        },
      });

      const item = await createEndpointClient(endpoint)("/");

      expect(item).toEqual({ id: 1 });
      expectTypeOf(item).toEqualTypeOf<{ id: number }>();
      defineEndpoint({
        validate: { response: { 302: { headers: z.record(z.string(), z.string()) } } },

        handler: () => redirect("/next"),
      });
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
        post: {
          validate: { response: { 302: { headers: Location } } },
          handler: () => noContent(302),
        },
        put: { handler: () => noContent(302) },
      });
      const { app } = createCapturingApp(endpoint);

      expect((await fetchApp(app, "/")).status).toBe(302);
      expect((await fetchApp(app, "/", { method: "POST" })).status).toBe(500);
      expect((await fetchApp(app, "/", { method: "PUT" })).status).toBe(500);
      expectTypeOf<WireOf<typeof endpoint>["GET"]["response"]>().toEqualTypeOf<{ 302: "" }>();
      expectTypeOf<WireOf<typeof endpoint>["POST"]["response"]>().toEqualTypeOf<{
        302: unknown;
      }>();
    });
  });

  describe("raw", () => {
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

    it("receives each raw status as ofetch reads its media type, a raw body sent as is", async () => {
      const endpoint = defineEndpoint({
        method: "POST",
        validate: { response: { 400: NotFound } },
        raw: {
          body: { "application/jsonl": { type: "object" } },
          response: {
            200: { "text/event-stream": true },
            201: { "text/csv": true },
            202: { "application/xml": true },
            203: { "application/octet-stream": true },
            206: { "text/*": true },
            207: { "text/csv": true, "image/png": true },
            208: { "application/json": true },
            226: { "application/x-ndjson": true },
          },
        },

        handler: async (event) => {
          const line = new TextDecoder().decode(await event.req.arrayBuffer());
          const { status, type } = JSON.parse(line) as { status: number; type: string };
          if (status !== 400) {
            const body = type === "application/json" ? "[1]" : "x";
            return new Response(body, { status, headers: { "content-type": type } });
          }

          event.res.status = 400;
          return { message: "Not found", extra: true };
        },
      });
      const client = createEndpointClient(endpoint);
      const send = (status: number, type = "") =>
        client.raw("/", {
          method: "POST",
          headers: { "content-type": "application/jsonl" },
          body: JSON.stringify({ status, type }),
          ignoreResponseError: true,
        });

      const stream = await send(200, "text/event-stream");
      const csv = await send(201, "text/csv");
      const xml = await send(202, "application/xml");
      const bytes = await send(203, "application/octet-stream");
      const text = await send(206, "text/plain");
      const image = await send(207, "image/png");
      const json = await send(208, "application/json");
      const ndjson = await send(226, "application/x-ndjson");
      const missing = await send(400);

      expect(stream._data).toBeInstanceOf(ReadableStream);
      expect([csv._data, xml._data, text._data]).toEqual(["x", "x", "x"]);
      expect(bytes._data).toBeInstanceOf(Blob);
      expect(image._data).toBeInstanceOf(Blob);
      expect(json._data).toEqual([1]);
      expect(ndjson._data).toBeInstanceOf(Blob);
      expect([missing.status, missing._data]).toEqual([400, { message: "Not found" }]);

      if (stream.status === 200) {
        expectTypeOf(stream._data).toEqualTypeOf<ReadableStream<Uint8Array> | undefined>();
      }

      if (csv.status === 201 && xml.status === 202) {
        expectTypeOf(csv._data).toEqualTypeOf<string | undefined>();
        expectTypeOf(xml._data).toEqualTypeOf<string | undefined>();
      }

      if (bytes.status === 203 && ndjson.status === 226) {
        expectTypeOf(bytes._data).toEqualTypeOf<Blob | undefined>();
        expectTypeOf(ndjson._data).toEqualTypeOf<Blob | undefined>();
      }

      if (text.status === 206) {
        expectTypeOf(text._data).toEqualTypeOf<string | ReadableStream<Uint8Array> | undefined>();
      }

      if (image.status === 207) {
        expectTypeOf(image._data).toEqualTypeOf<string | Blob | undefined>();
      }

      if (json.status === 208) {
        expectTypeOf(json._data).toBeUnknown();
      }

      if (missing.status === 400) {
        expectTypeOf(missing._data).toEqualTypeOf<{ message: string } | undefined>();
      }
    });
  });

  describe("schema libraries", () => {
    it("types every part from valibot schemas", async () => {
      const Status = v.picklist(["open", "closed"]);
      const endpoint = defineEndpoint({
        validate: { params: v.object({ id: v.pipe(v.string(), v.transform(Number)) }) },

        get: {
          validate: {
            query: v.object({ status: v.optional(Status) }),
            response: v.object({ id: v.number(), status: Status }),
          },
          handler: (event) => {
            expectTypeOf(event.validated).toEqualTypeOf<{
              params: { id: number };
              query: { status?: "open" | "closed" | undefined };
            }>();
            const { params, query } = event.validated;
            return { id: params.id, status: query.status ?? "open" };
          },
        },
        post: {
          validate: {
            query: v.object({
              limit: v.optional(v.pipe(v.string(), v.toNumber()), "20"),
              tags: v.optional(v.array(v.string())),
            }),
            body: v.object({ title: v.string(), due: v.pipe(v.string(), v.toDate()) }),
            response: v.object({ id: v.number(), at: v.date() }),
          },
          handler: async (event) => {
            const body = await event.validated.body();
            expectTypeOf(body).toEqualTypeOf<{ title: string; due: Date }>();
            const { params, query } = event.validated;
            return { id: params.id + query.limit, at: body.due };
          },
        },
      });
      const client = createEndpointFetch<InferRoutes<{ "/issues/:id": typeof endpoint }>>({
        fetch: new H3().all("/issues/:id", endpoint).request,
        retry: 0,
      });

      const found = await client("/issues/:id", {
        routerParams: { id: 7 },
        query: { status: "closed" },
      });
      const created = await client("/issues/:id", {
        method: "POST",
        routerParams: { id: 7 },
        query: {},
        body: { title: "a", due: new Date(0) },
      });

      expect(found).toEqual({ id: 7, status: "closed" });
      expect(created).toEqual({ id: 27, at: "1970-01-01T00:00:00.000Z" });
      expectTypeOf(found).toEqualTypeOf<{ id: number; status: "open" | "closed" }>();
      expectTypeOf(created).toEqualTypeOf<{ id: number; at: string }>();
      expectTypeOf<RequestQueryOf<typeof endpoint>>().toEqualTypeOf<
        { status?: "open" | "closed" } | { limit?: string; tags?: [string, string, ...string[]] }
      >();
    });

    it("types every part from arktype schemas", async () => {
      const endpoint = defineEndpoint({
        validate: { params: type({ id: "string.integer.parse" }) },

        get: {
          validate: {
            query: type({ "status?": "'open' | 'closed'" }),
            response: type({ id: "number", status: "'open' | 'closed'" }),
          },
          handler: (event) => {
            expectTypeOf(event.validated.params.id).toEqualTypeOf<number>();
            expectTypeOf(event.validated.query.status).toEqualTypeOf<
              "open" | "closed" | undefined
            >();
            const { params, query } = event.validated;
            return { id: params.id, status: query.status ?? "open" };
          },
        },
        post: {
          validate: {
            query: type({ limit: "string.numeric.parse = '20'" }),
            body: type({ title: "string", due: "string.date.parse" }),
            response: type({ id: "number", at: "Date" }),
          },
          handler: async (event) => {
            const body = await event.validated.body();
            expectTypeOf(body).toEqualTypeOf<{ title: string; due: Date }>();
            const { params, query } = event.validated;
            return { id: params.id + query.limit, at: body.due };
          },
        },
      });
      const client = createEndpointFetch<InferRoutes<{ "/issues/:id": typeof endpoint }>>({
        fetch: new H3().all("/issues/:id", endpoint).request,
        retry: 0,
      });

      const found = await client("/issues/:id", {
        routerParams: { id: 7 },
        query: { status: "closed" },
      });
      const created = await client("/issues/:id", {
        method: "POST",
        routerParams: { id: 7 },
        query: {},
        body: { title: "a", due: new Date(0) },
      });

      expect(found).toEqual({ id: 7, status: "closed" });
      expect(created).toEqual({ id: 27, at: "1970-01-01T00:00:00.000Z" });
      expectTypeOf(found).toEqualTypeOf<{ id: number; status: "open" | "closed" }>();
      expectTypeOf(created).toEqualTypeOf<{ id: number; at: string }>();
      // limitation: ArkType input types drop string refinements, so a non-numeric string passes
      expectTypeOf<{ limit: "abc" }>().toExtend<RequestQueryOf<typeof endpoint>>();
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
      expectTypeOf<RequestBodyOf<typeof form>>().toBeNever();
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

      expectTypeOf<RequestOf<typeof bare>>().toEqualTypeOf<{
        body: unknown;
        query: EventHandlerRequest["query"];
        headers: unknown;
      }>();
      expectTypeOf<RequestBodyOf<typeof bare>>().toBeNever();
      expectTypeOf<RequestQueryOf<typeof bare>>().toBeNever();
      expectTypeOf<RequestHeadersOf<typeof bare>>().toEqualTypeOf<RequestHeadersOf<typeof plain>>();
      expectTypeOf<RequestBodyOf<typeof plain>>().toBeNever();
      expectTypeOf<RequestQueryOf<typeof plain>>().toBeNever();
      expectTypeOf<ResponseBodyOf<typeof bare>>().toEqualTypeOf<ResponseBodyOf<typeof plain>>();
    });
  });

  describe("wire", () => {
    it("receives an empty return as the empty body h3 sends for it", async () => {
      const empty = defineEndpoint({
        get: { handler: () => {} },
        post: {
          validate: { response: { 200: z.null(), 201: DatedIssue } },
          handler: () => null,
        },
        put: { handler: async () => undefined },
        patch: { handler: (event) => (event.req.headers.has("x-full") ? { a: 1 } : null) },
        delete: { handler: () => null },
      });
      const client = createEndpointClient(empty);

      const got = await client("/");
      const posted = await client("/", { method: "POST" });
      const put = await client("/", { method: "PUT" });
      const patched = await client("/", { method: "PATCH" });
      const full = await client("/", { method: "PATCH", headers: { "x-full": "1" } });
      const deleted = await client("/", { method: "DELETE" });

      expect([got, posted, put, patched, deleted]).toEqual(["", "", "", "", ""]);
      expect(full).toEqual({ a: 1 });
      expectTypeOf(got).toEqualTypeOf<"">();
      expectTypeOf(put).toEqualTypeOf<"">();
      expectTypeOf(deleted).toEqualTypeOf<"">();
      expectTypeOf(posted).toEqualTypeOf<"" | { id: number; createdAt: string; tags: string[] }>();
      expectTypeOf(patched).toEqualTypeOf<{ a: 1 } | "">();
    });

    it("receives the handler return without a response schema, a Response or an HTTPResponse as unknown", async () => {
      const endpoint = defineEndpoint({
        get: { handler: () => ({ at: new Date(0), tags: ["a"] }) },
        post: { handler: () => new Response("ok") },
        put: { handler: () => new Blob(["x"]) },
        patch: { handler: () => html`<p>hi</p>` },
        delete: { handler: () => noContent() },
      });
      const client = createEndpointClient(endpoint);

      const dated = await client("/");
      const response = await client("/", { method: "POST" });
      const blob = await client("/", { method: "PUT" });
      const page = await client("/", { method: "PATCH" });
      const empty = await client("/", { method: "DELETE" });

      expect(dated).toEqual({ at: "1970-01-01T00:00:00.000Z", tags: ["a"] });
      expect([response, blob, page, empty]).toEqual(["ok", "x", "<p>hi</p>", undefined]);
      expectTypeOf(dated).toEqualTypeOf<{ at: string; tags: ["a"] }>();
      expectTypeOf(response).toBeUnknown();
      expectTypeOf(blob).toBeUnknown();
      expectTypeOf(page).toBeUnknown();
      expectTypeOf(empty).toBeUnknown();
      expectTypeOf<ResponseWire<HTTPResponse>>().toBeUnknown();
    });

    it("sends the shared query and receives the shared statuses in every method of a multi-form endpoint", async () => {
      const Gone = z.object({ code: z.number() });
      const endpoint = defineEndpoint({
        validate: { query: z.object({ limit: z.coerce.number() }), response: { 404: NotFound } },

        get: {
          validate: { response: DatedIssue },
          handler: (event) => {
            if (event.validated.query.limit > 0) {
              return { id: 1, createdAt: new Date(0), tags: [] };
            }

            event.res.status = 404;
            return { message: "Not found" };
          },
        },
        put: {
          validate: { response: { 404: Gone } },
          handler: (event) => {
            event.res.status = 404;
            return { code: 1 };
          },
        },
        delete: { handler: () => noContent() },
      });
      const client = createEndpointClient(endpoint);
      const init = { query: { limit: 0 }, ignoreResponseError: true } as const;

      const missing = await client.raw("/", init);
      const gone = await client.raw("/", { ...init, method: "PUT" });
      const deleted = await client.raw("/", { ...init, method: "DELETE" });
      const invalid = await client.raw("/", {
        method: "DELETE",
        query: { limit: "many" },
        ignoreResponseError: true,
      });

      expect([missing.status, missing._data]).toEqual([404, { message: "Not found" }]);
      expect([gone.status, gone._data]).toEqual([404, { code: 1 }]);
      expect(deleted.status).toBe(204);
      expect(invalid.status).toBe(400);
      expectTypeOf(missing).toEqualTypeOf<
        | EndpointFetchResponse<200, { id: number; createdAt: string; tags: string[] }>
        | EndpointFetchResponse<404, { message: string }>
        | EndpointFetchResponse<400, ValidationErrorWire>
        | EndpointFetchResponse<500, UnhandledErrorWire>
      >();
      expectTypeOf(gone).toEqualTypeOf<
        | EndpointFetchResponse<404, { code: number }>
        | EndpointFetchResponse<400, ValidationErrorWire>
        | EndpointFetchResponse<500, UnhandledErrorWire>
      >();
      expectTypeOf(invalid).toEqualTypeOf<
        | EndpointFetchResponse<404, { message: string }>
        | EndpointFetchResponse<400, ValidationErrorWire>
        | EndpointFetchResponse<500, UnhandledErrorWire>
      >();
      // @ts-expect-error `limit` is required
      expect((await client.raw("/", { method: "DELETE", ignoreResponseError: true })).status).toBe(
        400,
      );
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
          await event.validated.body();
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
      expect(unreadable.status).toBe(400);
      expect(await unreadable.json()).not.toHaveProperty("data");
      expect(unprocessable.status).toBe(422);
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
        // @ts-expect-error a repeated method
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
        // @ts-expect-error a multi form without methods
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
        // @ts-expect-error a validate that is no object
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
        // @ts-expect-error a shared validate that is no object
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
        "a body media range with a wildcard type",
        // @ts-expect-error a body media range with a wildcard type
        () => defineEndpoint({ validate: { body: { "*/json": Body } }, handler }),
        "validate.body: '*/json' is not a media type: `*` as the type matches no request, declare `*/*` or name the type",
      ],
      [
        "a body media type with a character outside the token grammar",
        // @ts-expect-error a body media type with a character outside the token grammar
        () => defineEndpoint({ validate: { body: { "application/json(x)": Body } }, handler }),
        "validate.body: 'application/json(x)' is not a media type: its type and subtype take one or more letters, digits or !#$%&'*+-.^_`|~",
      ],
      [
        "a body media type with a non-ASCII character",
        // @ts-expect-error a body media type with a non-ASCII character
        () => defineEndpoint({ validate: { body: { "text/café": Body } }, handler }),
        "validate.body: 'text/café' is not a media type: its type and subtype take one or more letters, digits or !#$%&'*+-.^_`|~",
      ],
      [
        "a body media type without a subtype",
        // @ts-expect-error a body media type without a subtype
        () => defineEndpoint({ validate: { body: { "text/": Body } }, handler }),
        "validate.body: 'text/' is not a media type: its type and subtype take one or more letters, digits or !#$%&'*+-.^_`|~",
      ],
      [
        "an uppercase body media type",
        // @ts-expect-error an uppercase body media type
        () => defineEndpoint({ validate: { body: { "Application/JSON": Body } }, handler }),
        "validate.body: 'Application/JSON' is not a media type: declare it lowercase",
      ],
      [
        "an uppercase raw response media type",
        // @ts-expect-error an uppercase raw response media type
        () => defineEndpoint({ raw: { response: { 200: { "Text/CSV": true } } }, handler }),
        "raw.response.200: 'Text/CSV' is not a media type: declare it lowercase",
      ],
      [
        "a raw response media type list",
        () =>
          // @ts-expect-error a raw response media type list
          defineEndpoint({ raw: { response: { 200: { "text/csv,text/plain": true } } }, handler }),
        "raw.response.200: 'text/csv,text/plain' is not a media type: its type and subtype take one or more letters, digits or !#$%&'*+-.^_`|~",
      ],
      [
        "a body parser that is not callable",
        () =>
          defineEndpoint({
            // @ts-expect-error parse must be a function
            validate: { body: { "text/csv": { schema: Body, parse: true } } },
            handler,
          }),
        "validate.body.text/csv.parse: is not a function",
      ],
      [
        "an unknown body descriptor key",
        () =>
          defineEndpoint({
            // @ts-expect-error unknown body descriptor key
            validate: { body: { "text/csv": { schema: Body, parse: () => null, typo: true } } },
            handler,
          }),
        "validate.body.text/csv: 'typo' is not a body descriptor key",
      ],
      [
        "a raw body media type with parameters",
        // @ts-expect-error a raw body media type with parameters
        () => defineEndpoint({ raw: { body: { "text/plain; charset=utf-8": true } }, handler }),
        "raw.body: 'text/plain; charset=utf-8' is not a media type: declare it without parameters or whitespace",
      ],
      [
        "a raw that is no object",
        // @ts-expect-error a raw that is no object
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
        "a raw response key with a status code inside",
        // @ts-expect-error a raw response key with a status code inside
        () => defineEndpoint({ raw: { response: { 1200: { "text/plain": true } } }, handler }),
        "raw.response: '1200' is not a status code",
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
        () => defineEndpoint({ validate: { response: { 1200: z.null() } }, handler }),
        "validate.response: '1200' is not a status code",
      ],
      [
        "a response key above 599",
        // @ts-expect-error a response key above 599
        () => defineEndpoint({ validate: { response: { 600: z.null() } }, handler }),
        "validate.response: '600' is not a status code",
      ],
      [
        "a response key below 100",
        // @ts-expect-error a response key below 100
        () => defineEndpoint({ validate: { response: { 99: z.null() } }, handler }),
        "validate.response: '99' is not a status code",
      ],
      [
        "a numeric string response key outside the status codes",
        // @ts-expect-error a numeric string response key outside the status codes
        () => defineEndpoint({ validate: { response: { "1200": z.null() } }, handler }),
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

describe("getValidationFailure", () => {
  it("keeps the original issues when the validation hook replaces the public details", async () => {
    const issues = [{ message: "private", path: ["email"] }];
    const endpoint = defineEndpoint({
      validate: {
        headers: { "~standard": { version: 1, vendor: "test", validate: () => ({ issues }) } },
        onError: () => ({ status: 422, message: "Invalid input", data: null }),
      },

      handler: () => null,
    });
    const { app, failures } = createCapturingApp(endpoint);

    const response = await fetchApp(app, "/");

    expect(response.status).toBe(422);
    expect(await response.json()).toEqual({
      status: 422,
      statusText: "Validation failed",
      message: "Invalid input",
      data: null,
    });
    expect(failures[0]).toEqual({ source: "headers", issues });
    expect(failures[0]?.issues).toBe(issues);
  });

  it("isolates concurrent requests returning the same frozen HTTPError", async () => {
    const shared = Object.freeze(new HTTPError({ status: 422, message: "Invalid input" }));
    const endpoint = defineEndpoint({
      validate: { params: Params, query: Query, onError: () => shared },

      handler: () => null,
    });
    const reports = new Map<string, ValidationFailure | undefined>();
    const app = new H3({
      onError(error, event) {
        expect(error).toBe(shared);
        reports.set(event.url.pathname, getValidationFailure(event, error));
      },
    }).get("/issues/:id", endpoint);

    const responses = await Promise.all([
      fetchApp(app, "/issues/x"),
      fetchApp(app, "/issues/1?limit=99"),
    ]);

    expect(responses.map((response) => response.status)).toEqual([422, 422]);
    expect(reports.get("/issues/x")).toMatchObject({
      source: "params",
      issues: [{ path: ["id"] }],
    });
    expect(reports.get("/issues/1")).toMatchObject({
      source: "query",
      issues: [{ path: ["limit"] }],
    });
  });

  it("matches the same body error in endpoint middleware and the app, not an unrelated replacement", async () => {
    const reports: (ValidationFailure | undefined)[] = [];
    const endpoint = defineEndpoint({
      method: "POST",
      validate: { body: z.string() },

      middleware: [
        onError((error, event) => {
          const failure = getValidationFailure(event, error);
          expectTypeOf(failure).toEqualTypeOf<ValidationFailure | undefined>();
          reports.push(failure);
          if (event.url.searchParams.has("replace")) throw new HTTPError({ status: 503 });
        }),
      ],

      handler: (event) => event.validated.body(),
    });
    const { app, failures } = createCapturingApp(endpoint);

    expect((await fetchApp(app, "/", toJSONInit(42))).status).toBe(400);
    expect((await fetchApp(app, "/?replace", toJSONInit(42))).status).toBe(503);
    expect((await fetchApp(app, "/", toJSONInit(42, { body: "{" }))).status).toBe(400);

    expect(reports).toMatchObject([{ source: "body" }, { source: "body" }, undefined]);
    expect(failures[0]).toBe(reports[0]);
    expect(failures.slice(1)).toEqual([undefined, undefined]);
  });

  it("distinguishes a caught body failure from a response failure on the same event", async () => {
    let caught: unknown;
    const endpoint = defineEndpoint({
      method: "POST",
      validate: { body: z.string(), response: { 201: z.string().min(1) } },

      handler: async (event) => {
        event.res.status = 201;
        try {
          return await event.validated.body();
        } catch (error) {
          caught = error;
          return "";
        }
      },
    });
    const reports: (ValidationFailure | undefined)[] = [];
    const app = new H3({
      silent: true,
      onError(error, event) {
        reports.push(getValidationFailure(event, caught), getValidationFailure(event, error));
      },
    }).post("/", endpoint);

    const response = await fetchApp(app, "/", toJSONInit(42));

    expect(response.status).toBe(500);
    expect(reports).toMatchObject([
      { source: "body" },
      { source: "response", status: 201, part: "body", issues: [{ path: [] }] },
    ]);
  });
});

describe("getEndpointInput", () => {
  it("reads the validated parts, h3's raw values otherwise, and the request", async () => {
    let input: unknown;
    let req: unknown;
    const endpoint = defineEndpoint({
      validate: { params: Params, headers: Headers },

      handler: (event) => {
        const endpointInput = getEndpointInput(event);
        expectTypeOf(endpointInput.params).toEqualTypeOf<{ id: number }>();
        expectTypeOf(endpointInput.query).toEqualTypeOf<
          Partial<Record<string, string | string[]>>
        >();
        expectTypeOf(endpointInput.headers).toEqualTypeOf<{ "x-tenant": string }>();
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
      headers: { "x-tenant": "ACME" },
      body: expect.any(Function),
      req,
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

    await endpoint.fetch(toRequest("/", { headers: { "X-Tenant": "acme" } }));

    expect(headers).toEqual({ "x-tenant": "acme" });
    expect("constructor" in headers!).toBe(false);
  });

  describe("body", () => {
    it("shares the matched schema's output with event.validated.body()", async () => {
      const validate = vi.spyOn(Body["~standard"], "validate");
      const endpoint = defineEndpoint({
        method: "POST",
        validate: { body: Body },

        handler: async (event) => {
          const output = await getEndpointInput(event).body();
          const json = await event.validated.body();
          expectTypeOf(output).toEqualTypeOf<{ title: string; due: Date }>();
          expectTypeOf(json).toEqualTypeOf<{ title: string; due: Date }>();

          expect(json).toBe(output);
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

      const optional = defineEndpoint({
        post: {
          validate: { body: Body.optional() },
          handler: async (event) => {
            const body = await getEndpointInput(event).body();
            expectTypeOf(body).toEqualTypeOf<{ title: string; due: Date } | undefined>();
            return { absent: body === undefined };
          },
        },
      });

      expect(await (await optional.fetch(toRequest("/", { method: "POST" }))).json()).toEqual({
        absent: true,
      });
    });

    it("resolves to the OUTPUT of any media type, whatever its shape, typed as their union", async () => {
      const endpoint = defineEndpoint({
        method: "POST",
        validate: {
          body: {
            "application/json": Body,
            "text/csv": z.string().transform((csv) => csv.trim().split(",")),
            "multipart/form-data": z.object({ quantity: z.coerce.number() }),
            "application/x-www-form-urlencoded": z.object({ tag: z.array(z.string()) }),
          },
        },

        handler: async (event) => {
          const body = await getEndpointInput(event).body();
          expectTypeOf(body).toEqualTypeOf<
            { title: string; due: Date } | string[] | { quantity: number } | { tag: string[] }
          >();
          return body;
        },
      });

      const json = await endpoint.fetch(toRequest("/", toJSONInit({ title: "a", due: DUE_DATE })));

      expect(await json.json()).toEqual({ title: "a", due: new Date(DUE_DATE).toISOString() });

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

    it("resolves to one shape when every media type's schema outputs it", async () => {
      const Title = z.object({ title: z.string().min(1) });
      const endpoint = defineEndpoint({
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
          const body = await getEndpointInput(event).body();
          expectTypeOf(body).toEqualTypeOf<{ title: string }>();
          return body;
        },
      });
      const form = new FormData();
      form.set("title", " b ");

      const json = await endpoint.fetch(toRequest("/", toJSONInit({ title: "a" })));
      const multipart = await endpoint.fetch(toRequest("/", { method: "POST", body: form }));
      const text = await endpoint.fetch(toRequest("/", { method: "POST", body: "c" }));

      expect(await json.json()).toEqual({ title: "a" });
      expect(await multipart.json()).toEqual({ title: "b" });
      expect(await text.json()).toEqual({ title: "c" });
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
      const app = new H3().post("/", (event) => {
        const body = getEndpointInput(event).body();
        expectTypeOf(body).toEqualTypeOf<Promise<unknown>>();
        return body;
      });

      const response = await fetchApp(app, "/", toJSONInit({ due: DUE_DATE }));

      expect(await response.json()).toEqual({ due: DUE_DATE });
    });

    it("shares the lazy reader across nested records, methods and their handlers", async () => {
      const reads: unknown[] = [];
      const inner = defineEndpoints({
        "/item": defineEndpoint({
          middleware: [
            (event) => {
              expectTypeOf(event.validated).toEqualTypeOf<
                | { body: () => Promise<{ title: string; due: Date }> }
                | { query: { limit: number; since?: string } }
              >();
              if ("body" in event.validated) reads.push(event.validated.body());
            },
          ],

          get: { validate: { query: Query }, handler: () => null },
          post: {
            validate: { body: Body },
            middleware: [
              (event) => {
                expectTypeOf(event.validated.body).returns.resolves.toEqualTypeOf<{
                  title: string;
                  due: Date;
                }>();
                reads.push(getEndpointInput(event).body());
              },
            ],
            handler: async (event) => {
              reads.push(event.validated.body());
              return (await event.validated.body()).title;
            },
          },
        }),
      });
      const routes = defineEndpoints(
        { "/r": inner },
        {
          middleware: [
            (event) => {
              expectTypeOf(event.validated).toEqualTypeOf<
                | { body: () => Promise<{ title: string; due: Date }> }
                | { query: { limit: number; since?: string } }
              >();
              if ("body" in event.validated) reads.push(event.validated.body());
            },
          ],
        },
      );
      const response = await fetchApp(
        new H3().register(routes),
        "/r/item",
        toJSONInit({ title: "a", due: DUE_DATE }),
      );
      expect(await response.text()).toBe("a");
      expect(reads).toHaveLength(4);
      expect(new Set(reads).size).toBe(1);
    });
  });

  describe("params without a params schema", () => {
    it("keeps them raw by default, as h3's getRouterParams reads them", async () => {
      const omitted = createParamsProbe();
      const disabled = createParamsProbe();
      const app = new H3()
        .get("/files/:name", defineEndpoint({ handler: omitted.read }))
        .get("/raw/:name", defineEndpoint({ decodeParams: false, handler: disabled.read }));

      await fetchApp(app, "/files/a%20b");
      await fetchApp(app, "/raw/a%20b");

      expect(omitted.params()).toEqual({ name: "a%20b" });
      expect(disabled.params()).toEqual({ name: "a%20b" });
    });

    it("decodes them with decodeParams: true, leaving context.params raw", async () => {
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
      expect(context?.validated).toBeUndefined();
    });

    it("reads the validated params in middleware and otherwise respects decodeParams", async () => {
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
        ["single", { id: "A B" }],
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
        .get("/files/:name", (event) => {
          const { params, headers } = getEndpointInput(event);
          expectTypeOf(params).toEqualTypeOf<Record<string, string>>();
          expectTypeOf(headers).toEqualTypeOf<Record<string, string>>();
          return params;
        });

      expect(await (await fetchApp(app, "/files/a%20b")).json()).toEqual({ name: "a%20b" });
      expect(await (await fetchApp(app, "/global/a%20b")).json()).toEqual({});
    });
  });
});

describe("EndpointEvent", () => {
  it("types a handler declared outside the call", async () => {
    type Validate = { params: typeof Params; body: typeof Body };
    const handler = async (event: EndpointEvent<Validate>) => ({
      id: event.validated.params.id,
      title: (await event.validated.body()).title,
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
function createCapturingApp(handler: AnyEndpoint) {
  const errors: HTTPError[] = [];
  const failures: (ValidationFailure | undefined)[] = [];
  const app = new H3({
    silent: true,
    onError: (error, event) => {
      errors.push(error);
      failures.push(getValidationFailure(event, error));
    },
  }).all("/", handler);
  return { app, errors, failures };
}

/** Returns a handler storing `event.validated`, and a getter for the last value it stored. */
function createValidatedProbe(): {
  validated: () => unknown;
  handler: (event: ValidatedEvent) => null;
} {
  let validated: unknown;
  return {
    validated: () => validated,
    handler: (event) => {
      validated = event.validated;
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

/** Serves `endpoint` at `/` of an app and returns a client typed by it. */
function createEndpointClient<TEndpoint extends AnyEndpoint>(endpoint: TEndpoint) {
  return createEndpointFetch<InferRoutes<{ "/": TEndpoint }>>({
    fetch: new H3({ silent: true }).all("/", endpoint).request,
    retry: 0,
  });
}

function passAsAnyEndpoint<TEndpoint extends AnyEndpoint>(endpoint: TEndpoint): TEndpoint {
  return endpoint;
}
