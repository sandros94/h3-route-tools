import { H3, HTTPError, defineHandler, getRouterParams, html } from "h3";
import type { H3Plugin, Middleware } from "h3";
import { describe, expect, expectTypeOf, it } from "vitest";
import { z } from "zod";

import { defineEndpoint } from "../src/endpoint.ts";
import { createEndpointFetch } from "../src/fetch/index.ts";
import { defineEndpoints } from "../src/routes.ts";
import type {
  EndpointOperation,
  EndpointRoute,
  EndpointsPlugin,
  InferRoutes,
  OpenEndpoints,
  PrefixedRoutes,
  RecordNeeds,
  RouteIssues,
  RouteMap,
  RouteMethods,
  RouteParams,
} from "../src/routes.ts";
import type { TypedFormData } from "../src/wire.ts";
import { Issue, NewIssue, NotFound, ping, ProjectParams } from "./fixtures/issue-api.ts";
import type { Routes as NitroRoutes } from "./fixtures/nitro/routes.d.ts";
import nitroFiles from "./fixtures/nitro/server/api/files/[...path].ts";
import nitroProject from "./fixtures/nitro/server/api/projects/[id].get.ts";
import nitroProjects from "./fixtures/nitro/server/api/projects/index.ts";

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

const issues = defineEndpoint({
  validate: { params: ProjectParams },

  get: { validate: { query: z.object({ limit: z.coerce.number() }) }, handler: () => [] },
  post: {
    validate: { body: NewIssue, response: { 201: Issue, 404: NotFound } },
    handler: () => ({ id: 1, title: "", createdAt: new Date() }),
  },
});
const search = defineEndpoint({
  method: "QUERY",
  validate: { body: z.object({ q: z.string() }), response: z.array(Issue) },

  handler: () => [],
});
const upload = defineEndpoint({
  method: "POST",
  validate: {
    body: {
      "application/json": z.object({ name: z.string() }),
      "multipart/form-data": z.object({ file: z.file() }),
    },
  },

  handler: () => null,
});

const plugin = defineEndpoints({
  "/projects/:id/issues": issues,
  "/search": search,
  "/ping": ping,
  "/files/**:path": nitroFiles,
  "/uploads": upload,
});
type PluginRoutes = InferRoutes<typeof plugin>;

