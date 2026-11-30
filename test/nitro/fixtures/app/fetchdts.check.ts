import type { TypedFetchRequestBody, TypedFetchResponseBody } from "fetchdts";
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
