import type {
  RequestBodyOf as StockBodyOf,
  ResponseBodyOf as StockResponseOf,
} from "@nuxt/nitro-v3-server/request-types";
import type {
  DynamicParam,
  Endpoint,
  HTTPMethod,
  TypedFetchErrorBody,
  TypedFetchResponseBody,
} from "fetchdts";
import { describe, expectTypeOf, it } from "vitest";

import type { AutoImportName, ModuleOptions } from "../../src/nuxt/options.ts";
import type { RequestBodyOf, ResponseBodyOf } from "../../src/nuxt/request-types.ts";
import type {
  MethodlessRoutes,
  PreciseServerRoutes,
  RegisteredRoutes,
} from "../../src/nuxt/types.ts";
import type {
  anyMethod,
  deleteOnly,
  found,
  headed,
  ordered,
  plain,
  record,
  search,
} from "./fixtures/modules.ts";

describe("MethodlessRoutes", () => {
  it("leaves the methods of method files on the same path to them", () => {
    type Routes = MethodlessRoutes<{
      "/items/:id": { "": typeof anyMethod; "DELETE": typeof deleteOnly };
      "/items": { GET: typeof deleteOnly };
    }>;

    expectTypeOf<keyof Routes>().toEqualTypeOf<"/items/:id">();
    expectTypeOf<
      "DELETE" extends keyof Routes["/items/:id"] ? true : false
    >().toEqualTypeOf<false>();
    expectTypeOf<"PUT" extends keyof Routes["/items/:id"] ? true : false>().toEqualTypeOf<true>();
  });

  it("types every method of a handler but HEAD, which fetchdts answers by GET", () => {
    type Routes = MethodlessRoutes<{
      "/all": { "": typeof anyMethod };
      "/plain": { "": typeof plain };
      "/behind": { "": typeof headed; "GET": typeof search };
    }>;

    expectTypeOf<keyof Routes["/all"]>().toEqualTypeOf<Exclude<HTTPMethod | "QUERY", "HEAD">>();
    expectTypeOf<keyof Routes["/plain"]>().toEqualTypeOf<Exclude<HTTPMethod | "QUERY", "HEAD">>();
    expectTypeOf<Routes["/plain"]["PUT"]["response"]>().toEqualTypeOf<{
      default: { plain: true };
    }>();
    expectTypeOf<keyof Routes["/behind"]>().toBeNever();
  });

  it("keeps the HEAD operation of an endpoint no GET file of the path serves", () => {
    type Routes = MethodlessRoutes<{ "/headed": { "": typeof headed } }>;

    expectTypeOf<keyof Routes["/headed"]>().toEqualTypeOf<"GET" | "HEAD">();
  });

  it("answers every method of a module without types as of a handler without a default export", () => {
    type Routes = MethodlessRoutes<{
      "/any": { "": any };
      "/default": { "": { default: any } };
      "/unknown": { "": unknown };
    }>;

    expectTypeOf<Routes["/any"]>().toEqualTypeOf<Routes["/unknown"]>();
    expectTypeOf<Routes["/default"]>().toEqualTypeOf<Routes["/unknown"]>();
    expectTypeOf<Routes["/unknown"]["GET"]>().toEqualTypeOf<{}>();
  });
});

