import { H3, defineHandler } from "h3";
import type { useRequestFetch } from "nuxt/app";
import { ofetch } from "ofetch";
import { describe, expectTypeOf, it } from "vitest";
import { z } from "zod";

import { createEndpointFetch } from "../src/fetch/index.ts";
import type {
  EndpointFetch,
  EndpointFetchResponse,
  EndpointRouterParams,
  EndpointRoutes,
  FetchMethodName,
} from "../src/fetch/index.ts";
import { defineEndpoint, defineEndpoints } from "../src/index.ts";
import type {
  EndpointOperation,
  EndpointRoute,
  InferRoutes,
  TypedFormData,
  TypedSearchParams,
} from "../src/index.ts";
import type { Routes as NitroRoutes } from "./fixtures/nitro/routes.d.ts";

const Issue = z.object({ id: z.number(), title: z.string(), createdAt: z.date() });
const Problem = z.object({ message: z.string() });

const issues = defineEndpoint({
  validate: { params: z.object({ id: z.string() }) },

  get: {
    validate: {
      query: z.object({ limit: z.coerce.number(), tags: z.array(z.string()).optional() }),
      response: z.array(Issue),
    },
    handler: () => [],
  },
  post: {
    validate: {
      headers: z.object({ "x-tenant": z.string() }),
      body: z.object({ title: z.string() }),
      response: { 201: Issue, 404: Problem, 409: z.null() },
    },
    handler: () => ({ id: 1, title: "", createdAt: new Date() }),
  },
});
const newIssue = defineEndpoint({
  method: "GET",
  validate: { response: z.object({ template: z.string() }) },

  handler: () => ({ template: "" }),
});
const issue = defineEndpoint({
  validate: { params: z.object({ id: z.string(), number: z.coerce.number() }) },

  get: {
    validate: { response: Issue },
    handler: () => ({ id: 1, title: "", createdAt: new Date() }),
  },
  delete: { validate: { response: { 204: z.null() } }, handler: () => null },
});
const upload = defineEndpoint({
  method: "POST",
  validate: {
    body: {
      "multipart/form-data": z.object({ file: z.file(), note: z.string().optional() }),
      "application/x-www-form-urlencoded": z.object({ url: z.string() }),
    },
    response: { 201: z.object({ size: z.number() }) },
  },

  handler: () => ({ size: 0 }),
});
const search = defineEndpoint({
  method: "QUERY",
  validate: { body: z.object({ q: z.string() }), response: z.array(Issue) },

  handler: () => [],
});
const events = defineEndpoint({
  method: "GET",
  validate: { response: { 404: Problem } },
  raw: { response: { 200: { "text/event-stream": true } } },

  handler: () => new ReadableStream(),
});
const tunnel = defineEndpoint({ method: "CONNECT", handler: () => null });
const loopback = defineEndpoint({ method: "TRACE", handler: () => null });
const files = defineEndpoint({ handler: () => "file" as const });
const health = defineHandler(() => ({ ok: true }));
const blob = defineEndpoint({ method: "GET", handler: () => new Blob(["x"]) });

type Routes = InferRoutes<{
  "/projects/:id/issues": typeof issues;
  "/projects/:id/issues/new": typeof newIssue;
  "/projects/:id/issues/:number": typeof issue;
  "/uploads": typeof upload;
  "/search": typeof search;
  "/events": typeof events;
  "/files/**:path": typeof files;
  "/assets/**": typeof files;
  "/health": typeof health;
  "/blob": typeof blob;
  "/optional/:id?": typeof files;
  "/catch/:path(.*)": typeof files;
}>;

/** Type-checks `body` without running it, since its calls would reach the network. */
declare const requestFetch: ReturnType<typeof useRequestFetch>;

function typecheck(body: () => Promise<void>): () => void {
  return () => expectTypeOf(body).toBeFunction();
}

type IssueWire = { id: number; title: string; createdAt: string };

type HTTPErrorWire = {
  status: number;
  statusText?: string;
  message: string;
  data?: unknown;
  unhandled?: boolean;
};

type UnhandledWire = Omit<HTTPErrorWire, "message"> & { message?: string };

const $fetch = createEndpointFetch<Routes>({ baseURL: "https://api.example.com" });

