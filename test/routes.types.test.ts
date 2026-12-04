import { H3, defineHandler, html } from "h3";
import type { H3Plugin, Middleware } from "h3";
import { describe, expectTypeOf, it } from "vitest";
import { z } from "zod";

import { defineEndpoint, defineEndpoints } from "../src/index.ts";
import type {
  EndpointOperation,
  EndpointRoute,
  EndpointsPlugin,
  InferRoutes,
  OpenEndpoints,
  PrefixRoutes,
  RecordNeeds,
  RouteIssues,
  RouteMap,
  RouteMethods,
  RouteParams,
  TypedFormData,
} from "../src/index.ts";
import { Issue, NewIssue, NotFound, ping, ProjectParams } from "./fixtures/issue-api.ts";
import type { Routes as NitroRoutes } from "./fixtures/nitro/routes.d.ts";
import files from "./fixtures/nitro/server/api/files/[...path].ts";
import project from "./fixtures/nitro/server/api/projects/[id].get.ts";
import projects from "./fixtures/nitro/server/api/projects/index.ts";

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
  "/files/**:path": files,
  "/uploads": upload,
});
type PluginRoutes = InferRoutes<typeof plugin>;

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
    expectTypeOf<keyof EndpointRoute<typeof ping, "/a/:x/b/:y">["*"]["params"]>().toEqualTypeOf<
      "x" | "y"
    >();
  });

  describe("generated route modules", () => {
    type Scanned = InferRoutes<{
      "/api/projects": typeof projects;
      "/api/projects/:id": typeof project;
      "/api/files/**:path": typeof files;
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
      const health = defineHandler(() => ({ ok: true, at: new Date() }));

      expectTypeOf<EndpointOperation<typeof health, "/health", "GET">>().toEqualTypeOf<{
        params: {};
        query: unknown;
        headers: unknown;
        body: unknown;
        errors: {};
        response: { default: { ok: boolean; at: string } };
      }>();
      expectTypeOf<NitroRoutes["/api/health"]["*"]["response"]>().toEqualTypeOf<{
        default: { ok: boolean };
      }>();

      const page = defineHandler(() => html("<p>hi</p>"));

      expectTypeOf<EndpointOperation<typeof page, "/page", "GET">["response"]>().toEqualTypeOf<{
        default: unknown;
      }>();
    });

    it("type a method the endpoint does not answer as never", () => {
      expectTypeOf<EndpointOperation<typeof search, "/search", "GET">>().toBeNever();
    });

    it("type HEAD by the HEAD operation, else the GET one, else the method-less one", () => {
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

describe("defineEndpoints", () => {
  it("returns an h3 plugin", () => {
    expectTypeOf(plugin).toExtend<H3Plugin>();
    expectTypeOf(new H3().register(plugin)).toEqualTypeOf<H3>();
  });

  it("takes middleware for every endpoint of the record", () => {
    const auth: Middleware = () => undefined;

    expectTypeOf(defineEndpoints({ "/ping": ping }, { middleware: [auth] })).toEqualTypeOf<
      EndpointsPlugin<{ readonly "/ping": typeof ping }>
    >();
    expectTypeOf(defineEndpoints).toBeCallableWith({ "/ping": ping }, {});
    // @ts-expect-error: middleware is a list
    expectTypeOf(defineEndpoints).toBeCallableWith({ "/ping": ping }, { middleware: auth });
  });

  it("takes no decodeParams, which each endpoint sets", () => {
    // @ts-expect-error: decodeParams is an endpoint option
    expectTypeOf(defineEndpoints).toBeCallableWith({ "/ping": ping }, { decodeParams: false });
  });

  it("accepts params schemas that match the path", () => {
    expectTypeOf<RouteIssues<{ "/projects/:id/issues": typeof issues }>>().toEqualTypeOf<{
      "/projects/:id/issues": unknown;
    }>();
    expectTypeOf<RouteIssues<{ "/a/:x": typeof ping }>>().toEqualTypeOf<{ "/a/:x": unknown }>();

    const open = defineEndpoint({ validate: { params: z.object({}) }, handler: () => null });

    expectTypeOf<RouteIssues<{ "/a/:x": typeof open }>>().toEqualTypeOf<{ "/a/:x": unknown }>();
  });

  it("accepts the keys rou3 reads for unnamed captures", () => {
    const rest = defineEndpoint({
      validate: {
        params: z
          .object({ id: z.string(), 0: z.string().optional(), _: z.string().optional() })
          .strict(),
      },

      handler: () => null,
    });
    const numbered = defineEndpoint({
      validate: { params: z.object({ 0: z.string() }).strict() },

      handler: () => null,
    });

    expectTypeOf<
      RouteIssues<{ "/f/:id/**": typeof rest; "/n/(\\d+)": typeof numbered }>
    >().toEqualTypeOf<{ "/f/:id/**": unknown; "/n/(\\d+)": unknown }>();
    expectTypeOf(
      defineEndpoints({ "/f/:id/**": rest, "/n/(\\d+)": numbered }),
    ).toExtend<H3Plugin>();
    // optional keys the path does not capture are no needs
    expectTypeOf<RecordNeeds<{ "/f/:id/*": typeof rest }>>().toBeNever();
  });

  it("flags params missing from the params schema", () => {
    defineEndpoints({
      // @ts-expect-error: 'number' is missing from the params schema
      "/projects/:id/issues/:number": issues,
    });
    expectTypeOf<RouteIssues<{ "/projects/:id/issues/:number": typeof issues }>>().toEqualTypeOf<{
      "/projects/:id/issues/:number": {
        "param 'number' of '/projects/:id/issues/:number' is missing from the params schema": never;
      };
    }>();
  });

  it("leaves a record open whose params schemas declare keys its paths do not capture", () => {
    const open = defineEndpoints({ "/issues": issues });

    expectTypeOf(open).toEqualTypeOf<OpenEndpoints<{ readonly "/issues": typeof issues }, "id">>();
    expectTypeOf(open).not.toExtend<H3Plugin>();
    // @ts-expect-error: an open record is no h3 plugin, 'id' is not a param of '/issues'
    new H3().register(open);
    expectTypeOf<
      Parameters<typeof open>[0]
    >().toEqualTypeOf<"params schema key 'id' is never captured: nest this record under a prefix capturing it">();
    expectTypeOf<RouteIssues<{ "/issues": typeof issues }>>().toEqualTypeOf<{
      "/issues": unknown;
    }>();
    expectTypeOf<RecordNeeds<{ "/issues": typeof issues }>>().toEqualTypeOf<"id">();
    expectTypeOf<RecordNeeds<{ "/projects/:id/issues": typeof issues }>>().toBeNever();
  });

  it("flags params schema keys that accept no string", () => {
    const numeric = defineEndpoint({
      validate: { params: z.object({ id: z.number() }) },

      handler: () => null,
    });

    defineEndpoints({
      // @ts-expect-error: path segments are strings
      "/n/:id": numeric,
    });
    expectTypeOf<RouteIssues<{ "/n/:id": typeof numeric }>>().toEqualTypeOf<{
      "/n/:id": { "params schema key 'id' accepts no string (path segments are strings)": never };
    }>();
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

  describe("nested records", () => {
    const v1 = defineEndpoints({ "/ping": ping, "/": ping });
    const api = defineEndpoints({ "/projects/:id/issues": issues, "/v1": v1 });
    const files = defineEndpoints({ "/**:path": ping });
    const app = defineEndpoints({ "/api": api, "/files/:bucket": files, "/search": search });
    type App = InferRoutes<typeof app>;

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
        PrefixRoutes<"/api/v1", InferRoutes<typeof v1>>
      >();
    });

    it("normalize the prefixes of nested records", () => {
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

      handler: () => null,
    });
    const tenant = defineEndpoints({ "/x/:id": byTenant });
    const app = defineEndpoints({ "/p/:tenant": tenant });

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

    it("flag params of the full path missing from the params schema", () => {
      const byId = defineEndpoint({
        validate: { params: z.object({ id: z.string() }).strict() },

        handler: () => null,
      });

      defineEndpoints({
        // @ts-expect-error: 'tenant' is missing from the params schema
        "/p/:tenant": defineEndpoints({ "/x/:id": byId }),
      });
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

    it("still flag params of their own path missing from the params schema", () => {
      defineEndpoints({
        // @ts-expect-error: 'other' is missing from the params schema
        "/x/:id/:other": byTenant,
      });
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

    it("check params against the path", () => {
      defineEndpoints({
        // @ts-expect-error: 'number' is missing from the params schema
        "/issues/:id/:number": defineEndpoint({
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

      expectTypeOf(open).not.toExtend<H3Plugin>();
      defineEndpoints({
        // @ts-expect-error: path segments are strings
        "/n/:id": defineEndpoint({
          validate: { params: z.object({ id: z.number() }) },

          handler: () => null,
        }),
      });
    });
  });
});

describe("PrefixRoutes", () => {
  type Mounted = PrefixRoutes<"/api", InferRoutes<{ "/ping": typeof ping; "/": typeof ping }>>;

  it("prefixes every path as a nested record does", () => {
    expectTypeOf<keyof Mounted>().toEqualTypeOf<"/api/ping" | "/api">();
    expectTypeOf<Mounted["/api/ping"]>().toEqualTypeOf<EndpointRoute<typeof ping, "/ping">>();
    expectTypeOf<keyof PrefixRoutes<"/api/", Mounted>>().toEqualTypeOf<
      "/api/api/ping" | "/api/api"
    >();
    expectTypeOf<PrefixRoutes<"/", Mounted>>().toEqualTypeOf<Mounted>();
  });
});
