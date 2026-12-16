import type {
  AnyHTTPMethod,
  TypedFetchErrorBody,
  TypedFetchInput,
  TypedFetchRequestInit,
  TypedFetchRequestQuery,
  TypedFetchRequires,
  TypedFetchResponseBody,
} from "fetchdts";
import { H3, getRouterParam, noContent, redirect } from "h3";
import { ofetch } from "ofetch";
import type { FetchError, FetchOptions } from "ofetch";
import { describe, expect, expectTypeOf, it } from "vitest";
import { z } from "zod";

import { defineEndpoint, getEndpointInput } from "../../../src/core/endpoint.ts";
import type { ToFetchdts } from "../../../src/core/fetchdts/tree.ts";
import { defineEndpoints } from "../../../src/core/routes.ts";
import type { EndpointOperation, EndpointRoute, InferRoutes } from "../../../src/core/routes.ts";
import type {
  ErrorWire,
  InvalidBodyErrorWire,
  TypedFormData,
  UnhandledErrorWire,
  ValidationErrorWire,
} from "../../../src/core/wire.ts";
import { defineNamedGet, sku } from "../fixtures/fetch-endpoints.ts";
import { Issue, NotFound } from "../fixtures/issue-api.ts";

/** The init of a call to `TPath` with `TMethod` as fetchdts types it, with the query it declares, which a call must send where it is required. */
type TreeInit<Tree, TPath, TMethod extends AnyHTTPMethod> = Omit<
  TypedFetchRequestInit<Tree, TPath, TMethod>,
  "method"
> & {
  method?: TMethod;
  query?: TypedFetchRequestQuery<Tree, TPath, TMethod, never>;
} & (TypedFetchRequires<Tree, TPath, TMethod, "query"> extends true ? { query: unknown } : unknown);

/** An ofetch client typed by the fetchdts tree `Tree`, resolving a call's data or, with `error`, the data of the error it fails with. */
interface TreeFetch<Tree> {
  <TPath extends TypedFetchInput<Tree, TMethod>, TMethod extends AnyHTTPMethod = "GET">(
    path: TPath,
    init?: TreeInit<Tree, TPath, TMethod>,
  ): Promise<TypedFetchResponseBody<Tree, TPath, TMethod>>;
  error<TPath extends TypedFetchInput<Tree, TMethod>, TMethod extends AnyHTTPMethod = "GET">(
    path: TPath,
    init?: TreeInit<Tree, TPath, TMethod>,
  ): Promise<TypedFetchErrorBody<Tree, TPath, TMethod>>;
}

/**
 * Creates a {@link TreeFetch} sending each call into `app`.
 *
 * @example
 * const treeFetch = createTreeFetch<ToFetchdts<InferRoutes<typeof endpoints>>>(new H3().register(endpoints));
 */
function createTreeFetch<Tree>(app: H3): TreeFetch<Tree> {
  const $fetch = ofetch.create(
    { retry: 0 },
    { fetch: async (input, init) => app.request(input, init) },
  );
  const call = (path: string, init?: object) => $fetch(path, init as FetchOptions<"json">);

  return Object.assign(call, {
    error: (path: string, init?: object) =>
      call(path, init).then(
        () => {
          throw new Error(`${path} resolved`);
        },
        (error: FetchError) => error.data,
      ),
  }) as TreeFetch<Tree>;
}

const Rejected = z.object({ reason: z.string() });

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
      response: { 202: z.object({ queued: z.literal(true) }), 400: Rejected },
    },
    handler: async (event) => {
      const { title } = await getEndpointInput(event).body();

      if (!title) {
        event.res.status = 400;
        return { reason: "Empty title" };
      }

      event.res.status = 202;
      return { queued: true as const };
    },
  },
});
const issue = defineEndpoint({
  method: "GET",
  validate: { params: z.object({ id: z.string(), number: z.coerce.number() }), response: Issue },

  handler: (event) => ({
    id: event.validated.params.number,
    title: "Bug",
    createdAt: new Date(0),
  }),
});
const search = defineEndpoint({
  method: "QUERY",
  validate: { body: z.object({ q: z.string() }) },

  handler: async (event) => (await getEndpointInput(event).body()).q,
});
const tunnel = defineEndpoint({
  method: ["CONNECT", "TRACE"],

  handler: () => null,
});
const fallback = defineEndpoint({ handler: () => "any" as const });
const remove = defineEndpoint({ method: "DELETE", handler: () => "deleted" as const });
const file = defineEndpoint({ method: "GET", handler: () => "content" as const });
const root = defineEndpoint({ method: "GET", handler: () => "root" as const });

