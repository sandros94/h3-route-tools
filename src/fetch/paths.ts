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

/**
 * The paths of the rou3 nodes a route lands on, in rou3 syntax: a `{...}?` group with and without its text, `:name?` with and without its segment, `:name+` as `**:name`, `:name*` as `**:name` and without its segment, and `*` and `:name(.*)` (nitro's `[...name]`) as `**`. A segment matched from the end of the path, after a catch-all, or one rou3 matches by a regex (a constraint, an unnamed capture, several captures or a `*` in one segment) leaves the rest of the route a catch-all.
 *
 * @internal
 * @example
 * type Nodes = RouteNodes<"/a/:id?">; // "/a" | "/a/:id"
 */
export type RouteNodes<Path extends string> = Path extends `${string}${SyntaxChar}${string}`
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
export type IsOpaqueRoute<Path extends string> = Path extends `${string}${SyntaxChar}${string}`
  ? true extends (
      ExpandGroups<Path> extends infer Variant extends string
        ? Variant extends unknown
          ? HasOpaqueSegment<Segments<Variant>>
          : never
        : never
    )
    ? true
    : false
  : false;

/**
 * The paths of the rou3 nodes the routes of a route map land on, see {@link RouteNodes}.
 *
 * @example
 * type Paths = RouteNodePaths<{ "/a/:id?": R; "/b": R }>; // "/a" | "/a/:id" | "/b"
 */
export type RouteNodePaths<Routes> =
  | Exclude<keyof Routes & string, ExpandingRoutes<Routes>>
  | (keyof RouteNodeMap<Routes> & string);

/**
 * The routes of a route map landing on the rou3 nodes `Node` names, see {@link RouteNodes}.
 *
 * @example
 * type Routes = NodeRoutes<{ "/a/:id?": R; "/a": R }, "/a">; // "/a/:id?" | "/a"
 */
export type NodeRoutes<Routes, Node> =
  | Extract<Node, Exclude<keyof Routes, ExpandingRoutes<Routes>>>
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
  // paths sharing a child key at `Depth` become one union value
  {
    [
      Path in Paths as Segments<Path> extends { length: Depth["length"] }
        ? Keys["leaf"]
        : SegmentKey<Segments<Path>[Depth["length"]], Keys>
    ]: Path;
  } extends infer Groups
    ? {
        [K in keyof Groups]: K extends Keys["leaf"]
          ? Groups[K]
          : PathTree<Groups[K] & string, Keys, [...Depth, unknown]>;
      }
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
 * The body a response of `Status` to a `Method` request resolves to: none for a {@link NullBodyStatus} or a HEAD request, `unknown` for a {@link RedirectStatus}, which may resolve to the redirect itself or to its target's response, else `Body`.
 *
 * @example
 * type None = ResponseBody<204, Issue, "GET">; // undefined
 */
export type ResponseBody<Status, Body, Method> = Status extends NullBodyStatus
  ? undefined
  : [Method] extends ["HEAD"]
    ? undefined
    : Status extends RedirectStatus
      ? unknown
      : Body;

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

/**
 * The path a call of a route pattern sends, each `:name` segment filled with its param: a literal value as sent, a value of a wider type (`string`, `number`) as a hole (`${string}`), and a literal that encoding changes as a segment no static one matches. The pattern itself when it holds other syntax or misses a param.
 *
 * @example
 * type Sent = FilledPath<"/c/:sku", { sku: "mug" }>; // "/c/mug"
 */
export type FilledPath<Path extends string, Params> = [
  FilledSegments<Segments<Path>, Params>,
] extends [never]
  ? Path
  : Rooted<FilledSegments<Segments<Path>, Params>>;

// #region internal

type FilledSegments<Segs, Params> = Segs extends [infer Head extends string, ...infer Rest]
  ? `/${FilledSegment<Head, Params>}${FilledSegments<Rest, Params>}`
  : "";

type FilledSegment<Segment extends string, Params> = Segment extends `:${infer Name}`
  ? IsName<Name> extends true
    ? Name extends keyof Params
      ? ParamSegment<Exclude<Params[Name], undefined>, Name>
      : never
    : never
  : Segment extends `${string}${SyntaxChar}${string}`
    ? never
    : Segment;

/** A param value as the segment it fills: `encodeURIComponent` keeps a literal free of `EncodedChar` as is. */
type ParamSegment<Value, Name extends string> = Value extends string | number | bigint | boolean
  ? string extends Value
    ? string
    : number extends Value
      ? `${number}`
      : `${Value}` extends `${string}${EncodedChar}${string}`
        ? `:${Name}`
        : `${Value}`
  : string;

