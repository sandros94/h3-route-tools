import { fileURLToPath } from "node:url";

import { createEndpointFetch } from "h3-route-tools/fetch";
import type { FetchError } from "ofetch";
import { describe, expect, expectTypeOf, it, vi } from "vitest";

import { buildFixture } from "../../harness.ts";

const ADMIN_TOKEN = "service-token";

type Note = { id: number; title: string };

describe("routeTools", () => {
  describe("a built app, called by createEndpointFetch", async () => {
    vi.stubEnv("NITRO_ADMIN_TOKEN", ADMIN_TOKEN);
    const app = await buildFixture({
      plugins: [fileURLToPath(new URL("./lib/report-validation.ts", import.meta.url))],
      handlers: [
        {
          route: "/subrequest",
          handler: fileURLToPath(new URL("./lib/subrequest.ts", import.meta.url)),
        },
      ],
    });
    const $fetch = createEndpointFetch({ fetch: app.fetch, baseURL: "http://localhost", retry: 0 });

    it("keeps parent validation out of a nitro subrequest's inherited context", async () => {
      const response = await app.fetch("/subrequest?scope=parent");
      expect(await response.json()).toEqual(["parent", "child"]);
    });

    it("serves the endpoints of its route files", async () => {
      const notes = await $fetch("/notes");
      const created = await $fetch.raw("/notes", { method: "POST", body: { title: "errands" } });
      const note = await $fetch("/notes/:id", { routerParams: { id: "1" } });
      const renamed = await $fetch("/notes/1", { method: "PATCH", body: { title: "chores" } });
      const files = [await $fetch("/files/a/b"), await $fetch("/files")];
      const health = [await $fetch("/health"), await $fetch("/health", { method: "HEAD" })];

      expect([notes, created.status, created._data, note, renamed]).toEqual([
        [{ id: 1, title: "groceries" }],
        201,
        { id: 2, title: "errands" },
        { id: 1, title: "groceries" },
        { id: 1, title: "chores" },
      ]);
      expect(files).toEqual([{ path: "a/b" }, { path: "" }]);
      expect(health).toEqual(["ok", undefined]);
      expectTypeOf(notes).toEqualTypeOf<Note[]>();
      expectTypeOf(created._data).toEqualTypeOf<Note | undefined>();
      expectTypeOf(note).toEqualTypeOf<Note>();
      expectTypeOf(renamed).toEqualTypeOf<Note>();
      expectTypeOf(files).toEqualTypeOf<{ path: string }[]>();
      expectTypeOf(health).toEqualTypeOf<(string | undefined)[]>();
    });

    it("refuses what its route files do not serve, as nitro answers it", async () => {
      expect(
        await Promise.all([
          // @ts-expect-error `/notes` is served by `index.get.ts` and `index.post.ts` only
          readRefusal($fetch("/notes", { method: "PUT" })),
          // @ts-expect-error `/notes/:id` declares no DELETE
          readRefusal($fetch("/notes/1", { method: "DELETE" })),
          // @ts-expect-error the title of a renamed note is a string
          readRefusal($fetch("/notes/1", { method: "PATCH", body: { title: 1 } })),
          // @ts-expect-error no route matches
          readRefusal($fetch("/nope")),
        ]),
      ).toEqual([
        [405, "GET, HEAD, POST"],
        [405, "GET, PATCH, HEAD"],
        [400, null],
        [404, null],
      ]);
    });

    it("lets a nitro error hook report the failed request part", async () => {
      const response = await app.fetch("/notes/abc");

      expect(response.status).toBe(400);
      expect(response.headers.get("x-validation-source")).toBe("params");
      expect(await response.json()).not.toHaveProperty("data.source");
    });

    it("serves each registered record under its route, with the middleware of the record", async () => {
      const projects = await $fetch.raw("/api/projects");
      const raw = await $fetch.raw("/api/raw/:value", { routerParams: { value: "a b" } });
      const decoded = await $fetch.raw("/api/admin/decoded/:value", {
        routerParams: { value: "a b" },
        headers: { authorization: `Bearer ${ADMIN_TOKEN}` },
      });
      const unauthorized = await $fetch.raw("/api/admin/decoded/a", { ignoreResponseError: true });

      expect([projects._data, raw._data, decoded._data]).toEqual([[{ id: "web" }], "a%20b", "a b"]);
      expect([projects, raw, decoded].map(({ headers }) => headers.get("x-middleware"))).toEqual([
        "api",
        "api",
        "api, admin",
      ]);
      expect(unauthorized.status).toBe(401);
      expectTypeOf(projects._data).toEqualTypeOf<{ id: string }[] | undefined>();
      expectTypeOf(decoded._data).toEqualTypeOf<string | undefined>();
    });

    it("refuses what its registered records do not serve, as nitro answers it", async () => {
      expect(
        await Promise.all([
          // @ts-expect-error `/api/projects` answers GET only
          readRefusal($fetch("/api/projects", { method: "POST" })),
          // @ts-expect-error the record serves its paths under `/api` only
          readRefusal($fetch("/projects")),
        ]),
      ).toEqual([
        [405, "GET, HEAD"],
        [404, null],
      ]);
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
