import type { Endpoint, TypedFetchResponseBody } from "fetchdts";
import type { HTTPMethod } from "h3";
import { createEndpointFetch } from "h3-route-tools/fetch";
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

// @ts-ignore no such module, as TypeScript types an import it resolves no types for
type Unresolved = typeof import("./fixtures/missing.ts");

type Response<Op> = Op extends { response: { default: infer R } }
  ? R
  : Op extends { response: { 200: infer R } }
    ? R
    : never;

describe("NitroRoutes", () => {
  it("maps a method file to the operation its endpoint answers for that method", () => {
    type Routes = NitroRoutes<{
      "/any": { GET: typeof anyMethod };
      "/get": { GET: typeof getOnly };
      "/multi/:id": { GET: typeof multi };
    }>;
    expectTypeOf<keyof Routes["/any"]>().toEqualTypeOf<"GET" | "~registered">();
    expectTypeOf<Response<Routes["/any"]["GET"]>>().toEqualTypeOf<{ any: true }>();
    expectTypeOf<keyof Routes["/get"]>().toEqualTypeOf<"GET" | "~registered">();
    expectTypeOf<keyof Routes["/multi/:id"]>().toEqualTypeOf<"GET" | "~registered">();
    expectTypeOf<Response<Routes["/multi/:id"]["GET"]>>().toEqualTypeOf<"multi get">();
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
    expectTypeOf<Response<Routes["/mixed"]["POST"]>>().toEqualTypeOf<"post">();
  });

  it("types a file without a method suffix by every operation of its endpoint", () => {
    type Routes = NitroRoutes<{ "/multi/:id": { "": typeof multi } }>;
    expectTypeOf<keyof Routes["/multi/:id"]>().toEqualTypeOf<"GET" | "DELETE">();
  });

  it("registers plain handlers without an operation", () => {
    type Routes = NitroRoutes<{
      "/all": { "": typeof plain };
      "/get": { GET: typeof plain };
      "/both": { "GET": typeof plain; "": typeof plain };
    }>;
    expectTypeOf<keyof Routes>().toEqualTypeOf<"/all" | "/get" | "/both">();
    expectTypeOf<Routes["/all"]>().toEqualTypeOf<{}>();
    expectTypeOf<Routes["/get"]>().toEqualTypeOf<{ "~registered": "GET" }>();
    expectTypeOf<Routes["/both"]>().toEqualTypeOf<{}>();
  });

  it("registers a plain handler without a method suffix for every method behind method files", () => {
    type Routes = NitroRoutes<{ "/mixed": { "": typeof plain; "GET": typeof getOnly } }>;
    expectTypeOf<keyof Routes["/mixed"]>().toEqualTypeOf<"GET">();
    expectTypeOf<Response<Routes["/mixed"]["GET"]>>().toEqualTypeOf<"get">();
  });

  it("leaves the methods of untyped method files and HEAD served by them out of the endpoint without a method suffix", () => {
    type Routes = NitroRoutes<{
      "/any": { "": typeof anyMethod; "GET": typeof plain };
      "/multi/:id": { "": typeof multi; "GET": typeof plain };
      "/post": { "": typeof anyMethod; "POST": typeof plain };
      "/refused": { "": typeof anyMethod; "GET": typeof postOnly };
    }>;
    expectTypeOf<keyof Routes["/any"]>().toEqualTypeOf<Exclude<HTTPMethod, "GET" | "HEAD">>();
    expectTypeOf<Response<Routes["/any"]["POST"]>>().toEqualTypeOf<{ any: true }>();
    expectTypeOf<keyof Routes["/multi/:id"]>().toEqualTypeOf<"DELETE">();
    expectTypeOf<keyof Routes["/post"]>().toEqualTypeOf<Exclude<HTTPMethod, "POST">>();
    expectTypeOf<keyof Routes["/refused"]>().toEqualTypeOf<Exclude<HTTPMethod, "GET" | "HEAD">>();
  });

  it("serves HEAD by the GET method file over the file without a method suffix", () => {
    type Routes = NitroRoutes<{ "/headed": { "": typeof headed; "GET": typeof getOnly } }>;
    expectTypeOf<keyof Routes["/headed"]>().toEqualTypeOf<"GET">();
    expectTypeOf<Response<Routes["/headed"]["GET"]>>().toEqualTypeOf<"get">();
  });

  it("adds the routes of registered records under their prefix", () => {
    type Routes = NitroRoutes<{}, RegisteredRoutes<"/api", typeof record>>;
    expectTypeOf<keyof Routes>().toEqualTypeOf<
      "/api" | "/api/items" | "/api/items/:id" | "/api/admin/stats"
    >();
    expectTypeOf<Response<Routes["/api/admin/stats"]["GET"]>>().toEqualTypeOf<"stats">();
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
    expectTypeOf<Response<Open["/t/:tenant/x/:id"]["GET"]>>().toEqualTypeOf<"tenant">();
  });

  it("lets the methods of file routes win over registered routes of the same path", () => {
    type Routes = NitroRoutes<
      { "/api/items": { GET: typeof getOnly }; "/api/items/:id": { "": typeof plain } },
      RegisteredRoutes<"/api", typeof record>
    >;
    expectTypeOf<keyof Routes["/api/items"]>().toEqualTypeOf<"GET" | "POST">();
    expectTypeOf<Response<Routes["/api/items"]["GET"]>>().toEqualTypeOf<"get">();
    expectTypeOf<Response<Routes["/api/items"]["POST"]>>().toEqualTypeOf<"record post">();
    expectTypeOf<Routes["/api/items/:id"]>().toEqualTypeOf<{}>();
  });

  it("keeps the methods of registered routes no plain method file of the same path serves", () => {
    type Routes = NitroRoutes<
      { "/api/items": { GET: typeof plain } },
      RegisteredRoutes<"/api", typeof record>
    >;
    expectTypeOf<keyof Routes["/api/items"]>().toEqualTypeOf<"POST">();
    expectTypeOf<Response<Routes["/api/items"]["POST"]>>().toEqualTypeOf<"record post">();
  });

  it("leaves the methods of untyped method files and HEAD served by them out of a registered route", () => {
    type Routes = NitroRoutes<
      { "/api/items/:id": { GET: typeof plain } },
      RegisteredRoutes<"/api", typeof record>
    >;
    expectTypeOf<keyof Routes["/api/items/:id"]>().toEqualTypeOf<
      Exclude<HTTPMethod, "GET" | "HEAD">
    >();
    expectTypeOf<Response<Routes["/api/items/:id"]["POST"]>>().toEqualTypeOf<"record item by id">();
  });

  it("keeps a registered route whose methods files serve, registered for every method", () => {
    type Routes = NitroRoutes<
      { "/api/items": { GET: typeof getOnly; POST: typeof postOnly } },
      RegisteredRoutes<"/api", typeof record>
    >;
    expectTypeOf<keyof Routes["/api/items"]>().toEqualTypeOf<"GET" | "POST">();
  });

  it("adds nothing for a module whose default export is not a defineEndpoints record", () => {
    expectTypeOf<RegisteredRoutes<"/api", typeof notRecord>>().toEqualTypeOf<{}>();
    expectTypeOf<RegisteredRoutes<"/api", typeof noDefault>>().toEqualTypeOf<{}>();
    expectTypeOf<RegisteredRoutes<"/api", any>>().toEqualTypeOf<{}>();
    expectTypeOf<RegisteredRoutes<"/api", { default: any }>>().toEqualTypeOf<{}>();
  });

  it("registers a module without types like a plain handler", () => {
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
    expectTypeOf<Response<Routes["/mixed"]["GET"]>>().toEqualTypeOf<"get">();
  });
});

