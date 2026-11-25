import { describe, expectTypeOf, it } from "vitest";

import type { NitroRoutes, ParamsIssues } from "../src/types.ts";
import type {
  anyMethod,
  erasedSubApp,
  getOnly,
  multi,
  plain,
  postOnly,
  subApp,
  wrongParams,
} from "./fixtures/modules.ts";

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
    expectTypeOf<keyof Routes["/any"]>().toEqualTypeOf<"GET">();
    expectTypeOf<Response<Routes["/any"]["GET"]>>().toEqualTypeOf<{ any: true }>();
    expectTypeOf<keyof Routes["/get"]>().toEqualTypeOf<"GET">();
    expectTypeOf<keyof Routes["/multi/:id"]>().toEqualTypeOf<"GET">();
    expectTypeOf<Response<Routes["/multi/:id"]["GET"]>>().toEqualTypeOf<"multi get">();
  });

  it("drops a method file whose endpoint answers the method with a 405", () => {
    type Routes = NitroRoutes<{ "/post": { GET: typeof postOnly } }>;
    expectTypeOf<keyof Routes>().toEqualTypeOf<never>();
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

  it("skips plain handlers", () => {
    type Routes = NitroRoutes<{ "/plain": { "GET": typeof plain; "": typeof plain } }>;
    expectTypeOf<Routes>().toEqualTypeOf<{}>();
  });

  it("types the reachable routes of a sub-app exporting its plugin as `endpoints`", () => {
    type Routes = NitroRoutes<{ "/api/**": { "": typeof subApp } }>;
    expectTypeOf<keyof Routes>().toEqualTypeOf<"/api/items" | "/api/items/:id">();
    type Erased = NitroRoutes<{ "/api/**": { "": typeof erasedSubApp } }>;
    expectTypeOf<Erased>().toEqualTypeOf<{}>();
  });

  it("lets a file route win over a sub-app route of the same path", () => {
    type Routes = NitroRoutes<{
      "/api/**": { "": typeof subApp };
      "/api/items": { GET: typeof getOnly };
    }>;
    expectTypeOf<Response<Routes["/api/items"]["GET"]>>().toEqualTypeOf<"get">();
  });
});

describe("ParamsIssues", () => {
  it("is unknown for matching params and names each mismatch otherwise", () => {
    expectTypeOf<ParamsIssues<"/multi/:id", typeof multi>>().toEqualTypeOf<unknown>();
    expectTypeOf<ParamsIssues<"/plain/:id", typeof plain>>().toEqualTypeOf<unknown>();
    expectTypeOf<keyof ParamsIssues<"/wrong/:slug", typeof wrongParams>>().toEqualTypeOf<
      | "param 'slug' of '/wrong/:slug' is missing from the params schema"
      | "params schema key 'id' is not a param of '/wrong/:slug'"
    >();
  });
});
