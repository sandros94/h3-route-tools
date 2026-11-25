import type { DynamicParam, Endpoint, HTTPMethod, WildcardParam } from "fetchdts";

import type { IsSuccess, PathTree } from "./paths.ts";

type Bodies<R, Success extends boolean> = {
  [S in keyof R]: IsSuccess<S> extends Success ? R[S] : never;
}[keyof R];

type Declared<Op, Parts extends string> = {
  [K in Parts as K extends keyof Op ? (unknown extends Op[K] ? never : K) : never]: Op[K &
    keyof Op];
};

type Responses<R> = ([Bodies<R, true>] extends [never] ? {} : { response: Bodies<R, true> }) &
  ([Bodies<R, false>] extends [never] ? {} : { errorResponse: Bodies<R, false> });

type FetchdtsEndpoint<Op> = Declared<Op, "query" | "headers" | "body"> &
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

type UnionToIntersection<U> = (U extends unknown ? (x: U) => void : never) extends (
  x: infer I,
) => void
  ? I
  : never;

type EndpointsOf<Routes, Paths> = UnionToIntersection<
  Paths extends keyof Routes ? FetchdtsMethods<Routes[Paths]> : never
>;

type Project<Routes, Tree> = {
  [K in keyof Tree]: K extends typeof Endpoint
    ? EndpointsOf<Routes, Tree[K]>
    : Project<Routes, Tree[K]>;
};

/**
 * The fetchdts route tree of a route map, for clients typed by fetchdts such as Nuxt
 * `createUseFetch`. Params become anonymous segments, `"*"` answers every method the route does
 * not declare, `QUERY` is left out, and 2xx responses become `response` while the others become
 * `errorResponse`.
 *
 * @example
 * type Tree = ToFetchdts<InferRoutes<typeof endpoints>>;
 * type Issue = TypedFetchResponseBody<Tree, "/projects/web/issues/7", "GET">;
 */
export type ToFetchdts<Routes> = Project<Routes, PathTree<keyof Routes & string, FetchdtsKeys>>;
