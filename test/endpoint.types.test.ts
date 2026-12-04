import { type } from "arktype";
import {
  H3,
  defineHandler,
  getQuery,
  getRouterParam,
  noContent,
  readBody,
  redirect,
  setCookie,
} from "h3";
import type { H3Event, HTTPMethod, Middleware } from "h3";
import * as v from "valibot";
import { describe, expect, expectTypeOf, it } from "vitest";
import { z } from "zod";

import { defineEndpoint, getEndpointInput } from "../src/index.ts";
import type {
  AnyEndpoint,
  EndpointEvent,
  MultiEndpointDef,
  OpenAPIOperationOverride,
} from "../src/index.ts";
import type { OperationObject, OperationPatch } from "../src/openapi/index.ts";
import type { OperationsOf, ResponseOf, WireOf } from "./fixtures/endpoint-types.ts";
import { Body, Headers, NotFound, Params } from "./fixtures/issue-api.ts";

declare module "h3" {
  interface H3EventContext {
    user?: { id: string; role: "admin" | "member" };
  }
}

const Query = z.object({
  limit: z.coerce.number().default(20),
  since: z.iso.datetime().optional(),
});
const Status = z.enum(["open", "closed"]);
const Issue = z.object({ id: z.number(), status: Status, tags: z.array(z.string()) });