describe("createEndpointFetch", () => {
  it(
    "types a route pattern with its params",
    typecheck(async () => {
      expectTypeOf(
        await $fetch("/projects/:id/issues", { routerParams: { id: "web" }, query: { limit: 10 } }),
      ).toEqualTypeOf<IssueWire[]>();
      expectTypeOf(
        await $fetch("/projects/:id/issues/:number", { routerParams: { id: "web", number: 7 } }),
      ).toEqualTypeOf<IssueWire>();
      // @ts-expect-error routerParams are required on a pattern
      await $fetch("/projects/:id/issues/:number");
      // @ts-expect-error 'number' is missing
      await $fetch("/projects/:id/issues/:number", { routerParams: { id: "web" } });
    }),
  );

  it(
    "takes undefined only to leave an optional param out, null never",
    typecheck(async () => {
      await $fetch("/optional/:id?", { routerParams: { id: undefined } });
      // @ts-expect-error null is no param value
      await $fetch("/optional/:id?", { routerParams: { id: null } });
      // @ts-expect-error null is no param value
      await $fetch("/projects/:id/issues/:number", { routerParams: { id: null, number: 7 } });
      // @ts-expect-error a required param takes no undefined
      await $fetch("/projects/:id/issues/:number", { routerParams: { id: undefined, number: 7 } });
      // @ts-expect-error null is no param value
      await $fetch("/files/**:path", { routerParams: { path: null } });
      // @ts-expect-error null is no param value
      await $fetch("/projects/:id/issues", { routerParams: { id: null }, query: { limit: 1 } });
    }),
  );

  it(
    "resolves a concrete path, static before dynamic",
    typecheck(async () => {
      expectTypeOf(await $fetch("/projects/web/issues/7")).toEqualTypeOf<IssueWire>();
      expectTypeOf(await $fetch("/projects/web/issues/new")).toEqualTypeOf<{ template: string }>();
      // @ts-expect-error `/projects/:id/issues/new` answers DELETE with a 405
      await $fetch("/projects/web/issues/new", { method: "DELETE" });
      expectTypeOf(await $fetch("/files/a/b.txt")).toEqualTypeOf<"file">();
      const number = 7 as number;
      expectTypeOf(await $fetch(`/projects/web/issues/${number}`)).toEqualTypeOf<IssueWire>();
      // @ts-expect-error routerParams belong to a pattern
      await $fetch("/projects/web/issues/7", { routerParams: { id: "web" } });
      // @ts-expect-error no route matches
      await $fetch("/nope");
      // @ts-expect-error a named wildcard needs one segment
      await $fetch("/files");
      // @ts-expect-error an unnamed wildcard has no pattern form
      await $fetch("/assets/**");
      expectTypeOf(await $fetch("/assets/a/b.png")).toEqualTypeOf<"file">();
    }),
  );

  it(
    "types nitro's catch-all, which also matches its bare prefix",
    typecheck(async () => {
      expectTypeOf(await $fetch("/catch/a/b")).toEqualTypeOf<"file">();
      expectTypeOf(await $fetch("/catch")).toEqualTypeOf<"file">();
      expectTypeOf(await $fetch("/catch/")).toEqualTypeOf<"file">();
      expectTypeOf(
        await $fetch("/catch/:path(.*)", { routerParams: { path: "a/b" } }),
      ).toEqualTypeOf<"file">();
      expectTypeOf(await $fetch("/catch/:path(.*)", { routerParams: {} })).toEqualTypeOf<"file">();
      expectTypeOf<keyof Routes["/catch/:path(.*)"]["*"]["params"]>().toEqualTypeOf<"path">();
      expectTypeOf<{}>().toExtend<Routes["/catch/:path(.*)"]["*"]["params"]>();
    }),
  );

  it(
    "types the method per route, case-insensitively",
    typecheck(async () => {
      expectTypeOf(
        await $fetch("/projects/:id/issues", {
          method: "post",
          routerParams: { id: "web" },
          headers: { "x-tenant": "acme" },
          body: { title: "Bug" },
        }),
      ).toEqualTypeOf<IssueWire>();
      expectTypeOf(await $fetch("/files/a", { method: "PUT" })).toEqualTypeOf<"file">();
      // @ts-expect-error `/uploads` answers POST only
      await $fetch("/uploads", { body: new FormData() });
      // @ts-expect-error `/projects/web/issues/7` answers GET and DELETE
      await $fetch("/projects/web/issues/7", { method: "PATCH" });
    }),
  );

  it(
    "types query, headers and body by the client input model",
    typecheck(async () => {
      await $fetch("/projects/web/issues", { query: { limit: "10", tags: ["a", "b"] } });
      // @ts-expect-error `limit` is required
      await $fetch("/projects/web/issues", { query: {} });
      // @ts-expect-error the query is required
      await $fetch("/projects/web/issues");
      // @ts-expect-error unknown query key
      await $fetch("/projects/web/issues", { query: { limit: 1, page: 2 } });
      await $fetch("/projects/web/issues", { query: { limit: 1 }, params: { limit: 2 } });
      // @ts-expect-error ofetch's `params` is typed like the query
      await $fetch("/projects/web/issues", { query: { limit: 1 }, params: { page: 2 } });
      await $fetch("/health", { params: { a: 1 } });
      // @ts-expect-error `x-tenant` is required
      await $fetch("/projects/web/issues", { method: "POST", body: { title: "Bug" } });
      await $fetch("/projects/web/issues", {
        method: "POST",
        headers: { "x-tenant": "acme" },
        // @ts-expect-error title is a string
        body: { title: 1 },
      });
      // @ts-expect-error the body is required
      await $fetch("/projects/web/issues", { method: "POST", headers: { "x-tenant": "acme" } });
    }),
  );

  it(
    "types form bodies by their class",
    typecheck(async () => {
      const form: TypedFormData<{ file: Blob }> = new FormData();
      const params: TypedSearchParams<{ url: string }> = new URLSearchParams({ url: "x" });
      expectTypeOf(await $fetch("/uploads", { method: "POST", body: form })).toEqualTypeOf<{
        size: number;
      }>();
      await $fetch("/uploads", { method: "POST", body: params });
      // @ts-expect-error `/uploads` takes no JSON body
      await $fetch("/uploads", { method: "POST", body: { url: "x" } });
    }),
  );

  it(
    "sends a QUERY body",
    typecheck(async () => {
      expectTypeOf(await $fetch("/search", { method: "QUERY", body: { q: "bug" } })).toEqualTypeOf<
        IssueWire[]
      >();
      // @ts-expect-error `/search` answers QUERY only
      await $fetch("/search");
    }),
  );

  it(
    "refuses CONNECT and TRACE, which Fetch never sends",
    typecheck(async () => {
      const methods = createEndpointFetch<
        InferRoutes<{
          "/tunnel": typeof tunnel;
          "/loopback": typeof loopback;
        }>
      >();
      // @ts-expect-error Fetch refuses to send CONNECT
      await methods("/tunnel", { method: "CONNECT" });
      // @ts-expect-error Fetch refuses to send TRACE
      await methods("/loopback", { method: "trace" });
      // @ts-expect-error Fetch refuses to send TRACE
      await $fetch("/health", { method: "TRACE" });
      expectTypeOf(await $fetch("/health", { method: "options" })).toEqualTypeOf<{ ok: boolean }>();
    }),
  );

  it(
    "types plain handlers and method-less endpoints",
    typecheck(async () => {
      expectTypeOf(await $fetch("/health")).toEqualTypeOf<{ ok: boolean }>();
      expectTypeOf(await $fetch("/health", { method: "delete" })).toEqualTypeOf<{ ok: boolean }>();
      // @ts-expect-error GET sends no body
      await $fetch("/health", { body: { ok: true } });
      // @ts-expect-error unknown option
      await $fetch("/health", { prams: { id: 1 } });
    }),
  );

  it(
    "types every status with ignoreResponseError",
    typecheck(async () => {
      expectTypeOf(
        await $fetch("/projects/web/issues", {
          method: "POST",
          headers: { "x-tenant": "acme" },
          body: { title: "Bug" },
          ignoreResponseError: true,
        }),
      ).toEqualTypeOf<IssueWire | { message: string } | "" | HTTPErrorWire | UnhandledWire>();
    }),
  );

  it(
    "discriminates raw responses by status",
    typecheck(async () => {
      const res = await $fetch.raw("/projects/web/issues", {
        method: "POST",
        headers: { "x-tenant": "acme" },
        body: { title: "Bug" },
        ignoreResponseError: true,
      });
      expectTypeOf(res).toEqualTypeOf<
        | EndpointFetchResponse<201, IssueWire>
        | EndpointFetchResponse<404, { message: string }>
        | EndpointFetchResponse<409, "">
        | EndpointFetchResponse<400, HTTPErrorWire>
        | EndpointFetchResponse<415, HTTPErrorWire>
        | EndpointFetchResponse<500, UnhandledWire>
      >();
      if (res.status === 404)
        expectTypeOf(res._data).toEqualTypeOf<{ message: string } | undefined>();
    }),
  );

  it(
    "types raw statuses by responseType",
    typecheck(async () => {
      expectTypeOf(await $fetch("/events", { responseType: "stream" })).toEqualTypeOf<
        ReadableStream<Uint8Array>
      >();
      expectTypeOf(await $fetch("/events")).toEqualTypeOf<ReadableStream<Uint8Array>>();
      expectTypeOf(await $fetch("/events", { responseType: "text" })).toEqualTypeOf<string>();
      expectTypeOf(await $fetch("/health", { responseType: "text" })).toEqualTypeOf<string>();
      expectTypeOf(await $fetch("/blob")).toBeUnknown();
      expectTypeOf(await $fetch("/blob", { responseType: "blob" })).toEqualTypeOf<Blob>();
    }),
  );
});

