import type { DynamicParam, Endpoint, HTTPMethod, WildcardParam } from "fetchdts";

type IsSuccess<Status> = Status extends "default"
  ? true
  : `${Status & number}` extends `2${string}`
    ? true
    : false;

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

type Segments<Path extends string> = Path extends `/${infer Head}/${infer Rest}`
  ? [Head, ...Segments<`/${Rest}`>]
  : Path extends `/${infer Last}`
    ? Last extends ""
      ? []
      : [Last]
    : [];

type SegmentKey<Segment> = Segment extends "**" | `**:${string}`
  ? typeof WildcardParam
  : Segment extends `${string}${":" | "*" | "(" | "{"}${string}`
    ? typeof DynamicParam
    : `/${Segment & string}`;

type UnionToIntersection<U> = (U extends unknown ? (x: U) => void : never) extends (
  x: infer I,
) => void
  ? I
  : never;

type ChildKey<Path extends string, Depth extends unknown[]> =
  Segments<Path> extends { length: Depth["length"] }
    ? typeof Endpoint
    : SegmentKey<Segments<Path>[Depth["length"]]>;

/** Groups paths by their child key at `Depth`: paths sharing a key become one union value. */
type Group<Paths extends string, Depth extends unknown[]> = {
  [Path in Paths as ChildKey<Path, Depth>]: Path;
};

type EndpointsOf<Routes, Paths> = UnionToIntersection<
  Paths extends keyof Routes ? FetchdtsMethods<Routes[Paths]> : never
>;

type Tree<Routes, Paths extends string, Depth extends unknown[]> =
  Group<Paths, Depth> extends infer G
    ? {
        [K in keyof G]: K extends typeof Endpoint
          ? EndpointsOf<Routes, G[K]>
          : Tree<Routes, G[K] & string, [...Depth, unknown]>;
      }
    : never;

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
export type ToFetchdts<Routes> = Tree<Routes, keyof Routes & string, []>;
