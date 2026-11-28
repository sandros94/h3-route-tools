import type { DynamicParam, Endpoint, HTTPMethod, WildcardParam } from "fetchdts";

import type { UnionToIntersection } from "../_internal/types.ts";
import type {
  IsSuccess,
  NodeRoutes,
  NullBodyStatus,
  PathTree,
  RouteNodePaths,
} from "../fetch/paths.ts";

/** The body ofetch resolves a status to: none for a null-body status. */
type Bodies<R, Success extends boolean> = {
  [S in keyof R]: IsSuccess<S> extends Success
    ? S extends NullBodyStatus
      ? undefined
      : R[S]
    : never;
}[keyof R];

type Declared<Op, Parts extends string> = {
  [K in Parts as K extends keyof Op ? (unknown extends Op[K] ? never : K) : never]: Op[K &
    keyof Op];
};

type Responses<R> = ([Bodies<R, true>] extends [never] ? {} : { response: Bodies<R, true> }) &
  ([Bodies<R, false>] extends [never] ? {} : { errorResponse: Bodies<R, false> });

type BodyOf<Op> = Op extends { body: infer B }
  ? unknown extends B
    ? {}
    : { body: B[keyof B] }
  : {};

type FetchdtsEndpoint<Op> = Declared<Op, "query" | "headers"> &
  BodyOf<Op> &
  (Op extends { response: infer R } ? Responses<R> : {});

type FetchdtsMethods<Methods> = {
  [
    M in keyof Methods as M extends "*"
      ? Exclude<HTTPMethod, keyof Methods>
      : M extends HTTPMethod
        ? M
        : never
  ]: FetchdtsEndpoint<Methods[M]>;
};

interface FetchdtsKeys {
  readonly leaf: typeof Endpoint;
  readonly dynamic: typeof DynamicParam;
  readonly wildcard: typeof WildcardParam;
  readonly namedWildcard: typeof WildcardParam;
}

type EndpointsAt<Routes, Paths> = UnionToIntersection<
  Paths extends keyof Routes ? FetchdtsMethods<Routes[Paths]> : never
>;

type Project<Routes, Tree> = {
  [K in keyof Tree]: K extends typeof Endpoint
    ? EndpointsAt<Routes, NodeRoutes<Routes, Tree[K]>>
    : Project<Routes, Tree[K]>;
};

/**
 * The fetchdts route tree of a route map, for clients typed by fetchdts such as Nuxt
 * `createUseFetch`. Params become anonymous segments, a body is the union of its media types, a
 * `204`, `205` or `304` response has no body, `"*"` answers every method the route does not declare, `QUERY` is left out, and 2xx responses
 * become `response` while the others become `errorResponse`. A route lands on the rou3 nodes its
 * modifiers and groups expand into, and fetchdts matches a path against them by its own rules.
 *
 * @example
 * type Tree = ToFetchdts<InferRoutes<typeof endpoints>>;
 * type Issue = TypedFetchResponseBody<Tree, "/projects/web/issues/7", "GET">;
 */
export type ToFetchdts<Routes> = Project<Routes, PathTree<RouteNodePaths<Routes>, FetchdtsKeys>>;
