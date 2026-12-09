import { expectTypeOf } from "vitest";

import type { NuxtError, TypedServerError } from "#app";

// An operation declaring a redirect: unknown data and errors, the endpoint client raw response told apart by redirected
export async function checkRedirects() {
  type Stayed = { stayed: boolean };

  expectTypeOf(await $fetch("/api/go", { query: { kind: "html" } })).toEqualTypeOf<unknown>();
  expectTypeOf(await $fetch("/api/hop")).toEqualTypeOf<unknown>();
  expectTypeOf((await $fetch.raw("/api/go"))._data).toEqualTypeOf<unknown>();

  const { data, error } = useFetch("/api/go");

  expectTypeOf(data.value).toEqualTypeOf<unknown>();
  expectTypeOf(error.value).toEqualTypeOf<NuxtError<unknown> | undefined>();

  expectTypeOf<TypedServerError<"/api/go", "get">>().toEqualTypeOf<unknown>();
  expectTypeOf<TypedServerError<"/api/hop", "get">>().toEqualTypeOf<unknown>();
  expectTypeOf(await $endpointFetch("/api/go")).toEqualTypeOf<unknown>();

  const raw = await $endpointFetch.raw("/api/go");

  if (!raw.redirected && raw.status === 200)
    expectTypeOf(raw._data).toEqualTypeOf<Stayed | undefined>();
  if (raw.redirected) expectTypeOf(raw.status).toEqualTypeOf<number>();
}
