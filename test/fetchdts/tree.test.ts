import type {
  DynamicParam,
  Endpoint,
  TypedFetchErrorBody,
  TypedFetchInput,
  TypedFetchMethods,
  TypedFetchRequestBody,
  TypedFetchRequestHeaders,
  TypedFetchRequestQuery,
  TypedFetchResponseBody,
  ValidFetchInput,
  WildcardParam,
} from "fetchdts";
import { describe, expectTypeOf, it } from "vitest";
import { z } from "zod";

import { defineEndpoint } from "../../src/endpoint.ts";
import type { ToFetchdts } from "../../src/fetchdts/tree.ts";
import type {
  EndpointOperation,
  EndpointRoute,
  InferRoutes,
  PrefixedRoutes,
} from "../../src/routes.ts";
import type {
  ErrorWire,
  InvalidBodyErrorWire,
  TypedFormData,
  UnhandledErrorWire,
  ValidationErrorWire,
} from "../../src/wire.ts";
import { defineNamedGet, sku } from "../fixtures/fetch-endpoints.ts";
import { Issue, NotFound } from "../fixtures/issue-api.ts";
import type { Routes as NitroRoutes } from "../fixtures/nitro/routes.d.ts";

const issues = defineEndpoint({
  validate: { params: z.object({ id: z.string() }) },

  get: {
    validate: { query: z.object({ limit: z.coerce.number() }), response: z.array(Issue) },
    handler: () => [],
  },
  post: {
    validate: {
      headers: z.object({ "x-tenant": z.string() }),
      body: z.object({ title: z.string() }),
      response: {
        201: Issue,
        202: z.object({ queued: z.literal(true) }),
        404: NotFound,
        409: z.null(),
      },
    },
    handler: () => ({ queued: true as const }),
  },
});
const issue = defineEndpoint({
  method: "GET",
  validate: { params: z.object({ id: z.string(), number: z.coerce.number() }), response: Issue },

  handler: () => ({ id: 1, title: "", createdAt: new Date() }),
});
const search = defineEndpoint({
  method: "QUERY",
  validate: { body: z.object({ q: z.string() }) },

  handler: () => [],
});
const tunnel = defineEndpoint({
  method: ["CONNECT", "TRACE"],

  handler: () => null,
});
const fallback = defineEndpoint({ handler: () => "any" as const });
const remove = defineEndpoint({ method: "DELETE", handler: () => "deleted" as const });
const file = defineEndpoint({ method: "GET", handler: () => "content" as const });
const root = defineEndpoint({ method: "GET", handler: () => "root" as const });

type Routes = InferRoutes<{
  "/": typeof root;
  "/projects/:id/issues": typeof issues;
  "/projects/:id/issues/:number": typeof issue;
  "/search": typeof search;
  "/tunnel": typeof tunnel;
  "/any": typeof fallback;
  "/files/**:path": typeof file;
}> &
  InferRoutes<{ "/any": typeof remove }>;
type Tree = ToFetchdts<Routes>;