const endpoints = defineEndpoints({
  "/": root,
  "/projects/:id/issues": issues,
  "/projects/:id/issues/:number": issue,
  "/search": search,
  "/tunnel": tunnel,
  "/any": fallback,
  "/files/**:path": file,
});
type Tree = ToFetchdts<InferRoutes<typeof endpoints> & InferRoutes<{ "/any": typeof remove }>>;
const treeFetch = createTreeFetch<Tree>(new H3().register(endpoints).delete("/any", remove));

describe("ToFetchdts", () => {
  it("types a call by the request parts and the success and error bodies of the operation it reaches", async () => {
    const tenant = { "x-tenant": "acme" };
    const queued = await treeFetch("/projects/web/issues", {
      method: "POST",
      body: { title: "Bug" },
      headers: tenant,
    });
    const rejected = await treeFetch.error("/projects/web/issues", {
      method: "POST",
      body: { title: "" },
      headers: tenant,
    });
    const invalid = await treeFetch.error("/projects/web/issues", {
      method: "POST",
      // @ts-expect-error `title` is a string
      body: { title: 1 },
      headers: tenant,
    });
    const listed = await treeFetch("/projects/web/issues", { query: { limit: 10 } });
    const found = await treeFetch("/projects/web/issues/7");
    const atRoot = await treeFetch("/");

    expect(queued).toEqual({ queued: true });
    expectTypeOf(queued).toEqualTypeOf<{ queued: true }>();
    expect([rejected, invalid]).toMatchObject([
      { reason: "Empty title" },
      { status: 400, data: { issues: [{ path: ["title"] }] } },
    ]);
    expectTypeOf(invalid).toEqualTypeOf<
      | { reason: string }
      | ValidationErrorWire
      | InvalidBodyErrorWire
      | ErrorWire
      | UnhandledErrorWire
    >();
    expect(listed).toEqual([]);
    expectTypeOf(listed).toEqualTypeOf<{ id: number; title: string; createdAt: string }[]>();
    expect(found).toEqual({ id: 7, title: "Bug", createdAt: new Date(0).toISOString() });
    expectTypeOf(found).toEqualTypeOf<{ id: number; title: string; createdAt: string }>();
    expect(atRoot).toBe("root");
    expectTypeOf(atRoot).toEqualTypeOf<"root">();
    await expect(
      treeFetch("/projects/web/issues", {
        query: { limit: 10 },
        // @ts-expect-error a GET operation takes no body
        body: { title: "Bug" },
      }),
    ).rejects.toThrow("Request with GET/HEAD method cannot have body");
  });

  it("answers the methods a method-less endpoint does not declare otherwise", async () => {
    const patched = await treeFetch("/any", { method: "PATCH" });
    const deleted = await treeFetch("/any", { method: "DELETE" });

    expect([patched, deleted]).toEqual(["any", "deleted"]);
    expectTypeOf(patched).toEqualTypeOf<"any">();
    expectTypeOf(deleted).toEqualTypeOf<"deleted">();
    await expect(
      // @ts-expect-error `/projects/:id/issues` answers GET and POST only
      treeFetch("/projects/web/issues", { method: "PUT" }),
    ).rejects.toMatchObject({ statusCode: 405 });
  });

  it("leaves HEAD to fetchdts, which types it by the GET operation, request parts and body included", async () => {
    const listedHead = await treeFetch("/projects/web/issues", {
      method: "HEAD",
      query: { limit: 10 },
    });
    const anyHead = await treeFetch("/any", { method: "HEAD" });

    expect([listedHead, anyHead]).toEqual([undefined, undefined]);
    expectTypeOf(listedHead).toEqualTypeOf<{ id: number; title: string; createdAt: string }[]>();
    expectTypeOf(anyHead).toEqualTypeOf<"any">();
    await expect(
      // @ts-expect-error the GET operation requires `limit`
      treeFetch("/projects/web/issues", { method: "HEAD" }),
    ).rejects.toMatchObject({ statusCode: 400 });
  });

  it("drops QUERY, which fetchdts has no method for", async () => {
    await expect(
      // @ts-expect-error fetchdts has no QUERY method
      treeFetch("/search", { method: "QUERY", body: { q: "h3" } }),
    ).rejects.toMatchObject({ statusCode: 415 });
  });

  it("drops CONNECT and TRACE, which Fetch refuses to send, and keeps OPTIONS", async () => {
    const options = await treeFetch("/any", { method: "OPTIONS" });

    expect(options).toBe("any");
    expectTypeOf(options).toEqualTypeOf<"any">();
    await expect(
      // @ts-expect-error Fetch refuses to send TRACE
      treeFetch("/tunnel", { method: "TRACE" }),
    ).rejects.toThrow("'TRACE' HTTP method is unsupported");
  });

  it("matches wildcards and refuses unknown paths", async () => {
    const content = await treeFetch("/files/a/b.txt");

    expect(content).toBe("content");
    expectTypeOf(content).toEqualTypeOf<"content">();
    // @ts-expect-error no route matches `/nope`
    await expect(treeFetch("/nope")).rejects.toMatchObject({ statusCode: 404 });
  });

  describe("HEAD", () => {
    const headed = defineEndpoint({
      get: { handler: () => "got" as const },
      head: {
        validate: { response: { 200: z.literal("headed"), 404: NotFound } },
        handler: (event) => {
          if (getRouterParam(event, "name") !== "missing") return "headed" as const;

          event.res.status = 404;
          return { message: "Not found" };
        },
      },
    });
    const headFetch = createTreeFetch<ToFetchdts<InferRoutes<{ "/h/:name": typeof headed }>>>(
      new H3().all("/h/:name", headed),
    );

    it("types a HEAD operation without a body, as ofetch resolves it", async () => {
      const head = await headFetch("/h/a", { method: "HEAD" });
      const missing = await headFetch.error("/h/missing", { method: "HEAD" });
      const got = await headFetch("/h/a");

      expect([head, missing, got]).toEqual([undefined, undefined, "got"]);
      expectTypeOf(head).toEqualTypeOf<undefined>();
      expectTypeOf(missing).toEqualTypeOf<undefined>();
      expectTypeOf(got).toEqualTypeOf<"got">();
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

      handler: async (event) => (await getEndpointInput(event).body()).title,
    });
    const uploadFetch = createTreeFetch<ToFetchdts<InferRoutes<{ "/uploads": typeof upload }>>>(
      new H3().all("/uploads", upload),
    );

    it("types a body of several media types as the union of their bodies, tied to no content-type", async () => {
      const form: TypedFormData<{ title: string; file: File }> = new FormData();
      form.set("title", "Form");
      form.set("file", new File(["a"], "a.txt"));

      const fromJSON = await uploadFetch("/uploads", { method: "POST", body: { title: "JSON" } });
      const fromForm = await uploadFetch("/uploads", { method: "POST", body: form });

      expect([fromJSON, fromForm]).toEqual(["JSON", "Form"]);
      expectTypeOf(fromJSON).toEqualTypeOf<string>();
      await expect(
        uploadFetch("/uploads", {
          method: "POST",
          // @ts-expect-error no media type of the body is `application/x-www-form-urlencoded`
          body: new URLSearchParams({ title: "Bug" }),
        }),
      ).rejects.toMatchObject({ statusCode: 415 });
    });
  });

  describe("router precedence", () => {
    const created = defineEndpoint({ method: "POST", handler: () => "created" as const });
    const shadow = defineEndpoints({
      "/c/search": search,
      "/c/:sku": sku,
      "/w/:one": created,
      "/w/**:rest": sku,
    });
    const shadowFetch = createTreeFetch<ToFetchdts<InferRoutes<typeof shadow>>>(
      new H3().register(shadow),
    );

    it("lets fetchdts fall through to a less specific route answering the method, where rou3 stops at the first route registered for every method", async () => {
      const bySku = await shadowFetch("/c/x");
      const byCreated = await shadowFetch("/w/a", { method: "POST" });
      const byRest = await shadowFetch("/w/a/b");
      const shadowedGet = shadowFetch("/c/search");
      const shadowedParam = shadowFetch("/w/a");
      const shadowedHead = shadowFetch("/c/search", { method: "HEAD" });

      expect([bySku, byCreated, byRest]).toEqual(["sku", "created", "sku"]);
      expectTypeOf(bySku).toEqualTypeOf<"sku">();
      expectTypeOf(byCreated).toEqualTypeOf<"created">();
      expectTypeOf(byRest).toEqualTypeOf<"sku">();
      expectTypeOf(shadowedGet).resolves.toEqualTypeOf<"sku">();
      expectTypeOf(shadowedParam).resolves.toEqualTypeOf<"sku">();
      expectTypeOf(shadowedHead).resolves.toEqualTypeOf<"sku">();
      await expect(shadowedGet).rejects.toMatchObject({ statusCode: 405 });
      await expect(shadowedParam).rejects.toMatchObject({ statusCode: 405 });
      await expect(shadowedHead).rejects.toMatchObject({ statusCode: 405 });
    });

    it("falls through a route not registered for the method", async () => {
      const methodFetch = createTreeFetch<
        ToFetchdts<{
          "/m/search": {
            "QUERY": EndpointOperation<typeof search, "/m/search", "QUERY">;
            "~registered": "QUERY";
          };
          "/m/:sku": EndpointRoute<typeof sku, "/m/:sku">;
        }>
      >(new H3().on("QUERY", "/m/search", search).all("/m/:sku", sku));
      const bySku = await methodFetch("/m/search");

      expect(bySku).toBe("sku");
      expectTypeOf(bySku).toEqualTypeOf<"sku">();
    });
  });

  describe("rou3 route grammar", () => {
    const grammar = defineEndpoints({
      "/opt/:id?": defineNamedGet("opt"),
      "/star/:rest*": defineNamedGet("star"),
      "/grp{/:x}?/end": defineNamedGet("grp"),
      "/re/:id(\\d+)": defineNamedGet("re"),
      "/re/list": defineNamedGet("re-list"),
      "/mix/:name.:ext": defineNamedGet("mix"),
      "/catch/:path(.*)": defineNamedGet("catch"),
    });
    const grammarFetch = createTreeFetch<ToFetchdts<InferRoutes<typeof grammar>>>(
      new H3().register(grammar),
    );

    it("lands a route on the nodes its modifiers and groups expand into", async () => {
      const names = {
        opt: await grammarFetch("/opt"),
        optId: await grammarFetch("/opt/1"),
        star: await grammarFetch("/star"),
        starRest: await grammarFetch("/star/a/b"),
        grp: await grammarFetch("/grp/end"),
        grpX: await grammarFetch("/grp/1/end"),
        catch: await grammarFetch("/catch"),
        catchPath: await grammarFetch("/catch/a/b"),
      };

      expect(names).toEqual({
        opt: "opt",
        optId: "opt",
        star: "star",
        starRest: "star",
        grp: "grp",
        grpX: "grp",
        catch: "catch",
        catchPath: "catch",
      });
      expectTypeOf(names).toEqualTypeOf<{
        opt: "opt";
        optId: "opt";
        star: "star";
        starRest: "star";
        grp: "grp";
        grpX: "grp";
        catch: "catch";
        catchPath: "catch";
      }>();
    });

    it("types a route a path may or may not reach as reached by every path of its shape", async () => {
      const names = {
        re: await grammarFetch("/re/12"),
        mix: await grammarFetch("/mix/a.b"),
        list: await grammarFetch("/re/list"),
      };
      const unmatched = grammarFetch("/re/ab");

      expect(names).toEqual({ re: "re", mix: "mix", list: "re-list" });
      expectTypeOf(names).toEqualTypeOf<{ re: "re"; mix: "mix"; list: "re-list" }>();
      expectTypeOf(unmatched).resolves.toEqualTypeOf<"re">();
      await expect(unmatched).rejects.toMatchObject({ statusCode: 404 });
    });
  });

  describe("redirects", () => {
    const Item = z.object({ id: z.number() });
    const mixed = defineEndpoint({
      method: "GET",
      validate: {
        query: z.object({ to: z.enum(["away", "missing"]).optional() }),
        response: {
          200: Item,
          302: { headers: z.object({ location: z.string() }) },
          404: NotFound,
        },
      },

      handler: (event) => {
        const { to } = event.validated.query;
        if (to === "away") return redirect("/item");
        if (to !== "missing") return { id: 1 };

        event.res.status = 404;
        return { message: "Not found" };
      },
    });
    const conditional = defineEndpoint({
      method: "GET",
      validate: { response: { 200: Item, 304: z.null(), 404: NotFound } },

      handler: (event) => {
        if (getRouterParam(event, "id") !== "1") {
          event.res.status = 404;
          return { message: "Not found" };
        }

        return event.req.headers.has("if-none-match") ? noContent(304) : { id: 1 };
      },
    });
    const redirectFetch = createTreeFetch<
      ToFetchdts<InferRoutes<{ "/mixed": typeof mixed; "/cond/:id": typeof conditional }>>
    >(
      new H3()
        .all("/mixed", mixed)
        .all("/cond/:id", conditional)
        .get("/item", () => ({ target: true })),
    );

    it("type the data and errors of an operation declaring a redirect as unknown", async () => {
      const item = await redirectFetch("/mixed");
      const away = await redirectFetch("/mixed", { query: { to: "away" } });
      const missing = await redirectFetch.error("/mixed", { query: { to: "missing" } });

      expect([item, typeof away, missing]).toEqual([{ id: 1 }, "string", { message: "Not found" }]);
      expectTypeOf(item).toEqualTypeOf<unknown>();
      expectTypeOf(away).toEqualTypeOf<unknown>();
      expectTypeOf(missing).toEqualTypeOf<unknown>();
    });

    it("resolve a 304 without body, its errors declared and implicit", async () => {
      const item = await redirectFetch("/cond/1");
      const notModified = await redirectFetch("/cond/1", { headers: { "if-none-match": '"1"' } });
      const missing = await redirectFetch.error("/cond/2");

      expect([item, notModified, missing]).toEqual([
        { id: 1 },
        undefined,
        { message: "Not found" },
      ]);
      expectTypeOf(item).toEqualTypeOf<{ id: number } | undefined>();
      expectTypeOf(missing).toEqualTypeOf<{ message: string } | UnhandledErrorWire>();
    });
  });
});
