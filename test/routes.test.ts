import { H3, HTTPError, defineHandler, getRouterParams, html } from "h3";
import type { H3Plugin, Middleware } from "h3";
import type { FetchError } from "ofetch";
import { describe, expect, expectTypeOf, it } from "vitest";
import { z } from "zod";

import { defineEndpoint } from "../src/endpoint.ts";
import { createEndpointFetch } from "../src/fetch/index.ts";
import { defineEndpoints } from "../src/routes.ts";
import type {
  EndpointRoute,
  EndpointsPlugin,
  InferRoutes,
  OpenEndpoints,
  PrefixedRoutes,
  RouteMap,
  RouteParams,
} from "../src/routes.ts";
import { NotFound, ping } from "./fixtures/issue-api.ts";

const ServedIssue = z.object({ id: z.number(), title: z.string() });

const projectIssues = defineEndpoint({
  validate: { params: z.object({ project: z.string() }) },

  get: { handler: (event) => [{ id: 1, title: event.context.validated.params.project }] },
  post: {
    validate: { body: z.object({ title: z.string() }), response: { 201: ServedIssue } },
    handler: async (event) => {
      event.res.status = 201;
      return { id: 2, title: (await event.req.json()).title };
    },
  },
});
const health = defineEndpoint({ method: "GET", handler: () => ({ ok: true }) });
const echo = defineEndpoint({ handler: (event) => ({ method: event.req.method }) });
const params = defineEndpoint({ handler: (event) => getRouterParams(event) });

