import type { DynamicParam, Endpoint, HTTPMethod, WildcardParam } from "fetchdts";

import type { UnionToIntersection } from "../internal/types.ts";
import type { IsSuccess, Matches, PathTree, Registered, Segments } from "../fetch/paths.ts";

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

type Typed<Methods> = "*" extends keyof Methods ? HTTPMethod : Extract<keyof Methods, HTTPMethod>;

type TypedAt<Routes, Paths> = Paths extends keyof Routes ? Typed<Routes[Paths]> : never;

type RegisteredAt<Routes, Paths> = Paths extends keyof Routes
  ? "*" extends Registered<Routes[Paths]>
    ? HTTPMethod
    : Extract<Registered<Routes[Paths]>, HTTPMethod>
  : never;

type After<List, Path> = List extends [infer Head, ...infer Rest]
  ? Path extends Head
    ? Rest
    : After<Rest, Path>
  : [];

/** The methods the routes after `Path` in its own matching list type, the ones it shadows. */
type Shadowed<Routes, Root, Paths> = Paths extends string
  ? TypedAt<Routes, After<Matches<Root, Segments<Paths>, FetchdtsKeys>, Paths>[number]>
  : never;

/** The methods a node answers with a `405` that a route it shadows types, HEAD served by GET. */
type Refused<Routes, Root, Paths> =
  Exclude<
    RegisteredAt<Routes, Paths>,
    TypedAt<Routes, Paths> | ("GET" extends TypedAt<Routes, Paths> ? "HEAD" : never)
  > extends infer Open
    ? [Open] extends [never]
      ? never
      : Open & Shadowed<Routes, Root, Paths>
    : never;

type Refusals<Methods extends PropertyKey> = [Methods] extends [never]
  ? never
  : { [M in Methods]: { response: never } };

type EndpointsOf<Routes, Root, Paths> = UnionToIntersection<
  | (Paths extends keyof Routes ? FetchdtsMethods<Routes[Paths]> : never)
  | Refusals<Refused<Routes, Root, Paths>>
>;

type Project<Routes, Root, Tree> = {
  [K in keyof Tree]: K extends typeof Endpoint
    ? EndpointsOf<Routes, Root, Tree[K]>
    : Project<Routes, Root, Tree[K]>;
};

/**
 * The fetchdts route tree of a route map, for clients typed by fetchdts such as Nuxt
 * `createUseFetch`. Params become anonymous segments, `"*"` answers every method the route does
 * not declare, `QUERY` is left out, and 2xx responses become `response` while the others become
 * `errorResponse`. A method a route answers with a `405` while a less specific route matching
 * its paths declares it resolves to `never` there, as the router stops at the route.
 *
 * @example
 * type Tree = ToFetchdts<InferRoutes<typeof endpoints>>;
 * type Issue = TypedFetchResponseBody<Tree, "/projects/web/issues/7", "GET">;
 */
export type ToFetchdts<Routes> =
  PathTree<keyof Routes & string, FetchdtsKeys> extends infer Root
    ? Project<Routes, Root, Root>
    : never;
