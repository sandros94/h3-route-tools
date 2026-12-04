import type { Endpoint, HTTPMethod as FetchdtsMethod, TypedFetchResponseBody } from "fetchdts";
import type { EventHandler, H3, HTTPMethod } from "h3";
import type { EndpointOperation, InferRoutes } from "h3-route-tools";
import { createEndpointFetch } from "h3-route-tools/fetch";
import type { EndpointFetchResponse } from "h3-route-tools/fetch";
import type { ToFetchdts } from "h3-route-tools/fetchdts";
import { describe, expectTypeOf, it } from "vitest";

import type {
  EndpointOf,
  HandlerOf,
  MethodIssues,
  NitroRoutes,
  ParamsIssues,
  RecordIssues,
  RegisteredRoutes,
  ShadowIssues,
} from "../../src/nitro/types.ts";
import type {
  anyMethod,
  getOnly,
  headed,
  idRecord,
  multi,
  noDefault,
  notRecord,
  plain,
  postOnly,
  queryOnly,
  record,
  tenantRecord,
  wrongParams,
} from "./fixtures/modules.ts";

describe("NitroRoutes", () => {
  it("maps a method file to the operation its endpoint answers for that method", () => {
    type Routes = NitroRoutes<{
      "/any": { GET: typeof anyMethod };
      "/get": { GET: typeof getOnly };
      "/multi/:id": { GET: typeof multi };
    }>;

    expectTypeOf<keyof Routes["/any"]>().toEqualTypeOf<"GET" | "~registered">();
    expectTypeOf<ResponseOf<Routes["/any"]["GET"]>>().toEqualTypeOf<{ any: true }>();
    expectTypeOf<keyof Routes["/get"]>().toEqualTypeOf<"GET" | "~registered">();
    expectTypeOf<keyof Routes["/multi/:id"]>().toEqualTypeOf<"GET" | "~registered">();
    expectTypeOf<ResponseOf<Routes["/multi/:id"]["GET"]>>().toEqualTypeOf<"multi get">();
  });

  it("maps a HEAD file to the GET operation of an endpoint declaring no HEAD one", () => {
    type Routes = NitroRoutes<{
      "/get": { HEAD: typeof getOnly };
      "/headed": { HEAD: typeof headed };
    }>;

    expectTypeOf<keyof Routes["/get"]>().toEqualTypeOf<"HEAD" | "~registered">();
    expectTypeOf<ResponseOf<Routes["/get"]["HEAD"]>>().toEqualTypeOf<"get">();
    expectTypeOf<ResponseOf<Routes["/headed"]["HEAD"]>>().toEqualTypeOf<"headed head">();
  });

  it("registers a method file whose endpoint answers the method with a 405 without an operation", () => {
    type Routes = NitroRoutes<{ "/post": { GET: typeof postOnly } }>;

    expectTypeOf<Routes["/post"]>().toEqualTypeOf<{ "~registered": "GET" }>();
  });

  it("registers method files for their methods and a file without a method suffix for every method", () => {
    type Routes = NitroRoutes<{
      "/get": { GET: typeof getOnly; PUT: typeof postOnly };
      "/multi/:id": { "": typeof multi };
      "/mixed": { "": typeof anyMethod; "POST": typeof postOnly };
    }>;

    expectTypeOf<Routes["/get"]["~registered"]>().toEqualTypeOf<"GET" | "PUT">();
    expectTypeOf<
      "~registered" extends keyof Routes["/multi/:id"] ? true : false
    >().toEqualTypeOf<false>();
    expectTypeOf<
      "~registered" extends keyof Routes["/mixed"] ? true : false
    >().toEqualTypeOf<false>();
  });

  it("puts method files before the file without a method suffix on the same path", () => {
    type Routes = NitroRoutes<{ "/mixed": { "": typeof anyMethod; "POST": typeof postOnly } }>;

    expectTypeOf<keyof Routes["/mixed"]>().toEqualTypeOf<"*" | "POST">();
    expectTypeOf<ResponseOf<Routes["/mixed"]["POST"]>>().toEqualTypeOf<"post">();
  });

  it("types a file without a method suffix by every operation of its endpoint", () => {
    type Routes = NitroRoutes<{ "/multi/:id": { "": typeof multi } }>;

    expectTypeOf<keyof Routes["/multi/:id"]>().toEqualTypeOf<"GET" | "DELETE">();
  });

  it("types a plain handler as InferRoutes does, by its return for every method", () => {
    type Plain = (typeof plain)["default"];
    type Routes = NitroRoutes<{
      "/all": { "": typeof plain };
      "/get": { GET: typeof plain };
      "/both": { "GET": typeof plain; "": typeof plain };
    }>;

    expectTypeOf<keyof Routes>().toEqualTypeOf<"/all" | "/get" | "/both">();
    expectTypeOf<Routes["/all"]>().toEqualTypeOf<InferRoutes<{ "/all": Plain }>["/all"]>();
    expectTypeOf<ResponseOf<Routes["/all"]["*"]>>().toEqualTypeOf<"plain">();
    expectTypeOf<Routes["/get"]>().toEqualTypeOf<{
      "GET": EndpointOperation<Plain, "/get", "GET">;
      "~registered": "GET";
    }>();
    expectTypeOf<Routes["/both"]>().toEqualTypeOf<{
      "GET": EndpointOperation<Plain, "/both", "GET">;
      "*": EndpointOperation<Plain, "/both", "GET">;
    }>();
  });

  it("types a plain HEAD file next to a GET endpoint by the plain handler", () => {
    type Routes = NitroRoutes<{ "/items": { GET: typeof getOnly; HEAD: typeof plain } }>;

    expectTypeOf<keyof Routes["/items"]>().toEqualTypeOf<"GET" | "HEAD" | "~registered">();
    expectTypeOf<Routes["/items"]["HEAD"]>().toEqualTypeOf<
      EndpointOperation<(typeof plain)["default"], "/items", "HEAD">
    >();
    expectTypeOf<ResponseOf<Routes["/items"]["GET"]>>().toEqualTypeOf<"get">();
  });

  it("types a plain handler without a method suffix for every method behind method files", () => {
    type Routes = NitroRoutes<{ "/mixed": { "": typeof plain; "GET": typeof getOnly } }>;

    expectTypeOf<keyof Routes["/mixed"]>().toEqualTypeOf<"GET" | "*">();
    expectTypeOf<ResponseOf<Routes["/mixed"]["GET"]>>().toEqualTypeOf<"get">();
    expectTypeOf<ResponseOf<Routes["/mixed"]["*"]>>().toEqualTypeOf<"plain">();
  });

  it("serves the methods of plain method files by them over the file without a method suffix", () => {
    type Routes = NitroRoutes<{
      "/any": { "": typeof anyMethod; "GET": typeof plain };
      "/post": { "": typeof anyMethod; "POST": typeof plain };
    }>;

    expectTypeOf<keyof Routes["/any"]>().toEqualTypeOf<"GET" | "*">();
    expectTypeOf<ResponseOf<Routes["/any"]["GET"]>>().toEqualTypeOf<"plain">();
    expectTypeOf<ResponseOf<Routes["/any"]["*"]>>().toEqualTypeOf<{ any: true }>();
    expectTypeOf<keyof Routes["/post"]>().toEqualTypeOf<"POST" | "*">();
    expectTypeOf<ResponseOf<Routes["/post"]["POST"]>>().toEqualTypeOf<"plain">();
  });

  it("leaves the methods of untyped method files and HEAD served by them out of the endpoint without a method suffix", () => {
    type Routes = NitroRoutes<{
      "/any": { "": typeof anyMethod; "GET": Unresolved };
      "/multi/:id": { "": typeof multi; "GET": Unresolved };
      "/post": { "": typeof anyMethod; "POST": Unresolved };
      "/refused": { "": typeof anyMethod; "GET": typeof postOnly };
    }>;

    expectTypeOf<keyof Routes["/any"]>().toEqualTypeOf<Exclude<HTTPMethod, "GET" | "HEAD">>();
    expectTypeOf<ResponseOf<Routes["/any"]["POST"]>>().toEqualTypeOf<{ any: true }>();
    expectTypeOf<keyof Routes["/multi/:id"]>().toEqualTypeOf<"DELETE">();
    expectTypeOf<keyof Routes["/post"]>().toEqualTypeOf<Exclude<HTTPMethod, "POST" | "HEAD">>();
    expectTypeOf<keyof Routes["/refused"]>().toEqualTypeOf<Exclude<HTTPMethod, "GET" | "HEAD">>();
  });

  it("serves HEAD by the GET method file over the file without a method suffix", () => {
    type Routes = NitroRoutes<{ "/headed": { "": typeof headed; "GET": typeof getOnly } }>;

    expectTypeOf<keyof Routes["/headed"]>().toEqualTypeOf<"GET">();
    expectTypeOf<ResponseOf<Routes["/headed"]["GET"]>>().toEqualTypeOf<"get">();
  });

  it("registers a module without types, an import TypeScript resolves no types for included, without an operation", () => {
    type Routes = NitroRoutes<{
      "/all": { "": unknown };
      "/any": { "": any };
      "/default": { "": { default: any } };
      "/get": { GET: any };
      "/mixed": { "": any; "GET": typeof getOnly };
    }>;

    expectTypeOf<Routes["/all"]>().toEqualTypeOf<{}>();
    expectTypeOf<Routes["/any"]>().toEqualTypeOf<{}>();
    expectTypeOf<Routes["/default"]>().toEqualTypeOf<{}>();
    expectTypeOf<Routes["/get"]>().toEqualTypeOf<{ "~registered": "GET" }>();
    expectTypeOf<keyof Routes["/mixed"]>().toEqualTypeOf<"GET">();
    expectTypeOf<ResponseOf<Routes["/mixed"]["GET"]>>().toEqualTypeOf<"get">();

    expectTypeOf<NitroRoutes<{ "/x": { "": Unresolved } }>["/x"]>().toEqualTypeOf<{}>();
    expectTypeOf<NitroRoutes<{ "/x": { GET: Unresolved } }>["/x"]>().toEqualTypeOf<{
      "~registered": "GET";
    }>();
  });

  it("registers an h3 app without an operation and types a cached handler by its unknown return", () => {
    type Routes = NitroRoutes<{
      "/app": { "": { default: H3 } };
      "/cached": { "": { default: EventHandler } };
    }>;

    expectTypeOf<Routes["/app"]>().toEqualTypeOf<{}>();
    expectTypeOf<keyof Routes["/cached"]>().toEqualTypeOf<"*">();
    expectTypeOf<Routes["/cached"]["*"]["response"]>().toEqualTypeOf<{ default: unknown }>();
  });

  describe("with registered records", () => {
    it("adds the routes of registered records under their prefix", () => {
      type Routes = NitroRoutes<{}, RegisteredRoutes<"/api", typeof record>>;

      expectTypeOf<keyof Routes>().toEqualTypeOf<
        "/api" | "/api/items" | "/api/items/:id" | "/api/admin/stats"
      >();
      expectTypeOf<ResponseOf<Routes["/api/admin/stats"]["GET"]>>().toEqualTypeOf<"stats">();
      expectTypeOf<keyof NitroRoutes<{}, RegisteredRoutes<"/", typeof record>>>().toEqualTypeOf<
        "/" | "/items" | "/items/:id" | "/admin/stats"
      >();
    });

    it("types the params of registered routes by their full path under a param prefix", () => {
      type Routes = NitroRoutes<{}, RegisteredRoutes<"/t/:tenant", typeof record>>;

      expectTypeOf<keyof Routes["/t/:tenant/items/:id"]["*"]["params"]>().toEqualTypeOf<
        "tenant" | "id"
      >();

      type Open = NitroRoutes<{}, RegisteredRoutes<"/t/:tenant", typeof tenantRecord>>;

      expectTypeOf<keyof Open>().toEqualTypeOf<"/t/:tenant/x/:id">();
      expectTypeOf<ResponseOf<Open["/t/:tenant/x/:id"]["GET"]>>().toEqualTypeOf<"tenant">();
    });

    it("lets the methods of file routes win over registered routes of the same path", () => {
      type Routes = NitroRoutes<
        { "/api/items": { GET: typeof getOnly }; "/api/items/:id": { "": typeof plain } },
        RegisteredRoutes<"/api", typeof record>
      >;

      expectTypeOf<keyof Routes["/api/items"]>().toEqualTypeOf<"GET" | "POST">();
      expectTypeOf<ResponseOf<Routes["/api/items"]["GET"]>>().toEqualTypeOf<"get">();
      expectTypeOf<ResponseOf<Routes["/api/items"]["POST"]>>().toEqualTypeOf<"record post">();
      expectTypeOf<Routes["/api/items/:id"]>().toEqualTypeOf<
        InferRoutes<{ "/api/items/:id": (typeof plain)["default"] }>["/api/items/:id"]
      >();
    });

    it("serves the methods of plain method files by them over a registered route of the same path", () => {
      type Routes = NitroRoutes<
        { "/api/items": { GET: typeof plain }; "/api/items/:id": { GET: typeof plain } },
        RegisteredRoutes<"/api", typeof record>
      >;

      expectTypeOf<keyof Routes["/api/items"]>().toEqualTypeOf<"GET" | "POST">();
      expectTypeOf<ResponseOf<Routes["/api/items"]["GET"]>>().toEqualTypeOf<"plain">();
      expectTypeOf<ResponseOf<Routes["/api/items"]["POST"]>>().toEqualTypeOf<"record post">();
      expectTypeOf<keyof Routes["/api/items/:id"]>().toEqualTypeOf<"GET" | "*">();
      expectTypeOf<ResponseOf<Routes["/api/items/:id"]["GET"]>>().toEqualTypeOf<"plain">();
    });

    it("leaves the methods of untyped method files and HEAD served by them out of a registered route", () => {
      type Routes = NitroRoutes<
        { "/api/items/:id": { GET: Unresolved } },
        RegisteredRoutes<"/api", typeof record>
      >;

      expectTypeOf<keyof Routes["/api/items/:id"]>().toEqualTypeOf<
        Exclude<HTTPMethod, "GET" | "HEAD">
      >();
      expectTypeOf<
        ResponseOf<Routes["/api/items/:id"]["POST"]>
      >().toEqualTypeOf<"record item by id">();
    });

    it("keeps a registered route whose methods files serve, registered for every method", () => {
      type Routes = NitroRoutes<
        { "/api/items": { GET: typeof getOnly; POST: typeof postOnly } },
        RegisteredRoutes<"/api", typeof record>
      >;

      expectTypeOf<keyof Routes["/api/items"]>().toEqualTypeOf<"GET" | "POST">();
    });
  });

  describe("through createEndpointFetch, as nitro's router matches", () => {
    const $fetch = createEndpointFetch<
      NitroRoutes<{
        "/c/search": { QUERY: typeof queryOnly };
        "/c/:id": { "": typeof multi };
        "/d/search": { "": typeof getOnly };
        "/d/:id": { "": typeof multi };
        "/e/old": { GET: typeof postOnly };
        "/e/:id": { GET: typeof multi };
        "/f/search": { "": typeof plain };
        "/f/:sku": { "": typeof multi };
        "/g/search": { GET: typeof plain };
        "/g/:sku": { "": typeof anyMethod };
        "/h": { "": typeof anyMethod; "GET": typeof plain };
        "/i": { "": typeof plain; "GET": typeof getOnly };
        "/j": { GET: typeof getOnly; HEAD: typeof plain };
        "/k": { HEAD: typeof getOnly };
      }>
    >();

    it(
      "falls through a method file and stops at a file without a method suffix",
      typecheck(async () => {
        expectTypeOf(await $fetch("/c/search", { method: "QUERY" })).toEqualTypeOf<"query">();
        expectTypeOf(await $fetch("/c/search")).toEqualTypeOf<"multi get">();
        expectTypeOf(await $fetch("/d/search")).toEqualTypeOf<"get">();
        expectTypeOf(await $fetch("/d/x", { method: "DELETE" })).toEqualTypeOf<"multi delete">();
        // @ts-expect-error `/d/search` is registered for every method and answers DELETE with a 405
        await $fetch("/d/search", { method: "DELETE" });
        // @ts-expect-error `/e/old` is registered for GET and answers it with a 405
        await $fetch("/e/old");
        expectTypeOf(await $fetch("/e/x")).toEqualTypeOf<"multi get">();
      }),
    );

    it(
      "stops at a plain handler without a method suffix for every method",
      typecheck(async () => {
        expectTypeOf(await $fetch("/f/search")).toEqualTypeOf<"plain">();
        expectTypeOf(await $fetch("/f/search", { method: "DELETE" })).toEqualTypeOf<"plain">();
        expectTypeOf(await $fetch("/f/search", { method: "HEAD" })).toEqualTypeOf<undefined>();
        expectTypeOf(await $fetch("/f/x")).toEqualTypeOf<"multi get">();
      }),
    );

    it(
      "stops at a plain method file for its method and falls through it for the others",
      typecheck(async () => {
        expectTypeOf(await $fetch("/g/search")).toEqualTypeOf<"plain">();
        // @ts-expect-error nitro serves it by `/g/search`, h3 by `/g/:sku`
        await $fetch("/g/search", { method: "HEAD" });
        expectTypeOf(await $fetch("/g/search", { method: "POST" })).toEqualTypeOf<{ any: true }>();
      }),
    );

    it(
      "serves the methods of plain method files of a path by them",
      typecheck(async () => {
        expectTypeOf(await $fetch("/h")).toEqualTypeOf<"plain">();
        expectTypeOf(await $fetch("/h", { method: "HEAD" })).toEqualTypeOf<undefined>();
        expectTypeOf(await $fetch("/h", { method: "POST" })).toEqualTypeOf<{ any: true }>();
        expectTypeOf(await $fetch("/i")).toEqualTypeOf<"get">();
        expectTypeOf(await $fetch("/i", { method: "POST" })).toEqualTypeOf<"plain">();
      }),
    );

    it(
      "types HEAD by a plain HEAD file next to a GET endpoint, without a body",
      typecheck(async () => {
        expectTypeOf(await $fetch("/j", { method: "HEAD" })).toEqualTypeOf<undefined>();
        expectTypeOf(await $fetch.raw("/j", { method: "HEAD" })).toEqualTypeOf<
          EndpointFetchResponse<"default", undefined>
        >();
        expectTypeOf(await $fetch("/j")).toEqualTypeOf<"get">();
      }),
    );

    it(
      "types HEAD by a HEAD file whose endpoint answers it by its GET operation",
      typecheck(async () => {
        expectTypeOf(await $fetch("/k", { method: "HEAD" })).toEqualTypeOf<undefined>();
        // @ts-expect-error `/k` is registered for HEAD only, so nitro answers GET with a 405
        await $fetch("/k");
      }),
    );
  });

  describe("through ToFetchdts", () => {
    type Tree = ToFetchdts<
      NitroRoutes<{
        "/d/search": { "": typeof plain };
        "/d/:sku": { "": typeof multi };
        "/c/search": { GET: typeof plain };
        "/c/:sku": { "": typeof anyMethod };
        "/p": { "": typeof plain };
        "/items": { GET: typeof getOnly; HEAD: typeof plain };
      }>
    >;

    it("stops fetchdts at a plain handler as nitro's router does", () => {
      expectTypeOf<TypedFetchResponseBody<Tree, "/d/search", "GET">>().toEqualTypeOf<"plain">();
      expectTypeOf<TypedFetchResponseBody<Tree, "/d/search", "DELETE">>().toEqualTypeOf<"plain">();
      expectTypeOf<TypedFetchResponseBody<Tree, "/d/x", "GET">>().toEqualTypeOf<"multi get">();
      expectTypeOf<TypedFetchResponseBody<Tree, "/c/search", "GET">>().toEqualTypeOf<"plain">();
      expectTypeOf<TypedFetchResponseBody<Tree, "/c/search", "POST">>().toEqualTypeOf<{
        any: true;
      }>();
    });

    it("declares every method of a plain handler Fetch sends but HEAD, which fetchdts answers by GET", () => {
      expectTypeOf<keyof Tree["/p"][typeof Endpoint]>().toEqualTypeOf<
        Exclude<FetchdtsMethod, "HEAD" | "CONNECT" | "TRACE">
      >();
      expectTypeOf<TypedFetchResponseBody<Tree, "/p", "PUT">>().toEqualTypeOf<"plain">();
    });

    it("types a plain HEAD file next to a GET endpoint without a body", () => {
      expectTypeOf<keyof Tree["/items"][typeof Endpoint]>().toEqualTypeOf<"GET" | "HEAD">();
      expectTypeOf<TypedFetchResponseBody<Tree, "/items", "HEAD">>().toEqualTypeOf<undefined>();
      expectTypeOf<TypedFetchResponseBody<Tree, "/items", "GET">>().toEqualTypeOf<"get">();
    });
  });
});

