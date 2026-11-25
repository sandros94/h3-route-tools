import type {
  AnyHTTPMethod,
  TypedFetchRequestBody,
  TypedFetchRequestQuery,
  TypedFetchResponseBody,
  ValidFetchInput,
} from "fetchdts";

import type { ToFetchdts } from "h3-route-tools/fetchdts";

import type { Routes } from "./generated/app.ts";

/** The route map of the generated app as a fetchdts route tree. */
export type Tree = ToFetchdts<Routes>;

interface FetchOptions<P extends string, M extends AnyHTTPMethod> {
  method: M;
  query?: TypedFetchRequestQuery<Tree, P, M>;
  body?: TypedFetchRequestBody<Tree, P, M>;
}

/** A minimal fetchdts-typed client over the projected tree, shaped like Nuxt's `$fetch`. */
export declare function $fetch<P extends string, M extends AnyHTTPMethod>(
  path: P & ValidFetchInput<Tree, P, M>,
  options: FetchOptions<P, M>,
): Promise<TypedFetchResponseBody<Tree, P, M>>;