describe("createEndpointFetch HEAD", () => {
  it(
    "types HEAD with the GET input and no response body",
    typecheck(async () => {
      expectTypeOf(
        await $fetch("/projects/web/issues/7", { method: "HEAD" }),
      ).toEqualTypeOf<undefined>();
      expectTypeOf(
        await $fetch("/projects/:id/issues/:number", {
          method: "head",
          routerParams: { id: "web", number: 7 },
        }),
      ).toEqualTypeOf<undefined>();
      expectTypeOf(
        await $fetch("/projects/web/issues", { method: "HEAD", query: { limit: 10 } }),
      ).toEqualTypeOf<undefined>();
      expectTypeOf(
        await $fetch("/projects/web/issues/new", { method: "HEAD" }),
      ).toEqualTypeOf<undefined>();
      // @ts-expect-error the GET query is required
      await $fetch("/projects/web/issues", { method: "HEAD" });
      // @ts-expect-error HEAD sends no body
      await $fetch("/projects/web/issues/7", { method: "HEAD", body: { a: 1 } });
      expectTypeOf(
        await $fetch("/events", { method: "HEAD", responseType: "stream" }),
      ).toEqualTypeOf<undefined>();
      expectTypeOf(await $fetch("/health", { method: "HEAD" })).toEqualTypeOf<undefined>();
      expectTypeOf(await $fetch("/files/a/b.txt", { method: "HEAD" })).toEqualTypeOf<undefined>();
    }),
  );

  it(
    "types raw HEAD responses per status with an empty body",
    typecheck(async () => {
      expectTypeOf(await $fetch.raw("/projects/web/issues/7", { method: "HEAD" })).toEqualTypeOf<
        EndpointFetchResponse<200, undefined>
      >();
      expectTypeOf(
        await $fetch.raw("/events", { method: "HEAD", ignoreResponseError: true }),
      ).toEqualTypeOf<
        | EndpointFetchResponse<200, undefined>
        | EndpointFetchResponse<404, undefined>
        | EndpointFetchResponse<500, undefined>
      >();
    }),
  );

  it(
    "refuses HEAD where no route answers GET",
    typecheck(async () => {
      // @ts-expect-error `/uploads` answers POST only
      await $fetch("/uploads", { method: "HEAD" });
      // @ts-expect-error `/search` answers QUERY only
      await $fetch("/search", { method: "HEAD" });
    }),
  );
});

const sku = defineEndpoint({ method: "GET", handler: () => "sku" as const });
const probe = defineEndpoint({
  get: {
    validate: { query: z.object({ full: z.literal("1") }) },
    handler: () => "full" as const,
  },
  head: {
    validate: { headers: z.object({ "x-probe": z.string() }) },
    handler: () => null,
  },
});
const postOnly = (name: string) => defineEndpoint({ method: "POST", handler: () => ({ name }) });
const getOnly = <const T extends string>(value: T) =>
  defineEndpoint({ method: "GET", handler: () => value });

type Precedence = InferRoutes<{
  "/c/search": typeof search;
  "/c/:sku": typeof sku;
  "/d/:a/:b": ReturnType<typeof getOnly<"param-param">>;
  "/d/s/:b": ReturnType<typeof postOnly>;
  "/d/:a/s": ReturnType<typeof getOnly<"param-static">>;
  "/d/:a/s/:c/t": ReturnType<typeof getOnly<"deep">>;
  "/w/:one": ReturnType<typeof postOnly>;
  "/w/**:rest": ReturnType<typeof getOnly<"wildcard">>;
  "/probe": typeof probe;
}>;

