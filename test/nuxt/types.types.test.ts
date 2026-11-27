import type { Endpoint, TypedFetchRequestBody, TypedFetchResponseBody } from "fetchdts";
import type {
  RequestBodyOf as StockBodyOf,
  ResponseBodyOf as StockResponseOf,
} from "@nuxt/nitro-v3-server/request-types";
import { describe, expectTypeOf, it } from "vitest";

import type { AutoImportName, ModuleOptions } from "../../src/nuxt/options.ts";
import type {
  RequestBodyOf,
  RequestQueryOf,
  ResponseBodyOf,
} from "../../src/nuxt/request-types.ts";
import type {
  MethodlessRoutes,
  PreciseServerRoutes,
  RegisteredRoutes,
} from "../../src/nuxt/types.ts";
import type { anyMethod, deleteOnly, multi, plain, record, search, upload } from "./fixtures.ts";

describe("MethodlessRoutes", () => {
  it("types each method of an endpoint on its own", () => {
    type Routes = MethodlessRoutes<{ "/items/:id": { "": typeof multi } }>;
    expectTypeOf<keyof Routes["/items/:id"]>().toEqualTypeOf<"GET" | "PATCH" | "~registered">();
  });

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

  it("answers every method of a plain handler", () => {
    type Routes = MethodlessRoutes<{ "/plain": { "": typeof plain } }>;
    expectTypeOf<
      "GET" | "DELETE" | "QUERY" extends keyof Routes["/plain"] ? true : false
    >().toEqualTypeOf<true>();
  });
});

describe("PreciseServerRoutes", () => {
  type Tree = PreciseServerRoutes<{ "/items/:id": { "": typeof multi } }>;

  it("resolves each method's response and body through fetchdts", () => {
    expectTypeOf<TypedFetchResponseBody<Tree, "/items/1", "GET">>().toEqualTypeOf<{
      kind: "item";
    }>();
    expectTypeOf<TypedFetchResponseBody<Tree, "/items/1", "PATCH">>().toEqualTypeOf<{
      kind: "patched";
    }>();
    expectTypeOf<TypedFetchRequestBody<Tree, "/items/1", "GET", never>>().toEqualTypeOf<never>();
    expectTypeOf<
      keyof Tree["/items"][typeof import("fetchdts").DynamicParam][typeof Endpoint]
    >().toEqualTypeOf<"GET" | "PATCH">();
  });
});

describe("PreciseServerRoutes of registered records", () => {
  type Tree = PreciseServerRoutes<
    { "/api/items/:id": { "": typeof anyMethod } },
    RegisteredRoutes<"/api", typeof record>
  >;

  it("types the routes of a registered record", () => {
    expectTypeOf<TypedFetchResponseBody<Tree, "/api/mug/reviews", "GET">>().toEqualTypeOf<
      { rating: number }[]
    >();
  });

  it("leaves a record route to the file without a method suffix serving its path", () => {
    expectTypeOf<TypedFetchResponseBody<Tree, "/api/items/1", "GET">>().toEqualTypeOf<{
      any: true;
    }>();
  });
});

describe("PreciseServerRoutes of a record route on a method file's path", () => {
  type Tree = PreciseServerRoutes<
    { "/api/items/:id": { GET: typeof search } },
    RegisteredRoutes<"/api", typeof record>
  >;

  it("leaves the method the file serves to Nuxt's own types", () => {
    expectTypeOf<
      keyof Tree["/api"]["/items"][typeof import("fetchdts").DynamicParam][typeof Endpoint]
    >().toBeNever();
  });
});

describe("PreciseServerRoutes router precedence", () => {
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

describe("request types", () => {
  it("reads an endpoint's query and body as its client sends them", () => {
    expectTypeOf<{ limit: 10 }>().toExtend<RequestQueryOf<typeof search.default>>();
    expectTypeOf<RequestBodyOf<typeof upload.default>>().not.toEqualTypeOf<never>();
    expectTypeOf<{ file: string }>().not.toExtend<RequestBodyOf<typeof upload.default>>();
    expectTypeOf<ResponseBodyOf<typeof upload.default>>().toEqualTypeOf<{ stored: true }>();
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