describe("HandlerOf and EndpointOf", () => {
  it("read the default export and its endpoint, none for a module without types", () => {
    expectTypeOf<HandlerOf<typeof getOnly>>().toEqualTypeOf<(typeof getOnly)["default"]>();
    expectTypeOf<HandlerOf<typeof noDefault>>().toBeUnknown();
    expectTypeOf<HandlerOf<any>>().toBeUnknown();
    expectTypeOf<HandlerOf<{ default: any }>>().toBeUnknown();
    expectTypeOf<EndpointOf<(typeof getOnly)["default"]>>().toEqualTypeOf<
      (typeof getOnly)["default"]
    >();
    expectTypeOf<EndpointOf<(typeof plain)["default"]>>().toBeNever();
    expectTypeOf<EndpointOf<any>>().toBeNever();
    expectTypeOf<EndpointOf<unknown>>().toBeNever();
  });

  it("read no default export from an import TypeScript resolves no types for", () => {
    expectTypeOf<HandlerOf<Unresolved>>().toBeUnknown();
    expectTypeOf<NitroRoutes<{ "/x": { "": Unresolved } }>["/x"]>().toEqualTypeOf<{}>();
    expectTypeOf<NitroRoutes<{ "/x": { GET: Unresolved } }>["/x"]>().toEqualTypeOf<{
      "~registered": "GET";
    }>();
    expectTypeOf<ParamsIssues<"/x/:id", Unresolved>>().toEqualTypeOf<unknown>();
    expectTypeOf<RegisteredRoutes<"/api", Unresolved>>().toEqualTypeOf<{}>();
  });
});