describe("defineEndpoints", () => {
  it("registers each path as one endpoint answering every method, an endpoint answering the rest with its own 405", async () => {
    const routes = defineEndpoints({
      "/projects/:project/issues": projectIssues,
      "/health": health,
      "/echo": echo,
    });

    const app = new H3().register(routes);
    const multiMethod = await app.request("/projects/web/issues", { method: "DELETE" });
    const singleMethod = await app.request("/health", { method: "POST" });

    expect(await readJSON(app, "/projects/web/issues")).toEqual([{ id: 1, title: "web" }]);
    expect((await app.request("/health")).status).toBe(200);
    expect((await app.request("/health", { method: "HEAD" })).status).toBe(200);
    expect(await readJSON(app, "/echo", { method: "PUT" })).toEqual({ method: "PUT" });
    expect(multiMethod.status).toBe(405);
    expect(multiMethod.headers.get("allow")).toBe("GET, POST, HEAD");
    expect(singleMethod.status).toBe(405);
    expect(singleMethod.headers.get("allow")).toBe("GET, HEAD");
    expectTypeOf(routes).toExtend<H3Plugin>();
    expectTypeOf(app).toEqualTypeOf<H3>();

    defineEndpoints({
      // @ts-expect-error: 'number' is missing from the params schema
      "/projects/:project/issues/:number": projectIssues,
    });
  });

  it("exposes its record and middleware as frozen data, typed by its record, the middleware a list", () => {
    const guard = createTraceMiddleware("guard");

    const routes = defineEndpoints({ "/health": health }, { middleware: [guard] });

    expect(routes["~endpoints"]).toEqual({ routes: { "/health": health }, middleware: [guard] });
    expect(Object.isFrozen(routes["~endpoints"])).toBe(true);
    expect(Object.isFrozen(routes["~endpoints"].routes)).toBe(true);
    expect(Object.isFrozen(routes["~endpoints"].middleware)).toBe(true);
    expectTypeOf(routes).toEqualTypeOf<EndpointsPlugin<{ readonly "/health": typeof health }>>();
    // @ts-expect-error: middleware is a list
    expectTypeOf(defineEndpoints).toBeCallableWith({ "/health": health }, { middleware: guard });
  });

  it("records no middleware without options", () => {
    const endpoint = createNameEndpoint();

    expect(defineEndpoints({ "/:name": endpoint })["~endpoints"]).toEqual({
      routes: { "/:name": endpoint },
      middleware: [],
    });
  });

  it("validates the params h3 reads for unnamed captures and keys the path leaves optional", async () => {
    const rest = defineEndpoint({
      validate: {
        params: z
          .object({ id: z.string(), 0: z.string().optional(), _: z.string().optional() })
          .strict(),
      },

      handler: (event) => event.context.validated.params,
    });
    const numbered = defineEndpoint({
      validate: { params: z.object({ 0: z.string() }).strict() },

      handler: (event) => event.context.validated.params,
    });
    const maybeTenant = defineEndpoint({
      validate: { params: z.object({ tenant: z.string().optional(), id: z.string() }) },

      handler: (event) => event.context.validated.params,
    });

    const app = new H3().register(
      defineEndpoints({ "/f/:id/**": rest, "/n/(\\d+)": numbered, "/x/:id": maybeTenant }),
    );

    expect(await readJSON(app, "/f/1/a/b")).toEqual({ id: "1", 0: "a/b", _: "a/b" });
    expect(await readJSON(app, "/f/1")).toEqual({ id: "1" });
    expect(await readJSON(app, "/n/12")).toEqual({ 0: "12" });
    expect(await readJSON(app, "/x/1")).toEqual({ id: "1" });
  });

  it("accepts params schema keys that accept a string, flags the ones that accept none", async () => {
    const coerced = defineEndpoint({
      validate: { params: z.object({ id: z.coerce.number() }) },

      handler: (event) => event.context.validated.params,
    });
    const numeric = defineEndpoint({
      validate: { params: z.object({ id: z.number() }) },

      handler: () => null,
    });

    const app = new H3().register(defineEndpoints({ "/n/:id": coerced }));

    expect(await readJSON(app, "/n/7")).toEqual({ id: 7 });

    defineEndpoints({
      // @ts-expect-error: path segments are strings
      "/n/:id": numeric,
    });
  });

  it("runs record middleware outermost first, only for its own routes", async () => {
    const admin = defineEndpoints(
      { "/stats": health },
      { middleware: [createTraceMiddleware("admin")] },
    );

    const app = new H3().register(
      defineEndpoints(
        { "/admin": admin, "/health": health },
        { middleware: [createTraceMiddleware("root"), createTraceMiddleware("app")] },
      ),
    );
    const otherApp = new H3().register(defineEndpoints({ "/echo": echo })).register(admin);

    expect((await app.request("/admin/stats")).headers.get("x-trace")).toBe("root, app, admin");
    expect((await app.request("/health")).headers.get("x-trace")).toBe("root, app");
    expect((await otherApp.request("/echo")).headers.get("x-trace")).toBeNull();
  });

  it("lets record middleware answer before the endpoint", async () => {
    const guard: Middleware = (event) => {
      if (event.req.headers.get("authorization") !== "admin") {
        throw HTTPError.status(401, "Unauthorized");
      }
    };

    const app = new H3().register(
      defineEndpoints({ "/admin": defineEndpoints({ "/stats": health }, { middleware: [guard] }) }),
    );

    expect((await app.request("/admin/stats")).status).toBe(401);
    expect(
      (await app.request("/admin/stats", { headers: { authorization: "admin" } })).status,
    ).toBe(200);
  });

  describe("params decoding", () => {
    it("leaves it to each endpoint, raw by default as h3 reads params, refusing decodeParams on the record", async () => {
      const app = new H3().register(
        defineEndpoints({
          "/raw/:name": createNameEndpoint(),
          "/decoded/:name": createNameEndpoint({ decodeParams: true }),
          "/nested": defineEndpoints({ "/:name": createNameEndpoint() }),
        }),
      );

      expect(await readJSON(app, "/raw/a%20b")).toEqual({ name: "a%20b" });
      expect(await readJSON(app, "/decoded/a%20b")).toEqual({ name: "a b" });
      expect(await readJSON(app, "/nested/a%20b")).toEqual({ name: "a%20b" });
      // @ts-expect-error: decodeParams is an endpoint option
      expectTypeOf(defineEndpoints).toBeCallableWith({ "/ping": ping }, { decodeParams: false });
    });

    it("keeps the endpoint the registered handler", () => {
      const endpoint = createNameEndpoint();

      const app = new H3().register(defineEndpoints({ "/:name": endpoint }));

      expect(app["~routes"].map((route) => route.handler)).toEqual([endpoint]);
    });
  });

  describe("nested records", () => {
    it("register under their path as prefix", async () => {
      const servedV1 = defineEndpoints({ "/health": health, "/": echo });
      const servedAPI = defineEndpoints({
        "/projects/:project/issues": projectIssues,
        "/v1": servedV1,
      });

      const served = new H3().register(
        defineEndpoints({ "/api": servedAPI, "/files/**:path": params }),
      );

      expect(served["~routes"].map((route) => route.route)).toEqual([
        "/api/projects/:project/issues",
        "/api/v1/health",
        "/api/v1",
        "/files/**:path",
      ]);
      expect((await served.request("/api/v1/health")).status).toBe(200);
      expect((await served.request("/api/v1")).status).toBe(200);
      expect(await readJSON(served, "/files/a/b.txt")).toEqual({ path: "a/b.txt" });
      expect((await served.request("/v1/health")).status).toBe(404);
    });

    it("normalize their prefixes", () => {
      const inner = defineEndpoints({ "/health": health });
      const v1 = defineEndpoints({ "/ping": ping, "/": ping });

      const served = new H3().register(defineEndpoints({ "/": inner, "/api/": inner }));

      expect(served["~routes"].map((route) => route.route)).toEqual(["/health", "/api/health"]);
      expectTypeOf<keyof InferRoutes<{ "/": typeof v1; "/x/": typeof v1 }>>().toEqualTypeOf<
        "/ping" | "/" | "/x/ping" | "/x"
      >();
    });
  });

  describe("records nested under a param prefix", () => {
    const byTenant = defineEndpoint({
      validate: { params: z.object({ tenant: z.string(), id: z.string() }).strict() },

      handler: (event) => event.context.validated.params,
    });
    const tenant = defineEndpoints({ "/x/:id": byTenant });
    const app = defineEndpoints({ "/p/:tenant": tenant });

    it("validate the params of their full path, the record left open until a prefix captures them", async () => {
      const byId = defineEndpoint({
        validate: { params: z.object({ id: z.string() }).strict() },

        handler: () => null,
      });

      const served = new H3().register(app);

      expect(await readJSON(served, "/p/acme/x/1")).toEqual({ tenant: "acme", id: "1" });
      expectTypeOf(served).toEqualTypeOf<H3>();
      expectTypeOf(tenant).toEqualTypeOf<
        OpenEndpoints<{ readonly "/x/:id": typeof byTenant }, "tenant">
      >();
      expectTypeOf<
        Parameters<typeof tenant>[0]
      >().toEqualTypeOf<"params schema key 'tenant' is never captured: nest this record under a prefix capturing it">();
      // @ts-expect-error: an open record is no h3 plugin
      new H3().register(tenant);
      defineEndpoints({
        // @ts-expect-error: 'tenant' is missing from the params schema
        "/p/:tenant": defineEndpoints({ "/x/:id": byId }),
      });
      defineEndpoints({
        // @ts-expect-error: 'other' is missing from the params schema
        "/x/:id/:other": byTenant,
      });
    });
  });

  describe("inline endpoints", () => {
    it("keep the methods and types of each form, in nested records too", async () => {
      const Limit = z.object({ limit: z.coerce.number() });
      const routes = defineEndpoints({
        "/projects/:project/issues": defineEndpoint({
          validate: { params: z.object({ project: z.string() }) },

          get: { handler: (event) => [event.context.validated.params.project] },
          post: {
            validate: { body: z.object({ title: z.string() }), response: { 201: ServedIssue } },
            handler: async (event) => {
              event.res.status = 201;
              return { id: 2, title: (await event.req.json()).title };
            },
          },
        }),
        "/search": defineEndpoint({
          method: "QUERY",
          validate: { body: z.object({ q: z.string() }) },

          handler: async (event) => [(await event.req.json()).q],
        }),
        "/composed": defineEndpoint({
          validate: { query: Limit, response: { 404: NotFound } },

          get: {
            handler: (event) => {
              event.res.status = 404;
              return { message: `limit ${event.context.validated.query.limit}` };
            },
          },
          delete: { handler: () => new Response(null, { status: 204 }) },
        }),
        "/api": defineEndpoints({
          "/multi": defineEndpoint({ get: { handler: () => 1 }, post: { handler: () => 2 } }),
          "/ping": defineEndpoint({ handler: () => "pong" as const }),
        }),
      });
      const client = createEndpointFetch<InferRoutes<typeof routes>>({
        fetch: new H3().register(routes).request,
        retry: 0,
      });

      const created = await client("/projects/web/issues", {
        method: "POST",
        body: { title: "Bug" },
      });
      const found = await client("/search", {
        method: "QUERY",
        // @ts-expect-error a QUERY body is typed by its schema, though ofetch sends it as is
        body: JSON.stringify({ q: "bug" }),
        headers: { "content-type": "application/json" },
      });
      const missing = await client.raw("/composed", {
        query: { limit: 1 },
        ignoreResponseError: true,
      });
      const multi = await client("/api/multi", { method: "POST" });
      const pong = await client("/api/ping", { method: "PUT" });

      expect([created, found, multi, pong]).toEqual([{ id: 2, title: "Bug" }, ["bug"], 2, "pong"]);
      expect(missing.status).toBe(404);
      expect(missing._data).toEqual({ message: "limit 1" });
      expectTypeOf(created).toEqualTypeOf<{ id: number; title: string }>();
      expectTypeOf(found).toEqualTypeOf<[string]>();
      expectTypeOf(multi).toEqualTypeOf<2>();
      expectTypeOf(pong).toEqualTypeOf<"pong">();

      if (missing.status === 404) {
        expectTypeOf(missing._data).toEqualTypeOf<{ message: string } | undefined>();
      }

      expect(
        // @ts-expect-error `/composed` answers GET and DELETE
        await readStatus(client("/composed", { method: "POST", query: { limit: 1 } })),
      ).toBe(405);
      defineEndpoints({
        // @ts-expect-error: 'number' is missing from the params schema
        "/issues/:project/:number": defineEndpoint({
          validate: { params: z.object({ project: z.string() }) },

          get: { handler: () => [] },
        }),
      });
      defineEndpoints({
        // @ts-expect-error: path segments are strings
        "/n/:id": defineEndpoint({
          validate: { params: z.object({ id: z.number() }) },

          handler: () => null,
        }),
      });
    });
  });

  describe("typed client over a composed app", () => {
    const v1 = defineEndpoints({ "/health": health });
    const apiRoutes = { "/projects/:project/issues": projectIssues, "/v1": v1 };
    const misc = { "/echo": echo };
    const routes = defineEndpoints({ "/api": defineEndpoints({ ...apiRoutes }), ...misc });
    const app = new H3().register(routes);
    const $fetch = createEndpointFetch<InferRoutes<typeof routes>>({
      fetch: app.request,
      retry: 0,
    });

    it("reaches nested endpoints by their full path, records composed by spread", async () => {
      const created = await $fetch("/api/projects/:project/issues", {
        method: "POST",
        routerParams: { project: "web" },
        body: { title: "Bug" },
      });
      const status = await $fetch("/api/v1/health");
      const echoed = await $fetch("/echo", { method: "PATCH" });

      expect(created).toEqual({ id: 2, title: "Bug" });
      expect(status).toEqual({ ok: true });
      expect(echoed).toEqual({ method: "PATCH" });
      expectTypeOf(created).toEqualTypeOf<{ id: number; title: string }>();
      expectTypeOf(status).toEqualTypeOf<{ ok: true }>();
      expectTypeOf(echoed).toEqualTypeOf<{ method: string }>();
      expectTypeOf<keyof InferRoutes<typeof routes>>().toEqualTypeOf<
        "/api/projects/:project/issues" | "/api/v1/health" | "/echo"
      >();
    });

    it("follows sub-apps mounted with h3", async () => {
      const mounted = new H3().mount("/v2", new H3().register(v1));
      const client = createEndpointFetch<PrefixedRoutes<"/v2", InferRoutes<typeof v1>>>({
        fetch: mounted.request,
        retry: 0,
      });

      const status = await client("/v2/health");

      expect(status).toEqual({ ok: true });
      expectTypeOf(status).toEqualTypeOf<{ ok: true }>();
    });
  });
});

