import { createEndpointFetch } from "h3-route-tools/fetch";
import { expectTypeOf } from "vitest";

const $fetch = createEndpointFetch({ baseURL: "http://localhost:3000" });

type Note = { id: number; title: string };

export async function checkFileRoutes() {
  expectTypeOf(await $fetch("/notes")).toEqualTypeOf<Note[]>();
  expectTypeOf(
    await $fetch("/notes", { method: "POST", body: { title: "errands" } }),
  ).toEqualTypeOf<Note>();
  expectTypeOf(await $fetch("/notes/:id", { routerParams: { id: "1" } })).toEqualTypeOf<Note>();
  expectTypeOf(
    await $fetch("/notes/1", { method: "PATCH", body: { title: "errands" } }),
  ).toEqualTypeOf<Note>();
  expectTypeOf(await $fetch("/files/a/b")).toEqualTypeOf<{ path: string }>();
  expectTypeOf(await $fetch("/files")).toEqualTypeOf<{ path: string }>();
  expectTypeOf(await $fetch("/health")).toEqualTypeOf<string>();
  expectTypeOf(await $fetch("/health", { method: "HEAD" })).toEqualTypeOf<undefined>();

  // @ts-expect-error `/notes` is served by `index.get.ts` and `index.post.ts` only
  await $fetch("/notes", { method: "PUT" });
  // @ts-expect-error the title of a renamed note is a string
  await $fetch("/notes/1", { method: "PATCH", body: { title: 1 } });
  // @ts-expect-error `/notes/:id` declares no DELETE
  await $fetch("/notes/1", { method: "DELETE" });
  // @ts-expect-error no route matches
  await $fetch("/nope");
}

export async function checkRegisteredRecords() {
  expectTypeOf(await $fetch("/api/projects")).toEqualTypeOf<{ id: string }[]>();
  expectTypeOf(
    await $fetch("/api/admin/decoded/:value", { routerParams: { value: "a b" } }),
  ).toEqualTypeOf<string>();

  // @ts-expect-error `/api/projects` answers GET only
  await $fetch("/api/projects", { method: "POST" });
  // @ts-expect-error the record serves its paths under `/api` only
  await $fetch("/projects");
}
