import type { TypedFetchRequestBody, TypedFetchResponseBody } from "fetchdts";
import type { FetchdtsRoutes } from "h3-route-tools/nitro";
import { expectTypeOf } from "vitest";

type Note = { id: number; title: string };

expectTypeOf<TypedFetchResponseBody<FetchdtsRoutes, "/notes/1", "GET">>().toEqualTypeOf<Note>();
expectTypeOf<TypedFetchResponseBody<FetchdtsRoutes, "/api/projects", "GET">>().toEqualTypeOf<
  { id: string }[]
>();

export const titled: TypedFetchRequestBody<FetchdtsRoutes, "/notes", "POST"> = { title: "errands" };
// @ts-expect-error a new note needs a title
export const untitled: TypedFetchRequestBody<FetchdtsRoutes, "/notes", "POST"> = {};