describe("RouteParams", () => {
  it("lists the named params of a path", () => {
    expectTypeOf<RouteParams<"/projects/:id/issues/:number">>().toEqualTypeOf<{
      id: string;
      number: string;
    }>();
    expectTypeOf<RouteParams<"/files/**:path">>().toEqualTypeOf<{ path: string }>();
    expectTypeOf<RouteParams<"/files/**">>().toEqualTypeOf<{}>();
    expectTypeOf<RouteParams<"/static">>().toEqualTypeOf<{}>();
  });
});

describe("EndpointRoute", () => {
  it("types a plain h3 handler from its return, unknown for an HTTPResponse", async () => {
    const status = defineHandler(() => ({ ok: true, at: new Date(0) }));
    const page = defineHandler(() => html`<p>hi</p>`);
    const app = new H3().get("/health", status).get("/page", page);
    const client = createEndpointFetch<{
      "/health": EndpointRoute<typeof status, "/health">;
      "/page": EndpointRoute<typeof page, "/page">;
    }>({ fetch: app.request, retry: 0 });

    const answered = await client("/health");
    const rendered = await client("/page");

    expect(answered).toEqual({ ok: true, at: "1970-01-01T00:00:00.000Z" });
    expect(rendered).toBe("<p>hi</p>");
    expectTypeOf(answered).toEqualTypeOf<{ ok: boolean; at: string }>();
    expectTypeOf(rendered).toBeUnknown();
  });
});