describe("HandlerOf", () => {
  it("reads the default export, unknown for a module without one or without types", () => {
    expectTypeOf<HandlerOf<typeof getOnly>>().toEqualTypeOf<(typeof getOnly)["default"]>();
    expectTypeOf<HandlerOf<typeof noDefault>>().toBeUnknown();
    expectTypeOf<HandlerOf<any>>().toBeUnknown();
    expectTypeOf<HandlerOf<{ default: any }>>().toBeUnknown();
    expectTypeOf<HandlerOf<Unresolved>>().toBeUnknown();
  });
});

describe("EndpointOf", () => {
  it("is an endpoint handler, never a plain or untyped one", () => {
    expectTypeOf<EndpointOf<(typeof getOnly)["default"]>>().toEqualTypeOf<
      (typeof getOnly)["default"]
    >();
    expectTypeOf<EndpointOf<(typeof plain)["default"]>>().toBeNever();
    expectTypeOf<EndpointOf<any>>().toBeNever();
    expectTypeOf<EndpointOf<unknown>>().toBeNever();
  });
});

describe("RegisteredRoutes", () => {
  it("adds nothing for a module whose default export is not a defineEndpoints record", () => {
    expectTypeOf<RegisteredRoutes<"/api", typeof notRecord>>().toEqualTypeOf<{}>();
    expectTypeOf<RegisteredRoutes<"/api", typeof noDefault>>().toEqualTypeOf<{}>();
    expectTypeOf<RegisteredRoutes<"/api", any>>().toEqualTypeOf<{}>();
    expectTypeOf<RegisteredRoutes<"/api", { default: any }>>().toEqualTypeOf<{}>();
    expectTypeOf<RegisteredRoutes<"/api", Unresolved>>().toEqualTypeOf<{}>();
  });
});