interface MethodRoutes {
  "/m/search": {
    "QUERY": EndpointOperation<typeof search, "/m/search", "QUERY">;
    "~registered": "QUERY";
  };
  "/m/old": { "~registered": "GET" };
  "/m/:sku": EndpointRoute<typeof sku, "/m/:sku">;
  "/m/:a/q": {
    "GET": EndpointOperation<ReturnType<typeof getOnly<"q">>, "/m/:a/q", "GET">;
    "~registered": "GET";
  };
  "/m/**:rest": EndpointRoute<ReturnType<typeof getOnly<"rest">>, "/m/**:rest">;
  "/h/:x": {
    "HEAD": EndpointOperation<typeof probe, "/h/:x", "HEAD">;
    "~registered": "HEAD";
  };
  "/h/s": {
    "GET": EndpointOperation<ReturnType<typeof getOnly<"s">>, "/h/s", "GET">;
    "~registered": "GET";
  };
}

describe("createEndpointFetch router precedence", () => {
  const p = createEndpointFetch<Precedence>();
  const m = createEndpointFetch<MethodRoutes>();

  it(
    "stops at a static record key, which answers its undeclared methods with a 405",
    typecheck(async () => {
      expectTypeOf(await p("/c/search", { method: "QUERY", body: { q: "bug" } })).toEqualTypeOf<
        IssueWire[]
      >();
      // @ts-expect-error `/c/search` is registered for every method and answers GET with a 405
      await p("/c/search");
      // @ts-expect-error `/c/search` answers QUERY only
      await p("/c/search", { method: "GET" });
      expectTypeOf(await p("/c/x")).toEqualTypeOf<"sku">();
      expectTypeOf(await p("/c/:sku", { routerParams: { sku: "search" } })).toEqualTypeOf<"sku">();
    }),
  );

  it(
    "prefers static segments over params at every depth",
    typecheck(async () => {
      expectTypeOf(await p("/d/x/y")).toEqualTypeOf<"param-param">();
      expectTypeOf(await p("/d/x/s")).toEqualTypeOf<"param-static">();
      expectTypeOf(await p("/d/s/y", { method: "POST" })).toEqualTypeOf<{ name: string }>();
      // @ts-expect-error `/d/s/:b` shadows `/d/:a/:b` and answers GET with a 405
      await p("/d/s/y");
      // @ts-expect-error `/d/s/:b` shadows `/d/:a/s` too
      await p("/d/s/s");
      expectTypeOf(await p("/d/x/s/y/t")).toEqualTypeOf<"deep">();
      expectTypeOf(await p("/d/s/s/y/t")).toEqualTypeOf<"deep">();
    }),
  );

  it(
    "prefers params over wildcards",
    typecheck(async () => {
      expectTypeOf(await p("/w/a", { method: "POST" })).toEqualTypeOf<{ name: string }>();
      // @ts-expect-error `/w/:one` shadows `/w/**:rest` and answers GET with a 405
      await p("/w/a");
      expectTypeOf(await p("/w/a/b")).toEqualTypeOf<"wildcard">();
    }),
  );

  it(
    "falls through a method-specific route that does not answer the method",
    typecheck(async () => {
      expectTypeOf(await m("/m/search", { method: "QUERY", body: { q: "bug" } })).toEqualTypeOf<
        IssueWire[]
      >();
      expectTypeOf(await m("/m/search")).toEqualTypeOf<"sku">();
      // @ts-expect-error `/m/:sku` is reached for POST and answers it with a 405
      await m("/m/search", { method: "POST" });
      // @ts-expect-error `/m/old` is registered for GET without an operation
      await m("/m/old");
      expectTypeOf(await m("/m/x/q")).toEqualTypeOf<"q">();
      // @ts-expect-error `/m/:a/q` answers GET only, `/m/**:rest` answers POST with a 405
      await m("/m/x/q", { method: "POST" });
      expectTypeOf(await m("/m/x/y")).toEqualTypeOf<"rest">();
    }),
  );

  it(
    "types HEAD where a key answering GET is reached, and refuses it where a shadowing key does not",
    typecheck(async () => {
      expectTypeOf(await p("/c/x", { method: "HEAD" })).toEqualTypeOf<undefined>();
      // @ts-expect-error `/c/search` is registered for every method and answers HEAD with a 405
      await p("/c/search", { method: "HEAD" });
      expectTypeOf(await p("/d/x/s", { method: "HEAD" })).toEqualTypeOf<undefined>();
      // @ts-expect-error `/d/s/:b` shadows `/d/:a/:b` and answers HEAD with a 405
      await p("/d/s/y", { method: "HEAD" });
      // @ts-expect-error `/w/:one` shadows `/w/**:rest` and answers HEAD with a 405
      await p("/w/a", { method: "HEAD" });
      expectTypeOf(await p("/w/a/b", { method: "HEAD" })).toEqualTypeOf<undefined>();
    }),
  );

  it(
    "types HEAD by an operation declaring it over the GET one",
    typecheck(async () => {
      expectTypeOf(
        await p("/probe", { method: "HEAD", headers: { "x-probe": "1" } }),
      ).toEqualTypeOf<undefined>();
      // @ts-expect-error the HEAD operation requires `x-probe`
      await p("/probe", { method: "HEAD" });
      expectTypeOf(await p("/probe", { query: { full: "1" } })).toEqualTypeOf<"full">();
    }),
  );

  it(
    "types HEAD by the first key registered for HEAD, GET or every method",
    typecheck(async () => {
      expectTypeOf(await m("/m/search", { method: "HEAD" })).toEqualTypeOf<undefined>();
      expectTypeOf(await m("/m/x/y", { method: "HEAD" })).toEqualTypeOf<undefined>();
      expectTypeOf(await m("/h/s")).toEqualTypeOf<"s">();
      expectTypeOf(await m("/h/s", { method: "HEAD" })).toEqualTypeOf<undefined>();
      expectTypeOf(
        await m("/h/x", { method: "HEAD", headers: { "x-probe": "1" } }),
      ).toEqualTypeOf<undefined>();
      // @ts-expect-error the HEAD operation of `/h/:x` requires `x-probe`
      await m("/h/x", { method: "HEAD" });
    }),
  );

  it(
    "types HEAD by a GET key reached before a key registered for every method",
    typecheck(async () => {
      expectTypeOf(await m("/m/x/q", { method: "HEAD" })).toEqualTypeOf<undefined>();
      expectTypeOf(
        await m("/m/:a/q", { method: "HEAD", routerParams: { a: "x" } }),
      ).toEqualTypeOf<undefined>();
      // @ts-expect-error `/m/old` is registered for GET without an operation
      await m("/m/old", { method: "HEAD" });
    }),
  );
});

