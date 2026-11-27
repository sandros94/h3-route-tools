import type { DynamicParam, Endpoint, HTTPMethod, WildcardParam } from "fetchdts";

import type { UnionToIntersection } from "../internal/types.ts";
import type {
  IsSuccess,
  Matches,
  NullBodyStatus,
  OpaqueRoutes,
  NodeRoutes,
  PathTree,
  Registered,
  RouteNodePaths,
  Segments,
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

/** The methods the routes after `Node` in its own matching list type, the ones it shadows. */
type Shadowed<Routes, Root, Node> = Node extends string
  ? TypedAt<
      Routes,
      NodeRoutes<Routes, After<Matches<Root, Segments<Node>, FetchdtsKeys>, Node>[number]>
    >
  : never;

/** The methods a node answers with a `405` that a route it shadows types, HEAD served by GET. */
type Refused<Routes, Root, Node, Paths> =
  Exclude<
    RegisteredAt<Routes, Paths>,
    TypedAt<Routes, Paths> | ("GET" extends TypedAt<Routes, Paths> ? "HEAD" : never)
  > extends infer Open
    ? [Open] extends [never]
      ? never
      : Open & Shadowed<Routes, Root, Node>
    : never;

type Refusals<Methods extends PropertyKey> = [Methods] extends [never]
  ? never
  : { [M in Methods]: { response: never } };

type EndpointsAt<Routes, Root, Node, Paths> = [Extract<Paths, OpaqueRoutes<Routes>>] extends [never]
  ? UnionToIntersection<
      | (Paths extends keyof Routes ? FetchdtsMethods<Routes[Paths]> : never)
      | Refusals<Refused<Routes, Root, Node, Paths>>
    >
  : Refusals<RegisteredAt<Routes, Paths> | TypedAt<Routes, Paths>>;

type Project<Routes, Root, Tree> = {
  [K in keyof Tree]: K extends typeof Endpoint
    ? EndpointsAt<Routes, Root, Tree[K], NodeRoutes<Routes, Tree[K]>>
    : Project<Routes, Root, Tree[K]>;
};

/**
 * The fetchdts route tree of a route map, for clients typed by fetchdts such as Nuxt
 * `createUseFetch`. Params become anonymous segments, a body is the union of its media types, a
 * `204`, `205` or `304` response has no body,
 * `"*"` answers every method the route does
 * not declare, `QUERY` is left out, and 2xx responses become `response` while the others become
 * `errorResponse`. A route lands on the rou3 nodes its modifiers and groups expand into. A method
 * a route answers with a `405` while a less specific route matching its paths declares it
 * resolves to `never` there, as the router stops at the route, and so does every method of a node
 * holding a route a path may or may not match (a regex, several captures in a segment, segments
 * after a catch-all).
 *
 * @example
 * type Tree = ToFetchdts<InferRoutes<typeof endpoints>>;
 * type Issue = TypedFetchResponseBody<Tree, "/projects/web/issues/7", "GET">;
 */
export type ToFetchdts<Routes> =
  PathTree<RouteNodePaths<Routes>, FetchdtsKeys> extends infer Root
    ? Project<Routes, Root, Root>
    : never;
