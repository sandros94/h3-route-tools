import type { DynamicParam, Endpoint, HTTPMethod, WildcardParam } from "fetchdts";

import type { ForbiddenMethod, UnionToIntersection } from "../_internal/types.ts";
import type { ImplicitResponses, MergedResponses } from "../fetch/client.ts";
import type {
  IsResolved,
  NodeRoutes,
  PathTree,
  RedirectStatus,
  ResponseBody,
  RouteNodePaths,
} from "../fetch/paths.ts";

/**
 * The fetchdts route tree of a route map, for clients typed by fetchdts such as Nuxt's `createUseFetch`.
 *
 * - Params become anonymous segments, and a body is the union of its media types.
 * - A `204`, `205` or `304` response and every response of a HEAD operation have no body.
 * - `"*"` answers every method the route does not declare, but HEAD, which fetchdts answers by GET.
 * - `QUERY` is left out, which fetchdts has no method for, and so are `CONNECT` and `TRACE`, which Fetch refuses to send.
 * - Responses below status 400 become `response`, the others `errorResponse`, with the errors the route answers on its own (`400`, `415`, `422`, `500`), also where the operation declares their status. An operation declaring a redirect has both typed as `unknown`.
 *
 * A route lands on the rou3 nodes its modifiers and groups expand into, and fetchdts matches a path against them by its own rules.
 *
 * @example
 * type Tree = ToFetchdts<InferRoutes<typeof endpoints>>;
 * type Issue = TypedFetchResponseBody<Tree, "/projects/web/issues/7", "GET">;
 */
export type ToFetchdts<TRoutes> = FetchdtsTree<
  TRoutes,
  PathTree<
    RouteNodePaths<TRoutes>,
    {
      readonly leaf: typeof Endpoint;
      readonly dynamic: typeof DynamicParam;
      readonly wildcard: typeof WildcardParam;
      readonly namedWildcard: typeof WildcardParam;
    }
  >
>;

type FetchdtsTree<TRoutes, TTree> = {
  [K in keyof TTree]: K extends typeof Endpoint
    ? EndpointsAt<TRoutes, NodeRoutes<TRoutes, TTree[K]>>
    : FetchdtsTree<TRoutes, TTree[K]>;
};

type EndpointsAt<TRoutes, TPaths> = UnionToIntersection<
  TPaths extends keyof TRoutes ? FetchdtsMethods<TRoutes[TPaths]> : never
>;

// HEAD without its own operation is left to fetchdts, which answers it by GET
type FetchdtsMethods<TMethods> = {
  [
    M in keyof TMethods as M extends "*"
      ? Exclude<SentMethod, keyof TMethods | "HEAD">
      : M extends SentMethod
        ? M
        : never
  ]: FetchdtsEndpoint<TMethods[M], M>;
};

type SentMethod = Exclude<HTTPMethod, ForbiddenMethod>;

type FetchdtsEndpoint<TOperation, TMethod> = DeclaredParts<TOperation, "query" | "headers"> &
  (TOperation extends { body: infer B } ? (unknown extends B ? {} : { body: B[keyof B] }) : {}) &
  (TOperation extends { response: infer R }
    ? Responses<MergedResponses<R, ImplicitResponses<TOperation>>, TMethod>
    : {});

type DeclaredParts<TOperation, TParts extends string> = {
  [
    K in TParts as K extends keyof TOperation ? (unknown extends TOperation[K] ? never : K) : never
  ]: TOperation[K & keyof TOperation];
};

type Responses<TResponses, TMethod> = ([Bodies<TResponses, true, TMethod>] extends [never]
  ? {}
  : { response: Bodies<TResponses, true, TMethod> }) &
  ([ErrorBodies<TResponses, TMethod>] extends [never]
    ? {}
    : { errorResponse: ErrorBodies<TResponses, TMethod> });

/** The body ofetch resolves a status to: none for a null-body status or a HEAD request. */
type Bodies<TResponses, TSuccess extends boolean, TMethod> = {
  [S in keyof TResponses]: IsResolved<S> extends TSuccess
    ? ResponseBody<S, TResponses[S], TMethod>
    : never;
}[keyof TResponses];

// A followed redirect fails with the error of its target, of any body
type ErrorBodies<TResponses, TMethod> = [Extract<keyof TResponses, RedirectStatus>] extends [never]
  ? Bodies<TResponses, false, TMethod>
  : unknown;