describe("createEndpointFetch options", () => {
  it(
    "takes a raw fetch or a $fetch instance, never both",
    typecheck(async () => {
      const app = new H3();
      createEndpointFetch<Routes>({ fetch: app.request, retry: 0 });
      const instance = ofetch.create(
        {},
        { fetch: async (input, init) => app.request(input, init) },
      );
      createEndpointFetch<Routes>({ $fetch: instance, retry: 0 });
      // @ts-expect-error fetch and $fetch are exclusive
      createEndpointFetch<Routes>({ fetch: app.request, $fetch: ofetch });
      // @ts-expect-error $fetch is an ofetch instance
      createEndpointFetch<Routes>({ $fetch: app.request });
    }),
  );

  it(
    "takes a $fetch instance typed by its app, which declares no `native`",
    typecheck(async () => {
      const app = new H3();
      const nuxt = createEndpointFetch<Routes>({ $fetch: requestFetch, retry: 0 });
      expectTypeOf(nuxt).toEqualTypeOf<EndpointFetch<Routes>>();
      expectTypeOf(nuxt.native).toEqualTypeOf<typeof fetch>();
      // @ts-expect-error $fetch is an ofetch instance
      createEndpointFetch<Routes>({ $fetch: {} });
      // @ts-expect-error its `create` makes an ofetch instance
      createEndpointFetch<Routes>({ $fetch: { create: () => ({}) } });
      // @ts-expect-error fetch and $fetch are exclusive
      createEndpointFetch<Routes>({ fetch: app.request, $fetch: requestFetch });
    }),
  );
});

describe("EndpointRouterParams", () => {
  it("takes a stringable value or undefined by param name, never null", () => {
    expectTypeOf<{
      id: string;
      number: number;
      path: undefined;
    }>().toExtend<EndpointRouterParams>();
    expectTypeOf<EndpointRouterParams[string]>().toEqualTypeOf<
      { toString(): string } | undefined
    >();
    expectTypeOf<{ id: null }>().not.toExtend<EndpointRouterParams>();
  });
});

describe("createEndpointFetch without a type argument", () => {
  it(
    "types from the empty route registry, which accepts no path",
    typecheck(async () => {
      const empty = createEndpointFetch({ baseURL: "https://api.example.com" });
      expectTypeOf(empty).toEqualTypeOf<EndpointFetch<EndpointRoutes>>();
      expectTypeOf<keyof EndpointRoutes>().toEqualTypeOf<never>();
      // @ts-expect-error the registry holds no route
      await empty("/health");
    }),
  );
});

describe("createEndpointFetch over a generated route module", () => {
  const api = createEndpointFetch<NitroRoutes>();
  type Project = { id: string; name: string; createdAt: string };

  it(
    "types method files and method-less files",
    typecheck(async () => {
      expectTypeOf(await api("/api/projects/:id", { routerParams: { id: 1 } })).toEqualTypeOf<{
        id: string;
        name: string;
      }>();
      expectTypeOf(await api("/api/projects/web", { method: "DELETE" })).toEqualTypeOf<undefined>();
      expectTypeOf(await api("/api/projects", { query: { archived: true } })).toEqualTypeOf<
        Project[]
      >();
      expectTypeOf(
        await api("/api/projects", { method: "POST", body: { name: "Web" } }),
      ).toEqualTypeOf<Project>();
      expectTypeOf(await api("/api/health", { method: "PATCH" })).toEqualTypeOf<{ ok: boolean }>();
      expectTypeOf(await api("/api/files/a/b", { responseType: "blob" })).toEqualTypeOf<Blob>();
      // @ts-expect-error `/api/projects/:id` answers GET and DELETE
      await api("/api/projects/web", { method: "PUT" });
      // @ts-expect-error `/api/files/**:path` answers GET only
      await api("/api/files/a", { method: "POST" });
      expectTypeOf(await api("/api/projects/web", { method: "HEAD" })).toEqualTypeOf<undefined>();
      expectTypeOf(await api("/api/files/a/b", { method: "HEAD" })).toEqualTypeOf<undefined>();
    }),
  );
});

const echo = <const T extends string>(value: T) =>
  defineEndpoint({ method: "GET", handler: () => value });
const grammar = defineEndpoints({
  "/opt/:id?": echo("opt"),
  "/plus/:rest+": echo("plus"),
  "/star/:rest*": echo("star"),
  "/re/:id(\\d+)": echo("re"),
  "/re/list": echo("re-list"),
  "/mix/:name.:ext": echo("mix"),
  "/grp{/:x}?/end": echo("grp"),
  "/book{s}": echo("book"),
  "/img/*": echo("img"),
  "/f/:id/**": echo("f"),
  "/n/(\\d+)/:a": echo("n"),
  "/**/_payload.json": echo("payload"),
  "/p/:tenant": defineEndpoints({
    "/x/:id": defineEndpoint({
      method: "GET",
      validate: { params: z.object({ tenant: z.string(), id: z.coerce.number() }) },

      handler: () => "by-id" as const,
    }),
  }),
});

