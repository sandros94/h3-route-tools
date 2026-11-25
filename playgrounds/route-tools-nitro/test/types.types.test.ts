import { describe, expectTypeOf, it } from "vitest";

import type { NitroRoutes, ParamsIssues, RecordIssues, RegisteredRoutes } from "../src/types.ts";
import type {
  anyMethod,
  getOnly,
  multi,
  noDefault,
  notRecord,
  plain,
  postOnly,
  record,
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

  it("lets the methods of file routes win over registered routes of the same path", () => {
    type Routes = NitroRoutes<
      { "/api/items": { GET: typeof getOnly }; "/api/items/:id": { "": typeof plain } },
      RegisteredRoutes<"/api", typeof record>
    >;
    expectTypeOf<keyof Routes["/api/items"]>().toEqualTypeOf<"GET" | "POST">();
    expectTypeOf<Response<Routes["/api/items"]["GET"]>>().toEqualTypeOf<"get">();
    expectTypeOf<Response<Routes["/api/items"]["POST"]>>().toEqualTypeOf<"record post">();
    expectTypeOf<"/api/items/:id" extends keyof Routes ? true : false>().toEqualTypeOf<false>();
  });

  it("adds nothing for a module whose default export is not a defineEndpoints record", () => {
    expectTypeOf<RegisteredRoutes<"/api", typeof notRecord>>().toEqualTypeOf<{}>();
    expectTypeOf<RegisteredRoutes<"/api", typeof noDefault>>().toEqualTypeOf<{}>();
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
