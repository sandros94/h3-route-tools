import {
  H3,
  HTTPError,
  defineHandler,
  getQuery,
  getRouterParams,
  noContent,
  redirect,
  serve,
} from "h3";
import { FetchError, ofetch } from "ofetch";
import { describe, expect, expectTypeOf, it } from "vitest";
import { z } from "zod";

import { defineEndpoint, getEndpointInput } from "../../../src/core/endpoint.ts";
import { createEndpointFetch } from "../../../src/core/fetch/client.ts";
import type {
  EndpointErrors,
  EndpointFetch,
  EndpointFetchResponse,
  EndpointRoutes,
  FetchMethodName,
} from "../../../src/core/fetch/client.ts";
import { defineEndpoints } from "../../../src/core/routes.ts";
import type { EndpointOperation, EndpointRoute, InferRoutes } from "../../../src/core/routes.ts";
import type {
  InvalidBodyErrorWire,
  TypedFormData,
  TypedSearchParams,
  ValidationErrorWire,
} from "../../../src/core/wire.ts";
import { defineNamedGet, sku } from "../fixtures/fetch-endpoints.ts";
import { Issue, NotFound } from "../fixtures/issue-api.ts";

const echoParams = defineEndpoint({ handler: (event) => getRouterParams(event) });
const kind = defineEndpoint({
  validate: { params: z.object({ kind: z.enum(["bug", "task"]) }) },

  handler: (event) => event.validated.params,
});

const issues = defineEndpoint({
  validate: { params: z.object({ id: z.string() }) },

  get: {
    validate: {
      query: z.object({ limit: z.coerce.number(), tags: z.array(z.string()).optional() }),
    },
    handler: (event) => event.validated,
  },
  post: {
    validate: {
      headers: z.object({ "x-tenant": z.string() }),
      body: z.object({ title: z.string() }),
      response: { 201: Issue, 404: NotFound, 409: z.null() },
    },
    handler: async (event) => {
      if (event.validated.params.id !== "web") {
        throw HTTPError.status(404, "Not Found", { message: "Project not found" });
      }

      event.res.status = 201;

      return { id: 1, title: (await event.validated.body()).title, createdAt: new Date(0) };
    },
  },
});

const issue = defineEndpoint({
  validate: { params: z.object({ id: z.string(), number: z.coerce.number() }) },

  get: { handler: (event) => event.validated.params },
  delete: {
    validate: { response: { 204: z.null() } },
    handler: (event) => {
      event.res.status = 204;
      return null;
    },
  },
});

const upload = defineEndpoint({
  method: "POST",
  validate: {
    body: {
      "multipart/form-data": z.object({ file: z.file(), note: z.string().optional() }),
      "application/x-www-form-urlencoded": z.object({ url: z.string() }),
    },
    response: z.union([
      z.object({ size: z.number(), note: z.string().optional() }),
      z.object({ url: z.string() }),
    ]),
  },

  handler: async (event) => {
    const body = await getEndpointInput(event).body();
    return "file" in body ? { size: body.file.size, note: body.note } : { url: body.url };
  },
});

const search = defineEndpoint({
  method: "QUERY",
  validate: { body: z.object({ q: z.string() }) },

  handler: async (event) => ({ method: event.req.method, body: await event.validated.body() }),
});

const anyJSON = defineEndpoint({
  method: ["POST", "PUT", "PATCH", "DELETE", "QUERY"],
  validate: { body: z.json() },

  handler: async (event) => ({
    type: event.req.headers.get("content-type"),
    body: await event.validated.body(),
  }),
});

const rawBody = defineEndpoint({
  handler: async (event) => ({
    type: event.req.headers.get("content-type"),
    text: await event.req.text(),
  }),
});

const echoHeaders = defineEndpoint({
  handler: (event) => Object.fromEntries(event.req.headers),
});

const anyMethod = defineEndpoint({
  handler: (event) => ({ method: event.req.method, query: getQuery(event) }),
});

const notes = defineEndpoint({
  method: "POST",
  validate: {
    body: z.object({
      text: z.string(),
      kind: z.enum(["idea", "bug"]),
      estimate: z.number().optional(),
      links: z.array(z.string().nullable()).optional(),
      tags: z.array(z.string()).optional(),
    }),
  },

  handler: (event) => event.validated.body(),
});

const reminders = defineEndpoint({
  method: "POST",
  validate: { body: z.object({ at: z.date() }) },

  handler: async (event) => (await event.validated.body()).at.toISOString(),
});

const tagged = defineEndpoint({
  method: "GET",
  validate: { query: z.object({ tag: z.union([z.string(), z.array(z.string())]).optional() }) },

  handler: (event) => event.validated.query,
});

const flags = defineEndpoint({
  method: "GET",
  validate: {
    query: z.object({ draft: z.literal("true").optional(), q: z.literal("").optional() }),
  },

  handler: (event) => event.validated.query,
});

const upperHeaders = defineEndpoint({
  method: "GET",
  validate: { headers: z.object({ "X-Tenant": z.string() }) },

  handler: () => null,
});

const serialized = defineEndpoint({
  method: "GET",

  handler: () => ({
    id: 1,
    note: undefined,
    run: () => {},
    tag: Symbol("tag"),
    user: { createdAt: new Date(0), tags: ["a"] },
    map: new Map([["a", 1]]),
    set: new Set(["a"]),
    tuple: [new Date(0), () => {}, 1] as [Date, () => void, number],
    callbacks: [() => {}],
    entries: ["a", () => {}] as (string | (() => void))[],
  }),
});

const endpoints = defineEndpoints({
  "/echo/:id/**:path": echoParams,
  "/projects/:id/issues": issues,
  "/projects/:id/issues/:number": issue,
  "/uploads": upload,
  "/search": search,
  "/any": anyMethod,
  "/headers": echoHeaders,
  "/json": anyJSON,
  "/raw": rawBody,
  "/all/**": echoParams,
  "/optional/:id?": echoParams,
  "/notes": notes,
  "/reminders": reminders,
  "/tagged": tagged,
  "/flags": flags,
  "/upper-headers": upperHeaders,
  "/serialized": serialized,
  "/kinds/:kind": kind,
});

const app = new H3().register(endpoints);

const $fetch = createEndpointFetch<Routes>({ fetch: app.request, retry: 0 });
const untypedFetch = $fetch as unknown as UntypedFetch;

const apiIssues = defineEndpoint({
  validate: { params: z.object({ id: z.string() }) },

  get: {
    validate: {
      query: z.object({ limit: z.coerce.number(), tags: z.array(z.string()).optional() }),
      response: z.array(Issue),
    },
    handler: () => [{ id: 1, title: "Bug", createdAt: new Date(0) }],
  },
  post: {
    validate: {
      headers: z.object({ "x-tenant": z.string() }),
      body: z.object({ title: z.string() }),
      response: { 201: Issue, 404: NotFound, 409: z.null() },
    },
    handler: async (event) => {
      event.res.status = 201;
      return { id: 2, title: (await event.validated.body()).title, createdAt: new Date(0) };
    },
  },
});
const apiNewIssue = defineEndpoint({
  method: "GET",
  validate: { response: z.object({ template: z.string() }) },

  handler: () => ({ template: "Title" }),
});
const apiIssue = defineEndpoint({
  validate: { params: z.object({ id: z.string(), number: z.coerce.number() }) },

  get: {
    validate: { response: Issue },
    handler: (event) => ({
      id: event.validated.params.number,
      title: "Bug",
      createdAt: new Date(0),
    }),
  },
  delete: {
    validate: { response: { 204: z.null() } },
    handler: (event) => {
      event.res.status = 204;
      return null;
    },
  },
});
const apiUpload = defineEndpoint({
  method: "POST",
  validate: {
    body: {
      "multipart/form-data": z.object({ file: z.file(), note: z.string().optional() }),
      "application/x-www-form-urlencoded": z.object({ url: z.string() }),
    },
    response: { 201: z.object({ size: z.number() }) },
  },

  handler: async (event) => {
    const body = await getEndpointInput(event).body();
    event.res.status = 201;
    return { size: "file" in body ? body.file.size : body.url.length };
  },
});
const apiSearch = defineEndpoint({
  method: "QUERY",
  validate: { body: z.object({ q: z.string() }), response: z.array(Issue) },

  handler: async (event) => [
    { id: 1, title: (await event.validated.body()).q, createdAt: new Date(0) },
  ],
});
const apiEvents = defineEndpoint({
  method: "GET",
  validate: { response: { 404: NotFound } },
  raw: { response: { 200: { "text/event-stream": true } } },

  handler: () => new Response("data: hi\n\n", { headers: { "content-type": "text/event-stream" } }),
});
const apiTunnel = defineEndpoint({ method: "CONNECT", handler: () => null });
const apiLoopback = defineEndpoint({ method: "TRACE", handler: () => null });
const apiFiles = defineEndpoint({ handler: () => "file" as const });
const apiHealth = defineHandler(() => ({ ok: true }));
const apiBlob = defineEndpoint({ method: "GET", handler: () => new Blob(["x"]) });

/** Serves the routes of {@link APIRoutes}, each on every method, in the order they declare. */
const apiApp = new H3({ silent: true })
  .all("/projects/:id/issues", apiIssues)
  .all("/projects/:id/issues/new", apiNewIssue)
  .all("/projects/:id/issues/:number", apiIssue)
  .all("/uploads", apiUpload)
  .all("/search", apiSearch)
  .all("/events", apiEvents)
  .all("/files/**:path", apiFiles)
  .all("/assets/**", apiFiles)
  .all("/health", apiHealth)
  .all("/blob", apiBlob)
  .all("/optional/:id?", apiFiles)
  .all("/catch/:path(.*)", apiFiles);

const apiFetch = createEndpointFetch<APIRoutes>({ fetch: apiApp.request, retry: 0 });

type Routes = InferRoutes<typeof endpoints>;

/** The routes {@link apiApp} serves. */
type APIRoutes = InferRoutes<{
  "/projects/:id/issues": typeof apiIssues;
  "/projects/:id/issues/new": typeof apiNewIssue;
  "/projects/:id/issues/:number": typeof apiIssue;
  "/uploads": typeof apiUpload;
  "/search": typeof apiSearch;
  "/events": typeof apiEvents;
  "/files/**:path": typeof apiFiles;
  "/assets/**": typeof apiFiles;
  "/health": typeof apiHealth;
  "/blob": typeof apiBlob;
  "/optional/:id?": typeof apiFiles;
  "/catch/:path(.*)": typeof apiFiles;
}>;

type IssueWire = { id: number; title: string; createdAt: string };

type UploadWire = { size: number; note?: string } | { url: string };

/** What `/raw` answers: the content type and the text of the body it receives. */
type RawWire = { type: string | null; text: string };

/** What Fetch throws for a GET or HEAD request with a body. */
const GET_BODY = "Request with GET/HEAD method cannot have body";

/** What Fetch throws for a method it never sends. */
const FORBIDDEN_METHOD = /'(CONNECT|TRACE)' HTTP method is unsupported/;

type HTTPErrorWire = {
  status: number;
  statusText?: string;
  message: string;
  data?: unknown;
  unhandled?: boolean;
};

type UnhandledWire = Omit<HTTPErrorWire, "message"> & { message?: string };

/** The client of a typed `createEndpointFetch`, called with input its types refuse. */
type UntypedFetch = (path: string, options?: object) => Promise<unknown>;

