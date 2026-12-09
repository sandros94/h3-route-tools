import { fileURLToPath } from "node:url";

import { $fetch, setup } from "@nuxt/test-utils/e2e";
import type { LooseTypedHeaders } from "fetchdts";
import type { UnhandledErrorWire, ValidationErrorWire } from "h3-route-tools";
import type { FetchError, FetchOptions } from "ofetch";
import { describe, expect, expectTypeOf, it } from "vitest";

import type { TypedFetchOptions, TypedServerError } from "#app";

describe("a built app, called by Nuxt's $fetch", async () => {
  await setup({ rootDir: fileURLToPath(new URL("..", import.meta.url)) });

  it("types a handler without endpoint as Nuxt does", async () => {
    const feedback = await $fetch("/api/feedback", {
      method: "POST",
      query: { page: "/product" },
      headers: { "x-client": "web" },
      body: { message: "Great mug, fast delivery" },
    });

    expect(feedback).toEqual({ page: "/product", words: 4, client: "web" });
    expectTypeOf(feedback).toEqualTypeOf<{ page: string; words: number; client: string }>();
    // Nuxt leaves the body and query of a handler validating none to ofetch.
    // It reads the untyped headers of an h3 handler as any headers.
    type Options = TypedFetchOptions<"/api/feedback", "post">;
    expectTypeOf<Options["body"]>().toEqualTypeOf<FetchOptions["body"]>();
    expectTypeOf<Options["query"]>().toEqualTypeOf<FetchOptions["query"]>();
    expectTypeOf<Options["headers"]>().toEqualTypeOf<
      Record<string, string> | LooseTypedHeaders<{}> | [string, string][] | undefined
    >();
  });

  it("types a handler Nuxt types as any, its error renderer, as Nuxt does", async () => {
    const rendered = $fetch("/__nuxt_error", { method: "POST", body: { status: 500 } });

    expectTypeOf(rendered).resolves.toBeAny();
    expectTypeOf<TypedFetchOptions<"/__nuxt_error", "post">["body"]>().toBeAny();
    // The renderer serves the error page only to Nuxt's own error handler
    expect(await readError(rendered)).toMatchObject([
      404,
      { message: "Page Not Found: /__nuxt_error" },
    ]);
  });

  it("types an endpoint's query as its client sends it, and the implicit error responses of a method file declaring none", async () => {
    const results = await $fetch("/api/search", { query: { q: "mug", limit: 5 } });
    // @ts-expect-error q is required
    const refused = await readError($fetch("/api/search", { query: { limit: 5 } }));

    expect(results).toEqual([{ sku: "mug", score: 1 }]);
    expectTypeOf(results).toEqualTypeOf<{ sku: string; score: number }[]>();
    expect(refused).toMatchObject([
      400,
      { message: "Validation failed", data: { issues: [{ path: ["q"] }] } },
    ]);
    expectTypeOf<TypedServerError<"/api/search", "get">>().toEqualTypeOf<
      ValidationErrorWire | UnhandledErrorWire
    >();
  });
});

/** The status and body of the error a call rejects with. */
async function readError(call: Promise<unknown>): Promise<[number | undefined, unknown]> {
  return call.then(
    () => [undefined, undefined],
    (error: FetchError) => [error.status, error.data],
  );
}