describe("ToFetchdts", () => {
  it("nests static segments, anonymous params and wildcards", () => {
    expectTypeOf<keyof Tree>().toEqualTypeOf<
      typeof Endpoint | "/projects" | "/search" | "/tunnel" | "/any" | "/files"
    >();
    expectTypeOf<keyof Tree["/projects"]>().toEqualTypeOf<typeof DynamicParam>();
    expectTypeOf<keyof Tree["/projects"][typeof DynamicParam]["/issues"]>().toEqualTypeOf<
      typeof Endpoint | typeof DynamicParam
    >();
    expectTypeOf<keyof Tree["/files"]>().toEqualTypeOf<typeof WildcardParam>();
  });

  it("splits per-status responses into success and error bodies", () => {
    expectTypeOf<TypedFetchResponseBody<Tree, "/projects/web/issues", "POST">>().toEqualTypeOf<
      { id: number; title: string; createdAt: string } | { queued: true }
    >();
    expectTypeOf<TypedFetchErrorBody<Tree, "/projects/web/issues", "POST">>().toEqualTypeOf<
      | { message: string }
      | ""
      | ValidationErrorWire
      | InvalidBodyErrorWire
      | ErrorWire
      | UnhandledErrorWire
    >();
    expectTypeOf<TypedFetchResponseBody<Tree, "/projects/web/issues/7", "GET">>().toEqualTypeOf<{
      id: number;
      title: string;
      createdAt: string;
    }>();
    expectTypeOf<TypedFetchErrorBody<Tree, "/projects/web/issues/7", "GET">>().toEqualTypeOf<
      ValidationErrorWire | UnhandledErrorWire
    >();
    expectTypeOf<TypedFetchResponseBody<Tree, "/", "GET">>().toEqualTypeOf<"root">();
  });

  it("carries the declared request parts", () => {
    expectTypeOf({ limit: 10 }).toExtend<
      TypedFetchRequestQuery<Tree, "/projects/web/issues", "GET", never>
    >();
    expectTypeOf({ title: "Bug" }).toExtend<
      TypedFetchRequestBody<Tree, "/projects/web/issues", "POST", never>
    >();
    expectTypeOf({ "x-tenant": "acme" }).toExtend<
      TypedFetchRequestHeaders<Tree, "/projects/web/issues", "POST", never>
    >();
    expectTypeOf<TypedFetchRequestBody<Tree, "/projects/web/issues", "GET", never>>().toBeNever();
  });

  it("expands a method-less endpoint to the methods not declared otherwise", () => {
    expectTypeOf<TypedFetchResponseBody<Tree, "/any", "PATCH">>().toEqualTypeOf<"any">();
    expectTypeOf<TypedFetchResponseBody<Tree, "/any", "DELETE">>().toEqualTypeOf<"deleted">();
    expectTypeOf<TypedFetchMethods<Tree, "/projects/web/issues">>().toEqualTypeOf<
      "GET" | "POST" | "HEAD" | "get" | "post" | "head"
    >();
  });

  it("leaves HEAD to fetchdts, which answers it by GET with the GET request parts", () => {
    expectTypeOf({ limit: 10 }).toExtend<
      TypedFetchRequestQuery<Tree, "/projects/web/issues", "HEAD", never>
    >();
    expectTypeOf<TypedFetchRequestBody<Tree, "/projects/web/issues", "HEAD", never>>().toBeNever();
  });

  it("drops QUERY, which fetchdts has no method for", () => {
    expectTypeOf<keyof Tree["/search"][typeof Endpoint]>().toBeNever();
  });

  it("drops CONNECT and TRACE, which Fetch refuses to send", () => {
    expectTypeOf<keyof Tree["/tunnel"][typeof Endpoint]>().toBeNever();
    expectTypeOf<"CONNECT" | "TRACE">().not.toExtend<keyof Tree["/any"][typeof Endpoint]>();
    expectTypeOf<"OPTIONS">().toExtend<keyof Tree["/any"][typeof Endpoint]>();
  });

  it("matches wildcards and rejects unknown paths", () => {
    expectTypeOf<
      TypedFetchResponseBody<Tree, "/files/a/b.txt", "GET">
    >().toEqualTypeOf<"content">();
    expectTypeOf<ValidFetchInput<Tree, "/projects/web/issues">>().toBeUnknown();
    expectTypeOf<ValidFetchInput<Tree, "/nope">>().not.toBeUnknown();
    expectTypeOf<"/projects/web/issues/7">().toExtend<TypedFetchInput<Tree, "GET">>();
  });

  it("projects generated route modules and mounted maps alike", () => {
    type Nitro = ToFetchdts<NitroRoutes>;

    expectTypeOf<
      TypedFetchResponseBody<Nitro, "/api/projects/web", "DELETE">
    >().toEqualTypeOf<undefined>();
    expectTypeOf<TypedFetchErrorBody<Nitro, "/api/projects/web", "GET">>().toEqualTypeOf<
      { message: string } | ValidationErrorWire | UnhandledErrorWire
    >();

    type Mounted = ToFetchdts<PrefixedRoutes<"/api", Routes>>;

    expectTypeOf<TypedFetchResponseBody<Mounted, "/api/any", "PUT">>().toEqualTypeOf<"any">();
    expectTypeOf<TypedFetchResponseBody<Mounted, "/api", "GET">>().toEqualTypeOf<"root">();
  });

  describe("HEAD", () => {
    const headed = defineEndpoint({
      get: { handler: () => "got" as const },
      head: {
        validate: { response: { 200: z.literal("headed"), 404: NotFound } },
        handler: () => "headed" as const,
      },
    });
    type Heads = ToFetchdts<InferRoutes<{ "/h": typeof headed; "/any": typeof fallback }>>;

    it("types a HEAD operation without a body, as ofetch resolves it", () => {
      expectTypeOf<TypedFetchResponseBody<Heads, "/h", "HEAD">>().toEqualTypeOf<undefined>();
      expectTypeOf<TypedFetchErrorBody<Heads, "/h", "HEAD">>().toEqualTypeOf<undefined>();
      expectTypeOf<TypedFetchResponseBody<Heads, "/h", "GET">>().toEqualTypeOf<"got">();
    });

    it("leaves HEAD of a method-less endpoint to fetchdts, which answers it by GET", () => {
      expectTypeOf<
        "HEAD" extends keyof Heads["/any"][typeof Endpoint] ? true : false
      >().toEqualTypeOf<false>();
      expectTypeOf<TypedFetchResponseBody<Heads, "/any", "HEAD">>().toEqualTypeOf<"any">();
      expectTypeOf<TypedFetchResponseBody<Heads, "/any", "PUT">>().toEqualTypeOf<"any">();
    });
  });

  describe("raw responses", () => {
    const streams = defineEndpoint({
      get: {
        validate: { response: { 404: NotFound } },
        raw: { response: { 200: { "text/event-stream": true } } },
        handler: () => new ReadableStream(),
      },
      post: {
        validate: { response: { 404: NotFound } },
        raw: { response: { 200: { "text/csv": true } } },
        handler: () => new ReadableStream(),
      },
      put: {
        validate: { response: { 404: NotFound } },
        raw: { response: { 200: { "application/octet-stream": true } } },
        handler: () => new ReadableStream(),
      },
    });
    type Streams = ToFetchdts<InferRoutes<{ "/s": typeof streams }>>;

    it("types a non-JSON raw status as ofetch detects its response type", () => {
      expectTypeOf<TypedFetchResponseBody<Streams, "/s", "GET">>().toEqualTypeOf<
        ReadableStream<Uint8Array>
      >();
      expectTypeOf<TypedFetchResponseBody<Streams, "/s", "POST">>().toEqualTypeOf<string>();
      expectTypeOf<TypedFetchResponseBody<Streams, "/s", "PUT">>().toEqualTypeOf<Blob>();
    });
  });

  describe("request bodies", () => {
    const upload = defineEndpoint({
      method: "POST",
      validate: {
        body: {
          "application/json": z.object({ title: z.string() }),
          "multipart/form-data": z.object({ title: z.string(), file: z.file() }),
        },
      },

      handler: () => null,
    });
    type UploadRoutes = InferRoutes<{ "/uploads": typeof upload }>;
    type Uploads = ToFetchdts<UploadRoutes>;
    type UploadBody = UploadRoutes["/uploads"]["POST"]["body"];

    it("types a body of several media types as the union of their bodies", () => {
      expectTypeOf<TypedFetchRequestBody<Uploads, "/uploads", "POST", never>>().toEqualTypeOf<
        UploadBody["application/json"] | UploadBody["multipart/form-data"]
      >();
    });

    it("ties no body to a content-type", () => {
      type UploadRequestBody = TypedFetchRequestBody<Uploads, "/uploads", "POST", never>;

      expectTypeOf({ title: "Bug" }).toExtend<UploadRequestBody>();
      expectTypeOf<TypedFormData<{ title: string; file: File }>>().toExtend<UploadRequestBody>();
      expectTypeOf<FormData>().toExtend<UploadRequestBody>();
      expectTypeOf<URLSearchParams>().not.toExtend<UploadRequestBody>();
    });
  });

  describe("router precedence", () => {
    const created = defineEndpoint({ method: "POST", handler: () => "created" as const });
    type Shadow = ToFetchdts<
      InferRoutes<{
        "/c/search": typeof search;
        "/c/:sku": typeof sku;
        "/w/:one": typeof created;
        "/w/**:rest": typeof sku;
      }>
    >;

    it("lets fetchdts fall through to a less specific route answering the method", () => {
      expectTypeOf<TypedFetchResponseBody<Shadow, "/c/search", "GET">>().toEqualTypeOf<"sku">();
      expectTypeOf<TypedFetchResponseBody<Shadow, "/c/x", "GET">>().toEqualTypeOf<"sku">();
      expectTypeOf<TypedFetchResponseBody<Shadow, "/w/a", "GET">>().toEqualTypeOf<"sku">();
      expectTypeOf<TypedFetchResponseBody<Shadow, "/w/a", "POST">>().toEqualTypeOf<"created">();
      expectTypeOf<TypedFetchResponseBody<Shadow, "/w/a/b", "GET">>().toEqualTypeOf<"sku">();
      expectTypeOf<TypedFetchResponseBody<Shadow, "/c/search", "HEAD">>().toEqualTypeOf<"sku">();
      expectTypeOf<TypedFetchResponseBody<Shadow, "/w/a", "HEAD">>().toEqualTypeOf<"sku">();
    });

    it("projects each route with its own methods only", () => {
      expectTypeOf<keyof Shadow["/c"]["/search"][typeof Endpoint]>().toBeNever();
      expectTypeOf<
        keyof Shadow["/w"][typeof DynamicParam][typeof Endpoint]
      >().toEqualTypeOf<"POST">();
    });

    it("falls through a route not registered for the method", () => {
      type MethodTree = ToFetchdts<{
        "/m/search": {
          "QUERY": EndpointOperation<typeof search, "/m/search", "QUERY">;
          "~registered": "QUERY";
        };
        "/m/:sku": EndpointRoute<typeof sku, "/m/:sku">;
      }>;

      expectTypeOf<TypedFetchResponseBody<MethodTree, "/m/search", "GET">>().toEqualTypeOf<"sku">();
    });
  });

  describe("rou3 route grammar", () => {
    type Grammar = ToFetchdts<
      InferRoutes<{
        "/opt/:id?": ReturnType<typeof defineNamedGet<"opt">>;
        "/star/:rest*": ReturnType<typeof defineNamedGet<"star">>;
        "/grp{/:x}?/end": ReturnType<typeof defineNamedGet<"grp">>;
        "/re/:id(\\d+)": ReturnType<typeof defineNamedGet<"re">>;
        "/re/list": ReturnType<typeof defineNamedGet<"re-list">>;
        "/mix/:name.:ext": ReturnType<typeof defineNamedGet<"mix">>;
        "/catch/:path(.*)": ReturnType<typeof defineNamedGet<"catch">>;
      }>
    >;

    it("lands a route on the nodes its modifiers and groups expand into", () => {
      expectTypeOf<TypedFetchResponseBody<Grammar, "/opt", "GET">>().toEqualTypeOf<"opt">();
      expectTypeOf<TypedFetchResponseBody<Grammar, "/opt/1", "GET">>().toEqualTypeOf<"opt">();
      expectTypeOf<TypedFetchResponseBody<Grammar, "/star", "GET">>().toEqualTypeOf<"star">();
      expectTypeOf<TypedFetchResponseBody<Grammar, "/star/a/b", "GET">>().toEqualTypeOf<"star">();
      expectTypeOf<TypedFetchResponseBody<Grammar, "/grp/end", "GET">>().toEqualTypeOf<"grp">();
      expectTypeOf<TypedFetchResponseBody<Grammar, "/grp/1/end", "GET">>().toEqualTypeOf<"grp">();
      expectTypeOf<TypedFetchResponseBody<Grammar, "/catch", "GET">>().toEqualTypeOf<"catch">();
      expectTypeOf<TypedFetchResponseBody<Grammar, "/catch/a/b", "GET">>().toEqualTypeOf<"catch">();
    });

    it("projects a route a path may or may not reach as fetchdts matches it", () => {
      expectTypeOf<TypedFetchResponseBody<Grammar, "/re/12", "GET">>().toEqualTypeOf<"re">();
      expectTypeOf<TypedFetchResponseBody<Grammar, "/mix/a.b", "GET">>().toEqualTypeOf<"mix">();
      expectTypeOf<TypedFetchResponseBody<Grammar, "/re/list", "GET">>().toEqualTypeOf<"re-list">();
    });
  });

  describe("redirects", () => {
    const mixed = defineEndpoint({
      method: "GET",
      validate: { response: { 200: z.object({ id: z.number() }), 302: z.null(), 404: NotFound } },

      handler: () => null,
    });
    const conditional = defineEndpoint({
      method: "GET",
      validate: { response: { 200: z.object({ id: z.number() }), 304: z.null(), 404: NotFound } },

      handler: () => null,
    });
    type RedirectTree = ToFetchdts<
      InferRoutes<{ "/mixed": typeof mixed; "/cond": typeof conditional }>
    >;

    it("type the data and errors of an operation declaring a redirect as unknown", () => {
      expectTypeOf<TypedFetchResponseBody<RedirectTree, "/mixed">>().toEqualTypeOf<unknown>();
      expectTypeOf<TypedFetchErrorBody<RedirectTree, "/mixed">>().toEqualTypeOf<unknown>();
    });

    it("resolve a 304 without body, its errors declared and implicit", () => {
      expectTypeOf<TypedFetchResponseBody<RedirectTree, "/cond">>().toEqualTypeOf<
        { id: number } | undefined
      >();
      expectTypeOf<TypedFetchErrorBody<RedirectTree, "/cond">>().toEqualTypeOf<
        { message: string } | UnhandledErrorWire
      >();
    });
  });
});
