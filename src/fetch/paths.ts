/**
 * The segments of a path, without the empty segment of a trailing slash.
 *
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
 * The rou3 paths of a route map as a tree of segments: a static segment is keyed `/segment`, the
 * others by `Keys`, and a leaf holds the paths ending there.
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
 * The route paths of a {@link PathTree} matching concrete segments, one entry per tree node in
 * the order rou3 tries them: static before dynamic before wildcard, segment by segment, deeper
 * nodes of a branch before the next branch.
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
 * The methods a route of a route map is registered for: its `"~registered"` methods, else `"*"`
 * for every method.
 *
 * @example
 * type R = Registered<{ GET: RouteOperation; "~registered": "GET" | "PUT" }>; // "GET" | "PUT"
 */
export type Registered<Methods> = Methods extends { readonly "~registered": infer R } ? R : "*";

/**
 * `true` for a 2xx status or `default`.
 *
 * @example
 * type Ok = IsSuccess<201>; // true
 */
export type IsSuccess<Status> = Status extends "default"
  ? true
  : `${Status & number}` extends `2${string}`
    ? true
    : false;