describe("InferRoutes", () => {
  it("is a route map of each path's EndpointRoute", () => {
    const routes = defineEndpoints({ "/ping": ping, "/health": health });

    expectTypeOf<InferRoutes<typeof routes>>().toExtend<RouteMap>();
    expectTypeOf<InferRoutes<{ "/ping": typeof ping }>>().toEqualTypeOf<{
      "/ping": EndpointRoute<typeof ping, "/ping">;
    }>();
  });
});

describe("PrefixedRoutes", () => {
  type Mounted = PrefixedRoutes<"/api", InferRoutes<{ "/ping": typeof ping; "/": typeof ping }>>;

  it("prefixes every path as a nested record does", () => {
    const v1 = defineEndpoints({ "/ping": ping, "/": ping });
    const app = defineEndpoints({ "/api": defineEndpoints({ "/v1": v1 }) });

    expectTypeOf<keyof Mounted>().toEqualTypeOf<"/api/ping" | "/api">();
    expectTypeOf<Mounted["/api/ping"]>().toEqualTypeOf<EndpointRoute<typeof ping, "/ping">>();
    expectTypeOf<keyof PrefixedRoutes<"/api/", Mounted>>().toEqualTypeOf<
      "/api/api/ping" | "/api/api"
    >();
    expectTypeOf<PrefixedRoutes<"/", Mounted>>().toEqualTypeOf<Mounted>();
    expectTypeOf<Pick<InferRoutes<typeof app>, "/api/v1/ping" | "/api/v1">>().toEqualTypeOf<
      PrefixedRoutes<"/api/v1", InferRoutes<typeof v1>>
    >();
  });
});

/** Appends `name` to the response's `x-trace` header, to show the order middleware ran in. */
function createTraceMiddleware(name: string): Middleware {
  return (event) => {
    event.res.headers.append("x-trace", name);
  };
}

function createNameEndpoint(options: { decodeParams?: boolean } = {}) {
  return defineEndpoint({
    ...options,
    validate: { params: z.object({ name: z.string() }) },

    handler: (event) => event.context.validated.params,
  });
}

async function readJSON(app: H3, path: string, init?: RequestInit): Promise<unknown> {
  return (await app.request(path, init)).json();
}

async function readStatus(call: Promise<unknown>): Promise<number | undefined> {
  return call.then(
    () => undefined,
    (error: FetchError) => error.status,
  );
}