describe("createEndpointFetch", () => {
  it("fills a route pattern, encoding its params and keeping the slashes of a wildcard, refusing a missing param", async () => {
    const filled = await $fetch("/projects/:id/issues/:number", {
      routerParams: { id: "web", number: 7 },
    });

    expect(
      await $fetch("/echo/:id/**:path", { routerParams: { id: "a b", path: "x y/z.txt" } }),
    ).toEqual({ id: "a%20b", path: "x%20y/z.txt" });
    expect(filled).toEqual({ id: "web", number: 7 });
    expectTypeOf(filled).toEqualTypeOf<{ id: string; number: number }>();
    expect(
      await $fetch("/projects/:id/issues/:number", {
        // @ts-expect-error `other` is no param of the route, which the client leaves out
        routerParams: { id: "web", number: 7, other: "x" },
      }),
    ).toEqual({ id: "web", number: 7 });
    // @ts-expect-error routerParams are required on a pattern, sent as a concrete path without them
    expect(await readStatus($fetch("/projects/:id/issues/:number"))).toBe(400);
    expect(
      await $fetch("/projects/:id/issues/:number", { routerParams: { id: 42, number: "7" } }),
    ).toEqual({ id: "42", number: 7 });
    await expect(
      // @ts-expect-error 'number' is missing
      $fetch("/projects/:id/issues/:number", { routerParams: { id: "web" } }),
    ).rejects.toThrow(new TypeError("Missing param 'number' for '/projects/:id/issues/:number'"));

    const bug = await $fetch("/kinds/:kind", { routerParams: { kind: "bug" } });

    expect(bug).toEqual({ kind: "bug" });
    expectTypeOf(bug).toEqualTypeOf<{ kind: "bug" | "task" }>();
    expect(
      // @ts-expect-error `epic` is no kind the params schema accepts
      await readStatus($fetch("/kinds/:kind", { routerParams: { kind: "epic" } })),
    ).toBe(400);
  });

  it("sends a concrete path as is, encoded separators included", async () => {
    const issue = await $fetch("/projects/web/issues/7");
    const echoed = await $fetch("/echo/a%2Fb/c");

    expect(issue).toEqual({ id: "web", number: 7 });
    expectTypeOf(issue).toEqualTypeOf<{ id: string; number: number }>();
    expect(echoed).toEqual({ id: "a%2Fb", path: "c" });
    expectTypeOf(echoed).toEqualTypeOf<Record<string, string>>();
  });

  it("takes undefined to leave an optional param out, refusing null for any param", async () => {
    expect(await $fetch("/optional/:id?", { routerParams: { id: undefined } })).toEqual({});
    expect(await $fetch("/optional/:id?", { routerParams: { id: "a" } })).toEqual({ id: "a" });
    await expect(
      // @ts-expect-error null is no param value
      $fetch("/optional/:id?", { routerParams: { id: null } }),
    ).rejects.toThrow(/^Invalid param 'id' for '\/optional\/:id\?': null/);
    await expect(
      // @ts-expect-error null is no param value
      $fetch("/projects/:id/issues/:number", { routerParams: { id: null, number: 7 } }),
    ).rejects.toThrow(/^Invalid param 'id' for '\/projects\/:id\/issues\/:number': null/);
    await expect(
      // @ts-expect-error null is no param value
      $fetch("/echo/:id/**:path", { routerParams: { id: "x", path: null } }),
    ).rejects.toThrow(/^Invalid param 'path' for '\/echo\/:id\/\*\*:path': null/);
    await expect(
      // @ts-expect-error null is no param value
      $fetch("/projects/:id/issues", { routerParams: { id: null }, query: { limit: 1 } }),
    ).rejects.toThrow(/^Invalid param 'id' for '\/projects\/:id\/issues': null/);
    await expect(
      // @ts-expect-error a required param takes no undefined
      $fetch("/projects/:id/issues/:number", { routerParams: { id: undefined, number: 7 } }),
    ).rejects.toThrow(new TypeError("Missing param 'id' for '/projects/:id/issues/:number'"));
  });

  it("refuses an empty or dot segment value", async () => {
    for (const id of [".", "..", ""]) {
      await expect(
        $fetch("/projects/:id/issues/:number", { routerParams: { id, number: 7 } }),
      ).rejects.toThrow(
        new TypeError(
          `Invalid param 'id' for '/projects/:id/issues/:number': ${JSON.stringify(id)} is an empty or dot segment`,
        ),
      );
    }
  });

  it.each(["a/b", "a\\b", "/", "\\"])("refuses the single-segment value %j", async (id) => {
    await expect(
      $fetch("/projects/:id/issues/:number", { routerParams: { id, number: 7 } }),
    ).rejects.toThrow(/Invalid param 'id' for '\/projects\/:id\/issues\/:number': .* separator/);
  });

  it.each(["a/../b", "./a", "a/.", "a//b", "", "a\\b"])(
    "refuses the wildcard value %j",
    async (path) => {
      await expect(
        $fetch("/echo/:id/**:path", { routerParams: { id: "x", path } }),
      ).rejects.toThrow(TypeError);
    },
  );

  it("refuses and throws on an unnamed wildcard in the path, sending a concrete path it matches", async () => {
    expect(await $fetch("/all/a/b")).toEqual({ 0: "a/b", _: "a/b" });
    await expect(
      // @ts-expect-error an unnamed wildcard has no pattern form
      $fetch("/all/**"),
    ).rejects.toThrow(
      new TypeError(
        "'/all/**' has an unnamed wildcard: fill it with routerParams, or call a concrete path",
      ),
    );
  });

  it("resolves a concrete path, static before dynamic, refusing one no route matches", async () => {
    const issueNumber = 7 as number;
    const issue = await apiFetch(`/projects/web/issues/${issueNumber}`);
    const template = await apiFetch("/projects/web/issues/new");
    const file = await apiFetch("/files/a/b.txt");
    const asset = await apiFetch("/assets/a/b.png");

    expect(issue).toEqual({ id: 7, title: "Bug", createdAt: new Date(0).toISOString() });
    expectTypeOf(issue).toEqualTypeOf<IssueWire>();
    expect(template).toEqual({ template: "Title" });
    expectTypeOf(template).toEqualTypeOf<{ template: string }>();
    expect(file).toBe("file");
    expectTypeOf(file).toEqualTypeOf<"file">();
    expect(asset).toBe("file");
    expectTypeOf(asset).toEqualTypeOf<"file">();
    expect(
      // @ts-expect-error `/projects/:id/issues/new` answers DELETE with a 405
      await readStatus(apiFetch("/projects/web/issues/new", { method: "DELETE" })),
    ).toBe(405);
    expect(
      // @ts-expect-error routerParams belong to a pattern, a concrete path has none to fill
      await apiFetch("/projects/web/issues/7", { routerParams: { id: "web" } }),
    ).toEqual(issue);
    // @ts-expect-error no route matches
    expect(await readStatus(apiFetch("/nope"))).toBe(404);
    // @ts-expect-error a named wildcard needs one segment
    expect(await readStatus(apiFetch("/files"))).toBe(404);
    // @ts-expect-error an unnamed wildcard has no pattern form
    await expect(apiFetch("/assets/**")).rejects.toThrow(TypeError);
  });

  it("resolves nitro's catch-all, which also matches its bare prefix", async () => {
    for (const path of ["/catch/a/b", "/catch", "/catch/"] as const) {
      const file = await apiFetch(path);

      expect(file).toBe("file");
      expectTypeOf(file).toEqualTypeOf<"file">();
    }

    const filled = await apiFetch("/catch/:path(.*)", { routerParams: { path: "a/b" } });

    expect(filled).toBe("file");
    expectTypeOf(filled).toEqualTypeOf<"file">();
    expect(await apiFetch("/catch/:path(.*)", { routerParams: {} })).toBe("file");
    expectTypeOf<keyof APIRoutes["/catch/:path(.*)"]["*"]["params"]>().toEqualTypeOf<"path">();
    expectTypeOf<{}>().toExtend<APIRoutes["/catch/:path(.*)"]["*"]["params"]>();
  });

  it("serializes the query, arrays as repeated keys, typed by the GET input", async () => {
    const expected = { params: { id: "web" }, query: { limit: 10, tags: ["a", "b"] } };

    expect(
      await $fetch("/projects/web/issues", { query: { limit: 10, tags: ["a", "b"] } }),
    ).toEqual(expected);
    expect(
      await $fetch("/projects/web/issues", { query: { limit: "10", tags: ["a", "b"] } }),
    ).toEqual(expected);
    expect(
      await readStatus(
        // @ts-expect-error one value arrives as a string, which the array schema refuses
        $fetch("/projects/web/issues", { query: { limit: 10, tags: ["a"] } }),
      ),
    ).toBe(400);
    // @ts-expect-error `limit` is required
    expect(await readStatus($fetch("/projects/web/issues", { query: {} }))).toBe(400);
    // @ts-expect-error the query is required
    expect(await readStatus($fetch("/projects/web/issues"))).toBe(400);
  });

  it("takes a scalar-or-array query value as one string or a list of any length", async () => {
    const listed: string[] = ["a", "b", "c"];
    const calls = [
      await $fetch("/tagged", { query: { tag: "a" } }),
      await $fetch("/tagged", { query: { tag: ["a", "b"] } }),
      await $fetch("/tagged", { query: { tag: [] } }),
      await $fetch("/tagged", { query: {} }),
      await $fetch("/tagged", { query: { tag: listed } }),
    ];

    expect(calls).toEqual([{ tag: "a" }, { tag: ["a", "b"] }, {}, {}, { tag: ["a", "b", "c"] }]);
    expectTypeOf(calls).toEqualTypeOf<{ tag?: string | string[] }[]>();
  });

  it("sends true and null as the query text the schema reads, null as an empty value", async () => {
    const flagged = await $fetch("/flags", { query: { draft: true, q: null } });

    expect(flagged).toEqual({ draft: "true", q: "" });
    expectTypeOf(flagged).toEqualTypeOf<{ draft?: "true"; q?: "" }>();
    expect(
      // @ts-expect-error null arrives as an empty value, which `draft` refuses
      await readStatus($fetch("/flags", { query: { draft: null } })),
    ).toBe(400);
  });

  it("sends JSON bodies and headers, typed by the operation of the method", async () => {
    const created = await $fetch("/projects/:id/issues", {
      method: "post",
      routerParams: { id: "web" },
      headers: { "x-tenant": "acme" },
      body: { title: "Bug" },
    });

    expect(created).toEqual({ id: 1, title: "Bug", createdAt: new Date(0).toISOString() });
    expectTypeOf(created).toEqualTypeOf<IssueWire>();
    expect(
      await $fetch("/projects/web/issues", {
        method: "POST",
        headers: { "x-tenant": 1 },
        body: { title: "Bug" },
      }),
    ).toMatchObject({ title: "Bug" });
    expect(
      // @ts-expect-error header names reach the schema lowercase
      await readStatus($fetch("/upper-headers", { headers: { "X-Tenant": "acme" } })),
    ).toBe(400);
    expect(
      // @ts-expect-error `x-tenant` is required
      await readStatus($fetch("/projects/web/issues", { method: "POST", body: { title: "Bug" } })),
    ).toBe(400);
    expect(
      await readStatus(
        $fetch("/projects/web/issues", {
          method: "POST",
          headers: { "x-tenant": "acme" },
          // @ts-expect-error title is a string
          body: { title: 1 },
        }),
      ),
    ).toBe(400);
    expect(
      await readStatus(
        // @ts-expect-error the body is required
        $fetch("/projects/web/issues", { method: "POST", headers: { "x-tenant": "acme" } }),
      ),
    ).toBe(400);
  });

  it("answers the methods of each route, case-insensitively, the GET input in its query and ofetch's params merged into it", async () => {
    const list = [{ id: 1, title: "Bug", createdAt: new Date(0).toISOString() }];
    const put = await apiFetch("/files/a", { method: "PUT" });
    const merged = await $fetch("/projects/web/issues", {
      query: { limit: 1 },
      params: { limit: 2, tags: ["a", "b"] },
    });
    const health = await apiFetch("/health", { params: { a: 1 } });

    expect(put).toBe("file");
    expectTypeOf(put).toEqualTypeOf<"file">();
    expect(merged).toEqual({ params: { id: "web" }, query: { limit: 1, tags: ["a", "b"] } });
    expectTypeOf(merged).toEqualTypeOf<{
      params: { id: string };
      query: { limit: number; tags?: string[] };
    }>();
    expect(health).toEqual({ ok: true });
    expectTypeOf(health).toEqualTypeOf<{ ok: boolean }>();
    // @ts-expect-error `/uploads` answers POST only
    expect(await readStatus(apiFetch("/uploads"))).toBe(405);
    expect(
      // @ts-expect-error `/projects/web/issues/7` answers GET and DELETE
      await readStatus(apiFetch("/projects/web/issues/7", { method: "PATCH" })),
    ).toBe(405);
    expect(
      // @ts-expect-error unknown query key, which the schema strips
      await apiFetch("/projects/web/issues", { query: { limit: 1, page: 2 } }),
    ).toEqual(list);
    expect(
      // @ts-expect-error ofetch's `params` is typed like the query
      await apiFetch("/projects/web/issues", { query: { limit: 1 }, params: { page: 2 } }),
    ).toEqual(list);
  });

  it("sends form-data and urlencoded bodies by their class", async () => {
    const form: TypedFormData<{ file: Blob; note: string }> = new FormData();
    form.append("file", new Blob(["hello"]), "hello.txt");
    form.append("note", "hi");
    const searchParams: TypedSearchParams<{ url: string }> = new URLSearchParams({
      url: "https://h3.dev",
    });

    const uploaded = await $fetch("/uploads", { method: "POST", body: form });
    const linked = await $fetch("/uploads", { method: "POST", body: searchParams });

    expect(uploaded).toEqual({ size: 5, note: "hi" });
    expectTypeOf(uploaded).toEqualTypeOf<UploadWire>();
    expect(linked).toEqual({ url: "https://h3.dev" });
    expectTypeOf(linked).toEqualTypeOf<UploadWire>();
    expect(
      // @ts-expect-error `/uploads` takes no JSON body
      await readStatus($fetch("/uploads", { method: "POST", body: { url: "x" } })),
    ).toBe(415);

    const named: TypedFormData<{ file: string }> = new FormData();
    named.append("file", "hello.txt");

    const repeated: TypedSearchParams<{ url: string[] }> = new URLSearchParams([
      ["url", "a"],
      ["url", "b"],
    ]);

    // @ts-expect-error a file field takes a Blob
    expect(await readStatus($fetch("/uploads", { method: "POST", body: named }))).toBe(400);
    // @ts-expect-error a repeated key arrives as an array, which `url` refuses
    expect(await readStatus($fetch("/uploads", { method: "POST", body: repeated }))).toBe(400);
  });

  it("sends a repeated form field as an array, refusing a file in a urlencoded body", async () => {
    const forms = defineEndpoints({
      "/tags": defineEndpoint({
        method: "POST",
        validate: {
          body: {
            "multipart/form-data": z.object({ tags: z.array(z.string()) }),
            "application/x-www-form-urlencoded": z.object({
              tags: z.array(z.string()),
              file: z.file().optional(),
            }),
          },
        },

        handler: async (event) => (await getEndpointInput(event).body()).tags,
      }),
    });
    const formsFetch = createEndpointFetch<InferRoutes<typeof forms>>({
      fetch: new H3().register(forms).request,
      retry: 0,
    });
    const tags = [
      ["tags", "a"],
      ["tags", "b"],
    ];
    const form: TypedFormData<{ tags: [string, string] }> = new FormData();
    for (const [name, value] of tags) form.append(name!, value!);
    const searchParams: TypedSearchParams<{ tags: [string, string] }> = new URLSearchParams(tags);
    const withFile: TypedSearchParams<{ tags: [string, string]; file: Blob }> = new URLSearchParams(
      [...tags, ["file", "a.txt"]],
    );

    const calls = [
      await formsFetch("/tags", { method: "POST", body: form }),
      await formsFetch("/tags", { method: "POST", body: searchParams }),
    ];

    expect(calls).toEqual([
      ["a", "b"],
      ["a", "b"],
    ]);
    expectTypeOf(calls).toEqualTypeOf<string[][]>();
    expect(
      // @ts-expect-error a urlencoded body carries no file, so the file field arrives as text
      await readStatus(formsFetch("/tags", { method: "POST", body: withFile })),
    ).toBe(400);
  });

  it.each(["POST", "PUT", "PATCH", "DELETE"] as const)(
    "sends an object or array body as JSON with %s, as ofetch does",
    async (method) => {
      for (const body of [[], {}, { a: [1, "x"] }]) {
        expect(await untypedFetch("/json", { method, body })).toEqual({
          type: "application/json",
          body,
        });
      }
    },
  );

  it("sends the JSON of toJSON() values and undefined list items as null, as JSON.stringify does", async () => {
    const sent = await $fetch("/notes", {
      method: "POST",
      body: {
        text: new Date(0),
        kind: { toJSON: () => "idea" as const },
        links: [undefined, new URL("https://h3.dev")],
      },
    });

    expect(sent).toEqual({
      text: "1970-01-01T00:00:00.000Z",
      kind: "idea",
      links: [null, "https://h3.dev/"],
    });
    expect(
      await readStatus(
        $fetch("/notes", {
          method: "POST",
          // @ts-expect-error a Date's JSON is no `kind`
          body: { text: "a", kind: new Date(0) },
        }),
      ),
    ).toBe(400);
    expect(
      await readStatus(
        $fetch("/notes", {
          method: "POST",
          // @ts-expect-error `estimate` is a number
          body: { text: "a", kind: "bug", estimate: "1" },
        }),
      ),
    ).toBe(400);
    expect(
      await readStatus(
        $fetch("/notes", {
          method: "POST",
          // @ts-expect-error an undefined list item is sent as null, which `tags` refuses
          body: { text: "a", kind: "bug", tags: [undefined] },
        }),
      ),
    ).toBe(400);
    expect(
      await readStatus(
        // @ts-expect-error JSON never parses into a Date
        $fetch("/reminders", { method: "POST", body: { at: new Date(0) } }),
      ),
    ).toBe(400);
  });

  it("receives a response after a JSON round trip, typed as JSON.parse returns it", async () => {
    const received = await $fetch("/serialized");

    expect(received).toEqual({
      id: 1,
      user: { createdAt: "1970-01-01T00:00:00.000Z", tags: ["a"] },
      map: {},
      set: {},
      tuple: ["1970-01-01T00:00:00.000Z", null, 1],
      callbacks: [null],
      entries: ["a", null],
    });
    expectTypeOf(received).toEqualTypeOf<{
      id: 1;
      user: { createdAt: string; tags: ["a"] };
      map: Record<string, never>;
      set: Record<string, never>;
      tuple: [string, null, number];
      callbacks: [null];
      entries: (string | null)[];
    }>();
  });

  it("sends a string body as is with an application/json content type, as ofetch does", async () => {
    const sent = await $fetch("/raw", { method: "POST", body: "hi" });

    expect(sent).toEqual({ type: "application/json", text: "hi" });
    expectTypeOf(sent).toEqualTypeOf<RawWire>();
  });

  it("hands a falsy body to fetch untouched, as ofetch does", async () => {
    const sent = await $fetch("/raw", { method: "POST", body: null });

    expect(sent).toEqual({ type: null, text: "" });
    expectTypeOf(sent).toEqualTypeOf<RawWire>();
    expect(
      // @ts-expect-error a number is no body Fetch takes, which it sends as its text
      await $fetch("/raw", { method: "POST", body: 0 }),
    ).toEqual({ type: "text/plain;charset=UTF-8", text: "0" });
  });

  it("hands a QUERY body to fetch as given, as ofetch does, a stream with the duplex the call sets", async () => {
    const calls = [
      await $fetch("/raw", {
        method: "QUERY",
        body: '{"q":"bug"}',
        headers: { "content-type": "application/json" },
      }),
      await $fetch("/raw", { method: "QUERY", body: new URLSearchParams({ q: "bug" }) }),
      await $fetch("/raw", {
        method: "QUERY",
        body: new Blob(["x"]).stream(),
        headers: { "content-type": "text/plain" },
        duplex: "half",
      }),
    ];

    expect(calls).toEqual([
      { type: "application/json", text: '{"q":"bug"}' },
      { type: "application/x-www-form-urlencoded;charset=UTF-8", text: "q=bug" },
      { type: "text/plain", text: "x" },
    ]);
    expectTypeOf(calls).toEqualTypeOf<RawWire[]>();
    expect(
      // @ts-expect-error ofetch serializes no QUERY body, so fetch sends an object as its text
      await $fetch("/raw", { method: "QUERY", body: { q: "bug" } }),
    ).toEqual({ type: "text/plain;charset=UTF-8", text: "[object Object]" });
  });

  it("sends a QUERY JSON body as its text under its content-type, refusing a QUERY route without the method", async () => {
    const found = await apiFetch("/search", {
      method: "QUERY",
      body: JSON.stringify({ q: "bug" }),
      headers: { "content-type": "application/json" },
    });

    expect(found).toEqual([{ id: 1, title: "bug", createdAt: new Date(0).toISOString() }]);
    expectTypeOf(found).toEqualTypeOf<IssueWire[]>();
    expect(
      await readStatus(
        // @ts-expect-error ofetch serializes no QUERY body, so fetch sends an object as text, which the route refuses
        apiFetch("/search", { method: "QUERY", body: { q: "bug" } }),
      ),
    ).toBe(415);
    // @ts-expect-error `/search` answers QUERY only
    expect(await readStatus(apiFetch("/search"))).toBe(405);
  });

  it("sends an object body as urlencoded text under that content type, as ofetch does", async () => {
    const sent = await $fetch("/raw", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: { url: "https://h3.dev" },
    });

    expect(sent).toEqual({
      type: "application/x-www-form-urlencoded",
      text: "url=https%3A%2F%2Fh3.dev",
    });
    expectTypeOf(sent).toEqualTypeOf<RawWire>();
  });

  it("answers any method on a plain handler, refusing a body on GET and unknown options", async () => {
    const health = await apiFetch("/health");
    const deleted = await apiFetch("/health", { method: "delete" });

    expect(health).toEqual({ ok: true });
    expectTypeOf(health).toEqualTypeOf<{ ok: boolean }>();
    expect(deleted).toEqual({ ok: true });
    expectTypeOf(deleted).toEqualTypeOf<{ ok: boolean }>();
    // @ts-expect-error GET sends no body, which Fetch refuses
    await expect(apiFetch("/health", { body: { ok: true } })).rejects.toThrow(GET_BODY);
    // @ts-expect-error unknown option, which ofetch ignores
    expect(await apiFetch("/health", { prams: { id: 1 } })).toEqual({ ok: true });
  });

  it("refuses CONNECT and TRACE, which Fetch never sends", async () => {
    const tunnelFetch = createEndpointFetch<
      InferRoutes<{
        "/tunnel": typeof apiTunnel;
        "/loopback": typeof apiLoopback;
      }>
    >({ fetch: new H3().all("/tunnel", apiTunnel).all("/loopback", apiLoopback).request });
    const options = await apiFetch("/health", { method: "options" });

    // @ts-expect-error Fetch refuses to send CONNECT
    await expect(tunnelFetch("/tunnel", { method: "CONNECT" })).rejects.toThrow(FORBIDDEN_METHOD);
    // @ts-expect-error Fetch refuses to send TRACE
    await expect(tunnelFetch("/loopback", { method: "trace" })).rejects.toThrow(FORBIDDEN_METHOD);
    // @ts-expect-error Fetch refuses to send TRACE
    await expect(apiFetch("/health", { method: "TRACE" })).rejects.toThrow(FORBIDDEN_METHOD);
    expect(options).toEqual({ ok: true });
    expectTypeOf(options).toEqualTypeOf<{ ok: boolean }>();
  });

  it("resolves a null-body status to undefined", async () => {
    const deleted = await $fetch("/projects/web/issues/7", { method: "DELETE" });

    expect(deleted).toBeUndefined();
    expectTypeOf(deleted).toEqualTypeOf<undefined>();
  });

  it("throws a FetchError carrying the error body, resolving every status with ignoreResponseError, the raw response told apart by status", async () => {
    const request = {
      method: "POST",
      headers: { "x-tenant": "acme" },
      body: { title: "Bug" },
    } as const;
    const init = { ...request, ignoreResponseError: true } as const;

    const error = await $fetch("/projects/mobile/issues", request).catch((error: unknown) => error);

    expect(error).toBeInstanceOf(FetchError);
    expect((error as FetchError).status).toBe(404);
    expect((error as FetchError).data).toMatchObject({ message: "Project not found" });

    const response = await $fetch.raw("/projects/mobile/issues", init);

    expect(response.status).toBe(404);
    expectTypeOf(response).toEqualTypeOf<
      | EndpointFetchResponse<201, IssueWire>
      | EndpointFetchResponse<404, { message: string }>
      | EndpointFetchResponse<409, "">
      | EndpointFetchResponse<400, ValidationErrorWire | InvalidBodyErrorWire>
      | EndpointFetchResponse<415, HTTPErrorWire>
      | EndpointFetchResponse<422, HTTPErrorWire>
      | EndpointFetchResponse<500, UnhandledWire>
    >();
    expect(response._data).toMatchObject({ message: "Project not found" });

    if (response.status === 404) {
      expectTypeOf(response._data).toEqualTypeOf<{ message: string } | undefined>();
    }

    expectTypeOf(await $fetch("/projects/mobile/issues", init)).toEqualTypeOf<
      | IssueWire
      | { message: string }
      | ""
      | ValidationErrorWire
      | InvalidBodyErrorWire
      | HTTPErrorWire
      | UnhandledWire
    >();
  });

  it("resolves a raw status by responseType, a stream by default", async () => {
    const stream = await apiFetch("/events", { responseType: "stream" });
    const detected = await apiFetch("/events");
    const text = await apiFetch("/events", { responseType: "text" });
    const healthText = await apiFetch("/health", { responseType: "text" });
    const untyped = await apiFetch("/blob");
    const blob = await apiFetch("/blob", { responseType: "blob" });

    expect(await new Response(stream).text()).toBe("data: hi\n\n");
    expectTypeOf(stream).toEqualTypeOf<ReadableStream<Uint8Array>>();
    expect(await new Response(detected).text()).toBe("data: hi\n\n");
    expectTypeOf(detected).toEqualTypeOf<ReadableStream<Uint8Array>>();
    expect(text).toBe("data: hi\n\n");
    expectTypeOf(text).toEqualTypeOf<string>();
    expect(healthText).toBe('{"ok":true}');
    expectTypeOf(healthText).toEqualTypeOf<string>();
    expect(untyped).toBe("x");
    expectTypeOf(untyped).toBeUnknown();
    expect(await blob.text()).toBe("x");
    expectTypeOf(blob).toEqualTypeOf<Blob>();
  });

  it("refuses defaults and a call option that change what a call resolves to", async () => {
    const text = await $fetch("/any", { responseType: "text" });

    expect(JSON.parse(text)).toEqual({ method: "GET", query: {} });
    expectTypeOf(text).toEqualTypeOf<string>();
    // @ts-expect-error a default would change every call's typing
    expect(() => createEndpointFetch({ ignoreResponseError: true })).toThrow(
      /^createEndpointFetch takes no `ignoreResponseError` default/,
    );
    // @ts-expect-error a default would change every call's typing
    expect(() => createEndpointFetch({ responseType: "text" })).toThrow(
      /^createEndpointFetch takes no `responseType` default/,
    );
    expect(() =>
      // @ts-expect-error a default would change every call's typing
      createEndpointFetch({ parseResponse: (text: string) => text.length }),
    ).toThrow(/^createEndpointFetch takes no `parseResponse` default/);
    // @ts-expect-error a default would change every call's typing
    expect(() => createEndpointFetch({ $fetch: ofetch, ignoreResponseError: true })).toThrow(
      TypeError,
    );
    expect(() => createEndpointFetch({ $fetch: ofetch, responseType: "text" } as object)).toThrow(
      TypeError,
    );
    expect(() =>
      createEndpointFetch({ $fetch: ofetch, parseResponse: JSON.parse } as object),
    ).toThrow(TypeError);
    await expect(
      // @ts-expect-error a parser would change the call's typing
      $fetch("/any", { parseResponse: (text: string) => text.length }),
    ).rejects.toThrow(/^A call takes no `parseResponse`/);
  });

  describe("route patterns", () => {
    const patterns = defineEndpoints({
      "/re/:id(\\d+)": echoParams,
      "/under/:_0/:b": echoParams,
      "/mid/*/end": echoParams,
      "/dot/.:x?": echoParams,
      "/pre/*-:y?": echoParams,
      "/alt/**{:x}?": echoParams,
    });
    const patternFetch = createEndpointFetch<InferRoutes<typeof patterns>>({
      fetch: new H3().register(patterns).request,
      retry: 0,
    });

    it("fills a param named like an unnamed capture", async () => {
      const filled = await patternFetch("/under/:_0/:b", { routerParams: { _0: "a", b: "c" } });

      expect(filled).toEqual({ _0: "a", b: "c" });
      expectTypeOf(filled).toEqualTypeOf<Record<string, string>>();
    });

    it("leaves an optional capture out of its segment, keeping the segment's other pieces", async () => {
      const leftOut = await patternFetch("/pre/*-:y?", { routerParams: { 0: "a" } });
      const filled = await patternFetch("/pre/*-:y?", { routerParams: { 0: "a", y: "b" } });

      expect([leftOut, filled]).toEqual([{ 0: "a" }, { 0: "a", y: "b" }]);
      expectTypeOf(leftOut).toEqualTypeOf<Record<string, string>>();
      expectTypeOf(filled).toEqualTypeOf<Record<string, string>>();
    });

    it("refuses a fill leaving a dot segment, which URL parsing resolves away", async () => {
      const filled = await patternFetch("/dot/.:x?", { routerParams: { x: "y" } });

      expect(filled).toEqual({ x: "y" });
      expectTypeOf(filled).toEqualTypeOf<Record<string, string>>();
      await expect(patternFetch("/dot/.:x?", { routerParams: {} })).rejects.toThrow(
        /^Invalid params for '\/dot\/\.:x\?': '\/dot\/\.' holds the dot segment "\."/,
      );
    });

    it("requires a catch-all before more segments, as rou3 matches it", async () => {
      const filled = await patternFetch("/mid/*/end", { routerParams: { 0: "a/b" } });

      expect(filled).toEqual({ 0: "a/b" });
      expectTypeOf(filled).toEqualTypeOf<Record<string, string>>();
      // @ts-expect-error `0` is required
      await expect(patternFetch("/mid/*/end", { routerParams: {} })).rejects.toThrow(
        /^Missing param '0'/,
      );
    });

    it("refuses params no path of the pattern holds together", async () => {
      const named = await patternFetch("/alt/**{:x}?", { routerParams: { x: "a/b" } });

      expect(named).toEqual({ x: "a/b" });
      expectTypeOf(named).toEqualTypeOf<Record<string, string>>();
      await expect(
        patternFetch("/alt/**{:x}?", { routerParams: { x: "a", 0: "b" } }),
      ).rejects.toThrow(
        new TypeError("Invalid params for '/alt/**{:x}?': no path of it holds x, 0 together"),
      );
    });

    it("reads only own params", async () => {
      await expect(
        patternFetch("/re/:id(\\d+)", {
          routerParams: Object.create({ id: "1" }) as { id: string },
        }),
      ).rejects.toThrow(/^Missing param 'id'/);
    });

    it("refuses a pattern rou3 rejects, with rou3's error as the cause", async () => {
      const error = await patternFetch(
        // @ts-expect-error a `?` in a path starts its query, which a route path never holds
        "/e/:id?x=:y",
        { routerParams: { id: "1", y: "2" } },
      ).catch((error: unknown) => error);

      expect(error).toBeInstanceOf(TypeError);
      expect((error as TypeError).message).toMatch(
        /^Invalid route pattern '\/e\/:id\?x=:y': rou3: misplaced/,
      );
      expect((error as TypeError).cause).toBeInstanceOf(Error);
      expect(((error as TypeError).cause as Error).message).toMatch(/^rou3: misplaced/);
    });
  });

  describe("HEAD", () => {
    interface HeadRoutes {
      "/x": {
        "GET": EndpointOperation<typeof sku, "/x", "GET">;
        "~registered": "GET" | "HEAD";
      };
    }

    it("resolves HEAD to undefined, sending the GET input the types require", async () => {
      const head = await $fetch("/projects/web/issues/7", { method: "HEAD" });
      const queried = await $fetch("/projects/web/issues", {
        method: "HEAD",
        query: { limit: 10 },
      });

      expect(head).toBeUndefined();
      expectTypeOf(head).toEqualTypeOf<undefined>();
      expect(queried).toBeUndefined();
      expectTypeOf(queried).toEqualTypeOf<undefined>();
      // @ts-expect-error the GET query is required
      expect(await readStatus($fetch("/projects/web/issues", { method: "HEAD" }))).toBe(400);

      for (const call of [
        apiFetch("/projects/:id/issues/:number", {
          method: "head",
          routerParams: { id: "web", number: 7 },
        }),
        apiFetch("/projects/web/issues/new", { method: "HEAD" }),
        apiFetch("/events", { method: "HEAD", responseType: "stream" }),
        apiFetch("/health", { method: "HEAD" }),
        apiFetch("/files/a/b.txt", { method: "HEAD" }),
      ]) {
        const resolved = await call;

        expect(resolved).toBeUndefined();
        expectTypeOf(resolved).toEqualTypeOf<undefined>();
      }

      await expect(
        // @ts-expect-error HEAD sends no body, which Fetch refuses
        apiFetch("/projects/web/issues/7", { method: "HEAD", body: { a: 1 } }),
      ).rejects.toThrow(GET_BODY);
    });

    it("resolves a raw HEAD response with its status and headers but no body", async () => {
      const response = await $fetch.raw("/projects/:id/issues/:number", {
        method: "HEAD",
        routerParams: { id: "web", number: 7 },
      });

      expect(response.status).toBe(200);
      expect(response.headers.get("content-type")).toMatch(/^application\/json/);
      expect(response._data).toBeUndefined();
      expectTypeOf(response._data).toEqualTypeOf<undefined>();

      const issue = await apiFetch.raw("/projects/web/issues/7", { method: "HEAD" });
      const events = await apiFetch.raw("/events", { method: "HEAD", ignoreResponseError: true });

      expect(issue.status).toBe(200);
      expectTypeOf(issue).toEqualTypeOf<EndpointFetchResponse<200, undefined>>();
      expect([events.status, events._data]).toEqual([200, undefined]);
      expectTypeOf(events).toEqualTypeOf<
        | EndpointFetchResponse<200, undefined>
        | EndpointFetchResponse<404, undefined>
        | EndpointFetchResponse<500, undefined>
      >();
    });

    it("refuses HEAD where no route answers GET, which the endpoint answers with a 405", async () => {
      expect(await $fetch("/projects/web/issues/7", { method: "HEAD" })).toBeUndefined();
      // @ts-expect-error `/uploads` answers POST only
      expect(await readStatus($fetch("/uploads", { method: "HEAD" }))).toBe(405);
      // @ts-expect-error `/search` answers QUERY only
      expect(await readStatus($fetch("/search", { method: "HEAD" }))).toBe(405);
    });

    it("refuses a concrete HEAD path a GET-only regex route may reach, as h3 runs the GET lookup for HEAD", async () => {
      interface DigitRoutes {
        "/r/:id(\\d+)": {
          "GET": EndpointOperation<typeof sku, "/r/:id(\\d+)", "GET">;
          "~registered": "GET";
        };
      }
      const digitFetch = createEndpointFetch<DigitRoutes>({
        fetch: new H3().get("/r/:id(\\d+)", sku).request,
        retry: 0,
      });

      // @ts-expect-error `/r/:id(\d+)` may or may not match it
      expect(await digitFetch("/r/12", { method: "HEAD" })).toBeUndefined();
      expectTypeOf<
        Parameters<typeof digitFetch<"/r/12", "HEAD">>[0]
      >().toEqualTypeOf<"'/r/12' may or may not match '/r/:id(\\d+)': call the route with routerParams">();
    });

    it("refuses HEAD where the route is registered for HEAD without a HEAD operation", async () => {
      const headFetch = createEndpointFetch<HeadRoutes>({
        fetch: new H3()
          .get("/x", sku)
          .on("HEAD", "/x", () => new Response(null, { headers: { "x-route": "head" } })).request,
        retry: 0,
      });
      const bySku = await headFetch("/x");

      expect(bySku).toBe("sku");
      expectTypeOf(bySku).toEqualTypeOf<"sku">();
      expect(
        // @ts-expect-error a HEAD handler without types answers HEAD, not the GET endpoint
        (await headFetch.raw("/x", { method: "HEAD" })).headers.get("x-route"),
      ).toBe("head");
    });
  });

  describe("router precedence", () => {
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
    const precedence = defineEndpoints({
      "/c/search": apiSearch,
      "/c/:sku": sku,
      "/d/:a/:b": defineNamedGet("param-param"),
      "/d/s/:b": defineNamedPost("post"),
      "/d/:a/s": defineNamedGet("param-static"),
      "/d/:a/s/:c/t": defineNamedGet("deep"),
      "/w/:one": defineNamedPost("one"),
      "/w/**:rest": defineNamedGet("wildcard"),
      "/probe": probe,
    });
    const precedenceFetch = createEndpointFetch<InferRoutes<typeof precedence>>({
      fetch: new H3().register(precedence).request,
      retry: 0,
    });

    const termSearch = defineEndpoint({
      method: "GET",
      validate: { query: z.object({ term: z.string() }) },
      handler: () => "q" as const,
    });

    interface MethodRoutes {
      "/m/search": {
        "QUERY": EndpointOperation<typeof apiSearch, "/m/search", "QUERY">;
        "~registered": "QUERY";
      };
      "/m/old": { "~registered": "GET" };
      "/m/:sku": EndpointRoute<typeof sku, "/m/:sku">;
      "/m/:a/q": {
        "GET": EndpointOperation<typeof termSearch, "/m/:a/q", "GET">;
        "~registered": "GET";
      };
      "/m/**:rest": EndpointRoute<ReturnType<typeof defineNamedGet<"rest">>, "/m/**:rest">;
      "/h/:x": {
        "HEAD": EndpointOperation<typeof probe, "/h/:x", "HEAD">;
        "~registered": "HEAD";
      };
      "/h/s": {
        "GET": EndpointOperation<ReturnType<typeof defineNamedGet<"s">>, "/h/s", "GET">;
        "~registered": "GET";
      };
      "/g/:a": {
        "GET": EndpointOperation<ReturnType<typeof defineNamedGet<"g">>, "/g/:a", "GET">;
        "~registered": "GET";
      };
    }

    /** Registers each route of {@link MethodRoutes} for the methods its `~registered` names. */
    const methodApp = new H3()
      .on("QUERY", "/m/search", apiSearch)
      .get("/m/old", () => "old")
      .all("/m/:sku", sku)
      .get("/m/:a/q", termSearch)
      .all("/m/**:rest", defineNamedGet("rest"))
      .on("HEAD", "/h/:x", probe)
      .get("/h/s", defineNamedGet("s"))
      .get("/g/:a", defineNamedGet("g"));
    const methodFetch = createEndpointFetch<MethodRoutes>({ fetch: methodApp.request, retry: 0 });

    it("stops at a static record key, which answers its undeclared methods with a 405", async () => {
      const bySku = await precedenceFetch("/c/x");

      expect(bySku).toBe("sku");
      expectTypeOf(bySku).toEqualTypeOf<"sku">();
      // @ts-expect-error `/c/search` is registered for every method and answers GET with a 405
      expect(await readStatus(precedenceFetch("/c/search"))).toBe(405);
      // @ts-expect-error `/c/search` answers QUERY only
      expect(await readStatus(precedenceFetch("/c/search", { method: "GET" }))).toBe(405);
    });

    it("resolves a static record key by its operation, and a pattern call by the path it sends", async () => {
      const found = await precedenceFetch("/c/search", {
        method: "QUERY",
        body: JSON.stringify({ q: "bug" }),
        headers: { "content-type": "application/json" },
      });
      const bySku = await precedenceFetch("/c/:sku", { routerParams: { sku: "mug" } });

      expect(found).toEqual([{ id: 1, title: "bug", createdAt: new Date(0).toISOString() }]);
      expectTypeOf(found).toEqualTypeOf<IssueWire[]>();
      expect(bySku).toBe("sku");
      expectTypeOf(bySku).toEqualTypeOf<"sku">();
      expect(
        // @ts-expect-error `/c/search` is sent, which answers GET with a 405
        await readStatus(precedenceFetch("/c/:sku", { routerParams: { sku: "search" } })),
      ).toBe(405);
    });

    it("types a pattern call by the static route its encoded param value reaches, as h3 decodes needless escapes and rou3 keys static text percent-encoded", async () => {
      const tags = defineEndpoints({
        "/tags/c#": defineEchoingGet("sharp"),
        "/tags/a b": defineEchoingGet("space"),
        "/tags/café": defineEchoingGet("cafe"),
        "/tags/a$b": defineEchoingGet("dollar"),
        "/tags/a%b": defineEchoingGet("percent"),
        "/tags/:tag": defineEchoingGet("tag"),
      });
      const tagsFetch = createEndpointFetch<InferRoutes<typeof tags>>({
        fetch: new H3().register(tags).request,
        retry: 0,
      });

      const calls = {
        sharp: await tagsFetch("/tags/:tag", { routerParams: { tag: "c#" } }),
        space: await tagsFetch("/tags/:tag", { routerParams: { tag: "a b" } }),
        cafe: await tagsFetch("/tags/:tag", { routerParams: { tag: "café" } }),
        dollar: await tagsFetch("/tags/:tag", { routerParams: { tag: "a$b" } }),
        percent: await tagsFetch("/tags/:tag", { routerParams: { tag: "a%b" } }),
      };

      expect(calls).toEqual({
        sharp: { name: "sharp", params: {} },
        space: { name: "space", params: {} },
        cafe: { name: "cafe", params: {} },
        dollar: { name: "dollar", params: {} },
        percent: { name: "tag", params: { tag: "a%25b" } },
      });
      expectTypeOf(calls).toEqualTypeOf<{
        sharp: Echoed<"sharp">;
        space: Echoed<"space">;
        cafe: Echoed<"cafe">;
        dollar: Echoed<"dollar">;
        percent: Echoed<"tag">;
      }>();
    });

    it("prefers static segments over params at every depth", async () => {
      const paramParam = await precedenceFetch("/d/x/y");
      const paramStatic = await precedenceFetch("/d/x/s");
      const staticParam = await precedenceFetch("/d/s/y", { method: "POST" });
      const deep = await precedenceFetch("/d/x/s/y/t");
      const deepUnderStatic = await precedenceFetch("/d/s/s/y/t");

      expect([paramParam, paramStatic, staticParam, deep, deepUnderStatic]).toEqual([
        "param-param",
        "param-static",
        { name: "post" },
        "deep",
        "deep",
      ]);
      expectTypeOf(paramParam).toEqualTypeOf<"param-param">();
      expectTypeOf(paramStatic).toEqualTypeOf<"param-static">();
      expectTypeOf(staticParam).toEqualTypeOf<{ name: string }>();
      expectTypeOf(deep).toEqualTypeOf<"deep">();
      expectTypeOf(deepUnderStatic).toEqualTypeOf<"deep">();
      // @ts-expect-error `/d/s/:b` shadows `/d/:a/:b` and answers GET with a 405
      expect(await readStatus(precedenceFetch("/d/s/y"))).toBe(405);
      // @ts-expect-error `/d/s/:b` shadows `/d/:a/s` too
      expect(await readStatus(precedenceFetch("/d/s/s"))).toBe(405);
    });

    it("prefers params over wildcards", async () => {
      const byParam = await precedenceFetch("/w/a", { method: "POST" });
      const byWildcard = await precedenceFetch("/w/a/b");

      expect(byParam).toEqual({ name: "one" });
      expectTypeOf(byParam).toEqualTypeOf<{ name: string }>();
      expect(byWildcard).toBe("wildcard");
      expectTypeOf(byWildcard).toEqualTypeOf<"wildcard">();
      // @ts-expect-error `/w/:one` shadows `/w/**:rest` and answers GET with a 405
      expect(await readStatus(precedenceFetch("/w/a"))).toBe(405);
    });

    it("types HEAD where a key answering GET is reached, and refuses it where a shadowing key does not", async () => {
      const bySku = await precedenceFetch.raw("/c/x", { method: "HEAD" });
      const byStatic = await precedenceFetch.raw("/d/x/s", { method: "HEAD" });
      const byWildcard = await precedenceFetch.raw("/w/a/b", { method: "HEAD" });

      expect([bySku._data, bySku.headers.get("x-route")]).toEqual([undefined, "sku"]);
      expectTypeOf(bySku._data).toEqualTypeOf<undefined>();
      expect([byStatic._data, byStatic.headers.get("x-route")]).toEqual([
        undefined,
        "param-static",
      ]);
      expectTypeOf(byStatic._data).toEqualTypeOf<undefined>();
      expect([byWildcard._data, byWildcard.headers.get("x-route")]).toEqual([
        undefined,
        "wildcard",
      ]);
      expectTypeOf(byWildcard._data).toEqualTypeOf<undefined>();
      expect(
        // @ts-expect-error `/c/search` is registered for every method and answers HEAD with a 405
        await readStatus(precedenceFetch("/c/search", { method: "HEAD" })),
      ).toBe(405);
      // @ts-expect-error `/d/s/:b` shadows `/d/:a/:b` and answers HEAD with a 405
      expect(await readStatus(precedenceFetch("/d/s/y", { method: "HEAD" }))).toBe(405);
      // @ts-expect-error `/w/:one` shadows `/w/**:rest` and answers HEAD with a 405
      expect(await readStatus(precedenceFetch("/w/a", { method: "HEAD" }))).toBe(405);
    });

    it("types HEAD by an operation declaring it over the GET one", async () => {
      const head = await precedenceFetch("/probe", { method: "HEAD", headers: { "x-probe": "1" } });
      const full = await precedenceFetch("/probe", { query: { full: "1" } });

      expect(head).toBeUndefined();
      expectTypeOf(head).toEqualTypeOf<undefined>();
      expect(full).toBe("full");
      expectTypeOf(full).toEqualTypeOf<"full">();
      // @ts-expect-error the HEAD operation requires `x-probe`
      expect(await readStatus(precedenceFetch("/probe", { method: "HEAD" }))).toBe(400);
    });

    it("falls through a method-specific route that does not answer the method", async () => {
      const found = await methodFetch("/m/search", {
        method: "QUERY",
        body: JSON.stringify({ q: "bug" }),
        headers: { "content-type": "application/json" },
      });
      const bySku = await methodFetch("/m/search");
      const byQ = await methodFetch("/m/x/q", { query: { term: "bug" } });
      const byRest = await methodFetch("/m/x/y");

      expect(found).toEqual([{ id: 1, title: "bug", createdAt: new Date(0).toISOString() }]);
      expectTypeOf(found).toEqualTypeOf<IssueWire[]>();
      expect(bySku).toBe("sku");
      expectTypeOf(bySku).toEqualTypeOf<"sku">();
      expect(byQ).toBe("q");
      expectTypeOf(byQ).toEqualTypeOf<"q">();
      expect(byRest).toBe("rest");
      expectTypeOf(byRest).toEqualTypeOf<"rest">();
      expect(
        // @ts-expect-error `/m/:sku` is reached for POST and answers it with a 405
        await readStatus(methodFetch("/m/search", { method: "POST" })),
      ).toBe(405);
      // @ts-expect-error `/m/old` is registered for GET without an operation
      expect(await methodFetch("/m/old")).toBe("old");
      expect(
        // @ts-expect-error `/m/:a/q` answers GET only, `/m/**:rest` answers POST with a 405
        await readStatus(methodFetch("/m/x/q", { method: "POST" })),
      ).toBe(405);
    });

    it("resolves HEAD by the first key registered for HEAD or every method, before a GET one", async () => {
      const bySearch = await methodFetch.raw("/m/search", { method: "HEAD" });
      const byRest = await methodFetch.raw("/m/x/y", { method: "HEAD" });
      const byS = await methodFetch("/h/s");
      const headS = await methodFetch.raw("/h/s", { method: "HEAD", headers: { "x-probe": "1" } });
      const probed = await methodFetch("/h/x", { method: "HEAD", headers: { "x-probe": "1" } });

      expect([bySearch._data, bySearch.headers.get("x-route")]).toEqual([undefined, "sku"]);
      expectTypeOf(bySearch._data).toEqualTypeOf<undefined>();
      expect([byRest._data, byRest.headers.get("x-route")]).toEqual([undefined, "rest"]);
      expectTypeOf(byRest._data).toEqualTypeOf<undefined>();
      expect(byS).toBe("s");
      expectTypeOf(byS).toEqualTypeOf<"s">();
      // the HEAD handler of `/h/:x` answers, which names no route
      expect([headS._data, headS.headers.get("x-route")]).toEqual([undefined, null]);
      expectTypeOf(headS._data).toEqualTypeOf<undefined>();
      expect(probed).toBeUndefined();
      expectTypeOf(probed).toEqualTypeOf<undefined>();
      // @ts-expect-error the HEAD operation of `/h/:x` requires `x-probe`
      expect(await readStatus(methodFetch("/h/x", { method: "HEAD" }))).toBe(400);
      // @ts-expect-error `/h/:x` is registered for HEAD, which reaches it before `/h/s`
      expect(await readStatus(methodFetch("/h/s", { method: "HEAD" }))).toBe(400);
    });

    it("resolves HEAD by a key registered for every method before the GET key it follows, else by the GET key, as h3 does", async () => {
      // without the `term` the GET key requires, since `/m/**:rest` answers HEAD
      const byRest = await methodFetch.raw("/m/x/q", { method: "HEAD" });
      const filled = await methodFetch.raw("/m/:a/q", { method: "HEAD", routerParams: { a: "x" } });
      const bySku = await methodFetch.raw("/m/old", { method: "HEAD" });
      const byGet = await methodFetch.raw("/g/x", { method: "HEAD" });

      expect([byRest._data, byRest.headers.get("x-route")]).toEqual([undefined, "rest"]);
      expectTypeOf(byRest._data).toEqualTypeOf<undefined>();
      expect([filled._data, filled.headers.get("x-route")]).toEqual([undefined, "rest"]);
      expectTypeOf(filled._data).toEqualTypeOf<undefined>();
      expect([bySku._data, bySku.headers.get("x-route")]).toEqual([undefined, "sku"]);
      expectTypeOf(bySku._data).toEqualTypeOf<undefined>();
      expect([byGet._data, byGet.headers.get("x-route")]).toEqual([undefined, "g"]);
      expectTypeOf(byGet._data).toEqualTypeOf<undefined>();
    });
  });

  describe("on a provided $fetch", () => {
    const sent: { url: string; headers: Headers }[] = [];
    const intercepted: string[] = [];
    const instance = ofetch.create(
      {
        baseURL: "http://instance.test",
        headers: { "x-instance": "default" },
        retry: 0,
        onRequest: ({ request, options }) => {
          intercepted.push(toHref(request));
          options.headers.set("x-intercepted", "yes");
        },
      },
      {
        fetch: async (input, init) => {
          const url = toHref(input);
          const headers = new Headers(init?.headers);
          headers.set("cookie", "session=abc");
          sent.push({ url, headers });
          return app.request(url, { ...init, headers });
        },
      },
    );
    const client = createEndpointFetch<Routes>({ $fetch: instance });

    it("takes a raw fetch or a $fetch instance, refusing both", () => {
      expectTypeOf(createEndpointFetch<Routes>({ fetch: app.request, retry: 0 })).toEqualTypeOf<
        EndpointFetch<Routes>
      >();
      expectTypeOf(createEndpointFetch<Routes>({ $fetch: instance, retry: 0 })).toEqualTypeOf<
        EndpointFetch<Routes>
      >();
      expect(() =>
        // @ts-expect-error fetch and $fetch are exclusive
        createEndpointFetch<Routes>({ fetch: app.request, $fetch: instance }),
      ).toThrow(new TypeError("createEndpointFetch takes either `fetch` or `$fetch`, not both"));
      expect(() =>
        // @ts-expect-error fetch and $fetch are exclusive
        createEndpointFetch<Routes>({ fetch: app.request, $fetch: ofetch }),
      ).toThrow(TypeError);
      // @ts-expect-error $fetch is an ofetch instance
      expect(() => createEndpointFetch<Routes>({ $fetch: app.request })).toThrow(TypeError);
      // @ts-expect-error $fetch is an ofetch instance
      expect(() => createEndpointFetch<Routes>({ $fetch: {} })).toThrow(TypeError);
      // @ts-expect-error the `create` of a $fetch instance makes another one
      expect(() => createEndpointFetch<Routes>({ $fetch: { create: () => {} } })).toThrow(
        TypeError,
      );
    });

    it("sends a call through the instance's interceptors, baseURL, headers and transport", async () => {
      expect(await client("/headers")).toMatchObject({
        "x-instance": "default",
        "x-intercepted": "yes",
        "cookie": "session=abc",
      });
      expect(intercepted.at(-1)).toBe("/headers");
      expect(lastSent().url).toBe("http://instance.test/headers");
    });

    it("resolves .raw through the instance, status, headers and body included", async () => {
      const response = await client.raw("/projects/:id/issues/:number", {
        routerParams: { id: "web", number: 7 },
      });

      expect(response.status).toBe(200);
      expect(response.headers.get("content-type")).toMatch(/^application\/json/);
      expect(response._data).toEqual({ id: "web", number: 7 });
      expect(lastSent().url).toBe("http://instance.test/projects/web/issues/7");
      expect(lastSent().headers.get("x-intercepted")).toBe("yes");
    });

    it("uses the instance's transport as .native, without its defaults or interceptors", async () => {
      const interceptedBefore = intercepted.length;

      const response = await client.native("http://instance.test/headers");

      expect(await response.json()).toEqual(expect.objectContaining({ cookie: "session=abc" }));
      expect(lastSent().url).toBe("http://instance.test/headers");
      expect(lastSent().headers.has("x-instance")).toBe(false);
      expect(intercepted).toHaveLength(interceptedBefore);
    });

    it("fills and refuses params on top of the instance", async () => {
      expect(
        await client("/echo/:id/**:path", { routerParams: { id: "a b", path: "x y/z.txt" } }),
      ).toEqual({ id: "a%20b", path: "x%20y/z.txt" });
      expect(lastSent().url).toBe("http://instance.test/echo/a%20b/x%20y/z.txt");

      const sentBefore = sent.length;

      await expect(
        client("/projects/:id/issues/:number", { routerParams: { id: "a/b", number: 7 } }),
      ).rejects.toThrow(TypeError);
      await expect(
        client("/echo/:id/**:path", { routerParams: { id: "x", path: ".." } }),
      ).rejects.toThrow(TypeError);
      expect(sent).toHaveLength(sentBefore);
    });

    it("merges its own defaults over the instance's, key by key as ofetch create does", async () => {
      const ours = createEndpointFetch<Routes>({
        $fetch: instance,
        baseURL: "http://ours.test",
        query: { from: "ours" },
      });

      expect(await ours("/any", { query: { a: 1 } })).toEqual({
        method: "GET",
        query: { from: "ours", a: "1" },
      });
      expect(lastSent().url).toBe("http://ours.test/any?from=ours&a=1");
      expect(lastSent().headers.get("x-instance")).toBe("default");
      expect(lastSent().headers.get("x-intercepted")).toBe("yes");

      const replaced = createEndpointFetch<Routes>({
        $fetch: instance,
        headers: { "x-ours": "1" },
      });

      expect(await replaced("/headers")).toMatchObject({ "x-ours": "1", "x-intercepted": "yes" });
      expect(lastSent().headers.has("x-instance")).toBe(false);
    });

    function lastSent() {
      return sent.at(-1)!;
    }
  });

  describe("without a type argument", () => {
    it("types from the empty route registry, which accepts no path", async () => {
      const emptyFetch = createEndpointFetch({ fetch: app.request, retry: 0 });

      expectTypeOf(emptyFetch).toEqualTypeOf<EndpointFetch<EndpointRoutes>>();
      expectTypeOf<keyof EndpointRoutes>().toEqualTypeOf<never>();
      // @ts-expect-error the registry holds no route, while the app answers it
      expect(await emptyFetch("/any")).toEqual({ method: "GET", query: {} });
    });
  });

  describe("rou3 route grammar", () => {
    const grammar = defineEndpoints({
      "/opt/:id?": defineEchoingGet("opt"),
      "/plus/:rest+": defineEchoingGet("plus"),
      "/star/:rest*": defineEchoingGet("star"),
      "/re/:id(\\d+)": defineEchoingGet("re"),
      "/re/list": defineEchoingGet("re-list"),
      "/mix/:name.:ext": defineEchoingGet("mix"),
      "/grp{/:x}?/end": defineEchoingGet("grp"),
      "/book{s}": defineEchoingGet("book"),
      "/img/*": defineEchoingGet("img"),
      "/f/:id/**": defineEchoingGet("f"),
      "/n/(\\d+)/:a": defineEchoingGet("n"),
      "/md/**.md": defineEchoingGet("md"),
      "/café/:id": defineEchoingGet("café"),
      "/two/:x?/{:y}?": defineEchoingGet("two"),
      "/**/_payload.json": defineEchoingGet("payload"),
      "/p/:tenant": defineEndpoints({
        "/x/:id": defineEndpoint({
          method: "GET",
          validate: { params: z.object({ tenant: z.string(), id: z.coerce.number() }) },

          handler: () => "by-id" as const,
        }),
      }),
    });

    const grammarFetch = createEndpointFetch<InferRoutes<typeof grammar>>({
      fetch: new H3().register(grammar).request,
      retry: 0,
    });

    it("fills the params rou3 reads, modifiers, groups and unnamed captures included, encoding each", async () => {
      const calls = {
        optionalLeftOut: await grammarFetch("/opt/:id?", { routerParams: {} }),
        optional: await grammarFetch("/opt/:id?", { routerParams: { id: 1 } }),
        plus: await grammarFetch("/plus/:rest+", { routerParams: { rest: "a/b" } }),
        starLeftOut: await grammarFetch("/star/:rest*", { routerParams: {} }),
        star: await grammarFetch("/star/:rest*", { routerParams: { rest: "a/b" } }),
        unnamedStar: await grammarFetch("/img/*", { routerParams: { 0: "a/b c" } }),
        unnamedRest: await grammarFetch("/f/:id/**", { routerParams: { id: "x", 0: "a/b" } }),
        aliasedRest: await grammarFetch("/f/:id/**", { routerParams: { id: "x", _: "a/b" } }),
        bothRest: await grammarFetch("/f/:id/**", {
          routerParams: { id: "x", 0: "a/b", _: "a/b" },
        }),
        restLeftOut: await grammarFetch("/f/:id/**", { routerParams: { id: "x" } }),
        unnamedGroup: await grammarFetch("/n/(\\d+)/:a", { routerParams: { 0: 7, a: "b" } }),
        unnamedInSegment: await grammarFetch("/md/**.md", { routerParams: { 0: "a/b" } }),
        regex: await grammarFetch("/re/:id(\\d+)", { routerParams: { id: 12 } }),
        mixed: await grammarFetch("/mix/:name.:ext", {
          routerParams: { name: "a", ext: "tar.gz" },
        }),
        groupLeftOut: await grammarFetch("/grp{/:x}?/end", { routerParams: {} }),
        group: await grammarFetch("/grp{/:x}?/end", { routerParams: { x: "1" } }),
        textGroup: await grammarFetch("/book{s}", { routerParams: {} }),
        encoded: await grammarFetch("/café/:id", { routerParams: { id: "é" } }),
      };

      expect(calls).toEqual({
        optionalLeftOut: { name: "opt", params: {} },
        optional: { name: "opt", params: { id: "1" } },
        plus: { name: "plus", params: { rest: "a/b" } },
        starLeftOut: { name: "star", params: {} },
        star: { name: "star", params: { rest: "a/b" } },
        unnamedStar: { name: "img", params: { 0: "a/b%20c" } },
        unnamedRest: { name: "f", params: { id: "x", 0: "a/b", _: "a/b" } },
        aliasedRest: { name: "f", params: { id: "x", 0: "a/b", _: "a/b" } },
        bothRest: { name: "f", params: { id: "x", 0: "a/b", _: "a/b" } },
        restLeftOut: { name: "f", params: { id: "x" } },
        unnamedGroup: { name: "n", params: { 0: "7", a: "b" } },
        unnamedInSegment: { name: "md", params: { 0: "a/b" } },
        regex: { name: "re", params: { id: "12" } },
        mixed: { name: "mix", params: { name: "a", ext: "tar.gz" } },
        groupLeftOut: { name: "grp", params: {} },
        group: { name: "grp", params: { x: "1" } },
        textGroup: { name: "book", params: {} },
        encoded: { name: "café", params: { id: "%C3%A9" } },
      });
      expectTypeOf(calls).toEqualTypeOf<{
        optionalLeftOut: Echoed<"opt">;
        optional: Echoed<"opt">;
        plus: Echoed<"plus">;
        starLeftOut: Echoed<"star">;
        star: Echoed<"star">;
        unnamedStar: Echoed<"img">;
        unnamedRest: Echoed<"f">;
        aliasedRest: Echoed<"f">;
        bothRest: Echoed<"f">;
        restLeftOut: Echoed<"f">;
        unnamedGroup: Echoed<"n">;
        unnamedInSegment: Echoed<"md">;
        regex: Echoed<"re">;
        mixed: Echoed<"mix">;
        groupLeftOut: Echoed<"grp">;
        group: Echoed<"grp">;
        textGroup: Echoed<"book">;
        encoded: Echoed<"café">;
      }>();
      // @ts-expect-error `rest` is required
      await expect(grammarFetch("/plus/:rest+", { routerParams: {} })).rejects.toThrow(
        /^Missing param 'rest'/,
      );
      // @ts-expect-error `0` is required
      await expect(grammarFetch("/n/(\\d+)/:a", { routerParams: { a: "b" } })).rejects.toThrow(
        /^Missing param '0'/,
      );
      // @ts-expect-error `_` names only a bare `**`, which `**.md` is not
      await expect(grammarFetch("/md/**.md", { routerParams: { _: "a/b" } })).rejects.toThrow(
        /^Missing param '0' for '\/md\/\*\*\.md'/,
      );
      // @ts-expect-error a pattern is filled, even without params
      expect(await readStatus(grammarFetch("/book{s}"))).toBe(404);
    });

    it("refuses params the route would read back differently", async () => {
      const later = await grammarFetch("/two/:x?/{:y}?", { routerParams: { y: "v" } });

      expect(later).toEqual({ name: "two", params: { y: "v" } });
      expectTypeOf(later).toEqualTypeOf<Echoed<"two">>();
      await expect(grammarFetch("/re/:id(\\d+)", { routerParams: { id: "ab" } })).rejects.toThrow(
        /^Invalid params for '\/re\/:id\(\\d\+\)': '\/re\/ab' does not match it/,
      );
      await expect(
        grammarFetch("/mix/:name.:ext", { routerParams: { name: "a.b", ext: "c" } }),
      ).rejects.toThrow(
        /^Invalid params for '\/mix\/:name\.:ext': '\/mix\/a\.b\.c' reads 'name' as "a"/,
      );
      await expect(
        grammarFetch("/f/:id/**", { routerParams: { id: "x", 0: "a", _: "b" } }),
      ).rejects.toThrow(
        new TypeError(
          "Invalid param '_' for '/f/:id/**': it is the alias of '0', which it differs from",
        ),
      );
      // the router reads one segment after the static ones as `y`, the later optional param
      await expect(grammarFetch("/two/:x?/{:y}?", { routerParams: { x: "v" } })).rejects.toThrow(
        /^Invalid params for '\/two\/:x\?\/\{:y\}\?': '\/two\/v' reads 'y' as "v", not undefined/,
      );
    });

    it("takes the params of the full mounted key, its schema typing the keys it declares", async () => {
      const filled = await grammarFetch("/p/:tenant/x/:id", {
        routerParams: { tenant: "acme", id: 7 },
      });
      const concrete = await grammarFetch("/p/acme/x/7");

      expect([filled, concrete]).toEqual(["by-id", "by-id"]);
      expectTypeOf(filled).toEqualTypeOf<"by-id">();
      expectTypeOf(concrete).toEqualTypeOf<"by-id">();
      await expect(
        // @ts-expect-error `tenant` is a param of the mounted key
        grammarFetch("/p/:tenant/x/:id", { routerParams: { id: 7 } }),
      ).rejects.toThrow(/^Missing param 'tenant'/);
    });

    it("resolves concrete paths over the routes rou3 expands modifiers and groups into", async () => {
      const calls = {
        optionalLeftOut: await grammarFetch("/opt"),
        optional: await grammarFetch("/opt/1"),
        plus: await grammarFetch("/plus/a/b"),
        starLeftOut: await grammarFetch("/star"),
        star: await grammarFetch("/star/a/b"),
        unnamedStarLeftOut: await grammarFetch("/img"),
        unnamedStar: await grammarFetch("/img/a/b"),
        groupLeftOut: await grammarFetch("/grp/end"),
        group: await grammarFetch("/grp/1/end"),
        textGroup: await grammarFetch("/books"),
        staticOverRegex: await grammarFetch("/re/list"),
      };

      expect(calls).toEqual({
        optionalLeftOut: { name: "opt", params: {} },
        optional: { name: "opt", params: { id: "1" } },
        plus: { name: "plus", params: { rest: "a/b" } },
        starLeftOut: { name: "star", params: {} },
        star: { name: "star", params: { rest: "a/b" } },
        unnamedStarLeftOut: { name: "img", params: {} },
        unnamedStar: { name: "img", params: { 0: "a/b" } },
        groupLeftOut: { name: "grp", params: {} },
        group: { name: "grp", params: { x: "1" } },
        textGroup: { name: "book", params: {} },
        staticOverRegex: { name: "re-list", params: {} },
      });
      expectTypeOf(calls).toEqualTypeOf<{
        optionalLeftOut: Echoed<"opt">;
        optional: Echoed<"opt">;
        plus: Echoed<"plus">;
        starLeftOut: Echoed<"star">;
        star: Echoed<"star">;
        unnamedStarLeftOut: Echoed<"img">;
        unnamedStar: Echoed<"img">;
        groupLeftOut: Echoed<"grp">;
        group: Echoed<"grp">;
        textGroup: Echoed<"book">;
        staticOverRegex: Echoed<"re-list">;
      }>();
      // @ts-expect-error `:rest+` needs a segment
      expect(await readStatus(grammarFetch("/plus"))).toBe(404);
    });

    it("refuses a concrete path a regex or a mixed segment may reach, which only some values do, naming the route and the way out", async () => {
      type PathOf<TPath extends string, TMethod extends FetchMethodName = "GET"> = Parameters<
        typeof grammarFetch<TPath, TMethod>
      >[0];

      expect(await grammarFetch("/re/list")).toEqual({ name: "re-list", params: {} });
      expectTypeOf<PathOf<"/re/list">>().toEqualTypeOf<"/re/list">();
      // @ts-expect-error `/re/:id(\d+)` may or may not match it
      expect(await grammarFetch("/re/12")).toMatchObject({ name: "re" });
      expectTypeOf<
        PathOf<"/re/12">
      >().toEqualTypeOf<"'/re/12' may or may not match '/re/:id(\\d+)': call the route with routerParams">();
      expectTypeOf<["/re/12"]>().not.toExtend<Parameters<typeof grammarFetch<"/re/12">>>();
      expectTypeOf<[PathOf<"/re/12">]>().toExtend<Parameters<typeof grammarFetch<"/re/12">>>();
      // @ts-expect-error `/re/:id(\d+)` may or may not match it
      expect(await readStatus(grammarFetch("/re/ab"))).toBe(404);
      // @ts-expect-error `/mix/:name.:ext` may or may not match it
      expect(await grammarFetch("/mix/a.b")).toMatchObject({ name: "mix" });
      expectTypeOf<
        PathOf<"/mix/a.b", "POST">
      >().toEqualTypeOf<"'/mix/a.b' may or may not match '/mix/:name.:ext': call the route with routerParams">();
      // @ts-expect-error `/n/(\d+)/:a` may or may not match it
      expect(await grammarFetch("/n/7/b")).toMatchObject({ name: "n" });
      // @ts-expect-error `/**/_payload.json` matches from the end of the path
      expect(await grammarFetch("/a/_payload.json")).toMatchObject({ name: "payload" });
      expectTypeOf<
        PathOf<"/a/_payload.json">
      >().toEqualTypeOf<"'/a/_payload.json' may or may not match '/**/_payload.json': call the route with routerParams">();
    });

    it("types a pattern call by its route and the regex or mixed siblings its filled path may reach", async () => {
      const siblings = defineEndpoints({
        "/re/:id(\\d+)": defineEchoingGet("digits"),
        "/re/:name": defineEchoingGet("name"),
        "/mix/:name.:ext": defineEchoingGet("mix"),
        "/mix/:file": defineEchoingGet("file"),
      });
      const siblingsFetch = createEndpointFetch<InferRoutes<typeof siblings>>({
        fetch: new H3().register(siblings).request,
        retry: 0,
      });

      const calls = {
        digits: await siblingsFetch("/re/:name", { routerParams: { name: "12" } }),
        name: await siblingsFetch("/re/:name", { routerParams: { name: "ab" } }),
        mixed: await siblingsFetch("/mix/:file", { routerParams: { file: "a.b" } }),
      };

      expect(calls).toEqual({
        digits: { name: "digits", params: { id: "12" } },
        name: { name: "name", params: { name: "ab" } },
        mixed: { name: "mix", params: { name: "a", ext: "b" } },
      });
      expectTypeOf(calls).toEqualTypeOf<{
        digits: Echoed<"digits"> | Echoed<"name">;
        name: Echoed<"digits"> | Echoed<"name">;
        mixed: Echoed<"mix"> | Echoed<"file">;
      }>();
    });

    it("refuses a query or fragment in a concrete path, and a pattern call without routerParams, which reach the route anyway", async () => {
      const opt = await grammarFetch("/opt/1");

      expect(opt).toEqual({ name: "opt", params: { id: "1" } });
      expectTypeOf(opt).toEqualTypeOf<Echoed<"opt">>();
      // @ts-expect-error pass the query as `query`
      expect(await grammarFetch("/opt/1?a=b")).toEqual(opt);
      // @ts-expect-error a fragment never reaches the server
      expect(await grammarFetch("/opt/1#top")).toEqual(opt);
      // @ts-expect-error a pattern with params takes them, sent as `:id` without them
      expect(await grammarFetch("/opt/:id?")).toEqual({ name: "opt", params: { id: ":id" } });
    });
  });

  describe("request media types", () => {
    const media = defineEndpoints({
      "/text": defineEndpoint({
        method: "POST",
        validate: { body: { "text/plain": z.string() } },

        handler: async (event) => {
          await getEndpointInput(event).body();
          return "text" as const;
        },
      }),
      "/patch": defineEndpoint({
        method: "PATCH",
        validate: { body: { "application/merge-patch+json": z.object({ a: z.number() }) } },

        handler: async (event) => {
          await getEndpointInput(event).body();
          return "patch" as const;
        },
      }),
      "/mixed": defineEndpoint({
        method: "POST",
        validate: {
          body: { "application/json": z.object({ a: z.number() }), "text/csv": z.string() },
        },

        handler: async (event) => {
          await getEndpointInput(event).body();
          return "mixed" as const;
        },
      }),
      "/bin": defineEndpoint({
        method: "POST",
        raw: { body: { "application/octet-stream": true } },

        handler: async (event) => {
          await event.req.arrayBuffer();
          return "bin" as const;
        },
      }),
      "/form": defineEndpoint({
        method: "POST",
        validate: { body: { "multipart/form-data": z.object({ name: z.string() }) } },

        handler: async (event) => {
          await getEndpointInput(event).body();
          return "form" as const;
        },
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
      "/plain": defineEndpoint({
        method: "GET",

        handler: (event) => event.req.headers.get("x-count") ?? "none",
      }),
      "/range": defineEndpoint({
        method: "POST",
        validate: { body: { "text/*": z.string() } },

        handler: async (event) => {
          await getEndpointInput(event).body();
          return "range" as const;
        },
      }),
      "/any": defineEndpoint({
        method: "POST",
        validate: { body: { "*/*": z.union([z.object({ a: z.number() }), z.string()]) } },

        handler: async (event) => {
          await getEndpointInput(event).body();
          return "any" as const;
        },
      }),
      "/urlencoded": defineEndpoint({
        method: "POST",
        validate: { body: { "application/x-www-form-urlencoded": z.object({ name: z.string() }) } },

        handler: async (event) => {
          await getEndpointInput(event).body();
          return "urlencoded" as const;
        },
      }),
      "/search": defineEndpoint({
        method: "QUERY",
        validate: { body: { "text/*": z.string() } },

        handler: async (event) => {
          await getEndpointInput(event).body();
          return "search" as const;
        },
      }),
      "/filter": defineEndpoint({
        method: ["QUERY", "OPTIONS"],
        validate: { body: z.object({ q: z.string() }).optional() },

        handler: async (event) => (await getEndpointInput(event).body())?.q ?? "all",
      }),
      "/label": defineEndpoint({
        method: "POST",
        validate: { body: z.union([z.string(), z.object({ text: z.string() })]) },

        handler: async (event) => {
          const label = await event.validated.body();
          return typeof label === "string" ? label : label.text;
        },
      }),
      "/import": defineEndpoint({
        method: "POST",
        raw: { body: { "application/json": true } },

        handler: async (event) => {
          await event.req.arrayBuffer();
          return "import" as const;
        },
      }),
    });

    /** A signed token as long as one a test pastes in, over the length a character-by-character type check reaches. */
    const SIGNED_TOKEN =
      "Bearer eyJhbGciOiJIUzI1NiJ9.eyJhbGciOiJIUzI1NiJ9.eyJhbGciOiJIUzI1NiJ9.eyJhbGciOiJIUzI1NiJ9.eyJhbGciOiJIUzI1NiJ9.eyJhbGciOiJIUzI1NiJ9.eyJhbGciOiJIUzI1NiJ9.eyJhbGciOiJIUzI1NiJ9.eyJhbGciOiJIUzI1NiJ9.eyJhbGciOiJIUzI1NiJ9.eyJhbGciOiJIUzI1NiJ9.eyJhbGciOiJIUzI1NiJ9.eyJhbGciOiJIUzI1NiJ9.eyJhbGciOiJIUzI1NiJ9.eyJhbGciOiJIUzI1NiJ9.eyJhbGciOiJIUzI1NiJ9.eyJhbGciOiJIUzI1NiJ9.eyJhbGciOiJIUzI1NiJ9.eyJhbGciOiJIUzI1NiJ9.eyJhbGciOiJIUzI1NiJ9.eyJhbGciOiJIUzI1NiJ9.eyJhbGciOiJIUzI1NiJ9.eyJhbGciOiJIUzI1NiJ9.eyJhbGciOiJIUzI1NiJ9.eyJhbGciOiJIUzI1NiJ9.eyJhbGciOiJIUzI1NiJ9.eyJhbGciOiJIUzI1NiJ9.eyJhbGciOiJIUzI1NiJ9.eyJhbGciOiJIUzI1NiJ9.eyJhbGciOiJIUzI1NiJ9.eyJhbGciOiJIUzI1NiJ9.eyJhbGciOiJIUzI1NiJ9.eyJhbGciOiJIUzI1NiJ9.eyJhbGciOiJIUzI1NiJ9.eyJhbGciOiJIUzI1NiJ9.eyJhbGciOiJIUzI1NiJ9.eyJhbGciOiJIUzI1NiJ9.eyJhbGciOiJIUzI1NiJ9.eyJhbGciOiJIUzI1NiJ9.eyJhbGciOiJIUzI1NiJ9.eyJhbGciOiJIUzI1NiJ9.eyJhbGciOiJIUzI1NiJ9.eyJhbGciOiJIUzI1NiJ9.eyJhbGciOiJIUzI1NiJ9.eyJhbGciOiJIUzI1NiJ9.eyJhbGciOiJIUzI1NiJ9.eyJhbGciOiJIUzI1NiJ9.eyJhbGciOiJIUzI1NiJ9.eyJhbGciOiJIUzI1NiJ9.eyJhbGciOiJIUzI1NiJ9.eyJhbGciOiJIUzI1NiJ9.eyJhbGciOiJIUzI1NiJ9.eyJhbGciOiJIUzI1NiJ9.eyJhbGciOiJIUzI1NiJ9.eyJhbGciOiJIUzI1NiJ9.eyJhbGciOiJIUzI1NiJ9.eyJhbGciOiJIUzI1NiJ9.eyJhbGciOiJIUzI1NiJ9.eyJhbGciOiJIUzI1NiJ9.eyJhbGciOiJIUzI1NiJ9.sig";

    /** A form the `/form` schema takes. */
    function namedForm(): TypedFormData<{ name: string }> {
      const form: TypedFormData<{ name: string }> = new FormData();
      form.append("name", "Ada");
      return form;
    }

    const mediaFetch = createEndpointFetch<InferRoutes<typeof media>>({
      fetch: new H3().register(media).request,
      retry: 0,
    });

    it("requires the content-type of a body media type the serializer does not imply", async () => {
      const text = await mediaFetch("/text", {
        method: "POST",
        headers: { "content-type": "text/plain" },
        body: "hi",
      });
      const patch = await mediaFetch("/patch", {
        method: "PATCH",
        headers: { "content-type": "application/merge-patch+json" },
        body: { a: 1 },
      });
      const bin = await mediaFetch("/bin", {
        method: "POST",
        headers: { "content-type": "application/octet-stream" },
        body: new Blob(["x"]),
      });

      expect([text, patch, bin]).toEqual(["text", "patch", "bin"]);
      expectTypeOf(text).toEqualTypeOf<"text">();
      expectTypeOf(patch).toEqualTypeOf<"patch">();
      expectTypeOf(bin).toEqualTypeOf<"bin">();
      // @ts-expect-error the client would send the string as JSON
      expect(await readStatus(mediaFetch("/text", { method: "POST", body: "hi" }))).toBe(415);
      // @ts-expect-error the client would send application/json
      expect(await readStatus(mediaFetch("/patch", { method: "PATCH", body: { a: 1 } }))).toBe(415);
      expect(
        await readStatus(
          mediaFetch("/bin", {
            method: "POST",
            // @ts-expect-error a Blob's type is not known to types
            headers: { "content-length": "1" },
            body: new Blob(["x"]),
          }),
        ),
      ).toBe(415);
    });

    it("discriminates a body by its content-type", async () => {
      const json = await mediaFetch("/mixed", { method: "POST", body: { a: 1 } });
      const csv = await mediaFetch("/mixed", {
        method: "POST",
        headers: { "content-type": "text/csv" },
        body: "a,b",
      });

      expect([json, csv]).toEqual(["mixed", "mixed"]);
      expectTypeOf(json).toEqualTypeOf<"mixed">();
      expectTypeOf(csv).toEqualTypeOf<"mixed">();
      expect(
        // @ts-expect-error a JSON body under text/csv, which the client sends as JSON text the string schema takes
        await mediaFetch("/mixed", {
          method: "POST",
          headers: { "content-type": "text/csv" },
          body: { a: 1 },
        }),
      ).toBe("mixed");
      expect(
        // @ts-expect-error a string body is sent as JSON, which the JSON schema rejects
        await readStatus(mediaFetch("/mixed", { method: "POST", body: "a,b" })),
      ).toBe(400);
    });

    it("takes a content-type as h3 reads it: in any case, around whitespace and parameters, under any spelling of its name", async () => {
      const sent = await Promise.all([
        mediaFetch("/text", {
          method: "POST",
          headers: { "content-type": "Text/Plain ; charset=utf-8" },
          body: "hi",
        }),
        mediaFetch("/text", {
          method: "POST",
          headers: { "Content-Type": " text/plain " },
          body: "hi",
        }),
        mediaFetch("/range", {
          method: "POST",
          headers: { "content-type": "TEXT/CSV" },
          body: "a,b",
        }),
        mediaFetch("/range", { method: "POST", headers: { "content-type": "text/a*" }, body: "a" }),
      ]);

      expect(sent).toEqual(["text", "text", "range", "range"]);
      expectTypeOf(sent).toEqualTypeOf<["text", "text", "range", "range"]>();
    });

    it("refuses a content-type h3 refuses or routes to another schema", async () => {
      const statuses = await Promise.all([
        readStatus(
          mediaFetch("/range", {
            method: "POST",
            // @ts-expect-error a media range, which h3 answers with a 415
            headers: { "content-type": "text/*" },
            body: "a",
          }),
        ),
        readStatus(
          mediaFetch("/range", {
            method: "POST",
            // @ts-expect-error no subtype, which h3 answers with a 422
            headers: { "content-type": "text/" },
            body: "a",
          }),
        ),
        readStatus(
          mediaFetch("/mixed", {
            method: "POST",
            // @ts-expect-error a media type `/mixed` does not declare
            headers: { "content-type": "text/plain" },
            body: "a",
          }),
        ),
        readStatus(
          mediaFetch("/text", {
            method: "POST",
            // @ts-expect-error both spellings of the name, which Headers joins into one invalid value
            headers: { "content-type": "text/plain", "Content-Type": "text/plain" },
            body: "a",
          }),
        ),
      ]);
      const unread = (contentType: string) =>
        mediaFetch("/range", {
          method: "POST",
          // @ts-expect-error a content-type that is no literal, which the types cannot read
          headers: { "content-type": contentType },
          body: "a",
        });

      expect(statuses).toEqual([415, 422, 415, 422]);
      expect(await unread("text/plain")).toBe("range");
      await expect(
        mediaFetch("/text", {
          method: "POST",
          // @ts-expect-error a character beyond Latin-1, which fetch's Headers refuses
          headers: { "content-type": "text/plain;€" },
          body: "a",
        }),
      ).rejects.toBeInstanceOf(TypeError);
    });

    it("sends a JSON value or any body under a content-type to `*/*`", async () => {
      const json = await mediaFetch("/any", { method: "POST", body: { a: 1 } });
      const text = await mediaFetch("/any", {
        method: "POST",
        headers: { "content-type": "text/plain" },
        body: "a",
      });

      expect([json, text]).toEqual(["any", "any"]);
      expectTypeOf(json).toEqualTypeOf<"any">();
      expectTypeOf(text).toEqualTypeOf<"any">();
      // @ts-expect-error a Blob without a type is sent without a content-type
      expect(await readStatus(mediaFetch("/any", { method: "POST", body: new Blob(["a"]) }))).toBe(
        415,
      );
      expect(
        await readStatus(
          // @ts-expect-error fetch sends a FormData under a content-type the call sets, without its boundary
          mediaFetch("/any", {
            method: "POST",
            headers: { "content-type": "multipart/form-data" },
            body: new FormData(),
          }),
        ),
      ).toBe(400);
    });

    it("sends a string to a JSON schema as the JSON text ofetch sends it as", async () => {
      const text = await mediaFetch("/label", { method: "POST", body: JSON.stringify("urgent") });
      const imported = await mediaFetch("/import", { method: "POST", body: JSON.stringify([1]) });

      expect([text, imported]).toEqual(["urgent", "import"]);
      expectTypeOf(imported).toEqualTypeOf<"import">();
    });

    it("takes the content-types ofetch fills in or reads: an empty one for JSON, the form type for a plain object", async () => {
      const json = await mediaFetch("/mixed", {
        method: "POST",
        headers: { "content-type": "" },
        body: { a: 1 },
      });
      const params = await mediaFetch("/urlencoded", {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded;charset=UTF-8" },
        body: new URLSearchParams({ name: "Ada" }),
      });
      const object = await mediaFetch("/urlencoded", {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: { name: "Ada" },
      });

      expect([json, params, object]).toEqual(["mixed", "urlencoded", "urlencoded"]);
      expectTypeOf(object).toEqualTypeOf<"urlencoded">();
      expect(
        await readStatus(
          // @ts-expect-error ofetch sends an object as a form only under the form type as written
          mediaFetch("/urlencoded", {
            method: "POST",
            headers: { "content-type": "application/x-www-form-urlencoded;charset=UTF-8" },
            body: { name: "Ada" },
          }),
        ),
      ).toBe(400);
    });

    it("takes a body fetch sets the content-type of, when it reaches the schema", async () => {
      const found = await mediaFetch("/search", { method: "QUERY", body: "mug" });

      expect(found).toBe("search");
      expectTypeOf(found).toEqualTypeOf<"search">();
    });

    it("leaves an optional body out of a call ofetch does not serialize the body of", async () => {
      const filtered = await Promise.all([
        mediaFetch("/filter", { method: "OPTIONS" }),
        mediaFetch("/filter", { method: "QUERY" }),
        mediaFetch("/filter", { method: "QUERY", headers: { "content-type": "application/json" } }),
        mediaFetch("/filter", {
          method: "QUERY",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ q: "mug" }),
        }),
      ]);

      expect(filtered).toEqual(["all", "all", "all", "mug"]);
      expectTypeOf(filtered).toEqualTypeOf<[string, string, string, string]>();
    });

    it("reads header names in any case, takes values only known at run time, and refuses a value fetch's Headers throws on", async () => {
      const token = ["Bearer", "t"].join(" ");
      const count = [1, 2].length;
      const auth = await mediaFetch("/auth", {
        headers: { "X-A": `id-${count}`, "authorization": SIGNED_TOKEN },
      });
      const plain = await mediaFetch("/plain", {
        headers: { "authorization": token, "range": `bytes=0-${count}`, "x-count": count },
      });

      expect([auth, plain]).toEqual(["auth", "2"]);
      expectTypeOf(auth).toEqualTypeOf<"auth">();
      expectTypeOf(plain).toEqualTypeOf<string>();
      await expect(
        // @ts-expect-error a character beyond Latin-1, which fetch's Headers refuses
        mediaFetch("/auth", { headers: { "x-a": "€" } }),
      ).rejects.toBeInstanceOf(TypeError);
      await expect(
        // @ts-expect-error a space in a header name, which fetch's Headers refuses
        mediaFetch("/plain", { headers: { "x count": "1" } }),
      ).rejects.toBeInstanceOf(TypeError);
      // @ts-expect-error a control character, which an HTTP field value cannot carry
      const unsent = () => mediaFetch("/auth", { headers: { "x-a": "a\u000bb" } });

      expect(unsent).toBeTypeOf("function");
    });

    it("keeps the headers record open and takes a Headers instance where nothing is required", async () => {
      const auth = await mediaFetch("/auth", {
        headers: { "x-a": "1", "authorization": "Bearer t" },
      });
      const form = await mediaFetch("/form", {
        method: "POST",
        body: namedForm(),
        headers: new Headers(),
      });
      const lit = await mediaFetch("/lit", { headers: { "x-mode": null } });

      expect([auth, form, lit]).toEqual(["auth", "form", "lit"]);
      expectTypeOf(auth).toEqualTypeOf<"auth">();
      expectTypeOf(form).toEqualTypeOf<"form">();
      expectTypeOf(lit).toEqualTypeOf<"lit">();
      expect(
        // @ts-expect-error `x-a` is required
        await readStatus(mediaFetch("/auth", { headers: { authorization: "Bearer t" } })),
      ).toBe(400);
      // @ts-expect-error a Headers instance cannot prove `x-a`
      expect(await mediaFetch("/auth", { headers: new Headers({ "x-a": "1" }) })).toBe("auth");
      // @ts-expect-error `undefined` is sent as the text "undefined", which the string schema takes
      expect(await mediaFetch("/auth", { headers: { "x-a": undefined } })).toBe("auth");
      // @ts-expect-error `null` is sent as the text "null", which the string schema takes
      expect(await mediaFetch("/auth", { headers: { "x-a": null } })).toBe("auth");
      expect(
        // @ts-expect-error an extra header takes no undefined either
        await mediaFetch("/auth", { headers: { "x-a": "1", "authorization": undefined } }),
      ).toBe("auth");
    });
  });

  describe("implicit statuses", () => {
    const Problem = z.object({ message: z.string() });
    const statuses = defineEndpoints({
      "/plain": defineEndpoint({ method: "GET", handler: () => "plain" as const }),
      "/query": defineEndpoint({
        method: "GET",
        validate: {
          query: z.object({ q: z.string() }),
          response: { 200: z.string(), 400: Problem, 500: Problem },
        },

        handler: (event) => {
          const { q } = event.validated.query;

          if (q === "crash") throw new Error("Search crashed");

          if (q === "" || q === "down") {
            event.res.status = q === "" ? 400 : 500;
            return { message: q === "" ? "Empty query" : "Search is down" };
          }

          return q;
        },
      }),
      "/hooked": defineEndpoint({
        method: "POST",
        validate: {
          body: z.object({ a: z.number() }),
          response: { 200: z.literal("hooked"), 422: Problem },
          onError: () => ({ status: 422, message: "Unprocessable Content" }),
        },

        handler: async (event) => {
          await getEndpointInput(event).body();
          return "hooked" as const;
        },
      }),
      "/missing": defineEndpoint({
        method: "GET",
        validate: { response: { 404: NotFound } },

        handler: (event) => {
          event.res.status = 404;
          return { message: "Not found" };
        },
      }),
      "/proxied": defineEndpoint({
        method: "GET",
        validate: { response: { 404: NotFound } },

        handler: () => new Response("proxied", { headers: { "content-type": "text/plain" } }),
      }),
    });

    type StatusRoutes = InferRoutes<typeof statuses>;

    const statusFetch = createEndpointFetch<StatusRoutes>({
      fetch: new H3({ silent: true }).register(statuses).request,
      retry: 0,
    });

    it("receives the errors the runtime answers on its own, next to the declared body of the same status", async () => {
      const plainResponse = await statusFetch.raw("/plain", { ignoreResponseError: true });
      const queried = await statusFetch.raw("/query", {
        query: { q: "bug" },
        ignoreResponseError: true,
      });
      const emptyQuery = await statusFetch.raw("/query", {
        query: { q: "" },
        ignoreResponseError: true,
      });
      const invalidQuery = await statusFetch.raw("/query", {
        // @ts-expect-error `q` is required, which h3 answers with its validation error
        query: {},
        ignoreResponseError: true,
      });
      const down = await statusFetch.raw("/query", {
        query: { q: "down" },
        ignoreResponseError: true,
      });
      const crashed = await statusFetch.raw("/query", {
        query: { q: "crash" },
        ignoreResponseError: true,
      });
      const hooked = await statusFetch.raw("/hooked", {
        method: "POST",
        body: { a: 1 },
        ignoreResponseError: true,
      });
      const malformed = await statusFetch.raw("/hooked", {
        method: "POST",
        headers: { "content-type": "application/json" },
        // @ts-expect-error a string is sent as is, here as malformed JSON
        body: "{",
        ignoreResponseError: true,
      });
      const unannounced = await statusFetch.raw("/hooked", {
        method: "POST",
        // @ts-expect-error a Blob without a type is sent without a content-type
        body: new Blob(['{"a":1}']),
        ignoreResponseError: true,
      });
      const unprocessable = await statusFetch.raw("/hooked", {
        method: "POST",
        // @ts-expect-error `a` is a number, which the error of validate.onError answers
        body: { a: "x" },
        ignoreResponseError: true,
      });
      const malformedType = await statusFetch.raw("/hooked", {
        method: "POST",
        // @ts-expect-error a content-type that is no media type, which h3 answers with a 422
        headers: { "content-type": "json" },
        body: { a: 1 },
        ignoreResponseError: true,
      });
      const plain = await statusFetch("/plain");

      expect([plainResponse.status, plainResponse._data]).toEqual([200, "plain"]);
      expectTypeOf(plainResponse).toEqualTypeOf<
        EndpointFetchResponse<"default", "plain"> | EndpointFetchResponse<500, UnhandledWire>
      >();
      expect([queried.status, queried._data]).toEqual([200, "bug"]);
      expect([emptyQuery.status, emptyQuery._data]).toEqual([400, { message: "Empty query" }]);
      expect([invalidQuery.status, invalidQuery._data]).toEqual([
        400,
        expect.objectContaining({ status: 400, message: "Validation failed" }),
      ]);
      expect([down.status, down._data]).toEqual([500, { message: "Search is down" }]);
      expect([crashed.status, crashed._data]).toEqual([
        500,
        expect.objectContaining({ status: 500, unhandled: true }),
      ]);
      expectTypeOf(queried).toEqualTypeOf<
        | EndpointFetchResponse<200, string>
        | EndpointFetchResponse<400, { message: string } | ValidationErrorWire>
        | EndpointFetchResponse<500, { message: string } | UnhandledWire>
      >();
      expect([hooked.status, hooked._data]).toEqual([200, "hooked"]);
      expect([malformed.status, malformed._data]).toEqual([
        400,
        { status: 400, statusText: "Bad Request", message: "Invalid JSON body" },
      ]);
      expect([unannounced.status, unannounced._data]).toEqual([
        415,
        expect.objectContaining({ status: 415, statusText: "Unsupported Media Type" }),
      ]);
      expect([unprocessable.status, unprocessable._data]).toEqual([
        422,
        expect.objectContaining({ status: 422, message: "Unprocessable Content" }),
      ]);
      expect([malformedType.status, malformedType._data]).toEqual([
        422,
        expect.objectContaining({ status: 422, message: "Malformed Content-Type header" }),
      ]);
      expectTypeOf(hooked).toEqualTypeOf<
        | EndpointFetchResponse<200, "hooked">
        | EndpointFetchResponse<400, InvalidBodyErrorWire>
        | EndpointFetchResponse<415, HTTPErrorWire>
        | EndpointFetchResponse<422, { message: string } | HTTPErrorWire>
        | EndpointFetchResponse<500, UnhandledWire>
      >();
      expect(plain).toBe("plain");
      expectTypeOf(plain).toEqualTypeOf<"plain">();
    });

    it("types the same errors by status with EndpointErrors, refusing a method the route does not answer", () => {
      expectTypeOf<EndpointErrors<"/query", "GET", StatusRoutes>>().toEqualTypeOf<{
        400: { message: string } | ValidationErrorWire;
        500: { message: string } | UnhandledWire;
      }>();
      expectTypeOf<EndpointErrors<"/query", "HEAD", StatusRoutes>>().toEqualTypeOf<{
        400: undefined;
        500: undefined;
      }>();
      expectTypeOf<EndpointErrors<"/hooked", "post", StatusRoutes>>().toEqualTypeOf<{
        400: InvalidBodyErrorWire;
        415: HTTPErrorWire;
        422: { message: string } | HTTPErrorWire;
        500: UnhandledWire;
      }>();
      // @ts-expect-error `/query` answers GET and HEAD only
      expectTypeOf<EndpointErrors<"/query", "POST", StatusRoutes>>().toBeObject();
    });

    it("resolves a route declaring no status below 400 to unknown, throwing its declared error", async () => {
      const proxied = await statusFetch("/proxied");

      expect(proxied).toBe("proxied");
      expectTypeOf(proxied).toBeUnknown();
      expect(await readStatus(statusFetch("/missing"))).toBe(404);
    });
  });

  describe("redirects", () => {
    const Location = z.object({ location: z.string() });
    const moved = defineEndpoint({
      method: "GET",
      validate: {
        query: z.object({ to: z.enum(["stay", "item", "missing"]) }),
        response: { 200: z.object({ id: z.number() }), 302: { headers: Location } },
      },

      handler: (event) => {
        const { to } = event.validated.query;
        return to === "stay" ? { id: 1 } : redirect(`/${to}`);
      },
    });
    const redirectingApp = new H3().get("/moved", moved).get("/item", () => ({ target: true }));
    type MovedRoutes = InferRoutes<{ "/moved": typeof moved }>;

    const Item = z.object({ id: z.number() });
    const mixed = defineEndpoint({
      method: "GET",
      validate: { response: { 200: Item, 302: { headers: Location }, 404: NotFound } },

      handler: (event) => {
        const to = event.url.searchParams.get("to");
        if (to === "away") return redirect("/item");
        if (to !== "missing") return { id: 1 };
        event.res.status = 404;
        return { message: "Not found" };
      },
    });
    const callback = defineEndpoint({
      method: "GET",
      validate: { response: { 302: { headers: Location }, 400: NotFound } },

      handler: () => redirect("/item"),
    });
    const conditional = defineEndpoint({
      method: "GET",
      validate: { response: { 200: Item, 304: z.null() } },

      handler: (event) => (event.req.headers.has("if-none-match") ? noContent(304) : { id: 1 }),
    });
    const redirectFetch = createEndpointFetch<
      InferRoutes<{
        "/mixed": typeof mixed;
        "/callback": typeof callback;
        "/cond": typeof conditional;
      }>
    >({
      fetch: new H3()
        .get("/mixed", mixed)
        .get("/callback", callback)
        .get("/cond", conditional)
        .get("/item", () => ({ target: true })).request,
      retry: 0,
    });

    it("resolve to the redirect itself in process, not redirected", async () => {
      const localFetch = createEndpointFetch<MovedRoutes>({
        fetch: (input, init) => redirectingApp.request(input, init),
        baseURL: "http://localhost",
      });

      const redirection = await localFetch.raw("/moved", { query: { to: "item" } });
      const direct = await localFetch.raw("/moved", { query: { to: "stay" } });

      expect([redirection.status, redirection.redirected, typeof redirection._data]).toEqual([
        302,
        false,
        "string",
      ]);
      expect([direct.status, direct.redirected, direct._data]).toEqual([200, false, { id: 1 }]);

      if (!redirection.redirected && redirection.status !== 200) {
        expectTypeOf(redirection.status).toEqualTypeOf<302 | 0>();
        expectTypeOf(redirection._data).toEqualTypeOf<unknown>();
      }

      expectTypeOf<EndpointErrors<"/moved", "GET", MovedRoutes>>().toEqualTypeOf<{
        [status: number]: unknown;
      }>();

      if (!direct.redirected && direct.status === 200) {
        expectTypeOf(direct._data).toEqualTypeOf<{ id: number } | undefined>();
      }
    });

    it("follow the redirect over the network, to the status and body or error of its target", async () => {
      const server = serve(redirectingApp, { port: 0, silent: true });
      await server.ready();

      try {
        const networkFetch = createEndpointFetch<MovedRoutes>({ baseURL: server.url! });

        const followed = await networkFetch.raw("/moved", { query: { to: "item" } });
        const manual = await networkFetch.raw("/moved", {
          query: { to: "item" },
          redirect: "manual",
        });
        const failed = await networkFetch("/moved", { query: { to: "missing" } }).then(
          () => undefined,
          (error: FetchError) => error,
        );

        expect([followed.status, followed.redirected, followed._data]).toEqual([
          200,
          true,
          { target: true },
        ]);
        expect([manual.status, manual.redirected]).toEqual([302, false]);
        expect([failed?.statusCode, failed?.response?.redirected]).toEqual([404, true]);

        if (followed.redirected) {
          expectTypeOf(followed.status).toEqualTypeOf<number>();
          expectTypeOf(followed._data).toEqualTypeOf<unknown>();
        }
      } finally {
        await server.close(true);
      }
    });

    it("type the data of an operation declaring a redirect as unknown, a HEAD call's as undefined", async () => {
      const mixedData = await redirectFetch("/mixed");
      const callbackData = await redirectFetch("/callback");
      const condData = await redirectFetch("/cond");
      const notModified = await redirectFetch("/cond", { headers: { "if-none-match": '"1"' } });
      const mixedHead = await redirectFetch("/mixed", { method: "HEAD" });

      expect(mixedData).toEqual({ id: 1 });
      expectTypeOf(mixedData).toEqualTypeOf<unknown>();
      expect(typeof callbackData).toBe("string");
      expectTypeOf(callbackData).toEqualTypeOf<unknown>();
      expect([condData, notModified]).toEqual([{ id: 1 }, undefined]);
      expectTypeOf(condData).toEqualTypeOf<{ id: number } | undefined>();
      expect(mixedHead).toBeUndefined();
      expectTypeOf(mixedHead).toEqualTypeOf<undefined>();
    });

    it("tell the raw responses apart by redirected and status", async () => {
      const item = await redirectFetch.raw("/mixed");
      const away = await redirectFetch.raw("/mixed", { query: { to: "away" } });
      const missing = await redirectFetch.raw("/mixed", {
        query: { to: "missing" },
        ignoreResponseError: true,
      });
      const callback = await redirectFetch.raw("/callback");
      const notModified = await redirectFetch.raw("/cond", {
        headers: { "if-none-match": '"1"' },
      });

      expect([item.status, item.redirected, item._data]).toEqual([200, false, { id: 1 }]);
      expect([away.status, away.redirected]).toEqual([302, false]);
      expect([missing.status, missing._data]).toEqual([404, { message: "Not found" }]);
      expect([callback.status, callback.redirected]).toEqual([302, false]);
      expect(notModified.status).toBe(304);
      expectTypeOf(callback.status).toEqualTypeOf<number>();
      expectTypeOf(notModified.status).toEqualTypeOf<200 | 304>();

      if (!item.redirected && item.status === 200) {
        expectTypeOf(item._data).toEqualTypeOf<{ id: number } | undefined>();
      }

      if (!away.redirected && away.status !== 200) {
        expectTypeOf(away.status).toEqualTypeOf<302 | 0>();
        expectTypeOf(away._data).toEqualTypeOf<unknown>();
      }

      if (away.redirected) {
        expectTypeOf(away.status).toEqualTypeOf<number>();
        expectTypeOf(away._data).toEqualTypeOf<unknown>();
      }

      if (!missing.redirected && missing.status === 404) {
        expectTypeOf(missing._data).toEqualTypeOf<{ message: string } | undefined>();
      }

      if (!callback.redirected) {
        expectTypeOf(callback.status).toEqualTypeOf<302 | 0>();
      }
    });
  });

  describe("template literal paths", () => {
    const item = defineEndpoint({
      method: "GET",
      validate: { params: z.object({ id: z.string() }), response: z.object({ ok: z.boolean() }) },

      handler: () => ({ ok: true }),
    });
    const namedItem = defineEndpoint({
      method: "GET",
      validate: { params: z.object({ id: z.string() }) },

      handler: () => "item" as const,
    });
    const anySearch = defineEndpoint({ handler: () => "search" as const });
    const querySearch = defineEndpoint({ method: "QUERY", handler: () => "query" as const });
    const termSearch = defineEndpoint({
      method: "GET",
      validate: { query: z.object({ term: z.string() }) },

      handler: () => "term" as const,
    });
    const itemFetch = createEndpointFetch<InferRoutes<{ "/items/:id/tags": typeof item }>>({
      fetch: new H3().all("/items/:id/tags", item).request,
      retry: 0,
    });
    const siblingFetch = createEndpointFetch<
      InferRoutes<{
        "/c/search": typeof anySearch;
        "/q/search": typeof querySearch;
        "/t/search": typeof termSearch;
        "/c/:id": typeof namedItem;
        "/q/:id": typeof namedItem;
        "/t/:id": typeof namedItem;
      }>
    >({
      fetch: new H3()
        .all("/c/search", anySearch)
        .all("/q/search", querySearch)
        .all("/t/search", termSearch)
        .all("/c/:id", namedItem)
        .all("/q/:id", namedItem)
        .all("/t/:id", namedItem).request,
      retry: 0,
    });
    const id: string = "a";
    const search: string = "search";

    it("sends a path whose holes the route's pattern also fits as a concrete path, without routerParams", async () => {
      const concrete = await itemFetch(`/items/${id}/tags`);
      const filled = await itemFetch("/items/:id/tags", { routerParams: { id } });

      expect([concrete, filled]).toEqual([{ ok: true }, { ok: true }]);
      expectTypeOf(concrete).toEqualTypeOf<{ ok: boolean }>();
      expectTypeOf(filled).toEqualTypeOf<{ ok: boolean }>();
    });

    it("types a hole a static route may also be by every route it may reach, a pattern call's params included", async () => {
      const byHole = await siblingFetch(`/c/${id}`);
      const bySearchHole = await siblingFetch(`/c/${search}`);
      const byFilledHole = await siblingFetch("/c/:id", { routerParams: { id } });
      const byMug = await siblingFetch("/c/mug");
      const byFilledMug = await siblingFetch("/c/:id", { routerParams: { id: "mug" } });
      const byFilledSearch = await siblingFetch("/c/:id", { routerParams: { id: "search" } });
      const byEncoded = await siblingFetch("/c/:id", { routerParams: { id: "se arch" } });
      const byTrailingSlash = await siblingFetch("/c/search/");

      expect([
        byHole,
        bySearchHole,
        byFilledHole,
        byMug,
        byFilledMug,
        byFilledSearch,
        byEncoded,
        byTrailingSlash,
      ]).toEqual(["item", "search", "item", "item", "item", "search", "item", "search"]);
      expectTypeOf(byHole).toEqualTypeOf<"search" | "item">();
      expectTypeOf(bySearchHole).toEqualTypeOf<"search" | "item">();
      expectTypeOf(byFilledHole).toEqualTypeOf<"search" | "item">();
      expectTypeOf(byMug).toEqualTypeOf<"item">();
      expectTypeOf(byFilledMug).toEqualTypeOf<"item">();
      expectTypeOf(byFilledSearch).toEqualTypeOf<"search">();
      // `se%20arch` is sent, which no static segment matches
      expectTypeOf(byEncoded).toEqualTypeOf<"item">();
      // rou3 matches a path with a trailing slash as the path without it
      expectTypeOf(byTrailingSlash).toEqualTypeOf<"search">();
    });

    it("leaves out a reached route answering the method with a 405, and asks the options of every other one", async () => {
      const byQueryHole = await siblingFetch(`/q/${id}`);
      const byTermHole = await siblingFetch(`/t/${search}`, { query: { term: "mug" } });

      expect([byQueryHole, byTermHole]).toEqual(["item", "term"]);
      expect(await readStatus(siblingFetch(`/q/${search}`))).toBe(405);
      expectTypeOf(byQueryHole).toEqualTypeOf<"item">();
      expectTypeOf(byTermHole).toEqualTypeOf<"term" | "item">();
      // @ts-expect-error `${string}` may be `search`, which requires its `term` query
      expect(await readStatus(siblingFetch(`/t/${search}`))).toBe(400);
    });
  });
});

/** Defines a GET endpoint answering its name and the router params it reads. */
function defineEchoingGet<const TName extends string>(name: TName) {
  return defineEndpoint({
    method: "GET",

    handler: (event) => ({ name, params: getRouterParams(event) }),
  });
}

/** What an endpoint of {@link defineEchoingGet} answers. */
type Echoed<TName extends string> = { name: TName; params: Record<string, string> };

/** Defines a POST endpoint answering its name. */
function defineNamedPost(name: string) {
  return defineEndpoint({ method: "POST", handler: () => ({ name }) });
}

/** The status of the `FetchError` a call rejects with. */
async function readStatus(call: Promise<unknown>): Promise<number | undefined> {
  return call.then(
    () => undefined,
    (error: FetchError) => error.status,
  );
}

function toHref(input: Request | URL | string): string {
  return typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
}