describe("defineEndpoints", () => {
  it("registers each path as one endpoint answering every method", async () => {
    const routes = defineEndpoints({
      "/projects/:project/issues": projectIssues,
      "/health": health,
      "/echo": echo,
    });

    const app = new H3().register(routes);

    expect(await readJSON(app, "/projects/web/issues")).toEqual([{ id: 1, title: "web" }]);
    expect((await app.request("/health")).status).toBe(200);
    expect(await readJSON(app, "/echo", { method: "PUT" })).toEqual({ method: "PUT" });
    expectTypeOf(routes).toExtend<H3Plugin>();
    expectTypeOf(app).toEqualTypeOf<H3>();
  });

  it("answers methods an endpoint does not declare with its own 405 and Allow", async () => {
    const app = new H3().register(
      defineEndpoints({ "/projects/:project/issues": projectIssues, "/health": health }),
    );

    const multiMethod = await app.request("/projects/web/issues", { method: "DELETE" });
    const singleMethod = await app.request("/health", { method: "POST" });

    expect(multiMethod.status).toBe(405);
    expect(multiMethod.headers.get("allow")).toBe("GET, POST, HEAD");
    expect(singleMethod.status).toBe(405);
    expect(singleMethod.headers.get("allow")).toBe("GET, HEAD");
    expect((await app.request("/health", { method: "HEAD" })).status).toBe(200);
  });

  it("exposes its record and middleware as frozen data, typed by its record", () => {
    const guard = createTraceMiddleware("guard");

    const routes = defineEndpoints({ "/health": health }, { middleware: [guard] });

    expect(routes["~endpoints"]).toEqual({ routes: { "/health": health }, middleware: [guard] });
    expect(Object.isFrozen(routes["~endpoints"])).toBe(true);
    expect(Object.isFrozen(routes["~endpoints"].routes)).toBe(true);
    expect(Object.isFrozen(routes["~endpoints"].middleware)).toBe(true);
    expectTypeOf(routes).toEqualTypeOf<EndpointsPlugin<{ readonly "/health": typeof health }>>();
  });

  it("records no middleware without options", () => {
    const endpoint = createNameEndpoint();

    expect(defineEndpoints({ "/:name": endpoint })["~endpoints"]).toEqual({
      routes: { "/:name": endpoint },
      middleware: [],
    });
  });

  it("accepts a list of middleware, refuses a single one", () => {
    const auth: Middleware = () => undefined;

    expectTypeOf(defineEndpoints({ "/ping": ping }, { middleware: [auth] })).toEqualTypeOf<
      EndpointsPlugin<{ readonly "/ping": typeof ping }>
    >();
    expectTypeOf(defineEndpoints).toBeCallableWith({ "/ping": ping }, {});
    // @ts-expect-error: middleware is a list
    expectTypeOf(defineEndpoints).toBeCallableWith({ "/ping": ping }, { middleware: auth });
  });

  it("validates the params h3 reads for unnamed captures, and types their keys", async () => {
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

      handler: () => null,
    });

    const app = new H3().register(defineEndpoints({ "/f/:id/**": rest }));

    expect(await readJSON(app, "/f/1/a/b")).toEqual({ id: "1", 0: "a/b", _: "a/b" });
    expect(await readJSON(app, "/f/1")).toEqual({ id: "1" });
    expectTypeOf<
      RouteIssues<{ "/f/:id/**": typeof rest; "/n/(\\d+)": typeof numbered }>
    >().toEqualTypeOf<{ "/f/:id/**": unknown; "/n/(\\d+)": unknown }>();
    expectTypeOf(
      defineEndpoints({ "/f/:id/**": rest, "/n/(\\d+)": numbered }),
    ).toExtend<H3Plugin>();
    // optional keys the path does not capture are no needs
    expectTypeOf<RecordNeeds<{ "/f/:id/*": typeof rest }>>().toBeNever();
  });

  it("accepts params schemas that match the path, flags params missing from them", () => {
    const open = defineEndpoint({ validate: { params: z.object({}) }, handler: () => null });

    defineEndpoints({
      // @ts-expect-error: 'number' is missing from the params schema
      "/projects/:id/issues/:number": issues,
    });

    expectTypeOf<RouteIssues<{ "/projects/:id/issues": typeof issues }>>().toEqualTypeOf<{
      "/projects/:id/issues": unknown;
    }>();
    expectTypeOf<RouteIssues<{ "/a/:x": typeof ping }>>().toEqualTypeOf<{ "/a/:x": unknown }>();
    expectTypeOf<RouteIssues<{ "/a/:x": typeof open }>>().toEqualTypeOf<{ "/a/:x": unknown }>();
    expectTypeOf<RouteIssues<{ "/projects/:id/issues/:number": typeof issues }>>().toEqualTypeOf<{
      "/projects/:id/issues/:number": {
        "param 'number' of '/projects/:id/issues/:number' is missing from the params schema": never;
      };
    }>();
  });

  it("accepts params schema keys that accept a string, flags the ones that accept none", () => {
    const coerced = defineEndpoint({
      validate: { params: z.object({ id: z.coerce.number() }) },

      handler: () => null,
    });
    const numeric = defineEndpoint({
      validate: { params: z.object({ id: z.number() }) },

      handler: () => null,
    });

    defineEndpoints({
      // @ts-expect-error: path segments are strings
      "/n/:id": numeric,
    });

    expectTypeOf(defineEndpoints({ "/n/:id": coerced })).toExtend<H3Plugin>();
    expectTypeOf<RouteIssues<{ "/n/:id": typeof numeric }>>().toEqualTypeOf<{
      "/n/:id": { "params schema key 'id' accepts no string (path segments are strings)": never };
    }>();
  });

  it("leaves a record open whose params schemas declare keys its paths do not capture", () => {
    const open = defineEndpoints({ "/issues": issues });

    // @ts-expect-error: an open record is no h3 plugin, 'id' is not a param of '/issues'
    new H3().register(open);
    new H3().register(defineEndpoints({ "/projects/:id": open }));

    expectTypeOf(open).toEqualTypeOf<OpenEndpoints<{ readonly "/issues": typeof issues }, "id">>();
    expectTypeOf(open).not.toExtend<H3Plugin>();
    expectTypeOf<
      Parameters<typeof open>[0]
    >().toEqualTypeOf<"params schema key 'id' is never captured: nest this record under a prefix capturing it">();
    expectTypeOf<RouteIssues<{ "/issues": typeof issues }>>().toEqualTypeOf<{
      "/issues": unknown;
    }>();
    expectTypeOf<RecordNeeds<{ "/issues": typeof issues }>>().toEqualTypeOf<"id">();
    expectTypeOf<RecordNeeds<{ "/projects/:id/issues": typeof issues }>>().toBeNever();
  });

  it("accepts plain records composed by spread", () => {
    const issueRoutes = { "/projects/:id/issues": issues };
    const misc = { "/ping": ping };

    const composed = defineEndpoints({ ...issueRoutes, ...misc });

    expectTypeOf<keyof InferRoutes<typeof composed>>().toEqualTypeOf<
      "/projects/:id/issues" | "/ping"
    >();
    expectTypeOf<InferRoutes<typeof composed>["/ping"]>().toEqualTypeOf<
      InferRoutes<typeof misc>["/ping"]
    >();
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
    it("leaves it to each endpoint, raw by default as h3 reads params", async () => {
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
    });

    it("accepts options without decodeParams, refuses decodeParams, which each endpoint sets", () => {
      expectTypeOf(defineEndpoints).toBeCallableWith({ "/ping": ping }, {});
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
    const v1 = defineEndpoints({ "/ping": ping, "/": ping });
    const api = defineEndpoints({ "/projects/:id/issues": issues, "/v1": v1 });
    const files = defineEndpoints({ "/**:path": ping });
    const app = defineEndpoints({ "/api": api, "/files/:bucket": files, "/search": search });
    type App = InferRoutes<typeof app>;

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

    it("key each endpoint by its full path", () => {
      expectTypeOf<keyof App>().toEqualTypeOf<
        | "/api/projects/:id/issues"
        | "/api/v1/ping"
        | "/api/v1"
        | "/files/:bucket/**:path"
        | "/search"
      >();
      expectTypeOf<App["/api/projects/:id/issues"]>().toEqualTypeOf<
        PluginRoutes["/projects/:id/issues"]
      >();
      expectTypeOf<App>().toExtend<RouteMap>();
    });

    it("name params from the full path", () => {
      expectTypeOf<keyof App["/files/:bucket/**:path"]["*"]["params"]>().toEqualTypeOf<
        "bucket" | "path"
      >();
    });

    it("match nested records under a prefix", () => {
      expectTypeOf<Pick<App, "/api/v1/ping" | "/api/v1">>().toEqualTypeOf<
        PrefixedRoutes<"/api/v1", InferRoutes<typeof v1>>
      >();
    });

    it("normalize their prefixes", () => {
      const inner = defineEndpoints({ "/health": health });

      const served = new H3().register(defineEndpoints({ "/": inner, "/api/": inner }));

      expect(served["~routes"].map((route) => route.route)).toEqual(["/health", "/api/health"]);
      expectTypeOf<keyof InferRoutes<{ "/": typeof v1; "/x/": typeof v1 }>>().toEqualTypeOf<
        "/ping" | "/" | "/x/ping" | "/x"
      >();
    });

    it("check params of nested records at their own definition", () => {
      expectTypeOf<RouteIssues<{ "/api": typeof api }>>().toEqualTypeOf<{ "/api": unknown }>();
    });
  });

  describe("records nested under a param prefix", () => {
    const byTenant = defineEndpoint({
      validate: { params: z.object({ tenant: z.string(), id: z.string() }).strict() },

      handler: (event) => event.context.validated.params,
    });
    const tenant = defineEndpoints({ "/x/:id": byTenant });
    const app = defineEndpoints({ "/p/:tenant": tenant });

    it("validate the params of their full path", async () => {
      const served = new H3().register(app);

      expect(await readJSON(served, "/p/acme/x/1")).toEqual({ tenant: "acme", id: "1" });
      expectTypeOf(served).toEqualTypeOf<H3>();
    });

    it("leave the record open until a prefix captures what its params schemas declare", () => {
      expectTypeOf(tenant).toEqualTypeOf<
        OpenEndpoints<{ readonly "/x/:id": typeof byTenant }, "tenant">
      >();
      expectTypeOf(app).toEqualTypeOf<EndpointsPlugin<{ readonly "/p/:tenant": typeof tenant }>>();
      expectTypeOf(new H3().register(app)).toEqualTypeOf<H3>();
      expectTypeOf<RecordNeeds<{ "/q/:other": typeof tenant }>>().toEqualTypeOf<"tenant">();
      expectTypeOf(defineEndpoints({ "/v1": app })).toExtend<H3Plugin>();
    });

    it("type the params of the full path", () => {
      type Params = InferRoutes<typeof app>["/p/:tenant/x/:id"]["*"]["params"];

      expectTypeOf<keyof Params>().toEqualTypeOf<"tenant" | "id">();
      expectTypeOf({ tenant: "acme", id: "1" }).toExtend<Params>();
      expectTypeOf({ id: "1" }).not.toExtend<Params>();
    });

    it("accept a prefix without params, flag params of the full path missing from the params schema", () => {
      const byId = defineEndpoint({
        validate: { params: z.object({ id: z.string() }).strict() },

        handler: () => null,
      });

      defineEndpoints({
        // @ts-expect-error: 'tenant' is missing from the params schema
        "/p/:tenant": defineEndpoints({ "/x/:id": byId }),
      });

      expectTypeOf(
        defineEndpoints({ "/p": defineEndpoints({ "/x/:id": byId }) }),
      ).toExtend<H3Plugin>();
      expectTypeOf<
        RouteIssues<{ "/p/:tenant": EndpointsPlugin<{ "/x/:id": typeof byId }> }>
      >().toEqualTypeOf<{
        "/p/:tenant": {
          "param 'tenant' of '/p/:tenant/x/:id' is missing from the params schema": never;
        };
      }>();
    });

    it("leave a record closed whose params schemas only allow keys its paths do not capture", () => {
      const maybeTenant = defineEndpoint({
        validate: { params: z.object({ tenant: z.string().optional(), id: z.string() }) },

        handler: () => null,
      });

      expectTypeOf(defineEndpoints({ "/x/:id": maybeTenant })).toExtend<H3Plugin>();
    });

    it("accept the params of their own path, still flag params of it missing from the params schema", () => {
      defineEndpoints({
        // @ts-expect-error: 'other' is missing from the params schema
        "/x/:id/:other": byTenant,
      });

      expectTypeOf(defineEndpoints({ "/x/:id": byTenant })).toEqualTypeOf(tenant);
    });
  });

  describe("inline endpoints", () => {
    it("keep the methods of a multi-form endpoint", () => {
      const inline = defineEndpoints({
        "/projects/:id/issues": defineEndpoint({
          validate: { params: ProjectParams },

          get: { validate: { query: z.object({ limit: z.coerce.number() }) }, handler: () => [] },
          post: {
            validate: { body: NewIssue, response: { 201: Issue, 404: NotFound } },
            handler: () => ({ id: 1, title: "", createdAt: new Date() }),
          },
        }),
      });
      type Inline = InferRoutes<typeof inline>;

      expectTypeOf<keyof Inline["/projects/:id/issues"]>().toEqualTypeOf<"GET" | "POST">();
      expectTypeOf<Inline["/projects/:id/issues"]>().toEqualTypeOf<
        PluginRoutes["/projects/:id/issues"]
      >();
      expectTypeOf<(typeof inline)["~endpoints"]["routes"]["/projects/:id/issues"]>().toEqualTypeOf<
        typeof issues
      >();
    });

    it("keep the method and the method-less operation of a single-form endpoint", () => {
      const inline = defineEndpoints({
        "/search": defineEndpoint({
          method: "QUERY",
          validate: { body: z.object({ q: z.string() }), response: z.array(Issue) },

          handler: () => [],
        }),
        "/ping": defineEndpoint({ handler: () => "pong" as const }),
      });
      type Inline = InferRoutes<typeof inline>;

      expectTypeOf<keyof Inline["/search"]>().toEqualTypeOf<"QUERY">();
      expectTypeOf<keyof Inline["/ping"]>().toEqualTypeOf<"*">();
      expectTypeOf<Inline>().toEqualTypeOf<Pick<PluginRoutes, "/search" | "/ping">>();
      expectTypeOf<(typeof inline)["~endpoints"]["routes"]>().toEqualTypeOf<{
        readonly "/search": typeof search;
        readonly "/ping": typeof ping;
      }>();
    });

    it("keep the methods of a multi-form endpoint with shared validate parts", () => {
      const Limit = z.object({ limit: z.coerce.number() });
      const composed = defineEndpoint({
        validate: { query: Limit, response: { 404: NotFound } },

        get: { handler: () => ({ message: "" }) },
        post: {
          validate: { body: z.object({ name: z.string() }) },
          handler: () => ({ message: "" }),
        },
        delete: { handler: () => new Response(null, { status: 204 }) },
      });
      const bound = defineEndpoints({ "/composed": composed });

      const inline = defineEndpoints({
        "/composed": defineEndpoint({
          validate: { query: Limit, response: { 404: NotFound } },

          get: { handler: () => ({ message: "" }) },
          post: {
            validate: { body: z.object({ name: z.string() }) },
            handler: () => ({ message: "" }),
          },
          delete: { handler: () => new Response(null, { status: 204 }) },
        }),
      });
      type Inline = InferRoutes<typeof inline>;

      expectTypeOf<keyof Inline["/composed"]>().toEqualTypeOf<"GET" | "POST" | "DELETE">();
      expectTypeOf({ limit: 1 }).toExtend<Inline["/composed"]["DELETE"]["query"]>();
      expectTypeOf<Inline["/composed"]["POST"]["response"][404]>().toEqualTypeOf<{
        message: string;
      }>();
      expectTypeOf<Inline>().toEqualTypeOf<InferRoutes<typeof bound>>();
      expectTypeOf<(typeof inline)["~endpoints"]["routes"]>().toEqualTypeOf<
        (typeof bound)["~endpoints"]["routes"]
      >();
    });

    it("keep the methods of endpoints in nested records", () => {
      const multi = defineEndpoint({ get: { handler: () => 1 }, post: { handler: () => 2 } });
      const bound = defineEndpoints({
        "/api": defineEndpoints({ "/multi": multi, "/ping": ping }),
      });

      const inline = defineEndpoints({
        "/api": defineEndpoints({
          "/multi": defineEndpoint({ get: { handler: () => 1 }, post: { handler: () => 2 } }),
          "/ping": defineEndpoint({ handler: () => "pong" as const }),
        }),
      });
      type Inline = InferRoutes<typeof inline>;

      expectTypeOf<keyof Inline["/api/multi"]>().toEqualTypeOf<"GET" | "POST">();
      expectTypeOf<Inline>().toEqualTypeOf<InferRoutes<typeof bound>>();
      expectTypeOf<(typeof inline)["~endpoints"]["routes"]>().toEqualTypeOf<
        (typeof bound)["~endpoints"]["routes"]
      >();
    });

    it("accept params matching the path, flag params missing from or never captured by it", () => {
      defineEndpoints({
        // @ts-expect-error: 'number' is missing from the params schema
        "/issues/:id/:number": defineEndpoint({
          validate: { params: ProjectParams },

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

      const matching = defineEndpoints({
        "/issues/:id": defineEndpoint({
          validate: { params: ProjectParams },

          get: { handler: () => [] },
        }),
      });
      const open = defineEndpoints({
        "/issues": defineEndpoint({
          validate: { params: ProjectParams },

          get: { handler: () => [] },
        }),
      });

      expectTypeOf(matching).toExtend<H3Plugin>();
      expectTypeOf(open).not.toExtend<H3Plugin>();
    });
  });

  describe("typed client over a composed app", () => {
    const v1 = defineEndpoints({ "/health": health });
    const routes = defineEndpoints({
      "/api": defineEndpoints({ "/projects/:project/issues": projectIssues, "/v1": v1 }),
      "/echo": echo,
    });
    const app = new H3().register(routes);
    const $fetch = createEndpointFetch<InferRoutes<typeof routes>>({
      fetch: app.request,
      retry: 0,
    });

    it("reaches nested endpoints by their full path", async () => {
      expect(
        await $fetch("/api/projects/:project/issues", {
          method: "POST",
          routerParams: { project: "web" },
          body: { title: "Bug" },
        }),
      ).toEqual({ id: 2, title: "Bug" });
      expect(await $fetch("/api/v1/health")).toEqual({ ok: true });
      expect(await $fetch("/echo", { method: "PATCH" })).toEqual({ method: "PATCH" });
    });

    it("follows sub-apps mounted with h3", async () => {
      const mounted = new H3().mount("/v2", new H3().register(v1));
      const client = createEndpointFetch<PrefixedRoutes<"/v2", InferRoutes<typeof v1>>>({
        fetch: mounted.request,
        retry: 0,
      });

      expect(await client("/v2/health")).toEqual({ ok: true });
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
  type Entry = EndpointRoute<typeof issues, "/projects/:id/issues">;

  it("maps every method to its wire, params from the params schema", () => {
    expectTypeOf<keyof Entry>().toEqualTypeOf<"GET" | "POST">();
    expectTypeOf({ id: "web" }).toExtend<Entry["GET"]["params"]>();
    expectTypeOf({ limit: 10 }).toExtend<Entry["GET"]["query"]>();
    expectTypeOf({ title: "Bug" }).toExtend<Entry["POST"]["body"]["application/json"]>();
    expectTypeOf<Entry["POST"]["response"][201]["createdAt"]>().toEqualTypeOf<string>();
  });

  it("names params from the path without a params schema", () => {
    expectTypeOf<keyof EndpointRoute<typeof ping, "/a/:x/b/:y">["*"]["params"]>().toEqualTypeOf<
      "x" | "y"
    >();
  });
});

describe("EndpointOperation", () => {
  it("types a plain h3 handler from its return", () => {
    const health = defineHandler(() => ({ ok: true, at: new Date() }));
    const page = defineHandler(() => html("<p>hi</p>"));

    expectTypeOf<EndpointOperation<typeof health, "/health", "GET">>().toEqualTypeOf<{
      params: {};
      query: unknown;
      headers: unknown;
      body: unknown;
      errors: {};
      response: { default: { ok: boolean; at: string } };
    }>();
    expectTypeOf<EndpointOperation<typeof page, "/page", "GET">["response"]>().toEqualTypeOf<{
      default: unknown;
    }>();
  });

  it("types a method the endpoint does not answer as never", () => {
    expectTypeOf<EndpointOperation<typeof search, "/search", "GET">>().toBeNever();
  });

  it("types HEAD by the HEAD operation, else the GET one, else the method-less one", () => {
    const listed = defineEndpoint({ method: "GET", handler: () => "listed" as const });
    const headed = defineEndpoint({
      get: { handler: () => "get" as const },
      head: { handler: () => "head" as const },
    });
    const methodLess = defineEndpoint({ handler: () => "any" as const });

    expectTypeOf<EndpointOperation<typeof listed, "/l", "HEAD">>().toEqualTypeOf<
      EndpointOperation<typeof listed, "/l", "GET">
    >();
    expectTypeOf<EndpointOperation<typeof headed, "/h", "HEAD">["response"]>().toEqualTypeOf<{
      default: "head";
    }>();
    expectTypeOf<EndpointOperation<typeof methodLess, "/a", "HEAD">>().toEqualTypeOf<
      EndpointRoute<typeof methodLess, "/a">["*"]
    >();
    expectTypeOf<EndpointOperation<typeof search, "/search", "HEAD">>().toBeNever();
  });
});

describe("InferRoutes", () => {
  it("keys every path to the methods its endpoint answers", () => {
    expectTypeOf<keyof PluginRoutes>().toEqualTypeOf<
      "/projects/:id/issues" | "/search" | "/ping" | "/files/**:path" | "/uploads"
    >();
    expectTypeOf<keyof PluginRoutes["/projects/:id/issues"]>().toEqualTypeOf<"GET" | "POST">();
    expectTypeOf<keyof PluginRoutes["/search"]>().toEqualTypeOf<"QUERY">();
    expectTypeOf<keyof PluginRoutes["/ping"]>().toEqualTypeOf<"*">();
  });

  it("is a route map", () => {
    expectTypeOf<PluginRoutes>().toExtend<RouteMap>();
    expectTypeOf<InferRoutes<{ "/ping": typeof ping }>>().toEqualTypeOf<{
      "/ping": EndpointRoute<typeof ping, "/ping">;
    }>();
  });

  it("carries the wire of each operation", () => {
    type Post = PluginRoutes["/projects/:id/issues"]["POST"];

    expectTypeOf({ title: "Bug" }).toExtend<Post["body"]["application/json"]>();
    expectTypeOf({ title: "Bug", priority: "mid" }).not.toExtend<
      Post["body"]["application/json"]
    >();
    expectTypeOf<Post["response"]>().toEqualTypeOf<{
      201: { id: number; title: string; createdAt: string };
      404: { message: string };
    }>();
    expectTypeOf({ limit: 10 }).toExtend<PluginRoutes["/projects/:id/issues"]["GET"]["query"]>();
    expectTypeOf<PluginRoutes["/ping"]["*"]["response"]>().toEqualTypeOf<{ default: "pong" }>();
  });

  it("keeps bodies keyed by their media type", () => {
    type Body = PluginRoutes["/uploads"]["POST"]["body"];

    expectTypeOf<keyof Body>().toEqualTypeOf<"application/json" | "multipart/form-data">();
    expectTypeOf<TypedFormData<{ file: Blob }>>().toExtend<Body["multipart/form-data"]>();
    expectTypeOf({ name: "a.txt" }).toExtend<Body["application/json"]>();
  });

  it("types params from the params schema", () => {
    expectTypeOf({ id: "web" }).toExtend<PluginRoutes["/projects/:id/issues"]["GET"]["params"]>();
    expectTypeOf({}).not.toExtend<PluginRoutes["/projects/:id/issues"]["GET"]["params"]>();
  });

  it("names params from the path without a params schema", () => {
    expectTypeOf<keyof PluginRoutes["/files/**:path"]["GET"]["params"]>().toEqualTypeOf<"path">();
    expectTypeOf<PluginRoutes["/ping"]["*"]["params"]>().toEqualTypeOf<{}>();
  });

  describe("generated route modules", () => {
    type Scanned = InferRoutes<{
      "/api/projects": typeof nitroProjects;
      "/api/projects/:id": typeof nitroProject;
      "/api/files/**:path": typeof nitroFiles;
    }>;

    it("target the same route map as a record", () => {
      expectTypeOf<NitroRoutes[keyof NitroRoutes]>().toExtend<RouteMethods>();
      expectTypeOf<NitroRoutes["/api/projects"]>().toEqualTypeOf<Scanned["/api/projects"]>();
      expectTypeOf<NitroRoutes["/api/files/**:path"]>().toEqualTypeOf<
        Scanned["/api/files/**:path"]
      >();
    });

    it("type a method file from its method-less endpoint", () => {
      expectTypeOf<keyof NitroRoutes["/api/projects/:id"]>().toEqualTypeOf<
        "GET" | "DELETE" | "~registered"
      >();
      expectTypeOf<NitroRoutes["/api/projects/:id"]["GET"]>().toEqualTypeOf<
        Scanned["/api/projects/:id"]["*"]
      >();
      expectTypeOf<NitroRoutes["/api/projects/:id"]["DELETE"]["response"]>().toEqualTypeOf<{
        204: "";
      }>();
    });

    it("type plain h3 handlers from their return", () => {
      expectTypeOf<NitroRoutes["/api/health"]["*"]["response"]>().toEqualTypeOf<{
        default: { ok: boolean };
      }>();
    });
  });
});

describe("PrefixedRoutes", () => {
  type Mounted = PrefixedRoutes<"/api", InferRoutes<{ "/ping": typeof ping; "/": typeof ping }>>;

  it("prefixes every path as a nested record does", () => {
    expectTypeOf<keyof Mounted>().toEqualTypeOf<"/api/ping" | "/api">();
    expectTypeOf<Mounted["/api/ping"]>().toEqualTypeOf<EndpointRoute<typeof ping, "/ping">>();
    expectTypeOf<keyof PrefixedRoutes<"/api/", Mounted>>().toEqualTypeOf<
      "/api/api/ping" | "/api/api"
    >();
    expectTypeOf<PrefixedRoutes<"/", Mounted>>().toEqualTypeOf<Mounted>();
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
