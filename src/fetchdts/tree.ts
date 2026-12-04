import type { DynamicParam, Endpoint, HTTPMethod, WildcardParam } from "fetchdts";

import type { ForbiddenMethod, UnionToIntersection } from "../_internal/types.ts";
import type { ImplicitResponses } from "../fetch/client.ts";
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
 * - Responses below status 400 become `response`, the others `errorResponse`, with the errors the route answers on its own (`400`, `415`, `500`) that the operation does not declare. An operation declaring a redirect has both typed as `unknown`.
 *
 * A route lands on the rou3 nodes its modifiers and groups expand into, and fetchdts matches a path against them by its own rules.
 *
 * @example
 * type Tree = ToFetchdts<InferRoutes<typeof endpoints>>;
 * type Issue = TypedFetchResponseBody<Tree, "/projects/web/issues/7", "GET">;
 */
export type ToFetchdts<Routes> = FetchdtsTree<
  Routes,
  PathTree<
    RouteNodePaths<Routes>,
    {
      readonly leaf: typeof Endpoint;
      readonly dynamic: typeof DynamicParam;
      readonly wildcard: typeof WildcardParam;
      readonly namedWildcard: typeof WildcardParam;
    }
  >
>;

type FetchdtsTree<Routes, Tree> = {
  [K in keyof Tree]: K extends typeof Endpoint
    ? EndpointsAt<Routes, NodeRoutes<Routes, Tree[K]>>
    : FetchdtsTree<Routes, Tree[K]>;
};

type EndpointsAt<Routes, Paths> = UnionToIntersection<
  Paths extends keyof Routes ? FetchdtsMethods<Routes[Paths]> : never
>;

// HEAD without its own operation is left to fetchdts, which answers it by GET
type FetchdtsMethods<Methods> = {
  [
    M in keyof Methods as M extends "*"
      ? Exclude<SentMethod, keyof Methods | "HEAD">
      : M extends SentMethod
        ? M
        : never
  ]: FetchdtsEndpoint<Methods[M], M>;
};

type SentMethod = Exclude<HTTPMethod, ForbiddenMethod>;

type FetchdtsEndpoint<Op, Method> = DeclaredParts<Op, "query" | "headers"> &
  (Op extends { body: infer B } ? (unknown extends B ? {} : { body: B[keyof B] }) : {}) &
  (Op extends { response: infer R }
    ? Responses<R & Omit<ImplicitResponses<Op>, keyof R>, Method>
    : {});

type DeclaredParts<Op, Parts extends string> = {
  [K in Parts as K extends keyof Op ? (unknown extends Op[K] ? never : K) : never]: Op[K &
    keyof Op];
};

type Responses<R, Method> = ([Bodies<R, true, Method>] extends [never]
  ? {}
  : { response: Bodies<R, true, Method> }) &
  ([ErrorBodies<R, Method>] extends [never] ? {} : { errorResponse: ErrorBodies<R, Method> });

/** The body ofetch resolves a status to: none for a null-body status or a HEAD request. */
type Bodies<R, Success extends boolean, Method> = {
  [S in keyof R]: IsResolved<S> extends Success ? ResponseBody<S, R[S], Method> : never;
}[keyof R];

// A followed redirect fails with the error of its target, of any body
type ErrorBodies<R, Method> = [Extract<keyof R, RedirectStatus>] extends [never]
  ? Bodies<R, false, Method>
  : unknown;
