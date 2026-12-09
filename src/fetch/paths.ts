/**
 * The segments of a path, without the empty segment of a trailing slash.
 *
 * @internal
 * @example
 * type S = Segments<"/projects/:id/">; // ["projects", ":id"]
 */
export type Segments<TPath extends string> = TPath extends `/${infer Head}/${infer Rest}`
  ? [Head, ...Segments<`/${Rest}`>]
  : TPath extends `/${infer Last}`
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
export type RouteNodes<TPath extends string> = TPath extends `${string}${SyntaxChar}${string}`
  ? ExpandGroups<TPath> extends infer Variant extends string
    ? Variant extends unknown
      ? Rooted<JoinVariants<Segments<Variant>>>
      : never
    : never
  : TPath;

/**
 * `true` for a route a concrete path may or may not reach, since types cannot tell. That is a route rou3 matches by a regex (a constraint, an unnamed capture, several captures or a `*` in one segment), or one with segments after a catch-all, which rou3 matches from the end of the path.
 *
 * @internal
 * @example
 * type Opaque = IsOpaqueRoute<"/u/:id(\\d+)">; // true
 */
export type IsOpaqueRoute<TPath extends string> = TPath extends `${string}${SyntaxChar}${string}`
  ? true extends (
      ExpandGroups<TPath> extends infer Variant extends string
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
export type RouteNodePaths<TRoutes> =
  | Exclude<keyof TRoutes & string, ExpandingRoutes<TRoutes>>
  | (keyof RouteNodeMap<TRoutes> & string);

/**
 * The routes of a route map landing on the rou3 nodes `TNode` names, see {@link RouteNodes}.
 *
 * @example
 * type Routes = NodeRoutes<{ "/a/:id?": R; "/a": R }, "/a">; // "/a/:id?" | "/a"
 */
export type NodeRoutes<TRoutes, TNode> =
  | Extract<TNode, Exclude<keyof TRoutes, ExpandingRoutes<TRoutes>>>
  | RouteNodeMap<TRoutes>[TNode & keyof RouteNodeMap<TRoutes>];

/**
 * The routes of a route map some path may or may not reach, see {@link IsOpaqueRoute}.
 *
 * @example
 * type Opaque = OpaqueRoutes<{ "/u/:id(\\d+)": R; "/u/me": R }>; // "/u/:id(\\d+)"
 */
export type OpaqueRoutes<TRoutes> = {
  [Path in keyof TRoutes & string]: IsOpaqueRoute<Path> extends true ? Path : never;
}[keyof TRoutes & string];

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
 * The rou3 paths of a route map as a tree of segments: a static segment is keyed `/segment`, the others by `TKeys`, and a leaf holds the paths ending there.
 *
 * @example
 * type T = PathTree<"/a" | "/a/:id", Keys>; // { "/a": { "": "/a"; ":": { "": "/a/:id" } } }
 */
export type PathTree<
  TPaths extends string,
  TKeys extends PathTreeKeys,
  TDepth extends unknown[] = [],
> =
  // paths sharing a child key at `Depth` become one union value
  {
    [
      Path in TPaths as Segments<Path> extends { length: TDepth["length"] }
        ? TKeys["leaf"]
        : SegmentKey<Segments<Path>[TDepth["length"]], TKeys>
    ]: Path;
  } extends infer Groups
    ? {
        [K in keyof Groups]: K extends TKeys["leaf"]
          ? Groups[K]
          : PathTree<Groups[K] & string, TKeys, [...TDepth, unknown]>;
      }
    : never;

/**
 * The route paths of a {@link PathTree} matching concrete segments, one entry per tree node in the order rou3 tries them: static before dynamic before wildcard, segment by segment, deeper nodes of a branch before the next branch.
 *
 * @example
 * type M = MatchingRoutes<PathTree<"/a/b" | "/a/:id", Keys>, ["a", "b"], Keys>; // ["/a/b", "/a/:id"]
 */
export type MatchingRoutes<TNode, TSegments, TKeys extends PathTreeKeys> = TSegments extends [
  infer Head extends string,
  ...infer Rest,
]
  ? [
      ...(`/${Head}` extends keyof TNode ? MatchingRoutes<TNode[`/${Head}`], Rest, TKeys> : []),
      ...(TKeys["dynamic"] extends keyof TNode
        ? MatchingRoutes<TNode[TKeys["dynamic"]], Rest, TKeys>
        : []),
      ...(TKeys["namedWildcard"] extends keyof TNode
        ? [LeafOf<TNode[TKeys["namedWildcard"]], TKeys>]
        : []),
      ...(TKeys["wildcard"] extends keyof TNode ? [LeafOf<TNode[TKeys["wildcard"]], TKeys>] : []),
    ]
  : [
      ...(TKeys["leaf"] extends keyof TNode ? [TNode[TKeys["leaf"]]] : []),
      ...(TKeys["wildcard"] extends keyof TNode ? [LeafOf<TNode[TKeys["wildcard"]], TKeys>] : []),
    ];

/**
 * The methods a route of a route map is registered for: its `"~registered"` methods, else `"*"` for every method.
 *
 * @example
 * type R = RegisteredMethods<{ GET: RouteOperation; "~registered": "GET" | "PUT" }>; // "GET" | "PUT"
 */
export type RegisteredMethods<TMethods> = TMethods extends { readonly "~registered": infer R }
  ? R
  : "*";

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
 * The body a response of `TStatus` to a `TMethod` request resolves to: none for a {@link NullBodyStatus} or a HEAD request, `unknown` for a {@link RedirectStatus}, which may resolve to the redirect itself or to its target's response, else `TBody`.
 *
 * @example
 * type None = ResponseBody<204, Issue, "GET">; // undefined
 */
export type ResponseBody<TStatus, TBody, TMethod> = TStatus extends NullBodyStatus
  ? undefined
  : [TMethod] extends ["HEAD"]
    ? undefined
    : TStatus extends RedirectStatus
      ? unknown
      : TBody;

/**
 * `true` for `default` and a status below 400, which ofetch resolves a call with instead of throwing.
 *
 * @internal
 * @example
 * type Resolves = IsResolved<302>; // true
 */
export type IsResolved<TStatus> = TStatus extends "default"
  ? true
  : `${TStatus & number}` extends `${1 | 2 | 3}${string}`
    ? true
    : false;

/**
 * The path a call of a route pattern sends, each `:name` segment filled with its param: a literal value as sent, a value of a wider type (`string`, `number`) as a hole (`${string}`), and a literal holding `%` or a separator, whose encoding the server keeps, as a segment no static one matches. The pattern itself when it holds other syntax or misses a param.
 *
 * @example
 * type Sent = FilledPath<"/c/:sku", { sku: "mug" }>; // "/c/mug"
 */
export type FilledPath<TPath extends string, TParams> = [
  FilledSegments<Segments<TPath>, TParams>,
] extends [never]
  ? TPath
  : Rooted<FilledSegments<Segments<TPath>, TParams>>;

// #region internal

type FilledSegments<TSegments, TParams> = TSegments extends [
  infer Head extends string,
  ...infer Rest,
]
  ? `/${FilledSegment<Head, TParams>}${FilledSegments<Rest, TParams>}`
  : "";

type FilledSegment<TSegment extends string, TParams> = TSegment extends `:${infer Name}`
  ? IsName<Name> extends true
    ? Name extends keyof TParams
      ? ParamSegment<Exclude<TParams[Name], undefined>, Name>
      : never
    : never
  : TSegment extends `${string}${SyntaxChar}${string}`
    ? never
    : TSegment;

/**
 * A param value as the segment it fills. A literal reaches the static segment of its own text, as h3 decodes the escapes `encodeURIComponent` needlessly adds and rou3 keys static text percent-encoded, unless it holds an `EncodedChar`.
 */
type ParamSegment<TValue, TName extends string> = TValue extends string | number | bigint | boolean
  ? string extends TValue
    ? string
    : number extends TValue
      ? `${number}`
      : `${TValue}` extends `${string}${EncodedChar}${string}`
        ? `:${TName}`
        : `${TValue}`
  : string;

/** The characters whose `encodeURIComponent` escape the server keeps while a static route keeps them as written: `%`, and the separators a param value cannot hold. */
type EncodedChar = "%" | "/" | "\\";

/**
 * The routes of a route map whose rou3 nodes differ from their path, keyed by the paths of those nodes, see {@link RouteNodes}. Routes sharing a node share its key.
 *
 * @example
 * type Nodes = RouteNodeMap<{ "/a/:id?": R; "/b": R }>; // { "/a": "/a/:id?"; "/a/:id": "/a/:id?" }
 */
type RouteNodeMap<TRoutes> = {
  [Path in ExpandingRoutes<TRoutes> as RouteNodes<Path>]: Path;
};

type SyntaxChar = ":" | "*" | "(" | ")" | "{" | "}" | "\\" | "?" | "+";

type IsName<TName extends string> = TName extends
  | ""
  | `${string}${SyntaxChar | "." | "-" | "~" | "@" | "!" | "$" | "," | ";" | "=" | "'" | "%" | "&"}${string}`
  ? false
  : true;

/** The route with every `{...}` group expanded, an optional one with and without its text. */
type ExpandGroups<TPath extends string> = TPath extends `${infer Head}{${infer Body}}${infer Tail}`
  ? Tail extends `?${infer Rest}`
    ? ExpandGroups<`${Head}${Body}${Rest}`> | ExpandGroups<`${Head}${Rest}`>
    : ExpandGroups<`${Head}${Body}${Tail}`>
  : TPath;

type IsCatchAll<TSegment extends string> = TSegment extends "*" | "**" | `**:${string}`
  ? true
  : TSegment extends `:${infer N}${"+" | "*" | "(.*)"}`
    ? IsName<N>
    : false;

type IsPlainSegment<TSegment extends string> =
  TSegment extends `:${infer N}${"?" | "+" | "*" | "(.*)"}`
    ? IsName<N>
    : TSegment extends `**:${infer N}`
      ? IsName<N>
      : TSegment extends `:${infer N}`
        ? IsName<N>
        : TSegment extends "*" | "**"
          ? true
          : TSegment extends `${string}${SyntaxChar}${string}`
            ? false
            : true;

/** The variants of one segment, each with its leading `/`, `""` for a segment left out. */
type SegmentVariants<TSegment extends string> = TSegment extends `:${infer N}?`
  ? `/:${N}` | ""
  : TSegment extends `:${infer N}+`
    ? `/**:${N}`
    : TSegment extends `:${infer N}*`
      ? `/**:${N}` | ""
      : TSegment extends "*" | `:${string}(.*)`
        ? "/**"
        : `/${TSegment}`;

type JoinVariants<TSegments> = TSegments extends [infer Head extends string, ...infer Rest]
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

type HasOpaqueSegment<TSegments> = TSegments extends [infer Head extends string, ...infer Rest]
  ? IsPlainSegment<Head> extends false
    ? true
    : IsCatchAll<Head> extends true
      ? Rest extends []
        ? false
        : true
      : HasOpaqueSegment<Rest>
  : false;

type Rooted<TVariant extends string> = TVariant extends "" ? "/" : TVariant;

/** The routes of a route map whose rou3 nodes {@link RouteNodes} may change from their path. */
type ExpandingRoutes<TRoutes> = {
  [Path in keyof TRoutes & string]: Path extends `${string}${"?" | "+" | "{"}${string}`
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
}[keyof TRoutes & string];

type SegmentKey<TSegment, TKeys extends PathTreeKeys> = TSegment extends "**"
  ? TKeys["wildcard"]
  : TSegment extends `**:${string}`
    ? TKeys["namedWildcard"]
    : TSegment extends `${string}${":" | "*" | "(" | "{"}${string}`
      ? TKeys["dynamic"]
      : `/${TSegment & string}`;

type LeafOf<TNode, TKeys extends PathTreeKeys> = TKeys["leaf"] extends keyof TNode
  ? TNode[TKeys["leaf"]]
  : never;

// #endregion