describe("RecordIssues", () => {
  it("is unknown for a defineEndpoints record and names the module otherwise", () => {
    type Message =
      "routeTools.register '/api': the default export of './lib/api.ts' is not a defineEndpoints record: serve a plain handler as a route file";

    expectTypeOf<RecordIssues<"/api", "./lib/api.ts", typeof record>>().toEqualTypeOf<unknown>();
    expectTypeOf<
      keyof RecordIssues<"/api", "./lib/api.ts", typeof notRecord>
    >().toEqualTypeOf<Message>();
    expectTypeOf<
      keyof RecordIssues<"/api", "./lib/api.ts", typeof noDefault>
    >().toEqualTypeOf<Message>();
    expectTypeOf<keyof RecordIssues<"/api", "./lib/api.ts", any>>().toEqualTypeOf<Message>();
  });

  it("checks what the params schemas of an open record declare against the prefix", () => {
    expectTypeOf<
      RecordIssues<"/t/:tenant", "./lib/t.ts", typeof tenantRecord>
    >().toEqualTypeOf<unknown>();
    expectTypeOf<
      keyof RecordIssues<"/api", "./lib/t.ts", typeof tenantRecord>
    >().toEqualTypeOf<"routeTools.register '/api': params schema key 'tenant' in './lib/t.ts' is not a param of its path">();
  });

  it("checks the params schemas against the full paths under the prefix", () => {
    expectTypeOf<RecordIssues<"/api", "./lib/id.ts", typeof idRecord>>().toEqualTypeOf<unknown>();
    expectTypeOf<
      keyof RecordIssues<"/t/:tenant", "./lib/id.ts", typeof idRecord>
    >().toEqualTypeOf<"routeTools.register '/t/:tenant': param 'tenant' of '/t/:tenant/x/:id' is missing from the params schema">();
  });
});