type EncodedChar =
  | " "
  | '"'
  | "#"
  | "$"
  | "%"
  | "&"
  | "+"
  | ","
  | "/"
  | ":"
  | ";"
  | "<"
  | "="
  | ">"
  | "?"
  | "@"
  | "["
  | "\\"
  | "]"
  | "^"
  | "`"
  | "{"
  | "|"
  | "}";

/**
 * The routes of a route map whose rou3 nodes differ from their path, keyed by the paths of those nodes, see {@link RouteNodes}. Routes sharing a node share its key.
 *
 * @example
 * type Nodes = RouteNodeMap<{ "/a/:id?": R; "/b": R }>; // { "/a": "/a/:id?"; "/a/:id": "/a/:id?" }
 */
type RouteNodeMap<Routes> = {
  [Path in ExpandingRoutes<Routes> as RouteNodes<Path>]: Path;
};

type SyntaxChar = ":" | "*" | "(" | ")" | "{" | "}" | "\\" | "?" | "+";

type IsName<N extends string> = N extends
  | ""
  | `${string}${SyntaxChar | "." | "-" | "~" | "@" | "!" | "$" | "," | ";" | "=" | "'" | "%" | "&"}${string}`
  ? false
  : true;

/** The route with every `{...}` group expanded, an optional one with and without its text. */
type ExpandGroups<Path extends string> = Path extends `${infer Head}{${infer Body}}${infer Tail}`
  ? Tail extends `?${infer Rest}`
    ? ExpandGroups<`${Head}${Body}${Rest}`> | ExpandGroups<`${Head}${Rest}`>
    : ExpandGroups<`${Head}${Body}${Tail}`>
  : Path;

type IsCatchAll<Segment extends string> = Segment extends "*" | "**" | `**:${string}`
  ? true
  : Segment extends `:${infer N}${"+" | "*" | "(.*)"}`
    ? IsName<N>
    : false;

type IsPlainSegment<Segment extends string> =
  Segment extends `:${infer N}${"?" | "+" | "*" | "(.*)"}`
    ? IsName<N>
    : Segment extends `**:${infer N}`
      ? IsName<N>
      : Segment extends `:${infer N}`
        ? IsName<N>
        : Segment extends "*" | "**"
          ? true
          : Segment extends `${string}${SyntaxChar}${string}`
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
  ? IsPlainSegment<Head> extends false
    ? Head extends `${string}*${string}`
      ? "/**"
      : `/${Head}${JoinVariants<Rest>}`
    : IsCatchAll<Head> extends true
      ? Rest extends []
        ? SegmentVariants<Head>
        : "/**"
      : `${SegmentVariants<Head>}${JoinVariants<Rest>}`
  : "";

type HasOpaqueSegment<Segs> = Segs extends [infer Head extends string, ...infer Rest]
  ? IsPlainSegment<Head> extends false
    ? true
    : IsCatchAll<Head> extends true
      ? Rest extends []
        ? false
        : true
      : HasOpaqueSegment<Rest>
  : false;

type Rooted<Variant extends string> = Variant extends "" ? "/" : Variant;

/** The routes of a route map whose rou3 nodes {@link RouteNodes} may change from their path. */
type ExpandingRoutes<Routes> = {
  [Path in keyof Routes & string]: Path extends `${string}${"?" | "+" | "{"}${string}`
    ? Path
    : Path extends `${string}*${string}`
      ? Path extends `${infer Before}**${infer After}`
        ? Before extends `${string}*${string}`
          ? Path
          : After extends ""
            ? never
            : After extends `:${infer Name}`
              ? Name extends `${string}${"/" | "*"}${string}`
                ? Path
                : never
              : Path
        : Path
      : never;
}[keyof Routes & string];

type SegmentKey<Segment, Keys extends PathTreeKeys> = Segment extends "**"
  ? Keys["wildcard"]
  : Segment extends `**:${string}`
    ? Keys["namedWildcard"]
    : Segment extends `${string}${":" | "*" | "(" | "{"}${string}`
      ? Keys["dynamic"]
      : `/${Segment & string}`;

type LeafOf<Node, Keys extends PathTreeKeys> = Keys["leaf"] extends keyof Node
  ? Node[Keys["leaf"]]
  : never;

// #endregion