describe("PreciseServerRoutes", () => {
  describe("of registered records", () => {
    type Tree = PreciseServerRoutes<
      { "/api/items/:id": { "": typeof anyMethod } },
      RegisteredRoutes<"/api", typeof record>
    >;

    it("leaves a record route to the file without a method suffix serving its path", () => {
      expectTypeOf<TypedFetchResponseBody<Tree, "/api/items/1", "GET">>().toEqualTypeOf<{
        any: true;
      }>();
    });
  });

  describe("of a record route on a method file's path", () => {
    type Tree = PreciseServerRoutes<
      { "/api/items/:id": { GET: typeof search } },
      RegisteredRoutes<"/api", typeof record>
    >;

    it("leaves the method the file serves to Nuxt's own types", () => {
      expectTypeOf<
        keyof Tree["/api"]["/items"][typeof DynamicParam][typeof Endpoint]
      >().toBeNever();
    });
  });

  describe("of a record route answering every method on a method file's path", () => {
    type AllRouteMethods<Tree> = keyof (Tree extends {
      "/api": { "/all": { [K in typeof DynamicParam]: { [E in typeof Endpoint]: infer M } } };
    }
      ? M
      : never);

    it("leaves the method a file serves and HEAD of a GET file to Nuxt's own types", () => {
      type Behind = Exclude<HTTPMethod, "GET" | "HEAD" | "CONNECT" | "TRACE">;

      expectTypeOf<
        AllRouteMethods<
          PreciseServerRoutes<
            { "/api/all/:id": { GET: typeof plain } },
            RegisteredRoutes<"/api", typeof record>
          >
        >
      >().toEqualTypeOf<Behind>();
      expectTypeOf<
        AllRouteMethods<
          PreciseServerRoutes<
            { "/api/all/:id": { GET: typeof search } },
            RegisteredRoutes<"/api", typeof record>
          >
        >
      >().toEqualTypeOf<Behind>();
    });
  });

  describe("router precedence", () => {
    type Tree = PreciseServerRoutes<{
      "/items/search": { "": typeof search; "DELETE": typeof deleteOnly };
      "/items/:id": { "": typeof anyMethod };
    }>;

    it("lets fetchdts fall through a method a file without a method suffix does not declare", () => {
      expectTypeOf<TypedFetchResponseBody<Tree, "/items/search", "GET">>().not.toBeNever();
      expectTypeOf<TypedFetchResponseBody<Tree, "/items/search", "PATCH">>().toEqualTypeOf<{
        any: true;
      }>();
      expectTypeOf<TypedFetchResponseBody<Tree, "/items/1", "PATCH">>().toEqualTypeOf<{
        any: true;
      }>();
    });

    it("leaves the methods of method files on the same path to them", () => {
      expectTypeOf<keyof Tree["/items"]["/search"][typeof Endpoint]>().toEqualTypeOf<"GET">();
    });
  });

  describe("of method files", () => {
    type Tree = PreciseServerRoutes<{
      "/orders": { POST: typeof ordered };
      "/search": { GET: typeof search };
      "/probe": { HEAD: typeof found };
    }>;

    it("carries the error response bodies of the method a file is registered for", () => {
      expectTypeOf<TypedFetchErrorBody<Tree, "/orders", "POST">>().toEqualTypeOf<{
        conflict: string;
      }>();
    });

    it("carries the error responses of the GET operation a HEAD file's endpoint answers HEAD with", () => {
      expectTypeOf<keyof Tree["/probe"][typeof Endpoint]>().toEqualTypeOf<"HEAD">();
      expectTypeOf<
        keyof Tree["/probe"][typeof Endpoint]["HEAD"]
      >().toEqualTypeOf<"errorResponse">();
      expectTypeOf<TypedFetchErrorBody<Tree, "/probe", "HEAD">>().toEqualTypeOf<undefined>();
    });

    it("leaves the rest of a method file's route to Nuxt's own types", () => {
      expectTypeOf<keyof Tree["/orders"][typeof Endpoint]>().toEqualTypeOf<"POST">();
      expectTypeOf<
        keyof Tree["/orders"][typeof Endpoint]["POST"]
      >().toEqualTypeOf<"errorResponse">();
    });

    it("adds no route for a method file declaring no error response", () => {
      expectTypeOf<"/search" extends keyof Tree ? true : false>().toEqualTypeOf<false>();
    });
  });
});

describe("request types", () => {
  it("reads a GET endpoint that declares HEAD too by its GET operation", () => {
    expectTypeOf<ResponseBodyOf<typeof headed.default>>().toEqualTypeOf<{ got: true }>();
  });

  it("reads an endpoint without a GET operation by every operation", () => {
    expectTypeOf<ResponseBodyOf<typeof ordered.default>>().toEqualTypeOf<{ id: string }>();
  });

  it("reads an any handler as Nuxt does", () => {
    expectTypeOf<RequestBodyOf<any>>().toEqualTypeOf<StockBodyOf<any>>();
    expectTypeOf<ResponseBodyOf<any>>().toEqualTypeOf<StockResponseOf<any>>();
  });

  it("reads a plain handler as Nuxt does", () => {
    expectTypeOf<RequestBodyOf<typeof plain.default>>().toEqualTypeOf<never>();
    expectTypeOf<ResponseBodyOf<typeof plain.default>>().toEqualTypeOf<{ plain: true }>();
  });
});

describe("AutoImportName", () => {
  it("lists every auto-imported name as a literal", () => {
    expectTypeOf<AutoImportName>().toEqualTypeOf<
      | "$endpointFetch"
      | "useRequestEndpointFetch"
      | "useEndpointFetch"
      | "endpointClient"
      | "useEndpointSchemas"
      | "defineEndpoint"
      | "defineEndpoints"
      | "getEndpointInput"
    >();
  });

  it("types `autoImports` as a boolean or a list of the names", () => {
    type AutoImports = NonNullable<ModuleOptions["autoImports"]>;

    expectTypeOf<AutoImports>().toEqualTypeOf<boolean | AutoImportName[]>();
    expectTypeOf<["useEndpointFetch", "defineEndpoint"]>().toExtend<AutoImports>();
    expectTypeOf<["useFetch"]>().not.toExtend<AutoImports>();
    expectTypeOf<string[]>().not.toExtend<AutoImports>();
  });
});