describe("ParamsIssues", () => {
  it("is unknown for matching params and names each mismatch otherwise", () => {
    expectTypeOf<ParamsIssues<"/multi/:id", typeof multi>>().toEqualTypeOf<unknown>();
    expectTypeOf<ParamsIssues<"/plain/:id", typeof plain>>().toEqualTypeOf<unknown>();
    expectTypeOf<ParamsIssues<"/any/:id", any>>().toEqualTypeOf<unknown>();
    expectTypeOf<ParamsIssues<"/x/:id", Unresolved>>().toEqualTypeOf<unknown>();
    expectTypeOf<keyof ParamsIssues<"/wrong/:slug", typeof wrongParams>>().toEqualTypeOf<
      | "param 'slug' of '/wrong/:slug' is missing from the params schema"
      | "params schema key 'id' is not a param of '/wrong/:slug'"
    >();
  });
});

describe("ShadowIssues", () => {
  type Issues<
    TFiles,
    TRecords extends string = never,
    TRoute extends `/${string}` = "/api",
  > = keyof ShadowIssues<TRoute, typeof record, TFiles, TRecords>;
  type NitroServes = "routeTools.register '/api': nitro serves";

  it("is unknown when nitro serves every record path by the record", () => {
    expectTypeOf<ShadowIssues<"/api", typeof record, {}, never>>().toEqualTypeOf<unknown>();
    expectTypeOf<
      ShadowIssues<"/api", typeof record, { "/notes": ""; "/api/other": "GET" }, "/v2">
    >().toEqualTypeOf<unknown>();
    expectTypeOf<
      ShadowIssues<"/api", typeof notRecord, { "/api/:id": "" }, never>
    >().toEqualTypeOf<unknown>();
  });

  it("names the record paths a file route takes, for the methods it is registered for", () => {
    expectTypeOf<
      Issues<{ "/api/:id": "GET" }>
    >().toEqualTypeOf<`${NitroServes} GET '/api/items' by the route '/api/:id', never by this record`>();
    expectTypeOf<
      Issues<{ "/api/:id": "POST" }>
    >().toEqualTypeOf<`${NitroServes} POST '/api/items' by the route '/api/:id', never by this record`>();
    expectTypeOf<Issues<{ "/api/:id": "DELETE" }>>().toBeNever();
    expectTypeOf<
      Issues<{ "/api/items/:key": "" }>
    >().toEqualTypeOf<`${NitroServes} '/api/items/:id' by the route '/api/items/:key', never by this record`>();
    expectTypeOf<
      Issues<{ "/api/items/:key": "HEAD" }>
    >().toEqualTypeOf<`${NitroServes} HEAD '/api/items/:id' by the route '/api/items/:key', never by this record`>();
  });

  it("serves HEAD by a GET route", () => {
    expectTypeOf<Issues<{ "/api/items/:key": "GET" }>>().toEqualTypeOf<
      | `${NitroServes} GET '/api/items/:id' by the route '/api/items/:key', never by this record`
      | `${NitroServes} HEAD '/api/items/:id' by the route '/api/items/:key', never by this record`
    >();
  });

  it("names the record paths a catch-all below the prefix takes, its bare prefix included", () => {
    expectTypeOf<
      Issues<{ "/api/admin/**": "" }>
    >().toEqualTypeOf<`${NitroServes} GET '/api/admin/stats' by the route '/api/admin/**', never by this record`>();
    expectTypeOf<Issues<{ "/api/items/:path(.*)": "" }>>().toEqualTypeOf<
      | `${NitroServes} GET '/api/items' by the route '/api/items/:path(.*)', never by this record`
      | `${NitroServes} POST '/api/items' by the route '/api/items/:path(.*)', never by this record`
      | `${NitroServes} '/api/items/:id' by the route '/api/items/:path(.*)', never by this record`
    >();
  });

  it("names the record paths an inner record takes", () => {
    expectTypeOf<
      Issues<{}, "/api/admin" | "/v2">
    >().toEqualTypeOf<`${NitroServes} '/api/admin/stats' by the record '/api/admin', never by this record`>();
    expectTypeOf<Issues<{}, "/">>().toBeNever();
  });

  it("names the record paths a route on the record's catch-all outranks it on", () => {
    expectTypeOf<Issues<{ "/api/:path(.*)": "" }>>().toEqualTypeOf<
      | `${NitroServes} GET '/api' by the route '/api/:path(.*)', never by this record`
      | `${NitroServes} GET '/api/items' by the route '/api/:path(.*)', never by this record`
      | `${NitroServes} POST '/api/items' by the route '/api/:path(.*)', never by this record`
      | `${NitroServes} '/api/items/:id' by the route '/api/:path(.*)', never by this record`
      | `${NitroServes} GET '/api/admin/stats' by the route '/api/:path(.*)', never by this record`
    >();
    expectTypeOf<Issues<{ "/api/*": "" }>>().toEqualTypeOf<
      | `${NitroServes} GET '/api' by the route '/api/*', never by this record`
      | `${NitroServes} GET '/api/items' by the route '/api/*', never by this record`
      | `${NitroServes} POST '/api/items' by the route '/api/*', never by this record`
      | `${NitroServes} '/api/items/:id' by the route '/api/*', never by this record`
      | `${NitroServes} GET '/api/admin/stats' by the route '/api/*', never by this record`
    >();
    // one segment or more: the bare prefix stays with the record
    expectTypeOf<Issues<{ "/api/**:rest": "GET" }>>().toEqualTypeOf<
      | `${NitroServes} GET '/api/items' by the route '/api/**:rest', never by this record`
      | `${NitroServes} GET '/api/items/:id' by the route '/api/**:rest', never by this record`
      | `${NitroServes} HEAD '/api/items/:id' by the route '/api/**:rest', never by this record`
      | `${NitroServes} GET '/api/admin/stats' by the route '/api/**:rest', never by this record`
    >();
    // rou3 adds `:rest+` as `**:rest`
    expectTypeOf<Issues<{ "/api/:rest+": "GET" }>>().toEqualTypeOf<
      | `${NitroServes} GET '/api/items' by the route '/api/:rest+', never by this record`
      | `${NitroServes} GET '/api/items/:id' by the route '/api/:rest+', never by this record`
      | `${NitroServes} HEAD '/api/items/:id' by the route '/api/:rest+', never by this record`
      | `${NitroServes} GET '/api/admin/stats' by the route '/api/:rest+', never by this record`
    >();
    // a bare `**` for one method outranks the record's, registered for every method
    expectTypeOf<Issues<{ "/api/**": "POST" }>>().toEqualTypeOf<
      | `${NitroServes} POST '/api/items' by the route '/api/**', never by this record`
      | `${NitroServes} POST '/api/items/:id' by the route '/api/**', never by this record`
    >();
  });

  it("names a route or record for every method sharing the record's catch-all", () => {
    type Shares = "shares this record's catch-all, nitro serves only the one registered first";

    expectTypeOf<
      Issues<{ "/api/**": "" }>
    >().toEqualTypeOf<`routeTools.register '/api': the route '/api/**' ${Shares}`>();
    expectTypeOf<
      Issues<{}, "/t/:a", "/t/:tenant">
    >().toEqualTypeOf<`routeTools.register '/t/:tenant': the record '/t/:a' ${Shares}`>();
  });

  it("leaves out what may or may not reach the record", () => {
    // tried after the static prefix
    expectTypeOf<Issues<{ "/:x/items": ""; "/**": "" }>>().toBeNever();
    // matched by a regex
    expectTypeOf<Issues<{ "/api/:id(\\w+)": "" }>>().toBeNever();
    // part of the paths only
    expectTypeOf<Issues<{ "/api/items/a": ""; "/api/admin/stats/x": "" }>>().toBeNever();
    // the same path, which UnshadowedRoutes types
    expectTypeOf<Issues<{ "/api/items": "" }>>().toBeNever();
  });

  it("takes only certain shadows under a prefix with params", () => {
    expectTypeOf<Issues<{ "/t/acme/items": "" }, never, "/t/:tenant">>().toBeNever();
    expectTypeOf<
      Issues<{ "/t/:a/items": "POST" }, never, "/t/:tenant">
    >().toEqualTypeOf<"routeTools.register '/t/:tenant': nitro serves POST '/t/:tenant/items' by the route '/t/:a/items', never by this record">();
  });
});

