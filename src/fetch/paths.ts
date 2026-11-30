/**
 * The segments of a path, without the empty segment of a trailing slash.
 *
 * @internal
 * @example
 * type S = Segments<"/projects/:id/">; // ["projects", ":id"]
 */
export type Segments<Path extends string> = Path extends `/${infer Head}/${infer Rest}`
  ? [Head, ...Segments<`/${Rest}`>]
  : Path extends `/${infer Last}`
    ? Last extends ""
      ? []
      : [Last]
    : [];

type Special = ":" | "*" | "(" | ")" | "{" | "}" | "\\" | "?" | "+";

type NonName = Special | "." | "-" | "~" | "@" | "!" | "$" | "," | ";" | "=" | "'" | "%" | "&";

type IsName<N extends string> = N extends "" | `${string}${NonName}${string}` ? false : true;

/** The route with every `{...}` group expanded, an optional one with and without its text. */
type ExpandGroups<Path extends string> = Path extends `${infer Head}{${infer Body}}${infer Tail}`
  ? Tail extends `?${infer Rest}`
    ? ExpandGroups<`${Head}${Body}${Rest}`> | ExpandGroups<`${Head}${Rest}`>
    : ExpandGroups<`${Head}${Body}${Tail}`>
  : Path;

type CatchAll<Segment extends string> = Segment extends "*" | "**" | `**:${string}`
  ? true
  : Segment extends `:${infer N}${"+" | "*" | "(.*)"}`
    ? IsName<N>
    : false;

type PlainSegment<Segment extends string> = Segment extends `:${infer N}${"?" | "+" | "*" | "(.*)"}`
  ? IsName<N>
  : Segment extends `**:${infer N}`
    ? IsName<N>
    : Segment extends `:${infer N}`
      ? IsName<N>
      : Segment extends "*" | "**"
        ? true
        : Segment extends `${string}${Special}${string}`
          ? false
          : true;

/** The variants of one segment, each with its leading `/`, `""` for a segment left out. */
type SegmentVariants<Segment extends string> = Segment extends `:${infer N}?`
  ? `/:${N}` | ""
  : Segment extends `:${infer N}+`
    ? `/**:${N}`
    : Segment extends `:${infer N}*`
      ? `/**:${N}` | ""
      : Segment extends "*" | `:${string}(.*)`
        ? "/**"
        : `/${Segment}`;

type JoinVariants<Segs> = Segs extends [infer Head extends string, ...infer Rest]
  ? PlainSegment<Head> extends false
    ? Head extends `${string}*${string}`
      ? "/**"
      : `/${Head}${JoinVariants<Rest>}`
    : CatchAll<Head> extends true
      ? Rest extends []
        ? SegmentVariants<Head>
        : "/**"
      : `${SegmentVariants<Head>}${JoinVariants<Rest>}`
  : "";

type OpaqueSegments<Segs> = Segs extends [infer Head extends string, ...infer Rest]
  ? PlainSegment<Head> extends false
    ? true
    : CatchAll<Head> extends true
      ? Rest extends []
        ? false
        : true
      : OpaqueSegments<Rest>
  : false;

type Rooted<Variant extends string> = Variant extends "" ? "/" : Variant;

/**
 * The paths of the rou3 nodes a route lands on, in rou3 syntax: a `{...}?` group with and without its text, `:name?` with and without its segment, `:name+` as `**:name`, `:name*` as `**:name` and without its segment, and `*` and `:name(.*)` (nitro's `[...name]`) as `**`. A segment matched from the end of the path, after a catch-all, or one rou3 matches by a regex (a constraint, an unnamed capture, several captures or a `*` in one segment) leaves the rest of the route a catch-all.
 *
 * @internal
 * @example
 * type Nodes = RouteNodes<"/a/:id?">; // "/a" | "/a/:id"
 */
export type RouteNodes<Path extends string> = Path extends `${string}${Special}${string}`
  ? ExpandGroups<Path> extends infer Variant extends string
    ? Variant extends unknown
      ? Rooted<JoinVariants<Segments<Variant>>>
      : never
    : never
  : Path;

