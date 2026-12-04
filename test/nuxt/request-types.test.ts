import type {
  RequestBodyOf as StockBodyOf,
  RequestHeadersOf as StockHeadersOf,
  RequestQueryOf as StockQueryOf,
  ResponseBodyOf as StockResponseOf,
} from "@nuxt/nitro-v3-server/request-types";
import { describe, expectTypeOf, it } from "vitest";

import type {
  RequestBodyOf,
  RequestHeadersOf,
  RequestQueryOf,
  ResponseBodyOf,
} from "../../src/nuxt/request-types.ts";
import type { headed, ordered, plain, search } from "./fixtures/modules.ts";

describe("RequestBodyOf", () => {
  it("reads an any handler as Nuxt does", () => {
    expectTypeOf<RequestBodyOf<any>>().toEqualTypeOf<StockBodyOf<any>>();
  });

  it("reads a plain handler as Nuxt does", () => {
    expectTypeOf<RequestBodyOf<typeof plain.default>>().toEqualTypeOf<never>();
  });
});

describe("RequestQueryOf", () => {
  it("reads an endpoint's query as its client sends it, any other handler as Nuxt does", () => {
    expectTypeOf<RequestQueryOf<typeof search.default>>().toEqualTypeOf<{ limit: unknown }>();
    expectTypeOf<RequestQueryOf<typeof plain.default>>().toEqualTypeOf<
      StockQueryOf<typeof plain.default>
    >();
  });
});

describe("RequestHeadersOf", () => {
  it("reads a handler without endpoint as Nuxt does", () => {
    expectTypeOf<RequestHeadersOf<typeof plain.default>>().toEqualTypeOf<
      StockHeadersOf<typeof plain.default>
    >();
  });
});

describe("ResponseBodyOf", () => {
  it("reads a GET endpoint that declares HEAD too by its GET operation", () => {
    expectTypeOf<ResponseBodyOf<typeof headed.default>>().toEqualTypeOf<{ got: true }>();
  });

  it("reads an endpoint without a GET operation by every operation", () => {
    expectTypeOf<ResponseBodyOf<typeof ordered.default>>().toEqualTypeOf<{ id: string }>();
  });

  it("reads an any handler as Nuxt does", () => {
    expectTypeOf<ResponseBodyOf<any>>().toEqualTypeOf<StockResponseOf<any>>();
  });

  it("reads a plain handler as Nuxt does", () => {
    expectTypeOf<ResponseBodyOf<typeof plain.default>>().toEqualTypeOf<{ plain: true }>();
  });
});