/** Type-checks `body` without running it, since its calls would reach the network. */
function typecheck(body: () => Promise<void>): () => void {
  return () => expectTypeOf(body).toBeFunction();
}

describe("NitroRoutes router precedence", () => {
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
      // @ts-expect-error `/f/search` is served by a plain handler
      await $fetch("/f/search");
      // @ts-expect-error `/f/search` is served by a plain handler
      await $fetch("/f/search", { method: "DELETE" });
      // @ts-expect-error `/f/search` is served by a plain handler
      await $fetch("/f/search", { method: "HEAD" });
      expectTypeOf(await $fetch("/f/x")).toEqualTypeOf<"multi get">();
    }),
  );

  it(
    "stops at a plain method file for its method and falls through it for the others",
    typecheck(async () => {
      // @ts-expect-error GET `/g/search` is served by a plain handler
      await $fetch("/g/search");
      // @ts-expect-error HEAD `/g/search` is served by the plain GET handler
      await $fetch("/g/search", { method: "HEAD" });
      expectTypeOf(await $fetch("/g/search", { method: "POST" })).toEqualTypeOf<{ any: true }>();
    }),
  );

  it(
    "serves the methods of plain method files of a path by them",
    typecheck(async () => {
      // @ts-expect-error GET `/h` is served by a plain handler
      await $fetch("/h");
      // @ts-expect-error HEAD `/h` is served by the plain GET handler
      await $fetch("/h", { method: "HEAD" });
      expectTypeOf(await $fetch("/h", { method: "POST" })).toEqualTypeOf<{ any: true }>();
      expectTypeOf(await $fetch("/i")).toEqualTypeOf<"get">();
      // @ts-expect-error POST `/i` is served by a plain handler
      await $fetch("/i", { method: "POST" });
    }),
  );
});

describe("NitroRoutes with ToFetchdts", () => {
  type Tree = ToFetchdts<
    NitroRoutes<{
      "/d/search": { "": typeof plain };
      "/d/:sku": { "": typeof multi };
      "/c/search": { GET: typeof plain };
      "/c/:sku": { "": typeof anyMethod };
      "/p": { "": typeof plain };
    }>
  >;

  it("lets fetchdts fall through a plain handler to the route after it", () => {
    expectTypeOf<TypedFetchResponseBody<Tree, "/d/search", "GET">>().toEqualTypeOf<"multi get">();
    expectTypeOf<TypedFetchResponseBody<Tree, "/d/search", "HEAD">>().toEqualTypeOf<"multi get">();
    expectTypeOf<TypedFetchResponseBody<Tree, "/d/x", "GET">>().toEqualTypeOf<"multi get">();
    expectTypeOf<TypedFetchResponseBody<Tree, "/c/search", "GET">>().toEqualTypeOf<{
      any: true;
    }>();
    expectTypeOf<TypedFetchResponseBody<Tree, "/c/search", "POST">>().toEqualTypeOf<{
      any: true;
    }>();
  });

  it("declares no method on a plain handler", () => {
    expectTypeOf<keyof Tree["/p"][typeof Endpoint]>().toBeNever();
    expectTypeOf<keyof Tree["/d"]["/search"][typeof Endpoint]>().toBeNever();
  });
});