/**
 * `true` for a route a concrete path may or may not reach, since types cannot tell. That is a route rou3 matches by a regex (a constraint, an unnamed capture, several captures or a `*` in one segment), or one with segments after a catch-all, which rou3 matches from the end of the path.
 *
 * @internal
 * @example
 * type Opaque = IsOpaqueRoute<"/u/:id(\\d+)">; // true
 */
export type IsOpaqueRoute<Path extends string> = Path extends `${string}${Special}${string}`
  ? true extends (
      ExpandGroups<Path> extends infer Variant extends string
        ? Variant extends unknown
          ? OpaqueSegments<Segments<Variant>>
          : never
        : never
    )
    ? true
    : false
  : false;

/** `true` for a route {@link RouteNodes} may change, `false` for one it keeps as it is. */
type MayExpand<Path extends string> = Path extends `${string}${"?" | "+" | "{"}${string}`
  ? true
  : Path extends `${string}*${string}`
    ? Path extends `${infer Before}**${infer After}`
      ? Before extends `${string}*${string}`
        ? true
        : After extends ""
          ? false
          : After extends `:${infer Name}`
            ? Name extends `${string}${"/" | "*"}${string}`
              ? true
              : false
            : true
      : true
    : false;

type Expanding<Routes> = {
  [Path in keyof Routes & string]: MayExpand<Path> extends true ? Path : never;
}[keyof Routes & string];

/**
 * The routes of a route map whose rou3 nodes differ from their path, keyed by the paths of those nodes, see {@link RouteNodes}. Routes sharing a node share its key.
 *
 * @example
 * type Nodes = RouteNodeMap<{ "/a/:id?": R; "/b": R }>; // { "/a": "/a/:id?"; "/a/:id": "/a/:id?" }
 */
export type RouteNodeMap<Routes> = {
  [Path in Expanding<Routes> as RouteNodes<Path>]: Path;
};

/**
 * The paths of the rou3 nodes the routes of a route map land on, see {@link RouteNodes}.
 *
 * @example
 * type Paths = RouteNodePaths<{ "/a/:id?": R; "/b": R }>; // "/a" | "/a/:id" | "/b"
 */
export type RouteNodePaths<Routes> =
  | Exclude<keyof Routes & string, Expanding<Routes>>
  | (keyof RouteNodeMap<Routes> & string);

/**
 * The routes of a route map landing on the rou3 nodes `Node` names, see {@link RouteNodes}.
 *
 * @example
 * type Routes = NodeRoutes<{ "/a/:id?": R; "/a": R }, "/a">; // "/a/:id?" | "/a"
 */
export type NodeRoutes<Routes, Node> =
  | Extract<Node, Exclude<keyof Routes, Expanding<Routes>>>
  | RouteNodeMap<Routes>[Node & keyof RouteNodeMap<Routes>];

/**
 * The routes of a route map some path may or may not reach, see {@link IsOpaqueRoute}.
 *
 * @example
 * type Opaque = OpaqueRoutes<{ "/u/:id(\\d+)": R; "/u/me": R }>; // "/u/:id(\\d+)"
 */
export type OpaqueRoutes<Routes> = {
  [Path in keyof Routes & string]: IsOpaqueRoute<Path> extends true ? Path : never;
}[keyof Routes & string];

/**
 * The keys a {@link PathTree} uses for its non-static children.
 *
 * @example
 * interface Keys extends PathTreeKeys { leaf: ""; dynamic: ":"; wildcard: "**"; namedWildcard: "**:" }
 */
export interface PathTreeKeys {
  readonly leaf: PropertyKey;
  readonly dynamic: PropertyKey;
  readonly wildcard: PropertyKey;
  readonly namedWildcard: PropertyKey;
}

type SegmentKey<Segment, Keys extends PathTreeKeys> = Segment extends "**"
  ? Keys["wildcard"]
  : Segment extends `**:${string}`
    ? Keys["namedWildcard"]
    : Segment extends `${string}${":" | "*" | "(" | "{"}${string}`
      ? Keys["dynamic"]
      : `/${Segment & string}`;

