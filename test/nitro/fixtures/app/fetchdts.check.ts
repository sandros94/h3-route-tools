import type { Endpoint, TypedFetchRequestBody, TypedFetchResponseBody } from "fetchdts";
import type { EndpointRoutes } from "h3-route-tools/fetch";
import type { ToFetchdts } from "h3-route-tools/fetchdts";
import { expectTypeOf } from "vitest";

type Routes = ToFetchdts<EndpointRoutes>;
type Note = { id: number; title: string };

expectTypeOf<TypedFetchResponseBody<Routes, "/notes/1", "GET">>().toEqualTypeOf<Note>();
expectTypeOf<TypedFetchResponseBody<Routes, "/api/projects", "GET">>().toEqualTypeOf<
  { id: string }[]
>();

export const titled: TypedFetchRequestBody<Routes, "/notes", "POST"> = { title: "errands" };
// @ts-expect-error a new note needs a title
export const untitled: TypedFetchRequestBody<Routes, "/notes", "POST"> = {};

// fetchdts stops at a plain handler as nitro's router does
expectTypeOf<TypedFetchResponseBody<Routes, "/f/search", "GET">>().toEqualTypeOf<"plain">();
expectTypeOf<TypedFetchResponseBody<Routes, "/f/search", "DELETE">>().toEqualTypeOf<"plain">();
expectTypeOf<TypedFetchResponseBody<Routes, "/f/x", "GET">>().toEqualTypeOf<"multi get">();
expectTypeOf<TypedFetchResponseBody<Routes, "/g/search", "GET">>().toEqualTypeOf<"plain">();
expectTypeOf<TypedFetchResponseBody<Routes, "/g/search", "POST">>().toEqualTypeOf<{
  any: true;
}>();

// a plain HEAD file next to a GET endpoint types HEAD without a body
expectTypeOf<keyof Routes["/j"][typeof Endpoint]>().toEqualTypeOf<"GET" | "HEAD">();
expectTypeOf<TypedFetchResponseBody<Routes, "/j", "HEAD">>().toEqualTypeOf<undefined>();
expectTypeOf<TypedFetchResponseBody<Routes, "/j", "GET">>().toEqualTypeOf<"get">();