describe("RecordIssues", () => {
  it("is unknown for a defineEndpoints record and names the module otherwise", () => {
    expectTypeOf<RecordIssues<"/api", "./lib/api.ts", typeof record>>().toEqualTypeOf<unknown>();
    type Message =
      "routeTools.register '/api': the default export of './lib/api.ts' is not a defineEndpoints record";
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
});

describe("ParamsIssues", () => {
  it("is unknown for matching params and names each mismatch otherwise", () => {
    expectTypeOf<ParamsIssues<"/multi/:id", typeof multi>>().toEqualTypeOf<unknown>();
    expectTypeOf<ParamsIssues<"/plain/:id", typeof plain>>().toEqualTypeOf<unknown>();
    expectTypeOf<ParamsIssues<"/any/:id", any>>().toEqualTypeOf<unknown>();
    expectTypeOf<keyof ParamsIssues<"/wrong/:slug", typeof wrongParams>>().toEqualTypeOf<
      | "param 'slug' of '/wrong/:slug' is missing from the params schema"
      | "params schema key 'id' is not a param of '/wrong/:slug'"
    >();
  });
});

describe("ShadowIssues", () => {
  type Issues<
    Files,
    Records extends string = never,
    Route extends `/${string}` = "/api",
  > = keyof ShadowIssues<Route, typeof record, Files, Records>;
  const at = "routeTools.register '/api': nitro serves";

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
    >().toEqualTypeOf<`${typeof at} GET '/api/items' by the route '/api/:id', never by this record`>();
    expectTypeOf<
      Issues<{ "/api/:id": "POST" }>
    >().toEqualTypeOf<`${typeof at} POST '/api/items' by the route '/api/:id', never by this record`>();
    expectTypeOf<Issues<{ "/api/:id": "DELETE" }>>().toBeNever();
    expectTypeOf<
      Issues<{ "/api/items/:key": "" }>
    >().toEqualTypeOf<`${typeof at} '/api/items/:id' by the route '/api/items/:key', never by this record`>();
    expectTypeOf<
      Issues<{ "/api/items/:key": "HEAD" }>
    >().toEqualTypeOf<`${typeof at} HEAD '/api/items/:id' by the route '/api/items/:key', never by this record`>();
  });

  it("serves HEAD by a GET route", () => {
    expectTypeOf<Issues<{ "/api/items/:key": "GET" }>>().toEqualTypeOf<
      | `${typeof at} GET '/api/items/:id' by the route '/api/items/:key', never by this record`
      | `${typeof at} HEAD '/api/items/:id' by the route '/api/items/:key', never by this record`
    >();
  });

  it("names the record paths a catch-all below the prefix takes, its bare prefix included", () => {
    expectTypeOf<
      Issues<{ "/api/admin/**": "" }>
    >().toEqualTypeOf<`${typeof at} GET '/api/admin/stats' by the route '/api/admin/**', never by this record`>();
    expectTypeOf<Issues<{ "/api/items/:path(.*)": "" }>>().toEqualTypeOf<
      | `${typeof at} GET '/api/items' by the route '/api/items/:path(.*)', never by this record`
      | `${typeof at} POST '/api/items' by the route '/api/items/:path(.*)', never by this record`
      | `${typeof at} '/api/items/:id' by the route '/api/items/:path(.*)', never by this record`
    >();
  });

  it("names the record paths an inner record takes", () => {
    expectTypeOf<
      Issues<{}, "/api/admin" | "/v2">
    >().toEqualTypeOf<`${typeof at} '/api/admin/stats' by the record '/api/admin', never by this record`>();
    expectTypeOf<Issues<{}, "/">>().toBeNever();
  });

  it("leaves out what may or may not reach the record", () => {
    // on the wildcard serving the record
    expectTypeOf<Issues<{ "/api/**:rest": ""; "/api/:path(.*)": "" }>>().toBeNever();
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