type ChildKey<Path extends string, Depth extends unknown[], Keys extends PathTreeKeys> =
  Segments<Path> extends { length: Depth["length"] }
    ? Keys["leaf"]
    : SegmentKey<Segments<Path>[Depth["length"]], Keys>;

/** Groups paths by their child key at `Depth`: paths sharing a key become one union value. */
type Group<Paths extends string, Depth extends unknown[], Keys extends PathTreeKeys> = {
  [Path in Paths as ChildKey<Path, Depth, Keys>]: Path;
};

/**
 * The rou3 paths of a route map as a tree of segments: a static segment is keyed `/segment`, the others by `Keys`, and a leaf holds the paths ending there.
 *
 * @example
 * type T = PathTree<"/a" | "/a/:id", Keys>; // { "/a": { "": "/a"; ":": { "": "/a/:id" } } }
 */
export type PathTree<
  Paths extends string,
  Keys extends PathTreeKeys,
  Depth extends unknown[] = [],
> =
  Group<Paths, Depth, Keys> extends infer G
    ? {
        [K in keyof G]: K extends Keys["leaf"]
          ? G[K]
          : PathTree<G[K] & string, Keys, [...Depth, unknown]>;
      }
    : never;

type LeafOf<Node, Keys extends PathTreeKeys> = Keys["leaf"] extends keyof Node
  ? Node[Keys["leaf"]]
  : never;

/**
 * The route paths of a {@link PathTree} matching concrete segments, one entry per tree node in the order rou3 tries them: static before dynamic before wildcard, segment by segment, deeper nodes of a branch before the next branch.
 *
 * @example
 * type M = Matches<PathTree<"/a/b" | "/a/:id", Keys>, ["a", "b"], Keys>; // ["/a/b", "/a/:id"]
 */
export type Matches<Node, Segs, Keys extends PathTreeKeys> = Segs extends [
  infer Head extends string,
  ...infer Rest,
]
  ? [
      ...(`/${Head}` extends keyof Node ? Matches<Node[`/${Head}`], Rest, Keys> : []),
      ...(Keys["dynamic"] extends keyof Node ? Matches<Node[Keys["dynamic"]], Rest, Keys> : []),
      ...(Keys["namedWildcard"] extends keyof Node
        ? [LeafOf<Node[Keys["namedWildcard"]], Keys>]
        : []),
      ...(Keys["wildcard"] extends keyof Node ? [LeafOf<Node[Keys["wildcard"]], Keys>] : []),
    ]
  : [
      ...(Keys["leaf"] extends keyof Node ? [Node[Keys["leaf"]]] : []),
      ...(Keys["wildcard"] extends keyof Node ? [LeafOf<Node[Keys["wildcard"]], Keys>] : []),
    ];

/**
 * The methods a route of a route map is registered for: its `"~registered"` methods, else `"*"` for every method.
 *
 * @example
 * type R = Registered<{ GET: RouteOperation; "~registered": "GET" | "PUT" }>; // "GET" | "PUT"
 */
export type Registered<Methods> = Methods extends { readonly "~registered": infer R } ? R : "*";

/**
 * The statuses a response has no body for, as fetch and ofetch read them.
 *
 * @example
 * type Empty = NullBodyStatus; // 204 | 205 | 304
 */
export type NullBodyStatus = 204 | 205 | 304;

/**
 * The redirect statuses fetch follows by default, as the Fetch standard lists them. A call resolves to the target's response, or to the redirect itself without `Location`, with `redirect: "manual"`, or over a transport that does not follow redirects. A browser gives an opaque redirect for `redirect: "manual"`.
 *
 * @internal
 * @example
 * type Followed = RedirectStatus; // 301 | 302 | 303 | 307 | 308
 */
export type RedirectStatus = 301 | 302 | 303 | 307 | 308;

/**
 * `true` for `default` and a status below 400, which ofetch resolves a call with instead of throwing.
 *
 * @internal
 * @example
 * type Resolves = IsResolved<302>; // true
 */
export type IsResolved<Status> = Status extends "default"
  ? true
  : `${Status & number}` extends `${1 | 2 | 3}${string}`
    ? true
    : false;
