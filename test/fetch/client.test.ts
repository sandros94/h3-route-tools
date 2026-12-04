import { H3, HTTPError, defineHandler, getQuery, getRouterParams, redirect, serve } from "h3";
import type { useRequestFetch } from "nuxt/app";
import { FetchError, ofetch } from "ofetch";
import { describe, expect, expectTypeOf, it } from "vitest";
import { z } from "zod";

import { defineEndpoint } from "../../src/endpoint.ts";
import { createEndpointFetch } from "../../src/fetch/client.ts";
import type {
  EndpointFetch,
  EndpointFetchResponse,
  EndpointRouterParams,
  EndpointRoutes,
  FetchMethodName,
} from "../../src/fetch/client.ts";
import { defineEndpoints } from "../../src/routes.ts";
import type { EndpointOperation, EndpointRoute, InferRoutes } from "../../src/routes.ts";
import type {
  InvalidBodyErrorWire,
  TypedFormData,
  TypedSearchParams,
  ValidationErrorWire,
} from "../../src/wire.ts";
import { defineNamedGet, sku } from "../fixtures/fetch-endpoints.ts";
import { Issue, NotFound } from "../fixtures/issue-api.ts";
import type { Routes as NitroRoutes } from "../fixtures/nitro/routes.d.ts";

const echoParams = defineEndpoint({ handler: (event) => getRouterParams(event) });
const kind = defineEndpoint({
  validate: { params: z.object({ kind: z.enum(["bug", "task"]) }) },

  handler: (event) => event.context.validated.params,
});

const issues = defineEndpoint({
  validate: { params: z.object({ id: z.string() }) },

  get: {
    validate: {
      query: z.object({ limit: z.coerce.number(), tags: z.array(z.string()).optional() }),
    },
    handler: (event) => event.context.validated,
  },
  post: {
    validate: {
      headers: z.object({ "x-tenant": z.string() }),
      body: z.object({ title: z.string() }),
      response: { 201: Issue, 404: NotFound, 409: z.null() },
    },
    handler: async (event) => {
      if (event.context.validated.params.id !== "web") {
        throw HTTPError.status(404, "Not Found", { message: "Project not found" });
      }

      event.res.status = 201;

      return { id: 1, title: (await event.req.json()).title, createdAt: new Date(0) };
    },
  },
});

const issue = defineEndpoint({
  validate: { params: z.object({ id: z.string(), number: z.coerce.number() }) },

  get: { handler: (event) => event.context.validated.params },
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
  },

  handler: async (event) => {
    if (event.req.headers.get("content-type")?.startsWith("multipart/form-data")) {
      const form = await event.req.formData();
      return { size: (form.get("file") as File).size, note: form.get("note") };
    }

    return { url: new URLSearchParams(await event.req.text()).get("url") };
  },
});

const search = defineEndpoint({
  method: "QUERY",
  validate: { body: z.object({ q: z.string() }) },

  handler: async (event) => ({ method: event.req.method, body: await event.req.json() }),
});

const anyJSON = defineEndpoint({
  method: ["POST", "PUT", "PATCH", "DELETE", "QUERY"],
  validate: { body: z.json() },

  handler: async (event) => ({
    type: event.req.headers.get("content-type"),
    body: await event.req.json(),
  }),
});

const rawBody = defineEndpoint({
  handler: async (event) => ({
    type: event.req.headers.get("content-type"),
    text: await event.req.text(),
  }),
});

const text = defineEndpoint({
  method: "POST",
  validate: { body: { "text/plain": z.string() } },

  handler: (event) => event.req.text(),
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

  handler: (event) => event.req.json(),
});

const reminders = defineEndpoint({
  method: "POST",
  validate: { body: z.object({ at: z.date() }) },

  handler: async (event) => (await event.req.json()).at.toISOString(),
});

const tagged = defineEndpoint({
  method: "GET",
  validate: { query: z.object({ tag: z.union([z.string(), z.array(z.string())]).optional() }) },

  handler: (event) => event.context.validated.query,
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
  "/text": text,
  "/all/**": echoParams,
  "/optional/:id?": echoParams,
  "/notes": notes,
  "/reminders": reminders,
  "/tagged": tagged,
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
    handler: () => [],
  },
  post: {
    validate: {
      headers: z.object({ "x-tenant": z.string() }),
      body: z.object({ title: z.string() }),
      response: { 201: Issue, 404: NotFound, 409: z.null() },
    },
    handler: () => ({ id: 1, title: "", createdAt: new Date() }),
  },
});
const apiNewIssue = defineEndpoint({
  method: "GET",
  validate: { response: z.object({ template: z.string() }) },

  handler: () => ({ template: "" }),
});
const apiIssue = defineEndpoint({
  validate: { params: z.object({ id: z.string(), number: z.coerce.number() }) },

  get: {
    validate: { response: Issue },
    handler: () => ({ id: 1, title: "", createdAt: new Date() }),
  },
  delete: { validate: { response: { 204: z.null() } }, handler: () => null },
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

  handler: () => ({ size: 0 }),
});
const apiSearch = defineEndpoint({
  method: "QUERY",
  validate: { body: z.object({ q: z.string() }), response: z.array(Issue) },

  handler: () => [],
});
const apiEvents = defineEndpoint({
  method: "GET",
  validate: { response: { 404: NotFound } },
  raw: { response: { 200: { "text/event-stream": true } } },

  handler: () => new ReadableStream(),
});
const apiTunnel = defineEndpoint({ method: "CONNECT", handler: () => null });
const apiLoopback = defineEndpoint({ method: "TRACE", handler: () => null });
const apiFiles = defineEndpoint({ handler: () => "file" as const });
const apiHealth = defineHandler(() => ({ ok: true }));
const apiBlob = defineEndpoint({ method: "GET", handler: () => new Blob(["x"]) });

const apiFetch = createEndpointFetch<APIRoutes>({ baseURL: "https://api.example.com" });

declare const requestFetch: ReturnType<typeof useRequestFetch>;

type Routes = InferRoutes<typeof endpoints>;