describe("createEndpointFetch rou3 route grammar", () => {
  const g = createEndpointFetch<InferRoutes<typeof grammar>>();

  it(
    "takes the params rou3 reads, unnamed captures included",
    typecheck(async () => {
      expectTypeOf(await g("/opt/:id?", { routerParams: {} })).toEqualTypeOf<"opt">();
      expectTypeOf(await g("/opt/:id?", { routerParams: { id: 1 } })).toEqualTypeOf<"opt">();
      expectTypeOf(await g("/star/:rest*", { routerParams: {} })).toEqualTypeOf<"star">();
      // @ts-expect-error `rest` is required
      await g("/plus/:rest+", { routerParams: {} });
      expectTypeOf(await g("/img/*", { routerParams: { 0: "a/b" } })).toEqualTypeOf<"img">();
      expectTypeOf(
        await g("/f/:id/**", { routerParams: { id: "x", 0: "a/b" } }),
      ).toEqualTypeOf<"f">();
      expectTypeOf(
        await g("/f/:id/**", { routerParams: { id: "x", _: "a/b" } }),
      ).toEqualTypeOf<"f">();
      expectTypeOf(await g("/f/:id/**", { routerParams: { id: "x" } })).toEqualTypeOf<"f">();
      expectTypeOf(
        await g("/n/(\\d+)/:a", { routerParams: { 0: 7, a: "b" } }),
      ).toEqualTypeOf<"n">();
      // @ts-expect-error `0` is required
      await g("/n/(\\d+)/:a", { routerParams: { a: "b" } });
      expectTypeOf(await g("/re/:id(\\d+)", { routerParams: { id: 12 } })).toEqualTypeOf<"re">();
      expectTypeOf(await g("/grp{/:x}?/end", { routerParams: {} })).toEqualTypeOf<"grp">();
      // @ts-expect-error a pattern with params takes them
      await g("/opt/:id?");
      expectTypeOf(await g("/book{s}", { routerParams: {} })).toEqualTypeOf<"book">();
      // @ts-expect-error a pattern is filled, even without params
      await g("/book{s}");
    }),
  );

  it(
    "takes the params of the full mounted key, its schema typing the keys it declares",
    typecheck(async () => {
      expectTypeOf(
        await g("/p/:tenant/x/:id", { routerParams: { tenant: "acme", id: 7 } }),
      ).toEqualTypeOf<"by-id">();
      // @ts-expect-error `tenant` is a param of the mounted key
      await g("/p/:tenant/x/:id", { routerParams: { id: 7 } });
      expectTypeOf(await g("/p/acme/x/7")).toEqualTypeOf<"by-id">();
    }),
  );

  it(
    "resolves concrete paths over the routes rou3 expands modifiers and groups into",
    typecheck(async () => {
      expectTypeOf(await g("/opt")).toEqualTypeOf<"opt">();
      expectTypeOf(await g("/opt/1")).toEqualTypeOf<"opt">();
      expectTypeOf(await g("/plus/a/b")).toEqualTypeOf<"plus">();
      // @ts-expect-error `:rest+` needs a segment
      await g("/plus");
      expectTypeOf(await g("/star")).toEqualTypeOf<"star">();
      expectTypeOf(await g("/star/a/b")).toEqualTypeOf<"star">();
      expectTypeOf(await g("/img")).toEqualTypeOf<"img">();
      expectTypeOf(await g("/img/a/b")).toEqualTypeOf<"img">();
      expectTypeOf(await g("/grp/end")).toEqualTypeOf<"grp">();
      expectTypeOf(await g("/grp/1/end")).toEqualTypeOf<"grp">();
      expectTypeOf(await g("/books")).toEqualTypeOf<"book">();
      expectTypeOf(await g("/re/list")).toEqualTypeOf<"re-list">();
    }),
  );

  it(
    "refuses a concrete path a regex or a mixed segment may reach",
    typecheck(async () => {
      // @ts-expect-error `/re/:id(\d+)` may or may not match it
      await g("/re/12");
      // @ts-expect-error `/mix/:name.:ext` may or may not match it
      await g("/mix/a.b");
      // @ts-expect-error `/n/(\d+)/:a` may or may not match it
      await g("/n/7/b");
      // @ts-expect-error `/**/_payload.json` matches from the end of the path
      await g("/a/_payload.json");
    }),
  );

  it("names the route a refused concrete path may reach and the way out, the path alone taken", () => {
    type PathOf<P extends string, M extends FetchMethodName = "GET"> = Parameters<
      typeof g<P, M>
    >[0];
    expectTypeOf<
      PathOf<"/re/12">
    >().toEqualTypeOf<"'/re/12' may or may not match '/re/:id(\\d+)': call the route with routerParams">();
    expectTypeOf<
      PathOf<"/mix/a.b", "POST">
    >().toEqualTypeOf<"'/mix/a.b' may or may not match '/mix/:name.:ext': call the route with routerParams">();
    expectTypeOf<
      PathOf<"/a/_payload.json">
    >().toEqualTypeOf<"'/a/_payload.json' may or may not match '/**/_payload.json': call the route with routerParams">();
    expectTypeOf<["/re/12"]>().not.toExtend<Parameters<typeof g<"/re/12">>>();
    expectTypeOf<[PathOf<"/re/12">]>().toExtend<Parameters<typeof g<"/re/12">>>();
    expectTypeOf<PathOf<"/re/list">>().toEqualTypeOf<"/re/list">();
  });

  it(
    "refuses a query or fragment in a concrete path",
    typecheck(async () => {
      // @ts-expect-error pass the query as `query`
      await g("/opt/1?a=b");
      // @ts-expect-error a fragment never reaches the server
      await g("/opt/1#top");
    }),
  );
});

