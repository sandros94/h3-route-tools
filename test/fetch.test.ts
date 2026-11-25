import { H3, HTTPError, getQuery, getRouterParams } from "h3";
import { FetchError } from "ofetch";
import { describe, expect, it } from "vitest";
import { z } from "zod";

import { defineEndpoint, defineEndpoints } from "../src/index.ts";
import type { InferRoutes, TypedFormData, TypedSearchParams } from "../src/index.ts";
import { createEndpointFetch } from "../src/fetch/index.ts";

const Issue = z.object({ id: z.number(), title: z.string(), createdAt: z.date() });
const Problem = z.object({ message: z.string() });

const echoParams = defineEndpoint({ handler: (event) => getRouterParams(event) });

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
      response: { 201: Issue, 404: Problem },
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

const anyJson = defineEndpoint({
  method: ["POST", "PUT", "PATCH", "DELETE", "QUERY"],
  validate: { body: z.json() },
  handler: async (event) => ({
    type: event.req.headers.get("content-type"),
    body: await event.req.json(),
  }),
});

const text = defineEndpoint({
  method: "POST",
  validate: { body: { "text/plain": z.string() } },
  handler: (event) => event.req.text(),
});

const anyMethod = defineEndpoint({
  handler: (event) => ({ method: event.req.method, query: getQuery(event) }),
});

const endpoints = defineEndpoints({
  "/echo/:id/**:path": echoParams,
  "/projects/:id/issues": issues,
  "/projects/:id/issues/:number": issue,
  "/uploads": upload,
  "/search": search,
  "/any": anyMethod,
  "/json": anyJson,
  "/text": text,
  "/all/**": echoParams,
});

type Routes = InferRoutes<typeof endpoints>;

const app = new H3().register(endpoints);

const $fetch = createEndpointFetch<Routes>({ fetch: app.request, retry: 0 });
const untyped = $fetch as unknown as (path: string, options?: object) => Promise<unknown>;

describe("createEndpointFetch", () => {
  it("substitutes and encodes params, keeping slashes of a wildcard", async () => {
    expect(await $fetch("/echo/:id/**:path", { params: { id: "a b", path: "x y/z.txt" } })).toEqual(
      { id: "a%20b", path: "x%20y/z.txt" },
    );
    expect(
      await $fetch("/projects/:id/issues/:number", { params: { id: "web", number: 7 } }),
    ).toEqual({ id: "web", number: 7 });
  });

  it("sends a concrete path as is", async () => {
    expect(await $fetch("/projects/web/issues/7")).toEqual({ id: "web", number: 7 });
  });

  it("throws on a missing param", async () => {
    await expect(
      untyped("/projects/:id/issues/:number", { params: { id: "web" } }),
    ).rejects.toThrow(TypeError);
  });

  it("serializes the query, arrays as repeated keys", async () => {
    expect(
      await $fetch("/projects/web/issues", { query: { limit: 10, tags: ["a", "b"] } }),
    ).toEqual({ params: { id: "web" }, query: { limit: 10, tags: ["a", "b"] } });
  });

  it("sends JSON bodies and headers", async () => {
    expect(
      await $fetch("/projects/:id/issues", {
        method: "post",
        params: { id: "web" },
        headers: { "x-tenant": "acme" },
        body: { title: "Bug" },
      }),
    ).toEqual({ id: 1, title: "Bug", createdAt: new Date(0).toISOString() });
  });

  it("sends form-data and urlencoded bodies by their class", async () => {
    const form: TypedFormData<{ file: Blob; note: string }> = new FormData();
    form.append("file", new Blob(["hello"]), "hello.txt");
    form.append("note", "hi");
    expect(await $fetch("/uploads", { method: "POST", body: form })).toEqual({
      size: 5,
      note: "hi",
    });
    const params: TypedSearchParams<{ url: string }> = new URLSearchParams({
      url: "https://h3.dev",
    });
    expect(await $fetch("/uploads", { method: "POST", body: params })).toEqual({
      url: "https://h3.dev",
    });
  });

  it("sends a JSON body with QUERY", async () => {
    expect(await $fetch("/search", { method: "QUERY", body: { q: "bug" } })).toEqual({
      method: "QUERY",
      body: { q: "bug" },
    });
  });

  it.each(["POST", "PUT", "PATCH", "DELETE", "QUERY"] as const)(
    "round-trips every JSON value as the body of %s",
    async (method) => {
      for (const body of ["hi", "", 0, false, null, [], {}, { a: [1, "x"] }]) {
        expect(await untyped("/json", { method, body })).toEqual({
          type: "application/json",
          body,
        });
      }
    },
  );

  it("sends a string body as is under a non-JSON content type", async () => {
    expect(
      await $fetch("/text", {
        method: "POST",
        headers: { "content-type": "text/plain" },
        body: "hi",
      }),
    ).toBe("hi");
  });

  it.each([".", "..", ""])("refuses the param value %j", async (id) => {
    await expect(
      $fetch("/projects/:id/issues/:number", { params: { id, number: 7 } }),
    ).rejects.toThrow(TypeError);
  });

  it.each(["a/b", "a\\b", "/", "\\"])("refuses the single-segment value %j", async (id) => {
    await expect(
      $fetch("/projects/:id/issues/:number", { params: { id, number: 7 } }),
    ).rejects.toThrow(/Invalid param 'id' for '\/projects\/:id\/issues\/:number': .* separator/);
  });

  it("sends a concrete path as is, encoded separators included", async () => {
    expect(await $fetch("/echo/a%2Fb/c")).toEqual({ id: "a%2Fb", path: "c" });
  });

  it.each(["a/../b", "./a", "a/.", "a//b", "", "a\\b"])(
    "refuses the wildcard value %j",
    async (path) => {
      await expect($fetch("/echo/:id/**:path", { params: { id: "x", path } })).rejects.toThrow(
        TypeError,
      );
    },
  );

  it("refuses an unnamed wildcard in the path", async () => {
    await expect(untyped("/all/**")).rejects.toThrow(TypeError);
    expect(await $fetch("/all/a/b")).toEqual({ 0: "a/b", _: "a/b" });
  });

  it("answers any method on a method-less endpoint", async () => {
    expect(await $fetch("/any", { method: "PUT", query: { a: 1 } })).toEqual({
      method: "PUT",
      query: { a: "1" },
    });
  });

  it("resolves a null-body status to undefined", async () => {
    expect(await $fetch("/projects/web/issues/7", { method: "DELETE" })).toBeUndefined();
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

  it("resolves every status with ignoreResponseError", async () => {
    const res = await $fetch.raw("/projects/mobile/issues", {
      method: "POST",
      headers: { "x-tenant": "acme" },
      body: { title: "Bug" },
      ignoreResponseError: true,
    });
    expect(res.status).toBe(404);
  });
});
