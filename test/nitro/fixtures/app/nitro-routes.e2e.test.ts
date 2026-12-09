import { createEndpointFetch } from "h3-route-tools/fetch";
import type { EndpointFetchResponse } from "h3-route-tools/fetch";
import type { FetchError } from "ofetch";
import { describe, expect, expectTypeOf, it } from "vitest";

import { buildFixture } from "../../harness.ts";

describe("NitroRoutes", () => {
  describe("as nitro serves a built app", async () => {
    const app = await buildFixture();
    const $fetch = createEndpointFetch({ fetch: app.fetch, baseURL: "http://localhost", retry: 0 });

    it("types a method file by the operation its endpoint answers for that method", async () => {
      const any = await $fetch("/any");
      const get = await $fetch("/get");

      expect([any, get]).toEqual([{ any: true }, "get"]);
      expectTypeOf(any).toEqualTypeOf<{ any: true }>();
      expectTypeOf(get).toEqualTypeOf<"get">();
      // @ts-expect-error `/any` is registered for GET only
      expect(await readRefusal($fetch("/any", { method: "POST" }))).toEqual([405, "GET, HEAD"]);
    });

    it("types HEAD by a HEAD file whose endpoint answers it by its GET operation", async () => {
      const head = await $fetch.raw("/k", { method: "HEAD" });

      expect([head.status, head._data]).toEqual([200, undefined]);
      expectTypeOf(head._data).toEqualTypeOf<undefined>();
      // @ts-expect-error `/k` is registered for HEAD only, so nitro answers GET with a 405
      expect(await readRefusal($fetch("/k"))).toEqual([405, "HEAD"]);
    });

    it("serves HEAD by the GET method file over the file without a method suffix", async () => {
      const get = await $fetch("/headed");
      const head = await $fetch.raw("/headed", { method: "HEAD" });

      expect([get, head.status, head.headers.get("x-head")]).toEqual(["get", 200, null]);
      expectTypeOf(get).toEqualTypeOf<"get">();
      expectTypeOf(head._data).toEqualTypeOf<undefined>();
    });

    it("registers an h3 app without an operation and types a cached handler by its unknown return", async () => {
      // @ts-expect-error an h3 app has no operation to type the call by
      const sub = await $fetch("/subapp");
      const cached = await $fetch("/cached");

      expect([sub, cached]).toEqual(["sub", { cached: true }]);
      expectTypeOf(cached).toBeUnknown();
    });

    it("lets the methods of file routes win over the registered routes of the same path, plain ones included", async () => {
      const items = await $fetch("/api/items");
      const posted = await $fetch("/api/items", { method: "POST" });
      const item = await $fetch("/api/items/1");
      const deleted = await $fetch("/api/items/1", { method: "DELETE" });

      expect([items, posted, item, deleted]).toEqual([
        "file items",
        "record post",
        "file item",
        "record item by id",
      ]);
      expectTypeOf(items).toEqualTypeOf<"file items">();
      expectTypeOf(posted).toEqualTypeOf<"record post">();
      expectTypeOf(item).toEqualTypeOf<"file item">();
      expectTypeOf(deleted).toEqualTypeOf<"record item by id">();
      // @ts-expect-error the record's `/items` answers GET and POST only
      expect(await readRefusal($fetch("/api/items", { method: "PUT" }))).toEqual([
        405,
        "GET, POST, HEAD",
      ]);
    });

    it("falls through a method file and stops at a file without a method suffix", async () => {
      const query = await $fetch("/c/search", { method: "QUERY" });
      const fellThrough = await $fetch("/c/search");
      const search = await $fetch("/d/search");
      const deleted = await $fetch("/d/x", { method: "DELETE" });

      expect([query, fellThrough, search, deleted]).toEqual([
        "query",
        "multi get",
        "get",
        "multi delete",
      ]);
      expectTypeOf(query).toEqualTypeOf<"query">();
      expectTypeOf(fellThrough).toEqualTypeOf<"multi get">();
      expectTypeOf(search).toEqualTypeOf<"get">();
      expectTypeOf(deleted).toEqualTypeOf<"multi delete">();
      expect(
        // @ts-expect-error `/d/search` is registered for every method and answers DELETE with a 405
        await readRefusal($fetch("/d/search", { method: "DELETE" })),
      ).toEqual([405, "GET, HEAD"]);
    });

    it("stops at a plain handler without a method suffix for every method", async () => {
      const search = await $fetch("/f/search");
      const deleted = await $fetch("/f/search", { method: "DELETE" });
      const head = await $fetch("/f/search", { method: "HEAD" });
      const item = await $fetch("/f/x");

      expect([search, deleted, head, item]).toEqual(["plain", "plain", undefined, "multi get"]);
      expectTypeOf(search).toEqualTypeOf<"plain">();
      expectTypeOf(deleted).toEqualTypeOf<"plain">();
      expectTypeOf(head).toEqualTypeOf<undefined>();
      expectTypeOf(item).toEqualTypeOf<"multi get">();
    });

    it("stops at a plain method file for its method and falls through it for the others", async () => {
      const search = await $fetch("/g/search");
      const head = await $fetch("/g/search", { method: "HEAD" });
      const posted = await $fetch("/g/search", { method: "POST" });

      expect([search, head, posted]).toEqual(["plain", undefined, { any: true }]);
      expectTypeOf(search).toEqualTypeOf<"plain">();
      expectTypeOf(head).toEqualTypeOf<undefined>();
      expectTypeOf(posted).toEqualTypeOf<{ any: true }>();
    });

    it("serves the methods of plain method files of a path by them", async () => {
      const served = [
        await $fetch("/h"),
        await $fetch("/h", { method: "HEAD" }),
        await $fetch("/h", { method: "POST" }),
        await $fetch("/i"),
        await $fetch("/i", { method: "POST" }),
        await $fetch("/both"),
        await $fetch("/both", { method: "POST" }),
      ] as const;

      expect(served).toEqual([
        "plain",
        undefined,
        { any: true },
        "get",
        "plain",
        "plain get",
        "plain",
      ]);
      expectTypeOf(served).toEqualTypeOf<
        readonly ["plain", undefined, { any: true }, "get", "plain", "plain get", "plain"]
      >();
    });

    it("types HEAD by a plain HEAD file next to a GET endpoint, without a body", async () => {
      const head = await $fetch.raw("/j", { method: "HEAD" });
      const get = await $fetch("/j");

      expect([head.status, head._data, get]).toEqual([200, undefined, "get"]);
      expectTypeOf(head).toEqualTypeOf<EndpointFetchResponse<"default", undefined>>();
      expectTypeOf(get).toEqualTypeOf<"get">();
    });
  });
});

/** The status and the `allow` header of the error response a call rejects with. */
async function readRefusal(call: Promise<unknown>): Promise<[number | undefined, string | null]> {
  return call.then(
    () => [undefined, null],
    (error: FetchError) => [error.status, error.response?.headers.get("allow") ?? null],
  );
}
