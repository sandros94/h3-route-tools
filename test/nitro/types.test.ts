import type { HTTPMethod } from "h3";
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
  it("leaves the methods of untyped method files and HEAD served by them out of the endpoint without a method suffix and of a registered route", () => {
    type Routes = NitroRoutes<
      {
        "/any": { "": typeof anyMethod; "GET": Unresolved };
        "/multi/:id": { "": typeof multi; "GET": Unresolved };
        "/post": { "": typeof anyMethod; "POST": Unresolved };
        "/api/items/:id": { GET: Unresolved };
      },
      RegisteredRoutes<"/api", typeof record>
    >;

    expectTypeOf<keyof Routes["/any"]>().toEqualTypeOf<Exclude<HTTPMethod, "GET" | "HEAD">>();
    expectTypeOf<ResponseOf<Routes["/any"]["POST"]>>().toEqualTypeOf<{ any: true }>();
    expectTypeOf<keyof Routes["/multi/:id"]>().toEqualTypeOf<"DELETE">();
    expectTypeOf<keyof Routes["/post"]>().toEqualTypeOf<Exclude<HTTPMethod, "POST" | "HEAD">>();
    expectTypeOf<keyof Routes["/api/items/:id"]>().toEqualTypeOf<
      Exclude<HTTPMethod, "GET" | "HEAD">
    >();
    expectTypeOf<
      ResponseOf<Routes["/api/items/:id"]["POST"]>
    >().toEqualTypeOf<"record item by id">();
  });

  it("registers a module TypeScript resolves no types for without an operation", () => {
    type Routes = NitroRoutes<{
      "/all": { "": Unresolved };
      "/get": { GET: Unresolved };
      "/mixed": { "": Unresolved; "GET": typeof getOnly };
    }>;

    expectTypeOf<Routes["/all"]>().toEqualTypeOf<{}>();
    expectTypeOf<Routes["/get"]>().toEqualTypeOf<{ "~registered": "GET" }>();
    expectTypeOf<keyof Routes["/mixed"]>().toEqualTypeOf<"GET">();
    expectTypeOf<ResponseOf<Routes["/mixed"]["GET"]>>().toEqualTypeOf<"get">();
  });

  it("adds the routes of a record registered at the root under it", () => {
    expectTypeOf<keyof NitroRoutes<{}, RegisteredRoutes<"/", typeof record>>>().toEqualTypeOf<
      "/" | "/items" | "/items/:id" | "/admin/stats"
    >();
  });
});

describe("HandlerOf", () => {
  it("reads the default export, unknown for a module without one or without types", () => {
    expectTypeOf<HandlerOf<typeof getOnly>>().toEqualTypeOf<(typeof getOnly)["default"]>();
    expectTypeOf<HandlerOf<typeof noDefault>>().toBeUnknown();
    expectTypeOf<HandlerOf<Unresolved>>().toBeUnknown();
  });
});

describe("EndpointOf", () => {
  it("is an endpoint handler, never a plain or untyped one", () => {
    expectTypeOf<EndpointOf<(typeof getOnly)["default"]>>().toEqualTypeOf<
      (typeof getOnly)["default"]
    >();
    expectTypeOf<EndpointOf<(typeof plain)["default"]>>().toBeNever();
  });
});

describe("RecordIssues", () => {
  it("is unknown for a defineEndpoints record and names the module otherwise, whose routes RegisteredRoutes adds none of", () => {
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
    expectTypeOf<RegisteredRoutes<"/api", typeof notRecord>>().toEqualTypeOf<{}>();
    expectTypeOf<RegisteredRoutes<"/api", typeof noDefault>>().toEqualTypeOf<{}>();
    expectTypeOf<RegisteredRoutes<"/api", Unresolved>>().toEqualTypeOf<{}>();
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
    // nitro chains the catch-alls for every method of the base root
    expectTypeOf<Issues<{ "/**": "" }, never, "/">>().toBeNever();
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

  it("names a method the endpoint of its file does not answer, which NitroRoutes registers without an operation", () => {
    type Routes = NitroRoutes<{
      "/post": { GET: typeof postOnly };
      "/refused": { "": typeof anyMethod; "GET": typeof postOnly };
    }>;

    expectTypeOf<keyof MethodIssues<"/post", "GET", typeof postOnly>>().toEqualTypeOf<
      | "'/post' is registered for GET, which its endpoint does not answer"
      | "'/post' is registered for GET, which never reaches the POST operation of its endpoint"
    >();
    expectTypeOf<Routes["/post"]>().toEqualTypeOf<{ "~registered": "GET" }>();
    expectTypeOf<keyof Routes["/refused"]>().toEqualTypeOf<Exclude<HTTPMethod, "GET" | "HEAD">>();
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