/** The routes of {@link apiFetch}, typed only: its calls are never sent. */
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

  it(
    "types a route pattern by its params and its response, which require routerParams",
    typecheck(async () => {
      expectTypeOf(
        await apiFetch("/projects/:id/issues", {
          routerParams: { id: "web" },
          query: { limit: 10 },
        }),
      ).toEqualTypeOf<IssueWire[]>();
      expectTypeOf(
        await apiFetch("/projects/:id/issues/:number", { routerParams: { id: "web", number: 7 } }),
      ).toEqualTypeOf<IssueWire>();
      // @ts-expect-error routerParams are required on a pattern
      await apiFetch("/projects/:id/issues/:number");
      await apiFetch("/projects/:id/issues/:number", {
        // @ts-expect-error `other` is no param of the route
        routerParams: { id: "web", number: 7, other: "x" },
      });
    }),
  );

  it("sends a concrete path as is, encoded separators included", async () => {
    expect(await $fetch("/projects/web/issues/7")).toEqual({ id: "web", number: 7 });
    expect(await $fetch("/echo/a%2Fb/c")).toEqual({ id: "a%2Fb", path: "c" });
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

  it(
    "resolves a concrete path, static before dynamic, refusing one no route matches",
    typecheck(async () => {
      const issueNumber = 7 as number;

      expectTypeOf(await apiFetch("/projects/web/issues/7")).toEqualTypeOf<IssueWire>();
      expectTypeOf(await apiFetch("/projects/web/issues/new")).toEqualTypeOf<{
        template: string;
      }>();
      // @ts-expect-error `/projects/:id/issues/new` answers DELETE with a 405
      await apiFetch("/projects/web/issues/new", { method: "DELETE" });
      expectTypeOf(await apiFetch("/files/a/b.txt")).toEqualTypeOf<"file">();
      expectTypeOf(
        await apiFetch(`/projects/web/issues/${issueNumber}`),
      ).toEqualTypeOf<IssueWire>();
      // @ts-expect-error routerParams belong to a pattern
      await apiFetch("/projects/web/issues/7", { routerParams: { id: "web" } });
      // @ts-expect-error no route matches
      await apiFetch("/nope");
      // @ts-expect-error a named wildcard needs one segment
      await apiFetch("/files");
      // @ts-expect-error an unnamed wildcard has no pattern form
      await apiFetch("/assets/**");
      expectTypeOf(await apiFetch("/assets/a/b.png")).toEqualTypeOf<"file">();
    }),
  );

  it(
    "types nitro's catch-all, which also matches its bare prefix",
    typecheck(async () => {
      expectTypeOf(await apiFetch("/catch/a/b")).toEqualTypeOf<"file">();
      expectTypeOf(await apiFetch("/catch")).toEqualTypeOf<"file">();
      expectTypeOf(await apiFetch("/catch/")).toEqualTypeOf<"file">();
      expectTypeOf(
        await apiFetch("/catch/:path(.*)", { routerParams: { path: "a/b" } }),
      ).toEqualTypeOf<"file">();
      expectTypeOf(
        await apiFetch("/catch/:path(.*)", { routerParams: {} }),
      ).toEqualTypeOf<"file">();
      expectTypeOf<keyof APIRoutes["/catch/:path(.*)"]["*"]["params"]>().toEqualTypeOf<"path">();
      expectTypeOf<{}>().toExtend<APIRoutes["/catch/:path(.*)"]["*"]["params"]>();
    }),
  );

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
    expect(await $fetch("/tagged", { query: { tag: "a" } })).toEqual({ tag: "a" });
    expect(await $fetch("/tagged", { query: { tag: ["a", "b"] } })).toEqual({ tag: ["a", "b"] });
    expect(await $fetch("/tagged", { query: { tag: [] } })).toEqual({});
    expect(await $fetch("/tagged", { query: {} })).toEqual({});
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

  it(
    "types the method per route, case-insensitively, and the query and params of the GET input",
    typecheck(async () => {
      expectTypeOf(await apiFetch("/files/a", { method: "PUT" })).toEqualTypeOf<"file">();
      // @ts-expect-error `/uploads` answers POST only
      await apiFetch("/uploads", { body: new FormData() });
      // @ts-expect-error `/projects/web/issues/7` answers GET and DELETE
      await apiFetch("/projects/web/issues/7", { method: "PATCH" });
      expectTypeOf(
        await apiFetch("/projects/web/issues", { query: { limit: 1 }, params: { limit: 2 } }),
      ).toEqualTypeOf<IssueWire[]>();
      // @ts-expect-error unknown query key
      await apiFetch("/projects/web/issues", { query: { limit: 1, page: 2 } });
      // @ts-expect-error ofetch's `params` is typed like the query
      await apiFetch("/projects/web/issues", { query: { limit: 1 }, params: { page: 2 } });
      expectTypeOf(await apiFetch("/health", { params: { a: 1 } })).toEqualTypeOf<{
        ok: boolean;
      }>();
    }),
  );

  it("sends form-data and urlencoded bodies by their class", async () => {
    const form: TypedFormData<{ file: Blob; note: string }> = new FormData();
    form.append("file", new Blob(["hello"]), "hello.txt");
    form.append("note", "hi");
    const searchParams: TypedSearchParams<{ url: string }> = new URLSearchParams({
      url: "https://h3.dev",
    });

    expect(await $fetch("/uploads", { method: "POST", body: form })).toEqual({
      size: 5,
      note: "hi",
    });
    expect(await $fetch("/uploads", { method: "POST", body: searchParams })).toEqual({
      url: "https://h3.dev",
    });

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

  it(
    "types form bodies by their class, refusing a JSON body",
    typecheck(async () => {
      const form: TypedFormData<{ file: Blob }> = new FormData();
      const searchParams: TypedSearchParams<{ url: string }> = new URLSearchParams({ url: "x" });

      expectTypeOf(await apiFetch("/uploads", { method: "POST", body: form })).toEqualTypeOf<{
        size: number;
      }>();
      expectTypeOf(
        await apiFetch("/uploads", { method: "POST", body: searchParams }),
      ).toEqualTypeOf<{ size: number }>();
      // @ts-expect-error `/uploads` takes no JSON body
      await apiFetch("/uploads", { method: "POST", body: { url: "x" } });
    }),
  );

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
    });
    expectTypeOf(received).toEqualTypeOf<{
      id: 1;
      user: { createdAt: string; tags: ["a"] };
      map: Record<string, never>;
      set: Record<string, never>;
      tuple: [string, null, number];
      callbacks: [null];
    }>();
  });

  it("sends a string body as is with an application/json content type, as ofetch does", async () => {
    expect(await untypedFetch("/raw", { method: "POST", body: "hi" })).toEqual({
      type: "application/json",
      text: "hi",
    });
  });

  it("hands a falsy body to fetch untouched, as ofetch does", async () => {
    expect(await untypedFetch("/raw", { method: "POST", body: 0 })).toEqual({
      type: "text/plain;charset=UTF-8",
      text: "0",
    });
    expect(await untypedFetch("/raw", { method: "POST", body: null })).toEqual({
      type: null,
      text: "",
    });
  });

  it("sends a QUERY body as ofetch sends a POST one, a stream with duplex", async () => {
    const urlencoded = { "content-type": "application/x-www-form-urlencoded" };

    expect(await untypedFetch("/raw", { method: "QUERY", body: { q: "bug" } })).toEqual({
      type: "application/json",
      text: '{"q":"bug"}',
    });
    expect(await untypedFetch("/raw", { method: "QUERY", body: '{"q":"bug"}' })).toEqual({
      type: "application/json",
      text: '{"q":"bug"}',
    });
    expect(
      await untypedFetch("/raw", { method: "QUERY", body: { q: "bug" }, headers: urlencoded }),
    ).toEqual({ type: "application/x-www-form-urlencoded", text: "q=bug" });
    expect(
      await untypedFetch("/raw", {
        method: "QUERY",
        body: new Blob(["x"]).stream(),
        headers: { "content-type": "text/plain" },
      }),
    ).toEqual({ type: "text/plain", text: "x" });
    expect(await untypedFetch("/raw", { method: "QUERY", body: 0 })).toEqual({
      type: "text/plain;charset=UTF-8",
      text: "0",
    });
  });

  it(
    "types a QUERY body, refusing QUERY routes without the method",
    typecheck(async () => {
      expectTypeOf(
        await apiFetch("/search", { method: "QUERY", body: { q: "bug" } }),
      ).toEqualTypeOf<IssueWire[]>();
      // @ts-expect-error `/search` answers QUERY only
      await apiFetch("/search");
    }),
  );

  it("sends an object body as urlencoded text under that content type, as ofetch does", async () => {
    expect(
      await untypedFetch("/raw", {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: { url: "https://h3.dev" },
      }),
    ).toEqual({
      type: "application/x-www-form-urlencoded",
      text: "url=https%3A%2F%2Fh3.dev",
    });
  });

  it("sends a string body as is under a non-JSON content type, which the types require", async () => {
    const sent = await $fetch("/text", {
      method: "POST",
      headers: { "content-type": "text/plain" },
      body: "hi",
    });

    expect(sent).toBe("hi");
    expectTypeOf(sent).toEqualTypeOf<string>();
    expect(
      // @ts-expect-error the client would send the string as JSON
      await readStatus($fetch("/text", { method: "POST", body: "hi" })),
    ).toBe(415);
  });

  it("sends a header record entry whose value is undefined as its text, as Headers does", async () => {
    const echoedHeaders = (await untypedFetch("/headers", {
      headers: { "x-a": "1", "x-b": undefined },
    })) as Record<string, string>;

    expect(echoedHeaders["x-a"]).toBe("1");
    expect(echoedHeaders["x-b"]).toBe("undefined");
  });

  it("sends ofetch's params as the query, as ofetch does", async () => {
    expect(await $fetch("/any", { params: { a: 1 }, query: { b: 2 } })).toEqual({
      method: "GET",
      query: { a: "1", b: "2" },
    });
  });

  it("answers any method on a method-less endpoint", async () => {
    expect(await $fetch("/any", { method: "PUT", query: { a: 1 } })).toEqual({
      method: "PUT",
      query: { a: "1" },
    });
  });

  it(
    "types plain handlers and method-less endpoints, refusing a body on GET and unknown options",
    typecheck(async () => {
      expectTypeOf(await apiFetch("/health")).toEqualTypeOf<{ ok: boolean }>();
      expectTypeOf(await apiFetch("/health", { method: "delete" })).toEqualTypeOf<{
        ok: boolean;
      }>();
      // @ts-expect-error GET sends no body
      await apiFetch("/health", { body: { ok: true } });
      // @ts-expect-error unknown option
      await apiFetch("/health", { prams: { id: 1 } });
    }),
  );

  it(
    "refuses CONNECT and TRACE, which Fetch never sends",
    typecheck(async () => {
      const tunnelFetch = createEndpointFetch<
        InferRoutes<{
          "/tunnel": typeof apiTunnel;
          "/loopback": typeof apiLoopback;
        }>
      >();

      // @ts-expect-error Fetch refuses to send CONNECT
      await tunnelFetch("/tunnel", { method: "CONNECT" });
      // @ts-expect-error Fetch refuses to send TRACE
      await tunnelFetch("/loopback", { method: "trace" });
      // @ts-expect-error Fetch refuses to send TRACE
      await apiFetch("/health", { method: "TRACE" });
      expectTypeOf(await apiFetch("/health", { method: "options" })).toEqualTypeOf<{
        ok: boolean;
      }>();
    }),
  );

  it("resolves a null-body status to undefined", async () => {
    const deleted = await $fetch("/projects/web/issues/7", { method: "DELETE" });

    expect(deleted).toBeUndefined();
    expectTypeOf(deleted).toEqualTypeOf<undefined>();
  });

  it("throws a FetchError carrying the error body", async () => {
    const error = await $fetch("/projects/mobile/issues", {
      method: "POST",
      headers: { "x-tenant": "acme" },
      body: { title: "Bug" },
    }).catch((error: unknown) => error);

    expect(error).toBeInstanceOf(FetchError);
    expect((error as FetchError).status).toBe(404);
    expect((error as FetchError).data).toMatchObject({ message: "Project not found" });
  });

  it("resolves every status with ignoreResponseError, the raw response told apart by status", async () => {
    const init = {
      method: "POST",
      headers: { "x-tenant": "acme" },
      body: { title: "Bug" },
      ignoreResponseError: true,
    } as const;

    const response = await $fetch.raw("/projects/mobile/issues", init);

    expect(response.status).toBe(404);
    expectTypeOf(response).toEqualTypeOf<
      | EndpointFetchResponse<201, IssueWire>
      | EndpointFetchResponse<404, { message: string }>
      | EndpointFetchResponse<409, "">
      | EndpointFetchResponse<400, ValidationErrorWire | InvalidBodyErrorWire>
      | EndpointFetchResponse<415, HTTPErrorWire>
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

  it(
    "types raw statuses by responseType",
    typecheck(async () => {
      expectTypeOf(await apiFetch("/events", { responseType: "stream" })).toEqualTypeOf<
        ReadableStream<Uint8Array>
      >();
      expectTypeOf(await apiFetch("/events")).toEqualTypeOf<ReadableStream<Uint8Array>>();
      expectTypeOf(await apiFetch("/events", { responseType: "text" })).toEqualTypeOf<string>();
      expectTypeOf(await apiFetch("/health", { responseType: "text" })).toEqualTypeOf<string>();
      expectTypeOf(await apiFetch("/blob")).toBeUnknown();
      expectTypeOf(await apiFetch("/blob", { responseType: "blob" })).toEqualTypeOf<Blob>();
    }),
  );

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
      "/plus/:rest+": echoParams,
      "/star/:rest*": echoParams,
      "/mix/:name.:ext": echoParams,
      "/grp{/:x}?/end": echoParams,
      "/book{s}": echoParams,
      "/img/*": echoParams,
      "/f/:id/**": echoParams,
      "/n/(\\d+)/:a": echoParams,
      "/café/:id": echoParams,
      "/md/**.md": echoParams,
      "/catch/:path(.*)": echoParams,
      "/under/:_0/:b": echoParams,
      "/two/:x?/{:y}?": echoParams,
      "/mid/*/end": echoParams,
      "/dot/.:x?": echoParams,
      "/pre/*-:y?": echoParams,
    });
    const patternFetch = createEndpointFetch<InferRoutes<typeof patterns>>({
      fetch: new H3().register(patterns).request,
      retry: 0,
    });
    const untypedPatternFetch = patternFetch as unknown as UntypedFetch;

    it("fills modifiers, catch-alls and groups as rou3 reads them", async () => {
      expect(await patternFetch("/re/:id(\\d+)", { routerParams: { id: 12 } })).toEqual({
        id: "12",
      });
      expect(await patternFetch("/plus/:rest+", { routerParams: { rest: "a/b" } })).toEqual({
        rest: "a/b",
      });
      expect(await patternFetch("/star/:rest*", { routerParams: { rest: "a/b" } })).toEqual({
        rest: "a/b",
      });
      expect(await patternFetch("/star/:rest*", { routerParams: {} })).toEqual({});
      expect(
        await patternFetch("/mix/:name.:ext", { routerParams: { name: "a", ext: "tar.gz" } }),
      ).toEqual({
        name: "a",
        ext: "tar.gz",
      });
      expect(await patternFetch("/grp{/:x}?/end", { routerParams: { x: "1" } })).toEqual({
        x: "1",
      });
      expect(await patternFetch("/grp{/:x}?/end", { routerParams: {} })).toEqual({});
      expect(await patternFetch("/book{s}", { routerParams: {} })).toEqual({});
      expect(await patternFetch("/café/:id", { routerParams: { id: "é" } })).toEqual({
        id: "%C3%A9",
      });
    });

    it("fills nitro's catch-all, which also matches its bare prefix", async () => {
      expect(await patternFetch("/catch/:path(.*)", { routerParams: { path: "a/b" } })).toEqual({
        path: "a/b",
      });
      expect(await patternFetch("/catch/:path(.*)", { routerParams: {} })).toEqual({});
      expect(await patternFetch("/catch/a/b")).toEqual({ path: "a/b" });
      expect(await patternFetch("/catch")).toEqual({});
    });

    it("fills unnamed captures by the keys rou3 reads them into", async () => {
      expect(await patternFetch("/img/*", { routerParams: { 0: "a/b c" } })).toEqual({
        0: "a/b%20c",
      });
      expect(await patternFetch("/f/:id/**", { routerParams: { id: "x", 0: "a/b" } })).toEqual({
        id: "x",
        0: "a/b",
        _: "a/b",
      });
      expect(await patternFetch("/f/:id/**", { routerParams: { id: "x", _: "a/b" } })).toEqual({
        id: "x",
        0: "a/b",
        _: "a/b",
      });
      expect(
        await untypedPatternFetch("/f/:id/**", { routerParams: { id: "x", 0: "a/b", _: "a/b" } }),
      ).toEqual({ id: "x", 0: "a/b", _: "a/b" });
      expect(await patternFetch("/f/:id/**", { routerParams: { id: "x" } })).toEqual({ id: "x" });
      expect(await patternFetch("/n/(\\d+)/:a", { routerParams: { 0: 7, a: "b" } })).toEqual({
        0: "7",
        a: "b",
      });
      expect(await untypedPatternFetch("/md/**.md", { routerParams: { 0: "a/b" } })).toEqual({
        0: "a/b",
      });
      await expect(
        untypedPatternFetch("/md/**.md", { routerParams: { _: "a/b" } }),
      ).rejects.toThrow(/^Missing param '0' for '\/md\/\*\*\.md'/);
    });

    it("refuses params the route would read back differently", async () => {
      await expect(
        untypedPatternFetch("/re/:id(\\d+)", { routerParams: { id: "ab" } }),
      ).rejects.toThrow(/^Invalid params for '\/re\/:id\(\\d\+\)': '\/re\/ab' does not match it/);
      await expect(
        untypedPatternFetch("/mix/:name.:ext", { routerParams: { name: "a.b", ext: "c" } }),
      ).rejects.toThrow(
        /^Invalid params for '\/mix\/:name\.:ext': '\/mix\/a\.b\.c' reads 'name' as "a"/,
      );
      await expect(
        untypedPatternFetch("/f/:id/**", { routerParams: { id: "x", 0: "a", _: "b" } }),
      ).rejects.toThrow(
        new TypeError(
          "Invalid param '_' for '/f/:id/**': it is the alias of '0', which it differs from",
        ),
      );
      await expect(untypedPatternFetch("/plus/:rest+", { routerParams: {} })).rejects.toThrow(
        /^Missing param 'rest' for '\/plus\/:rest\+'/,
      );
      // the router reads one segment after the static ones as `y`, the later optional param
      await expect(
        untypedPatternFetch("/two/:x?/{:y}?", { routerParams: { x: "v" } }),
      ).rejects.toThrow(
        /^Invalid params for '\/two\/:x\?\/\{:y\}\?': '\/two\/v' reads 'y' as "v", not undefined/,
      );
      expect(await untypedPatternFetch("/two/:x?/{:y}?", { routerParams: { y: "v" } })).toEqual({
        y: "v",
      });
    });

    it("fills a param named like an unnamed capture", async () => {
      expect(
        await untypedPatternFetch("/under/:_0/:b", { routerParams: { _0: "a", b: "c" } }),
      ).toEqual({
        _0: "a",
        b: "c",
      });
    });

    it("leaves an optional capture out of its segment, keeping the segment's other pieces", async () => {
      expect(await untypedPatternFetch("/pre/*-:y?", { routerParams: { 0: "a" } })).toEqual({
        0: "a",
      });
      expect(await untypedPatternFetch("/pre/*-:y?", { routerParams: { 0: "a", y: "b" } })).toEqual(
        { 0: "a", y: "b" },
      );
    });

    it("refuses a fill leaving a dot segment, which URL parsing resolves away", async () => {
      expect(await untypedPatternFetch("/dot/.:x?", { routerParams: { x: "y" } })).toEqual({
        x: "y",
      });
      await expect(untypedPatternFetch("/dot/.:x?", { routerParams: {} })).rejects.toThrow(
        /^Invalid params for '\/dot\/\.:x\?': '\/dot\/\.' holds the dot segment "\."/,
      );
    });

    it("requires a catch-all before more segments, as rou3 matches it", async () => {
      expect(await untypedPatternFetch("/mid/*/end", { routerParams: { 0: "a/b" } })).toEqual({
        0: "a/b",
      });
      await expect(untypedPatternFetch("/mid/*/end", { routerParams: {} })).rejects.toThrow(
        /^Missing param '0'/,
      );
    });

    it("reads only own params", async () => {
      await expect(
        untypedPatternFetch("/re/:id(\\d+)", {
          routerParams: Object.create({ id: "1" }) as object,
        }),
      ).rejects.toThrow(/^Missing param 'id'/);
    });

    it("refuses a pattern rou3 rejects, with rou3's error as the cause", async () => {
      const error = await untypedPatternFetch("/e/:id?x=:y", {
        routerParams: { id: "1", y: "2" },
      }).catch((error: unknown) => error);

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
    });

    it("refuses HEAD where no route answers GET, which the endpoint answers with a 405", async () => {
      expect(await $fetch("/projects/web/issues/7", { method: "HEAD" })).toBeUndefined();
      // @ts-expect-error `/uploads` answers POST only
      expect(await readStatus($fetch("/uploads", { method: "HEAD" }))).toBe(405);
      // @ts-expect-error `/search` answers QUERY only
      expect(await readStatus($fetch("/search", { method: "HEAD" }))).toBe(405);
    });

    it("reaches the first route registered for HEAD or every method before a GET route", async () => {
      const shadowed = new H3()
        .get("/p/:a/q", defineTaggedGet("get"))
        .register(defineEndpoints({ "/p/**:rest": defineTaggedGet("all") }));
      const fallback = new H3().get("/p/:a/q", defineTaggedGet("get"));

      const head = await shadowed.request("/p/x/q", { method: "HEAD" });
      const get = await shadowed.request("/p/x/q");
      const fallbackHead = await fallback.request("/p/x/q", { method: "HEAD" });

      expect(head.headers.get("x-route")).toBe("all");
      expect(get.headers.get("x-route")).toBe("get");
      expect(fallbackHead.headers.get("x-route")).toBe("get");
    });

    it(
      "types HEAD with the GET input and no response body",
      typecheck(async () => {
        expectTypeOf(
          await apiFetch("/projects/:id/issues/:number", {
            method: "head",
            routerParams: { id: "web", number: 7 },
          }),
        ).toEqualTypeOf<undefined>();
        expectTypeOf(
          await apiFetch("/projects/web/issues/new", { method: "HEAD" }),
        ).toEqualTypeOf<undefined>();
        // @ts-expect-error HEAD sends no body
        await apiFetch("/projects/web/issues/7", { method: "HEAD", body: { a: 1 } });
        expectTypeOf(
          await apiFetch("/events", { method: "HEAD", responseType: "stream" }),
        ).toEqualTypeOf<undefined>();
        expectTypeOf(await apiFetch("/health", { method: "HEAD" })).toEqualTypeOf<undefined>();
        expectTypeOf(
          await apiFetch("/files/a/b.txt", { method: "HEAD" }),
        ).toEqualTypeOf<undefined>();
      }),
    );

    it(
      "types raw HEAD responses per status with an empty body",
      typecheck(async () => {
        expectTypeOf(
          await apiFetch.raw("/projects/web/issues/7", { method: "HEAD" }),
        ).toEqualTypeOf<EndpointFetchResponse<200, undefined>>();
        expectTypeOf(
          await apiFetch.raw("/events", { method: "HEAD", ignoreResponseError: true }),
        ).toEqualTypeOf<
          | EndpointFetchResponse<200, undefined>
          | EndpointFetchResponse<404, undefined>
          | EndpointFetchResponse<500, undefined>
        >();
      }),
    );

    it(
      "refuses HEAD where the route is registered for HEAD without a HEAD operation",
      typecheck(async () => {
        const headFetch = createEndpointFetch<HeadRoutes>();

        expectTypeOf(await headFetch("/x")).toEqualTypeOf<"sku">();
        // @ts-expect-error a HEAD handler without types answers HEAD, not the GET endpoint
        await headFetch("/x", { method: "HEAD" });
      }),
    );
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

    interface MethodRoutes {
      "/m/search": {
        "QUERY": EndpointOperation<typeof apiSearch, "/m/search", "QUERY">;
        "~registered": "QUERY";
      };
      "/m/old": { "~registered": "GET" };
      "/m/:sku": EndpointRoute<typeof sku, "/m/:sku">;
      "/m/:a/q": {
        "GET": EndpointOperation<ReturnType<typeof defineNamedGet<"q">>, "/m/:a/q", "GET">;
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
    }

    const methodFetch = createEndpointFetch<MethodRoutes>();

    it("stops at a static record key, which answers its undeclared methods with a 405", async () => {
      const bySku = await precedenceFetch("/c/x");

      expect(bySku).toBe("sku");
      expectTypeOf(bySku).toEqualTypeOf<"sku">();
      // @ts-expect-error `/c/search` is registered for every method and answers GET with a 405
      expect(await readStatus(precedenceFetch("/c/search"))).toBe(405);
      // @ts-expect-error `/c/search` answers QUERY only
      expect(await readStatus(precedenceFetch("/c/search", { method: "GET" }))).toBe(405);
    });

    it(
      "types a static record key by its operation, and a pattern call by the path it sends",
      typecheck(async () => {
        expectTypeOf(
          await precedenceFetch("/c/search", { method: "QUERY", body: { q: "bug" } }),
        ).toEqualTypeOf<IssueWire[]>();
        expectTypeOf(
          await precedenceFetch("/c/:sku", { routerParams: { sku: "mug" } }),
        ).toEqualTypeOf<"sku">();
        // @ts-expect-error `/c/search` is sent, which answers GET with a 405
        await precedenceFetch("/c/:sku", { routerParams: { sku: "search" } });
      }),
    );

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
      const bySku = await precedenceFetch("/c/x", { method: "HEAD" });
      const byStatic = await precedenceFetch("/d/x/s", { method: "HEAD" });
      const byWildcard = await precedenceFetch("/w/a/b", { method: "HEAD" });

      expect([bySku, byStatic, byWildcard]).toEqual([undefined, undefined, undefined]);
      expectTypeOf(bySku).toEqualTypeOf<undefined>();
      expectTypeOf(byStatic).toEqualTypeOf<undefined>();
      expectTypeOf(byWildcard).toEqualTypeOf<undefined>();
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

    it(
      "falls through a method-specific route that does not answer the method",
      typecheck(async () => {
        expectTypeOf(
          await methodFetch("/m/search", { method: "QUERY", body: { q: "bug" } }),
        ).toEqualTypeOf<IssueWire[]>();
        expectTypeOf(await methodFetch("/m/search")).toEqualTypeOf<"sku">();
        // @ts-expect-error `/m/:sku` is reached for POST and answers it with a 405
        await methodFetch("/m/search", { method: "POST" });
        // @ts-expect-error `/m/old` is registered for GET without an operation
        await methodFetch("/m/old");
        expectTypeOf(await methodFetch("/m/x/q")).toEqualTypeOf<"q">();
        // @ts-expect-error `/m/:a/q` answers GET only, `/m/**:rest` answers POST with a 405
        await methodFetch("/m/x/q", { method: "POST" });
        expectTypeOf(await methodFetch("/m/x/y")).toEqualTypeOf<"rest">();
      }),
    );

    it(
      "types HEAD by the first key registered for HEAD, GET or every method",
      typecheck(async () => {
        expectTypeOf(await methodFetch("/m/search", { method: "HEAD" })).toEqualTypeOf<undefined>();
        expectTypeOf(await methodFetch("/m/x/y", { method: "HEAD" })).toEqualTypeOf<undefined>();
        expectTypeOf(await methodFetch("/h/s")).toEqualTypeOf<"s">();
        expectTypeOf(await methodFetch("/h/s", { method: "HEAD" })).toEqualTypeOf<undefined>();
        expectTypeOf(
          await methodFetch("/h/x", { method: "HEAD", headers: { "x-probe": "1" } }),
        ).toEqualTypeOf<undefined>();
        // @ts-expect-error the HEAD operation of `/h/:x` requires `x-probe`
        await methodFetch("/h/x", { method: "HEAD" });
      }),
    );

    it(
      "types HEAD by a GET key reached before a key registered for every method",
      typecheck(async () => {
        expectTypeOf(await methodFetch("/m/x/q", { method: "HEAD" })).toEqualTypeOf<undefined>();
        expectTypeOf(
          await methodFetch("/m/:a/q", { method: "HEAD", routerParams: { a: "x" } }),
        ).toEqualTypeOf<undefined>();
        // @ts-expect-error `/m/old` is registered for GET without an operation
        await methodFetch("/m/old", { method: "HEAD" });
      }),
    );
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
    const untypedClient = client as unknown as UntypedFetch;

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
    });

    it(
      "takes a $fetch instance typed by its app, which declares no `native`",
      typecheck(async () => {
        const nuxtFetch = createEndpointFetch<Routes>({ $fetch: requestFetch, retry: 0 });

        expectTypeOf(nuxtFetch).toEqualTypeOf<EndpointFetch<Routes>>();
        expectTypeOf(nuxtFetch.native).toEqualTypeOf<typeof fetch>();
        // @ts-expect-error $fetch is an ofetch instance
        createEndpointFetch<Routes>({ $fetch: {} });
        // @ts-expect-error its `create` makes an ofetch instance
        createEndpointFetch<Routes>({ $fetch: { create: () => ({}) } });
        // @ts-expect-error fetch and $fetch are exclusive
        createEndpointFetch<Routes>({ fetch: app.request, $fetch: requestFetch });
      }),
    );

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

    it.each(["POST", "PUT", "PATCH", "DELETE"] as const)(
      "sends an object body as JSON with %s on top of the instance",
      async (method) => {
        expect(await untypedClient("/json", { method, body: { a: [1, "x"] } })).toEqual({
          type: "application/json",
          body: { a: [1, "x"] },
        });
        expect(lastSent().headers.get("x-intercepted")).toBe("yes");
      },
    );

    it("sends a QUERY body through the instance as JSON, as ofetch sends a POST one", async () => {
      expect(await untypedClient("/raw", { method: "QUERY", body: { q: "bug" } })).toEqual({
        type: "application/json",
        text: '{"q":"bug"}',
      });
      expect(lastSent().url).toBe("http://instance.test/raw");
      expect(lastSent().headers.get("x-instance")).toBe("default");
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
    it(
      "types from the empty route registry, which accepts no path",
      typecheck(async () => {
        const emptyFetch = createEndpointFetch({ baseURL: "https://api.example.com" });

        expectTypeOf(emptyFetch).toEqualTypeOf<EndpointFetch<EndpointRoutes>>();
        expectTypeOf<keyof EndpointRoutes>().toEqualTypeOf<never>();
        // @ts-expect-error the registry holds no route
        await emptyFetch("/health");
      }),
    );
  });

  describe("over a generated route module", () => {
    const nitroFetch = createEndpointFetch<NitroRoutes>();
    type Project = { id: string; name: string; createdAt: string };

    it(
      "types method files and method-less files",
      typecheck(async () => {
        expectTypeOf(
          await nitroFetch("/api/projects/:id", { routerParams: { id: 1 } }),
        ).toEqualTypeOf<{
          id: string;
          name: string;
        }>();
        expectTypeOf(
          await nitroFetch("/api/projects/web", { method: "DELETE" }),
        ).toEqualTypeOf<undefined>();
        expectTypeOf(
          await nitroFetch("/api/projects", { query: { archived: true } }),
        ).toEqualTypeOf<Project[]>();
        expectTypeOf(
          await nitroFetch("/api/projects", { method: "POST", body: { name: "Web" } }),
        ).toEqualTypeOf<Project>();
        expectTypeOf(await nitroFetch("/api/health", { method: "PATCH" })).toEqualTypeOf<{
          ok: boolean;
        }>();
        expectTypeOf(
          await nitroFetch("/api/files/a/b", { responseType: "blob" }),
        ).toEqualTypeOf<Blob>();
        // @ts-expect-error `/api/projects/:id` answers GET and DELETE
        await nitroFetch("/api/projects/web", { method: "PUT" });
        // @ts-expect-error `/api/files/**:path` answers GET only
        await nitroFetch("/api/files/a", { method: "POST" });
        expectTypeOf(
          await nitroFetch("/api/projects/web", { method: "HEAD" }),
        ).toEqualTypeOf<undefined>();
        expectTypeOf(
          await nitroFetch("/api/files/a/b", { method: "HEAD" }),
        ).toEqualTypeOf<undefined>();
      }),
    );
  });

  describe("rou3 route grammar", () => {
    const grammar = defineEndpoints({
      "/opt/:id?": defineNamedGet("opt"),
      "/plus/:rest+": defineNamedGet("plus"),
      "/star/:rest*": defineNamedGet("star"),
      "/re/:id(\\d+)": defineNamedGet("re"),
      "/re/list": defineNamedGet("re-list"),
      "/mix/:name.:ext": defineNamedGet("mix"),
      "/grp{/:x}?/end": defineNamedGet("grp"),
      "/book{s}": defineNamedGet("book"),
      "/img/*": defineNamedGet("img"),
      "/f/:id/**": defineNamedGet("f"),
      "/n/(\\d+)/:a": defineNamedGet("n"),
      "/**/_payload.json": defineNamedGet("payload"),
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

    it("takes the params rou3 reads, unnamed captures included", async () => {
      const calls = {
        optionalLeftOut: await grammarFetch("/opt/:id?", { routerParams: {} }),
        optional: await grammarFetch("/opt/:id?", { routerParams: { id: 1 } }),
        starLeftOut: await grammarFetch("/star/:rest*", { routerParams: {} }),
        unnamedStar: await grammarFetch("/img/*", { routerParams: { 0: "a/b" } }),
        unnamedRest: await grammarFetch("/f/:id/**", { routerParams: { id: "x", 0: "a/b" } }),
        aliasedRest: await grammarFetch("/f/:id/**", { routerParams: { id: "x", _: "a/b" } }),
        restLeftOut: await grammarFetch("/f/:id/**", { routerParams: { id: "x" } }),
        unnamedGroup: await grammarFetch("/n/(\\d+)/:a", { routerParams: { 0: 7, a: "b" } }),
        regex: await grammarFetch("/re/:id(\\d+)", { routerParams: { id: 12 } }),
        group: await grammarFetch("/grp{/:x}?/end", { routerParams: {} }),
        textGroup: await grammarFetch("/book{s}", { routerParams: {} }),
      };

      expect(calls).toEqual({
        optionalLeftOut: "opt",
        optional: "opt",
        starLeftOut: "star",
        unnamedStar: "img",
        unnamedRest: "f",
        aliasedRest: "f",
        restLeftOut: "f",
        unnamedGroup: "n",
        regex: "re",
        group: "grp",
        textGroup: "book",
      });
      expectTypeOf(calls).toEqualTypeOf<{
        optionalLeftOut: "opt";
        optional: "opt";
        starLeftOut: "star";
        unnamedStar: "img";
        unnamedRest: "f";
        aliasedRest: "f";
        restLeftOut: "f";
        unnamedGroup: "n";
        regex: "re";
        group: "grp";
        textGroup: "book";
      }>();
      // @ts-expect-error `rest` is required
      await expect(grammarFetch("/plus/:rest+", { routerParams: {} })).rejects.toThrow(
        /^Missing param 'rest'/,
      );
      // @ts-expect-error `0` is required
      await expect(grammarFetch("/n/(\\d+)/:a", { routerParams: { a: "b" } })).rejects.toThrow(
        /^Missing param '0'/,
      );
      // @ts-expect-error a pattern is filled, even without params
      expect(await readStatus(grammarFetch("/book{s}"))).toBe(404);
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
        optionalLeftOut: "opt",
        optional: "opt",
        plus: "plus",
        starLeftOut: "star",
        star: "star",
        unnamedStarLeftOut: "img",
        unnamedStar: "img",
        groupLeftOut: "grp",
        group: "grp",
        textGroup: "book",
        staticOverRegex: "re-list",
      });
      expectTypeOf(calls).toEqualTypeOf<{
        optionalLeftOut: "opt";
        optional: "opt";
        plus: "plus";
        starLeftOut: "star";
        star: "star";
        unnamedStarLeftOut: "img";
        unnamedStar: "img";
        groupLeftOut: "grp";
        group: "grp";
        textGroup: "book";
        staticOverRegex: "re-list";
      }>();
      // @ts-expect-error `:rest+` needs a segment
      expect(await readStatus(grammarFetch("/plus"))).toBe(404);
    });

    it("refuses a concrete path a regex or a mixed segment may reach, which only some values do", async () => {
      expect(await grammarFetch("/re/list")).toBe("re-list");
      // @ts-expect-error `/re/:id(\d+)` may or may not match it
      expect(await grammarFetch("/re/12")).toBe("re");
      // @ts-expect-error `/re/:id(\d+)` may or may not match it
      expect(await readStatus(grammarFetch("/re/ab"))).toBe(404);
      // @ts-expect-error `/mix/:name.:ext` may or may not match it
      expect(await grammarFetch("/mix/a.b")).toBe("mix");
      // @ts-expect-error `/n/(\d+)/:a` may or may not match it
      expect(await grammarFetch("/n/7/b")).toBe("n");
      // @ts-expect-error `/**/_payload.json` matches from the end of the path
      expect(await grammarFetch("/a/_payload.json")).toBe("payload");
    });

    it("names the route a refused concrete path may reach and the way out, the path alone taken", () => {
      type PathOf<TPath extends string, TMethod extends FetchMethodName = "GET"> = Parameters<
        typeof grammarFetch<TPath, TMethod>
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
      expectTypeOf<["/re/12"]>().not.toExtend<Parameters<typeof grammarFetch<"/re/12">>>();
      expectTypeOf<[PathOf<"/re/12">]>().toExtend<Parameters<typeof grammarFetch<"/re/12">>>();
      expectTypeOf<PathOf<"/re/list">>().toEqualTypeOf<"/re/list">();
    });

    it(
      "refuses a query or fragment in a concrete path, and a pattern call without routerParams",
      typecheck(async () => {
        expectTypeOf(await grammarFetch("/opt/1")).toEqualTypeOf<"opt">();
        // @ts-expect-error pass the query as `query`
        await grammarFetch("/opt/1?a=b");
        // @ts-expect-error a fragment never reaches the server
        await grammarFetch("/opt/1#top");
        // @ts-expect-error a pattern with params takes them
        await grammarFetch("/opt/:id?");
      }),
    );
  });

  describe("request media types", () => {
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

    const mediaFetch = createEndpointFetch<InferRoutes<typeof media>>();

    it(
      "requires the content-type of a body media type the serializer does not imply",
      typecheck(async () => {
        expectTypeOf(
          await mediaFetch("/text", {
            method: "POST",
            headers: { "content-type": "text/plain" },
            body: "hi",
          }),
        ).toEqualTypeOf<"text">();
        // @ts-expect-error the client would send the string as JSON
        await mediaFetch("/text", { method: "POST", body: "hi" });
        expectTypeOf(
          await mediaFetch("/patch", {
            method: "PATCH",
            headers: { "content-type": "application/merge-patch+json" },
            body: { a: 1 },
          }),
        ).toEqualTypeOf<"patch">();
        // @ts-expect-error the client would send application/json
        await mediaFetch("/patch", { method: "PATCH", body: { a: 1 } });
        expectTypeOf(
          await mediaFetch("/bin", {
            method: "POST",
            headers: { "content-type": "application/octet-stream" },
            body: new Blob(["x"]),
          }),
        ).toEqualTypeOf<"bin">();
        // @ts-expect-error a Blob type is not known to types
        await mediaFetch("/bin", { method: "POST", body: new Blob(["x"]) });
      }),
    );

    it(
      "discriminates a body by its content-type",
      typecheck(async () => {
        expectTypeOf(
          await mediaFetch("/mixed", { method: "POST", body: { a: 1 } }),
        ).toEqualTypeOf<"mixed">();
        expectTypeOf(
          await mediaFetch("/mixed", {
            method: "POST",
            headers: { "content-type": "text/csv" },
            body: "a,b",
          }),
        ).toEqualTypeOf<"mixed">();
        // @ts-expect-error a JSON body under text/csv
        await mediaFetch("/mixed", {
          method: "POST",
          headers: { "content-type": "text/csv" },
          body: { a: 1 },
        });
        // @ts-expect-error a string body is sent as JSON, which the JSON schema rejects
        await mediaFetch("/mixed", { method: "POST", body: "a,b" });
      }),
    );

    it(
      "takes form bodies without a content-type, their class implying it",
      typecheck(async () => {
        expectTypeOf(
          await mediaFetch("/form", { method: "POST", body: new FormData() }),
        ).toEqualTypeOf<"form">();
      }),
    );

    it(
      "keeps the headers record open and takes a Headers instance where nothing is required",
      typecheck(async () => {
        expectTypeOf(
          await mediaFetch("/auth", { headers: { "x-a": "1", "authorization": "Bearer t" } }),
        ).toEqualTypeOf<"auth">();
        // @ts-expect-error `x-a` is required
        await mediaFetch("/auth", { headers: { authorization: "Bearer t" } });
        // @ts-expect-error a Headers instance cannot prove `x-a`
        await mediaFetch("/auth", { headers: new Headers({ "x-a": "1" }) });
        expectTypeOf(
          await mediaFetch("/form", {
            method: "POST",
            body: new FormData(),
            headers: new Headers(),
          }),
        ).toEqualTypeOf<"form">();
        // @ts-expect-error `undefined` is sent as the text "undefined"
        await mediaFetch("/auth", { headers: { "x-a": undefined } });
        // @ts-expect-error `null` is sent as the text "null"
        await mediaFetch("/auth", { headers: { "x-a": null } });
        // @ts-expect-error an extra header takes no undefined either
        await mediaFetch("/auth", { headers: { "x-a": "1", "authorization": undefined } });
        expectTypeOf(
          await mediaFetch("/lit", { headers: { "x-mode": null } }),
        ).toEqualTypeOf<"lit">();
      }),
    );
  });

  describe("implicit statuses", () => {
    const statuses = defineEndpoints({
      "/plain": defineEndpoint({ method: "GET", handler: () => "plain" as const }),
      "/query": defineEndpoint({
        method: "GET",
        validate: {
          query: z.object({ q: z.string() }),
          response: { 200: z.string(), 400: NotFound },
        },

        handler: () => "",
      }),
      "/hooked": defineEndpoint({
        method: "POST",
        validate: { body: z.object({ a: z.number() }), onError: () => ({ status: 422 }) },

        handler: () => "hooked" as const,
      }),
      "/missing": defineEndpoint({
        method: "GET",
        validate: { response: { 404: NotFound } },

        handler: () => ({ message: "" }),
      }),
    });

    const statusFetch = createEndpointFetch<InferRoutes<typeof statuses>>();

    it(
      "receives the errors the runtime answers on its own, a declared status winning",
      typecheck(async () => {
        expectTypeOf(await statusFetch.raw("/plain", { ignoreResponseError: true })).toEqualTypeOf<
          EndpointFetchResponse<"default", "plain"> | EndpointFetchResponse<500, UnhandledWire>
        >();
        expectTypeOf(
          await statusFetch.raw("/query", { query: { q: "" }, ignoreResponseError: true }),
        ).toEqualTypeOf<
          | EndpointFetchResponse<200, string>
          | EndpointFetchResponse<400, { message: string }>
          | EndpointFetchResponse<500, UnhandledWire>
        >();
        expectTypeOf(
          await statusFetch.raw("/hooked", {
            method: "POST",
            body: { a: 1 },
            ignoreResponseError: true,
          }),
        ).toEqualTypeOf<
          | EndpointFetchResponse<"default", "hooked">
          | EndpointFetchResponse<400, InvalidBodyErrorWire>
          | EndpointFetchResponse<415, HTTPErrorWire>
          | EndpointFetchResponse<500, UnhandledWire>
        >();
        expectTypeOf(await statusFetch("/plain")).toEqualTypeOf<"plain">();
      }),
    );

    it(
      "resolves a route declaring no status below 400 to unknown",
      typecheck(async () => {
        expectTypeOf(await statusFetch("/missing")).toBeUnknown();
      }),
    );
  });

  describe("redirects", () => {
    const moved = defineEndpoint({
      method: "GET",
      validate: {
        query: z.object({ to: z.enum(["stay", "item", "missing"]) }),
        response: { 200: z.object({ id: z.number() }), 302: z.null() },
      },

      handler: (event) => {
        const { to } = event.context.validated.query;
        return to === "stay" ? { id: 1 } : redirect(`/${to}`);
      },
    });
    const redirectingApp = new H3().get("/moved", moved).get("/item", () => ({ target: true }));
    type MovedRoutes = InferRoutes<{ "/moved": typeof moved }>;

    const Item = z.object({ id: z.number() });
    const mixed = defineEndpoint({
      method: "GET",
      validate: { response: { 200: Item, 302: z.null(), 404: NotFound } },

      handler: () => null,
    });
    const callback = defineEndpoint({
      method: "GET",
      validate: { response: { 302: z.null(), 400: NotFound } },

      handler: () => null,
    });
    const conditional = defineEndpoint({
      method: "GET",
      validate: { response: { 200: Item, 304: z.null() } },

      handler: () => null,
    });
    const redirectFetch = createEndpointFetch<
      InferRoutes<{
        "/mixed": typeof mixed;
        "/callback": typeof callback;
        "/cond": typeof conditional;
      }>
    >();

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

    it(
      "type the data of an operation declaring a redirect as unknown",
      typecheck(async () => {
        expectTypeOf(await redirectFetch("/mixed")).toEqualTypeOf<unknown>();
        expectTypeOf(await redirectFetch("/callback")).toEqualTypeOf<unknown>();
        expectTypeOf(await redirectFetch("/cond")).toEqualTypeOf<{ id: number } | undefined>();
      }),
    );

    it(
      "tell the raw responses apart by redirected and status",
      typecheck(async () => {
        const mixedResponse = await redirectFetch.raw("/mixed");

        if (!mixedResponse.redirected && mixedResponse.status === 200) {
          expectTypeOf(mixedResponse._data).toEqualTypeOf<{ id: number } | undefined>();
        }

        if (!mixedResponse.redirected && mixedResponse.status !== 200) {
          expectTypeOf(mixedResponse.status).toEqualTypeOf<302 | 0>();
          expectTypeOf(mixedResponse._data).toEqualTypeOf<unknown>();
        }

        if (mixedResponse.redirected) {
          expectTypeOf(mixedResponse.status).toEqualTypeOf<number>();
          expectTypeOf(mixedResponse._data).toEqualTypeOf<unknown>();
        }

        const anyStatusResponse = await redirectFetch.raw("/mixed", { ignoreResponseError: true });

        if (!anyStatusResponse.redirected && anyStatusResponse.status === 404) {
          expectTypeOf(anyStatusResponse._data).toEqualTypeOf<{ message: string } | undefined>();
        }

        const callbackResponse = await redirectFetch.raw("/callback");

        expectTypeOf(callbackResponse.status).toEqualTypeOf<number>();
        if (!callbackResponse.redirected)
          expectTypeOf(callbackResponse.status).toEqualTypeOf<302 | 0>();

        expectTypeOf((await redirectFetch.raw("/cond")).status).toEqualTypeOf<200 | 304>();
      }),
    );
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
    const itemFetch = createEndpointFetch<InferRoutes<{ "/items/:id/tags": typeof item }>>();
    const siblingFetch = createEndpointFetch<
      InferRoutes<{
        "/c/search": typeof anySearch;
        "/q/search": typeof querySearch;
        "/t/search": typeof termSearch;
        "/c/:id": typeof namedItem;
        "/q/:id": typeof namedItem;
        "/t/:id": typeof namedItem;
      }>
    >();
    const id: string = "a";

    it(
      "types a path whose holes the route's pattern also fits as a concrete path, without routerParams",
      typecheck(async () => {
        expectTypeOf(await itemFetch(`/items/${id}/tags`)).toEqualTypeOf<{ ok: boolean }>();
        expectTypeOf(await itemFetch("/items/:id/tags", { routerParams: { id } })).toEqualTypeOf<{
          ok: boolean;
        }>();
      }),
    );

    it(
      "types a hole a static route may also be by every route it may reach, a pattern call's params included",
      typecheck(async () => {
        expectTypeOf(await siblingFetch(`/c/${id}`)).toEqualTypeOf<"search" | "item">();
        expectTypeOf(await siblingFetch("/c/:id", { routerParams: { id } })).toEqualTypeOf<
          "search" | "item"
        >();
        expectTypeOf(await siblingFetch("/c/mug")).toEqualTypeOf<"item">();
        expectTypeOf(
          await siblingFetch("/c/:id", { routerParams: { id: "mug" } }),
        ).toEqualTypeOf<"item">();
        expectTypeOf(
          await siblingFetch("/c/:id", { routerParams: { id: "search" } }),
        ).toEqualTypeOf<"search">();
      }),
    );

    it(
      "leaves out a reached route answering the method with a 405, and asks the options of every other one",
      typecheck(async () => {
        expectTypeOf(await siblingFetch(`/q/${id}`)).toEqualTypeOf<"item">();
        expectTypeOf(await siblingFetch(`/t/${id}`, { query: { term: "mug" } })).toEqualTypeOf<
          "term" | "item"
        >();
        // @ts-expect-error `${string}` may be `search`, which requires its `term` query
        await siblingFetch(`/t/${id}`);
      }),
    );
  });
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

/** Type-checks `body` without running it, since its calls would reach the network. */
function typecheck(body: () => Promise<void>): () => void {
  return () => expectTypeOf(body).toBeFunction();
}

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

/** Defines a GET endpoint naming itself in an `x-route` header, telling apart the route a HEAD request reaches. */
function defineTaggedGet(name: string) {
  return defineEndpoint({
    method: "GET",

    handler: (event) => {
      event.res.headers.set("x-route", name);
      return name;
    },
  });
}
