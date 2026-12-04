import { H3, HTTPError, getQuery, getRouterParams, redirect, serve } from "h3";
import { FetchError, ofetch } from "ofetch";
import { describe, expect, it } from "vitest";
import { z } from "zod";

import { createEndpointFetch } from "../src/fetch/index.ts";
import { defineEndpoint, defineEndpoints } from "../src/index.ts";
import type { InferRoutes, TypedFormData, TypedSearchParams } from "../src/index.ts";
import { Issue, NotFound } from "./fixtures/issue-api.ts";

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
      response: { 201: Issue, 404: NotFound },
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

const endpoints = defineEndpoints({
  "/echo/:id/**:path": echoParams,
  "/projects/:id/issues": issues,
  "/projects/:id/issues/:number": issue,
  "/uploads": upload,
  "/search": search,
  "/any": anyMethod,
  "/headers": echoHeaders,
  "/json": anyJson,
  "/raw": rawBody,
  "/text": text,
  "/all/**": echoParams,
  "/optional/:id?": echoParams,
});

type Routes = InferRoutes<typeof endpoints>;

const app = new H3().register(endpoints);

const $fetch = createEndpointFetch<Routes>({ fetch: app.request, retry: 0 });
const untypedFetch = $fetch as unknown as UntypedFetch;