describe("defineEndpoint", () => {
  describe("single form", () => {
    it("types validated parts as schema OUTPUT on context.validated", () => {
      defineEndpoint({
        validate: { params: Params, query: Query, headers: Headers },

        handler: (event) => {
          expectTypeOf(event.context.validated).toEqualTypeOf<{
            params: { id: number };
            query: { limit: number; since?: string | undefined };
            headers: { "x-tenant": string };
          }>();

          return null;
        },
      });
    });

    it("only exposes declared parts on context.validated", () => {
      defineEndpoint({
        validate: { query: Query },

        handler: (event) => {
          expectTypeOf(event.context.validated).toEqualTypeOf<{
            query: { limit: number; since?: string | undefined };
          }>();

          return null;
        },
      });
      defineEndpoint({
        handler: (event) => {
          expectTypeOf(event).not.toBeAny();
          expectTypeOf(event.context.validated).toEqualTypeOf<{}>();
          expectTypeOf(event.context.params).toEqualTypeOf<Record<string, string> | undefined>();

          return null;
        },
      });
    });

    it("types req.json() as the body schema OUTPUT", () => {
      defineEndpoint({
        method: "POST",
        validate: { body: Body },

        handler: async (event) => {
          expectTypeOf(await event.req.json()).toEqualTypeOf<{ title: string; due: Date }>();

          return null;
        },
      });
    });

    it("types h3's readBody as unknown, since it returns the untransformed body", () => {
      defineEndpoint({
        method: "POST",
        validate: { body: Body },

        handler: async (event) => {
          expectTypeOf(await event.req.json()).toEqualTypeOf<{ title: string; due: Date }>();
          expectTypeOf(await readBody(event)).toBeUnknown();
          expectTypeOf(await readBody<z.input<typeof Body>>(event)).toEqualTypeOf<
            { title: string; due: string } | undefined
          >();

          return null;
        },
      });
    });

    it("keeps the event an H3Event with an optional or nullable body, typed as declared", () => {
      defineEndpoint({
        method: "POST",
        validate: { body: Body.optional() },

        handler: async (event) => {
          const base: H3Event = event;
          expectTypeOf(await event.req.json()).toEqualTypeOf<
            { title: string; due: Date } | undefined
          >();

          return base.url.pathname;
        },
      });
      defineEndpoint({
        method: "POST",
        validate: { body: Body.nullable() },

        handler: async (event) => {
          const base: H3Event = event;
          expectTypeOf(await event.req.json()).toEqualTypeOf<{ title: string; due: Date } | null>();
          expectTypeOf(await event.req.clone().json()).toEqualTypeOf<{
            title: string;
            due: Date;
          } | null>();

          return base.url.pathname;
        },
      });
    });

    it("types req.clone() like the request", () => {
      defineEndpoint({
        method: "POST",
        validate: { body: Body },

        handler: async (event) => {
          expectTypeOf(await event.req.clone().json()).toEqualTypeOf<{
            title: string;
            due: Date;
          }>();

          return null;
        },
      });
    });

    it("keys the operation by method: omitted, string or array", () => {
      const omitted = defineEndpoint({ handler: () => "ok" });
      const get = defineEndpoint({ method: "GET", handler: () => "ok" });
      const many = defineEndpoint({ method: ["GET", "QUERY"], handler: () => "ok" });

      expectTypeOf<keyof OperationsOf<typeof omitted>>().toEqualTypeOf<"*">();
      expectTypeOf<keyof OperationsOf<typeof get>>().toEqualTypeOf<"GET">();
      expectTypeOf<keyof OperationsOf<typeof many>>().toEqualTypeOf<"GET" | "QUERY">();
      expectTypeOf(many).toExtend<AnyEndpoint>();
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

    it("accepts every h3 method and nothing else", () => {
      const query = defineEndpoint({ method: "QUERY", handler: () => 1 });

      expectTypeOf<keyof OperationsOf<typeof query>>().toEqualTypeOf<"QUERY">();
      expect(() =>
        // @ts-expect-error not an HTTP method
        defineEndpoint({ method: "GETT", handler: () => 1 }),
      ).toThrow(TypeError);
      expect(() =>
        // @ts-expect-error methods are uppercase or lowercase, like h3's app.on()
        defineEndpoint({ method: "Get", handler: () => 1 }),
      ).toThrow(TypeError);
      expect(() =>
        // @ts-expect-error an empty method list answers nothing
        defineEndpoint({ method: [], handler: () => 1 }),
      ).toThrow(TypeError);
    });

    it("types validate.onError from h3's validation error hook", () => {
      defineEndpoint({
        validate: {
          query: Query,
          onError: (result) => {
            expectTypeOf(result.issues).toExtend<readonly unknown[]>();

            return { status: 422, message: "Invalid input" };
          },
        },

        handler: () => null,
      });
    });
  });

  describe("validate.body media-type map", () => {
    const Form = z.object({ file: z.instanceof(File) });

    it("types req.json() per declared JSON media type", () => {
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

    it("leaves req.json() as h3 types it without a JSON media type", () => {
      defineEndpoint({
        method: "POST",
        validate: { body: { "multipart/form-data": Form } },

        handler: async (event) => {
          expectTypeOf(await event.req.json()).toEqualTypeOf<
            Awaited<ReturnType<H3Event["req"]["json"]>>
          >();

          return null;
        },
      });
    });

    it("rejects keys that are not media types", () => {
      expect(() =>
        defineEndpoint({
          method: "POST",
          // @ts-expect-error `json` is not a media type
          validate: { body: { json: Body } },

          handler: () => null,
        }),
      ).toThrow(TypeError);
    });

    it("rejects media types with parameters or whitespace", () => {
      expect(() =>
        defineEndpoint({
          method: "POST",
          // @ts-expect-error a media type key declares no parameters
          validate: { body: { "application/json;charset=utf-8": Body } },

          handler: () => null,
        }),
      ).toThrow(TypeError);
      expect(() =>
        defineEndpoint({
          method: "POST",
          // @ts-expect-error a media type key has no whitespace
          raw: { body: { "text/plain; charset=utf-8": true } },

          handler: () => null,
        }),
      ).toThrow(TypeError);
    });

    it("rejects media ranges that never match", () => {
      expect(() =>
        defineEndpoint({
          method: "POST",
          // @ts-expect-error `*` stands only for a whole subtype or for both
          validate: { body: { "application/*+json": Body } },

          handler: () => null,
        }),
      ).toThrow(TypeError);
      expect(() =>
        defineEndpoint({
          method: "POST",
          // @ts-expect-error `*` stands only for a whole subtype or for both
          raw: { body: { "*/octet-stream": true } },

          handler: () => null,
        }),
      ).toThrow(TypeError);
      defineEndpoint({
        method: "POST",
        validate: { body: { "application/*": Body, "*/*": Body } },

        handler: () => null,
      });
    });
  });

  describe("handler return", () => {
    it("is checked against the response schema INPUT, keeping literals without `as const`", () => {
      defineEndpoint({
        validate: { response: Issue },

        handler: () => ({ id: 1, status: "open", tags: ["a11y"] }),
      });
      defineEndpoint({
        validate: { response: Issue },

        handler: async () => ({ id: 1, status: "closed", tags: [] }),
      });
      defineEndpoint({
        validate: { params: Params, response: Issue },

        handler(event) {
          return { id: event.context.validated.params.id, status: "open", tags: [] };
        },
      });
      defineEndpoint({
        validate: { response: Issue },

        // @ts-expect-error "pending" is not a declared status
        handler: () => ({ id: 1, status: "pending", tags: [] }),
      });
    });

    it("types the response as the schema OUTPUT", () => {
      const endpoint = defineEndpoint({
        validate: { response: z.object({ at: z.date().transform((d) => d.getTime()) }) },

        handler: () => ({ at: new Date() }),
      });

      expectTypeOf<ResponseOf<typeof endpoint>>().toEqualTypeOf<{ at: number }>();
    });

    it("accepts any declared status INPUT, or a Response, with a status map", () => {
      const endpoint = defineEndpoint({
        validate: { params: Params, response: { 200: Issue, 404: NotFound } },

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
        validate: { response: { 200: Issue, 404: NotFound } },

        // @ts-expect-error neither the 200 nor the 404 shape
        handler: () => ({ nope: true }),
      });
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

  describe("raw slot", () => {
    it("documents raw bodies and responses", () => {
      defineEndpoint({
        method: "POST",
        raw: {
          body: { "application/jsonl": { type: "object" } },
          response: { 200: { "text/event-stream": true } },
        },

        handler: () => new ReadableStream(),
      });
    });

    it("leaves raw statuses unconstrained by response schemas", () => {
      defineEndpoint({
        validate: { response: { 400: NotFound } },
        raw: { response: { 200: { "text/event-stream": true } } },

        handler: () => new ReadableStream(),
      });
      // a stream for a status the schemas do not declare is sent as is, as a Response is
      defineEndpoint({
        validate: { response: { 400: NotFound } },

        handler: () => new ReadableStream(),
      });
    });

    it("rejects raw entries that are not media types", () => {
      expect(() =>
        defineEndpoint({
          // @ts-expect-error `sse` is not a media type
          raw: { response: { 200: { sse: true } } },

          handler: () => null,
        }),
      ).toThrow(TypeError);
    });
  });

  describe("multi form", () => {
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
          validate: { body: Body, response: Issue },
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

    it("has one slot per h3 method", () => {
      type Slots = Extract<keyof MultiEndpointDef, Lowercase<HTTPMethod>>;

      expectTypeOf<Slots>().toEqualTypeOf<Lowercase<HTTPMethod>>();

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

    it("checks literal returns against per-method response schemas", () => {
      defineEndpoint({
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
    });

    it("keeps params at the top level only", () => {
      expect(() =>
        defineEndpoint({
          get: {
            // @ts-expect-error params are shared by every method
            validate: { params: Params },
            handler: () => null,
          },
        }),
      ).toThrow(TypeError);
    });

    it("refuses a body on an operation answering only GET or HEAD", () => {
      expect(() =>
        defineEndpoint({
          method: "GET",
          // @ts-expect-error Fetch sends no body with GET
          validate: { body: Body },

          handler: () => null,
        }),
      ).toThrow(TypeError);
      expect(() =>
        defineEndpoint({
          method: ["get", "HEAD"],
          // @ts-expect-error Fetch sends no body with GET or HEAD
          raw: { body: { "application/octet-stream": true } },

          handler: () => null,
        }),
      ).toThrow(TypeError);
      expect(() =>
        defineEndpoint({
          // @ts-expect-error Fetch sends no body with GET
          get: { validate: { body: Body }, handler: () => null },
        }),
      ).toThrow(TypeError);
      expect(() =>
        defineEndpoint({
          // @ts-expect-error Fetch sends no body with HEAD
          head: { raw: { body: { "image/*": true } }, handler: () => null },
          post: { validate: { body: Body }, handler: () => null },
        }),
      ).toThrow(TypeError);
      defineEndpoint({ method: ["GET", "POST"], validate: { body: Body }, handler: () => null });
      defineEndpoint({ validate: { body: Body }, handler: () => null });
    });

    it("refuses a shared body", () => {
      expect(() =>
        defineEndpoint({
          // @ts-expect-error the body is declared per method
          validate: { body: Body },

          post: { handler: () => null },
        }),
      ).toThrow("defineEndpoint: validate: 'body' is not a shared validate key");
    });

    it("refuses an endpoint as a method value", () => {
      const read = defineEndpoint({ handler: () => 1 });

      expect(() =>
        // @ts-expect-error a method takes an inline definition, not an endpoint
        defineEndpoint({ get: read }),
      ).toThrow("defineEndpoint: get: is not an object");
    });

    it("refuses plain h3 handlers as method values", () => {
      expect(() =>
        // @ts-expect-error not a method definition
        defineEndpoint({ get: defineHandler(() => 1) }),
      ).toThrow("defineEndpoint: get: is not an object");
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

  describe("multi form shared validate", () => {
    const Page = z.object({ page: z.coerce.number() });
    const Gone = z.object({ code: z.number() });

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

    it("replaces the shared query with a method's own", () => {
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

    it("constrains each handler return by the merged response", () => {
      const endpoint = defineEndpoint({
        validate: { response: { 404: NotFound } },

        get: {
          validate: { response: Issue },
          handler: () => ({ message: "Not found" }),
        },
        put: {
          validate: { response: { 201: Issue } },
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
          validate: { response: Issue },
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
        validate: { response: Issue },

        get: { handler: () => ({ id: 1, status: "open", tags: [] }) },
      });

      expectTypeOf<OperationsOf<typeof endpoint>["GET"]["validate"]["response"]>().toEqualTypeOf<
        typeof Issue
      >();
    });

    it("merges the response per status, the method's schema winning", () => {
      const endpoint = defineEndpoint({
        validate: { response: { 200: Issue, 404: NotFound } },

        get: {
          validate: { response: { 404: Gone } },
          handler: () => ({ code: 1 }),
        },
      });
      type Responses = OperationsOf<typeof endpoint>["GET"]["validate"]["response"];

      expectTypeOf<Responses[200]>().toEqualTypeOf<typeof Issue>();
      expectTypeOf<Responses[404]>().toEqualTypeOf<typeof Gone>();
      defineEndpoint({
        validate: { response: { 200: Issue, 404: NotFound } },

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
        validate: { response: Issue },

        get: {
          validate: { response: NotFound },
          handler: () => ({ message: "Not found" }),
        },
      });
      type Responses = OperationsOf<typeof endpoint>["GET"]["validate"]["response"];

      expectTypeOf<keyof Responses>().toEqualTypeOf<200>();
      expectTypeOf<Responses[200]>().toEqualTypeOf<typeof NotFound>();
      defineEndpoint({
        validate: { response: Issue },

        get: {
          validate: { response: NotFound },
          handler: () => new Response(null, { status: 204 }),
        },
      });
      defineEndpoint({
        validate: { response: Issue },

        get: {
          validate: { response: NotFound },
          // @ts-expect-error the shared shape is replaced by the method's own
          handler: () => ({ id: 1, status: "open", tags: [] }),
        },
      });
    });

    it("takes a Response for an undeclared status under a bare response, shared or own", () => {
      defineEndpoint({ validate: { response: Issue }, handler: () => noContent() });
      defineEndpoint({
        validate: { response: Issue },

        get: { handler: () => ({ id: 1, status: "open" as const, tags: [] }) },
        delete: { handler: () => noContent() },
      });
    });
  });

  describe("contextual types", () => {
    it("leave the operations of a multi-form endpoint as declared", () => {
      const bound = defineEndpoint({
        validate: { params: Params },

        get: { validate: { query: Query }, handler: () => [] },
        post: {
          validate: { body: Body, response: Issue },
          handler: () => ({ id: 1, status: "open", tags: [] }),
        },
      });
      const satisfied = defineEndpoint({
        validate: { params: Params },

        get: { validate: { query: Query }, handler: () => [] },
        post: {
          validate: { body: Body, response: Issue },
          handler: () => ({ id: 1, status: "open", tags: [] }),
        },
      }) satisfies AnyEndpoint;
      const passed = passAsAnyEndpoint(
        defineEndpoint({
          validate: { params: Params },

          get: { validate: { query: Query }, handler: () => [] },
          post: {
            validate: { body: Body, response: Issue },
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
    it("stays an H3Event that every h3 util accepts", () => {
      defineEndpoint({
        validate: { params: Params, query: Query, body: Body },

        handler: (event) => {
          const base: H3Event = event;
          setCookie(event, "seen", "1");
          expectTypeOf(getRouterParam(event, "id")).toEqualTypeOf<string | undefined>();
          expectTypeOf(getQuery(event)).toEqualTypeOf<Partial<Record<string, string | string[]>>>();

          return base.url.pathname;
        },
      });
    });

    it("carries H3EventContext augmentation set by middleware", () => {
      const auth: Middleware = (event) => {
        event.context.user = { id: "giulia", role: "admin" };
      };

      defineEndpoint({
        middleware: [auth],

        handler: (event) => {
          expectTypeOf(event.context.user).toEqualTypeOf<
            { id: string; role: "admin" | "member" } | undefined
          >();

          return event.context.user?.id;
        },
      });
      defineEndpoint({
        middleware: [auth],

        get: {
          middleware: [auth],
          handler: (event) => event.context.user?.role,
        },
      });
    });

    it("is exported for handlers declared outside the call", () => {
      type Validate = { params: typeof Params; body: typeof Body };
      const handler = async (event: EndpointEvent<Validate>) => ({
        id: event.context.validated.params.id,
        title: (await event.req.json()).title,
      });

      defineEndpoint({ method: "PUT", validate: { params: Params, body: Body }, handler });
    });

    it("mounts on h3", () => {
      const endpoint = defineEndpoint({ get: { handler: () => 1 } });

      new H3().get("/a", endpoint).all("/b", endpoint).on("QUERY", "/c", endpoint);
    });
  });

  describe("typos and form mixing", () => {
    it("rejects misspelled keys", () => {
      expect(() =>
        // @ts-expect-error valdiate
        defineEndpoint({ valdiate: { query: Query }, handler: () => null }),
      ).toThrow(TypeError);
      expect(() =>
        // @ts-expect-error hander
        defineEndpoint({ validate: { query: Query }, hander: () => null }),
      ).toThrow(TypeError);
      expect(() =>
        // @ts-expect-error gett
        defineEndpoint({ gett: { handler: () => null } }),
      ).toThrow(TypeError);
      expect(() =>
        // @ts-expect-error qeury
        defineEndpoint({ validate: { qeury: Query }, handler: () => null }),
      ).toThrow(TypeError);
      expect(() =>
        // @ts-expect-error qeury next to a valid key
        defineEndpoint({ validate: { params: Params, qeury: Query }, handler: () => null }),
      ).toThrow(TypeError);
      expect(() =>
        // @ts-expect-error qeury inside a method
        defineEndpoint({ get: { validate: { qeury: Query }, handler: () => null } }),
      ).toThrow(TypeError);
      expect(() =>
        // @ts-expect-error hander inside a method
        defineEndpoint({ get: { hander: () => null } }),
      ).toThrow(TypeError);
      expect(() =>
        // @ts-expect-error parmas
        defineEndpoint({ validate: { parmas: Params }, get: { handler: () => null } }),
      ).toThrow(TypeError);
    });

    it("rejects mixing the single and multi forms", () => {
      expect(() =>
        // @ts-expect-error handler next to a method slot
        defineEndpoint({ handler: () => null, get: { handler: () => null } }),
      ).toThrow(TypeError);
      expect(() =>
        // @ts-expect-error method next to a method slot
        defineEndpoint({ method: "GET", get: { handler: () => null } }),
      ).toThrow(TypeError);
      expect(() =>
        // @ts-expect-error raw belongs to a method
        defineEndpoint({ raw: {}, get: { handler: () => null } }),
      ).toThrow(TypeError);
    });
  });

  describe("decodeParams", () => {
    it("is a boolean on both forms, never inside a method", () => {
      defineEndpoint({ decodeParams: false, handler: () => null });
      defineEndpoint({
        validate: { params: Params },
        decodeParams: true,

        get: { handler: () => 1 },
      });
      expect(() =>
        // @ts-expect-error decodeParams is a boolean
        defineEndpoint({ decodeParams: "no", handler: () => null }),
      ).toThrow(TypeError);
      expect(() =>
        // @ts-expect-error decodeParams is a boolean
        defineEndpoint({ decodeParams: 0, get: { handler: () => null } }),
      ).toThrow(TypeError);
      expect(() =>
        // @ts-expect-error decodeParams belongs to the top level
        defineEndpoint({ get: { decodeParams: false, handler: () => null } }),
      ).toThrow(TypeError);
    });
  });

  describe("openapi", () => {
    it("accepts an operation object or a function of the generated one", () => {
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
      expectTypeOf<OpenAPIOperationOverride>().toEqualTypeOf<
        OperationPatch | ((generated: OperationObject) => OperationObject)
      >();
    });

    it("rejects unknown operation fields", () => {
      // @ts-expect-error operationID
      defineEndpoint({ openapi: { operationID: "x" }, handler: () => 1 });
    });
  });

  describe("schema libraries", () => {
    it("valibot", () => {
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
    });

    it("arktype", () => {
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
    });
  });

  describe("validate.response headers", () => {
    const Location = z.object({ location: z.string().min(1) });
    const Item = z.object({ id: z.number() });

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

    it("declares no body schema for a status without body, a Response of any body", () => {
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

    it("refuses malformed statuses", () => {
      expect(() =>
        defineEndpoint({
          // @ts-expect-error `headrs` is not a response key
          validate: { response: { 302: { headrs: Location } } },

          handler: () => redirect("/next"),
        }),
      ).toThrow(TypeError);
      expect(() =>
        defineEndpoint({
          // @ts-expect-error a status declares headers or a body
          validate: { response: { 302: {} } },

          handler: () => redirect("/next"),
        }),
      ).toThrow(TypeError);
    });

    it("refuses headers schemas that cannot match the sent headers", () => {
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
      defineEndpoint({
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
    });

    it("replaces a shared status whole", () => {
      const endpoint = defineEndpoint({
        validate: { response: { 302: { headers: Location, body: z.null() } } },

        get: { validate: { response: { 302: z.null() } }, handler: () => null },
        post: {
          validate: { response: { 302: { headers: Location } } },
          handler: () => redirect("/n"),
        },
      });

      expectTypeOf<WireOf<typeof endpoint>["GET"]["response"]>().toEqualTypeOf<{ 302: "" }>();
      expectTypeOf<WireOf<typeof endpoint>["POST"]["response"]>().toEqualTypeOf<{ 302: unknown }>();
    });
  });
});

describe("getEndpointInput", () => {
  it("returns the validated parts and the request", () => {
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

  it("falls back to h3's raw shapes for a plain event", () => {
    type Input = ReturnType<typeof getEndpointInput<H3Event>>;

    expectTypeOf<Input["params"]>().toEqualTypeOf<Record<string, string>>();
    expectTypeOf<Input["headers"]>().toEqualTypeOf<Record<string, string>>();
    expectTypeOf<Input["body"]>().toEqualTypeOf<() => Promise<unknown>>();
  });
});

function passAsAnyEndpoint<E extends AnyEndpoint>(endpoint: E): E {
  return endpoint;
}