const media = defineEndpoints({
  "/text": defineEndpoint({
    method: "POST",
    validate: { body: { "text/plain": z.string() } },

    handler: () => "text" as const,
  }),
  "/patch": defineEndpoint({
    method: "PATCH",
    validate: { body: { "application/merge-patch+json": z.object({ a: z.number() }) } },

    handler: () => "patch" as const,
  }),
  "/mixed": defineEndpoint({
    method: "POST",
    validate: {
      body: { "application/json": z.object({ a: z.number() }), "text/csv": z.string() },
    },

    handler: () => "mixed" as const,
  }),
  "/bin": defineEndpoint({
    method: "POST",
    raw: { body: { "application/octet-stream": true } },

    handler: () => "bin" as const,
  }),
  "/form": defineEndpoint({
    method: "POST",
    validate: { body: { "multipart/form-data": z.object({ name: z.string() }) } },

    handler: () => "form" as const,
  }),
  "/auth": defineEndpoint({
    method: "GET",
    validate: { headers: z.object({ "x-a": z.string(), "x-b": z.string().optional() }) },

    handler: () => "auth" as const,
  }),
  "/lit": defineEndpoint({
    method: "GET",
    validate: { headers: z.object({ "x-mode": z.enum(["null", "on"]) }) },

    handler: () => "lit" as const,
  }),
});

describe("createEndpointFetch request media types", () => {
  const f = createEndpointFetch<InferRoutes<typeof media>>();

  it(
    "requires the content-type of a body media type the serializer does not imply",
    typecheck(async () => {
      expectTypeOf(
        await f("/text", { method: "POST", headers: { "content-type": "text/plain" }, body: "hi" }),
      ).toEqualTypeOf<"text">();
      // @ts-expect-error the client would send the string as JSON
      await f("/text", { method: "POST", body: "hi" });
      expectTypeOf(
        await f("/patch", {
          method: "PATCH",
          headers: { "content-type": "application/merge-patch+json" },
          body: { a: 1 },
        }),
      ).toEqualTypeOf<"patch">();
      // @ts-expect-error the client would send application/json
      await f("/patch", { method: "PATCH", body: { a: 1 } });
      await f("/bin", {
        method: "POST",
        headers: { "content-type": "application/octet-stream" },
        body: new Blob(["x"]),
      });
      // @ts-expect-error a Blob type is not known to types
      await f("/bin", { method: "POST", body: new Blob(["x"]) });
    }),
  );

  it(
    "discriminates a body by its content-type",
    typecheck(async () => {
      await f("/mixed", { method: "POST", body: { a: 1 } });
      await f("/mixed", { method: "POST", headers: { "content-type": "text/csv" }, body: "a,b" });
      // @ts-expect-error a JSON body under text/csv
      await f("/mixed", {
        method: "POST",
        headers: { "content-type": "text/csv" },
        body: { a: 1 },
      });
      // @ts-expect-error a string body is sent as JSON, which the JSON schema rejects
      await f("/mixed", { method: "POST", body: "a,b" });
    }),
  );

  it(
    "takes form bodies without a content-type, their class implying it",
    typecheck(async () => {
      expectTypeOf(
        await f("/form", { method: "POST", body: new FormData() }),
      ).toEqualTypeOf<"form">();
    }),
  );

  it(
    "keeps the headers record open and takes a Headers instance where nothing is required",
    typecheck(async () => {
      await f("/auth", { headers: { "x-a": "1", "authorization": "Bearer t" } });
      // @ts-expect-error `x-a` is required
      await f("/auth", { headers: { authorization: "Bearer t" } });
      // @ts-expect-error a Headers instance cannot prove `x-a`
      await f("/auth", { headers: new Headers({ "x-a": "1" }) });
      await f("/form", { method: "POST", body: new FormData(), headers: new Headers() });
      // @ts-expect-error `undefined` is sent as the text "undefined"
      await f("/auth", { headers: { "x-a": undefined } });
      // @ts-expect-error `null` is sent as the text "null"
      await f("/auth", { headers: { "x-a": null } });
      // @ts-expect-error an extra header takes no undefined either
      await f("/auth", { headers: { "x-a": "1", "authorization": undefined } });
      await f("/lit", { headers: { "x-mode": null } });
    }),
  );
});

const errors = defineEndpoints({
  "/plain": defineEndpoint({ method: "GET", handler: () => "plain" as const }),
  "/query": defineEndpoint({
    method: "GET",
    validate: { query: z.object({ q: z.string() }), response: { 200: z.string(), 400: Problem } },

    handler: () => "",
  }),
  "/hooked": defineEndpoint({
    method: "POST",
    validate: { body: z.object({ a: z.number() }), onError: () => ({ status: 422 }) },

    handler: () => "hooked" as const,
  }),
  "/missing": defineEndpoint({
    method: "GET",
    validate: { response: { 404: Problem } },

    handler: () => ({ message: "" }),
  }),
});

describe("createEndpointFetch implicit statuses", () => {
  const e = createEndpointFetch<InferRoutes<typeof errors>>();

  it(
    "receives the errors the runtime answers on its own, a declared status winning",
    typecheck(async () => {
      expectTypeOf(await e.raw("/plain", { ignoreResponseError: true })).toEqualTypeOf<
        EndpointFetchResponse<"default", "plain"> | EndpointFetchResponse<500, UnhandledWire>
      >();
      expectTypeOf(
        await e.raw("/query", { query: { q: "" }, ignoreResponseError: true }),
      ).toEqualTypeOf<
        | EndpointFetchResponse<200, string>
        | EndpointFetchResponse<400, { message: string }>
        | EndpointFetchResponse<500, UnhandledWire>
      >();
      expectTypeOf(
        await e.raw("/hooked", { method: "POST", body: { a: 1 }, ignoreResponseError: true }),
      ).toEqualTypeOf<
        | EndpointFetchResponse<"default", "hooked">
        | EndpointFetchResponse<400, HTTPErrorWire>
        | EndpointFetchResponse<415, HTTPErrorWire>
        | EndpointFetchResponse<500, UnhandledWire>
      >();
      expectTypeOf(await e("/plain")).toEqualTypeOf<"plain">();
    }),
  );

  it(
    "resolves a route declaring no status below 400 to unknown",
    typecheck(async () => {
      expectTypeOf(await e("/missing")).toBeUnknown();
    }),
  );

  it(
    "refuses defaults and options that change what a call resolves to",
    typecheck(async () => {
      // @ts-expect-error a default would change every call's typing
      createEndpointFetch({ ignoreResponseError: true });
      // @ts-expect-error a default would change every call's typing
      createEndpointFetch({ responseType: "text" });
      // @ts-expect-error a default would change every call's typing
      createEndpointFetch({ parseResponse: (text: string) => text.length });
      // @ts-expect-error a default would change every call's typing
      createEndpointFetch({ $fetch: ofetch, ignoreResponseError: true });
      // @ts-expect-error a parser would change the call's typing
      await e("/plain", { parseResponse: (text: string) => text.length });
      expectTypeOf(await e("/plain", { responseType: "text" })).toEqualTypeOf<string>();
    }),
  );
});