describe("createEndpointFetch", () => {
  it("substitutes and encodes params, keeping slashes of a wildcard", async () => {
    expect(
      await $fetch("/echo/:id/**:path", { routerParams: { id: "a b", path: "x y/z.txt" } }),
    ).toEqual({ id: "a%20b", path: "x%20y/z.txt" });
    expect(
      await $fetch("/projects/:id/issues/:number", { routerParams: { id: "web", number: 7 } }),
    ).toEqual({ id: "web", number: 7 });
  });

  it("sends a concrete path as is", async () => {
    expect(await $fetch("/projects/web/issues/7")).toEqual({ id: "web", number: 7 });
  });

  it("throws on a missing param", async () => {
    await expect(
      untypedFetch("/projects/:id/issues/:number", { routerParams: { id: "web" } }),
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
        routerParams: { id: "web" },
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

    const searchParams: TypedSearchParams<{ url: string }> = new URLSearchParams({
      url: "https://h3.dev",
    });

    expect(await $fetch("/uploads", { method: "POST", body: searchParams })).toEqual({
      url: "https://h3.dev",
    });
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

  it("hands a QUERY body to fetch untouched, as ofetch does", async () => {
    expect(await untypedFetch("/raw", { method: "QUERY", body: { q: "bug" } })).toEqual({
      type: "text/plain;charset=UTF-8",
      text: "[object Object]",
    });
    expect(
      await untypedFetch("/raw", { method: "QUERY", body: JSON.stringify({ q: "bug" }) }),
    ).toEqual({
      type: "text/plain;charset=UTF-8",
      text: '{"q":"bug"}',
    });
  });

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

  it("sends a string body as is under a non-JSON content type", async () => {
    expect(
      await $fetch("/text", {
        method: "POST",
        headers: { "content-type": "text/plain" },
        body: "hi",
      }),
    ).toBe("hi");
  });

  it("leaves an undefined optional param out", async () => {
    expect(await $fetch("/optional/:id?", { routerParams: { id: undefined } })).toEqual({});
    expect(await $fetch("/optional/:id?", { routerParams: { id: "a" } })).toEqual({ id: "a" });
  });

  it.each([
    ["a required", "/projects/:id/issues/:number", { id: null, number: 7 }],
    ["an optional", "/optional/:id?", { id: null }],
    ["a wildcard", "/echo/:id/**:path", { id: "x", path: null }],
  ])("refuses a null value for %s param", async (_kind, path, routerParams) => {
    await expect(untypedFetch(path, { routerParams })).rejects.toThrow(
      /^Invalid param '\w+' for '.+': null/,
    );
  });

  it.each([".", "..", ""])("refuses the param value %j", async (id) => {
    await expect(
      $fetch("/projects/:id/issues/:number", { routerParams: { id, number: 7 } }),
    ).rejects.toThrow(TypeError);
  });

  it.each(["a/b", "a\\b", "/", "\\"])("refuses the single-segment value %j", async (id) => {
    await expect(
      $fetch("/projects/:id/issues/:number", { routerParams: { id, number: 7 } }),
    ).rejects.toThrow(/Invalid param 'id' for '\/projects\/:id\/issues\/:number': .* separator/);
  });

  it("sends a concrete path as is, encoded separators included", async () => {
    expect(await $fetch("/echo/a%2Fb/c")).toEqual({ id: "a%2Fb", path: "c" });
  });

  it.each(["a/../b", "./a", "a/.", "a//b", "", "a\\b"])(
    "refuses the wildcard value %j",
    async (path) => {
      await expect(
        $fetch("/echo/:id/**:path", { routerParams: { id: "x", path } }),
      ).rejects.toThrow(TypeError);
    },
  );

  it("refuses an unnamed wildcard in the path", async () => {
    await expect(untypedFetch("/all/**")).rejects.toThrow(TypeError);
    expect(await $fetch("/all/a/b")).toEqual({ 0: "a/b", _: "a/b" });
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
    const response = await $fetch.raw("/projects/mobile/issues", {
      method: "POST",
      headers: { "x-tenant": "acme" },
      body: { title: "Bug" },
      ignoreResponseError: true,
    });

    expect(response.status).toBe(404);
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
      ).rejects.toThrow(TypeError);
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

    it("refuses a pattern rou3 rejects", async () => {
      await expect(
        untypedPatternFetch("/e/:id?x=:y", { routerParams: { id: "1", y: "2" } }),
      ).rejects.toThrow(/^Invalid route pattern '\/e\/:id\?x=:y': rou3: misplaced/);
    });
  });

  describe("HEAD", () => {
    it("resolves HEAD to undefined, sending the GET input", async () => {
      expect(await $fetch("/projects/web/issues/7", { method: "HEAD" })).toBeUndefined();
      expect(
        await $fetch("/projects/web/issues", { method: "HEAD", query: { limit: 10 } }),
      ).toBeUndefined();

      const error = await untypedFetch("/projects/web/issues", { method: "HEAD" }).catch(
        (error: unknown) => error,
      );

      expect((error as FetchError).status).toBe(400);
    });

    it("resolves a raw HEAD response with its status and headers but no body", async () => {
      const response = await $fetch.raw("/projects/:id/issues/:number", {
        method: "HEAD",
        routerParams: { id: "web", number: 7 },
      });

      expect(response.status).toBe(200);
      expect(response.headers.get("content-type")).toMatch(/^application\/json/);
      expect(response._data).toBeUndefined();
    });

    it("is answered with a 405 by an endpoint answering no GET", async () => {
      const error = await untypedFetch("/uploads", { method: "HEAD" }).catch(
        (error: unknown) => error,
      );

      expect((error as FetchError).status).toBe(405);
    });

    it("reaches the first route registered for HEAD or every method before a GET route", async () => {
      const shadowed = new H3()
        .get("/p/:a/q", defineTaggedGet("get"))
        .register(defineEndpoints({ "/p/**:rest": defineTaggedGet("all") }));
      const fallback = new H3().get("/p/:a/q", defineTaggedGet("get"));

      const headResponse = await shadowed.request("/p/x/q", { method: "HEAD" });

      expect(headResponse.headers.get("x-route")).toBe("all");
      expect((await shadowed.request("/p/x/q")).headers.get("x-route")).toBe("get");
      expect((await fallback.request("/p/x/q", { method: "HEAD" })).headers.get("x-route")).toBe(
        "get",
      );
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
    const untypedClient = client as unknown as UntypedFetch;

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

    it("hands a QUERY body to the instance untouched", async () => {
      expect(await untypedClient("/raw", { method: "QUERY", body: { q: "bug" } })).toEqual({
        type: "text/plain;charset=UTF-8",
        text: "[object Object]",
      });
      expect(lastSent().url).toBe("http://instance.test/raw");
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

    it.each(["ignoreResponseError", "responseType", "parseResponse"])(
      "refuses %s as a default, in both modes",
      (key) => {
        const defaultValue =
          key === "parseResponse" ? JSON.parse : key === "responseType" ? "text" : true;

        expect(() => createEndpointFetch({ [key]: defaultValue } as object)).toThrow(
          new RegExp(`^createEndpointFetch takes no \`${key}\` default`),
        );
        expect(() =>
          createEndpointFetch({ $fetch: ofetch, [key]: defaultValue } as object),
        ).toThrow(TypeError);
      },
    );

    it("refuses parseResponse on a call", async () => {
      await expect(untypedFetch("/any", { parseResponse: JSON.parse })).rejects.toThrow(
        /^A call takes no `parseResponse`/,
      );
    });

    it("refuses both fetch and $fetch", () => {
      expect(() =>
        createEndpointFetch({ fetch: app.request, $fetch: instance } as unknown as Parameters<
          typeof createEndpointFetch
        >[0]),
      ).toThrow(TypeError);
    });

    function lastSent() {
      return sent.at(-1)!;
    }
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
      } finally {
        await server.close(true);
      }
    });
  });
});

/** The client of a typed `createEndpointFetch`, called with input its types refuse. */
type UntypedFetch = (path: string, options?: object) => Promise<unknown>;

/** Defines a GET endpoint answering its name and tagging its response with it in `x-route`. */
function defineTaggedGet(name: string) {
  return defineEndpoint({
    method: "GET",

    handler: (event) => {
      event.res.headers.set("x-route", name);

      return name;
    },
  });
}

function toHref(input: Request | URL | string): string {
  return typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
}