describe("MethodIssues", () => {
  it("is unknown for an endpoint answering the method of its file and nothing it never reaches", () => {
    expectTypeOf<MethodIssues<"/get", "GET", typeof getOnly>>().toEqualTypeOf<unknown>();
    expectTypeOf<MethodIssues<"/any", "GET", typeof anyMethod>>().toEqualTypeOf<unknown>();
    expectTypeOf<MethodIssues<"/headed", "GET", typeof headed>>().toEqualTypeOf<unknown>();
    expectTypeOf<MethodIssues<"/search", "QUERY", typeof queryOnly>>().toEqualTypeOf<unknown>();
  });

  it("lets a HEAD file reach the GET operation of an endpoint without a HEAD one", () => {
    expectTypeOf<MethodIssues<"/get", "HEAD", typeof getOnly>>().toEqualTypeOf<unknown>();
  });

  it("leaves plain handlers and modules without types unchecked", () => {
    expectTypeOf<MethodIssues<"/plain", "POST", typeof plain>>().toEqualTypeOf<unknown>();
    expectTypeOf<MethodIssues<"/x", "POST", Unresolved>>().toEqualTypeOf<unknown>();
    expectTypeOf<MethodIssues<"/x", "POST", typeof noDefault>>().toEqualTypeOf<unknown>();
  });

  it("names each operation nitro never routes to the file", () => {
    expectTypeOf<
      keyof MethodIssues<"/multi/:id", "GET", typeof multi>
    >().toEqualTypeOf<"'/multi/:id' is registered for GET, which never reaches the DELETE operation of its endpoint">();
    expectTypeOf<
      keyof MethodIssues<"/headed", "HEAD", typeof headed>
    >().toEqualTypeOf<"'/headed' is registered for HEAD, which never reaches the GET operation of its endpoint">();
  });

  it("names a method the endpoint of its file does not answer", () => {
    expectTypeOf<keyof MethodIssues<"/post", "GET", typeof postOnly>>().toEqualTypeOf<
      | "'/post' is registered for GET, which its endpoint does not answer"
      | "'/post' is registered for GET, which never reaches the POST operation of its endpoint"
    >();
  });
});

// @ts-ignore no such module, as TypeScript types an import it resolves no types for
type Unresolved = typeof import("./fixtures/missing.ts");

/** The body of the default response of an operation, or of its 200 response. */
type ResponseOf<TOperation> = TOperation extends { response: { default: infer Body } }
  ? Body
  : TOperation extends { response: { 200: infer Body } }
    ? Body
    : never;

/** Type-checks `body` without running it, since its calls would reach the network. */
function typecheck(body: () => Promise<void>): () => void {
  return () => expectTypeOf(body).toBeFunction();
}