interface HeadRoutes {
  "/x": {
    "GET": EndpointOperation<typeof sku, "/x", "GET">;
    "~registered": "GET" | "HEAD";
  };
}

describe("createEndpointFetch HEAD registrations", () => {
  it(
    "refuses HEAD where the route is registered for HEAD without a HEAD operation",
    typecheck(async () => {
      const h = createEndpointFetch<HeadRoutes>();
      expectTypeOf(await h("/x")).toEqualTypeOf<"sku">();
      // @ts-expect-error a HEAD handler without types answers HEAD, not the GET endpoint
      await h("/x", { method: "HEAD" });
    }),
  );
});

describe("createEndpointFetch redirects", () => {
  const Item = z.object({ id: z.number() });
  const Problem = z.object({ message: z.string() });
  const mixed = defineEndpoint({
    method: "GET",
    validate: { response: { 200: Item, 302: z.null(), 404: Problem } },

    handler: () => null,
  });
  const callback = defineEndpoint({
    method: "GET",
    validate: { response: { 302: z.null(), 400: Problem } },

    handler: () => null,
  });
  const conditional = defineEndpoint({
    method: "GET",
    validate: { response: { 200: Item, 304: z.null() } },

    handler: () => null,
  });
  type Routes = InferRoutes<{
    "/mixed": typeof mixed;
    "/callback": typeof callback;
    "/cond": typeof conditional;
  }>;
  const $fetch = createEndpointFetch<Routes>();

  it(
    "type the data of an operation declaring a redirect as unknown",
    typecheck(async () => {
      expectTypeOf(await $fetch("/mixed")).toEqualTypeOf<unknown>();
      expectTypeOf(await $fetch("/callback")).toEqualTypeOf<unknown>();
      expectTypeOf(await $fetch("/cond")).toEqualTypeOf<{ id: number } | undefined>();
    }),
  );

  it(
    "tell the raw responses apart by redirected and status",
    typecheck(async () => {
      const raw = await $fetch.raw("/mixed");
      if (!raw.redirected && raw.status === 200) {
        expectTypeOf(raw._data).toEqualTypeOf<{ id: number } | undefined>();
      }
      if (!raw.redirected && raw.status !== 200) {
        expectTypeOf(raw.status).toEqualTypeOf<302 | 0>();
        expectTypeOf(raw._data).toEqualTypeOf<unknown>();
      }
      if (raw.redirected) {
        expectTypeOf(raw.status).toEqualTypeOf<number>();
        expectTypeOf(raw._data).toEqualTypeOf<unknown>();
      }
      const all = await $fetch.raw("/mixed", { ignoreResponseError: true });
      if (!all.redirected && all.status === 404) {
        expectTypeOf(all._data).toEqualTypeOf<{ message: string } | undefined>();
      }
      const cb = await $fetch.raw("/callback");
      expectTypeOf(cb.status).toEqualTypeOf<number>();
      if (!cb.redirected) expectTypeOf(cb.status).toEqualTypeOf<302 | 0>();
      expectTypeOf((await $fetch.raw("/cond")).status).toEqualTypeOf<200 | 304>();
    }),
  );
});

describe("createEndpointFetch template literal paths", () => {
  const item = defineEndpoint({
    method: "GET",
    validate: { params: z.object({ id: z.string() }), response: z.object({ ok: z.boolean() }) },

    handler: () => ({ ok: true }),
  });
  const $fetch = createEndpointFetch<InferRoutes<{ "/items/:id/tags": typeof item }>>();
  const id: string = "a";

  it(
    "types a path whose holes the route's pattern also fits as a concrete path, without routerParams",
    typecheck(async () => {
      expectTypeOf(await $fetch(`/items/${id}/tags`)).toEqualTypeOf<{ ok: boolean }>();
      expectTypeOf(await $fetch("/items/:id/tags", { routerParams: { id } })).toEqualTypeOf<{
        ok: boolean;
      }>();
    }),
  );
});

describe("createEndpointFetch template literal paths reaching a static sibling", () => {
  const item = defineEndpoint({
    method: "GET",
    validate: { params: z.object({ id: z.string() }) },

    handler: () => "item" as const,
  });
  const any = defineEndpoint({ handler: () => "search" as const });
  const query = defineEndpoint({ method: "QUERY", handler: () => "query" as const });
  const $fetch = createEndpointFetch<
    InferRoutes<{
      "/c/search": typeof any;
      "/q/search": typeof query;
      "/c/:id": typeof item;
      "/q/:id": typeof item;
    }>
  >();
  const id: string = "a";

  it(
    "refuses a hole a static route of the method may also be",
    typecheck(async () => {
      // @ts-expect-error `${string}` may be `search`, which the method-less route answers
      await $fetch(`/c/${id}`);
      expectTypeOf(await $fetch("/c/mug")).toEqualTypeOf<"item">();
      expectTypeOf(await $fetch("/c/:id", { routerParams: { id } })).toEqualTypeOf<"item">();
    }),
  );

  it(
    "refuses it also for a static route of another method, which a record registers for every method",
    typecheck(async () => {
      // @ts-expect-error `${string}` may be `search`, which answers GET with a 405
      await $fetch(`/q/${id}`);
    }),
  );
});
