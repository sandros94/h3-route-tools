import type {
  DynamicParam,
  Endpoint,
  HTTPMethod,
  TypedFetchErrorBody,
  TypedFetchResponseBody,
} from "fetchdts";
import { describe, expectTypeOf, it } from "vitest";

import type {
  MethodlessRoutes,
  PreciseServerRoutes,
  RegisteredRoutes,
} from "../../src/nuxt/types.ts";
import type { UnhandledErrorWire, ValidationErrorWire } from "../../src/wire.ts";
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

    it("leaves the method the file serves to Nuxt's own types, but its error responses", () => {
      expectTypeOf<
        keyof Tree["/api"]["/items"][typeof DynamicParam][typeof Endpoint]
      >().toEqualTypeOf<"GET">();
      expectTypeOf<
        keyof Tree["/api"]["/items"][typeof DynamicParam][typeof Endpoint]["GET"]
      >().toEqualTypeOf<"errorResponse">();
    });
  });

  describe("of a record route answering every method on a method file's path", () => {
    it("leaves the method a file serves and HEAD of a GET file to Nuxt's own types", () => {
      type Behind = Exclude<HTTPMethod, "GET" | "HEAD" | "CONNECT" | "TRACE">;
      type PlainTree = PreciseServerRoutes<
        { "/api/all/:id": { GET: typeof plain } },
        RegisteredRoutes<"/api", typeof record>
      >;
      type SearchTree = PreciseServerRoutes<
        { "/api/all/:id": { GET: typeof search } },
        RegisteredRoutes<"/api", typeof record>
      >;

      expectTypeOf<
        keyof PlainTree["/api"]["/all"][typeof DynamicParam][typeof Endpoint]
      >().toEqualTypeOf<Behind>();
      expectTypeOf<
        keyof SearchTree["/api"]["/all"][typeof DynamicParam][typeof Endpoint]
      >().toEqualTypeOf<Behind | "GET">();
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
      expectTypeOf<keyof Tree["/items"]["/search"][typeof Endpoint]>().toEqualTypeOf<
        "GET" | "DELETE"
      >();
      expectTypeOf<
        keyof Tree["/items"]["/search"][typeof Endpoint]["DELETE"]
      >().toEqualTypeOf<"errorResponse">();
    });
  });

  describe("of method files", () => {
    type Tree = PreciseServerRoutes<{
      "/orders": { POST: typeof ordered };
      "/search": { GET: typeof search };
      "/probe": { HEAD: typeof found };
    }>;

    it("carries the error response bodies of the method a file is registered for", () => {
      expectTypeOf<TypedFetchErrorBody<Tree, "/orders", "POST">>().toEqualTypeOf<
        { conflict: string } | UnhandledErrorWire
      >();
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

    it("carries the implicit error responses of a method file declaring none", () => {
      expectTypeOf<TypedFetchErrorBody<Tree, "/search", "GET">>().toEqualTypeOf<
        ValidationErrorWire | UnhandledErrorWire
      >();
    });
  });
});
