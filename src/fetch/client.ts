import type { HTTPMethod } from "h3";
import { ofetch } from "ofetch";
import type { $Fetch, FetchOptions, FetchResponse, MappedResponseType, ResponseType } from "ofetch";
import { addRoute, createRouter, findRoute } from "rou3";
import type { RouterContext } from "rou3";

import type { MethodName } from "../endpoint.ts";
import type { ForbiddenMethod } from "../_internal/types.ts";
import type { UnhandledErrorWire } from "../wire.ts";
import type {
  IsResolved,
  Matches,
  OpaqueRoutes,
  NodeRoutes,
  NullBodyStatus,
  PathTree,
  RedirectStatus,
  Registered,
  RouteNodePaths,
  Segments,
} from "./paths.ts";
import { encodeLiteral, readRoute } from "./route-pattern.ts";
import type { RouteCapture, RouteSegment } from "./route-pattern.ts";

interface ClientKeys {
  readonly leaf: "";
  readonly dynamic: ":";
  readonly wildcard: "**";
  readonly namedWildcard: "**:";
}

type Tree<Routes> = PathTree<RouteNodePaths<Routes>, ClientKeys>;

type Named<Routes, Paths, Method> = Paths extends keyof Routes
  ? Method extends Registered<Routes[Paths]>
    ? Paths
    : never
  : never;

type CatchAll<Routes, Paths> = Paths extends keyof Routes
  ? "*" extends Registered<Routes[Paths]>
    ? Paths
    : never
  : never;

/**
 * The routes of one rou3 node a request reaches: those registered for one of `Methods`, else those registered for every method.
 */
type Reaching<Routes, Paths, Methods> =
  Named<Routes, Paths, Methods> extends infer Named
    ? [Named] extends [never]
      ? CatchAll<Routes, Paths>
      : Named
    : never;

/** The methods whose routes a `Method` request reaches: GET's too for HEAD. */
type Lookup<Method> = [Method] extends ["HEAD"] ? "HEAD" | "GET" : Method;

/**
 * The operation a route answers `Method` with: its own, the GET one for a HEAD it declares no operation for (none when the route is registered for HEAD, which a HEAD handler answers), else its method-less one.
 */
type OperationOf<Methods, Method> = Method extends keyof Methods
  ? Methods[Method]
  : Method extends "HEAD"
    ? "HEAD" extends Registered<Methods>
      ? never
      : OperationOf<Methods, "GET">
    : "*" extends keyof Methods
      ? Methods["*" & keyof Methods]
      : never;

type Answering<Routes, Paths, Method> = Paths extends keyof Routes
  ? [OperationOf<Routes[Paths], Method>] extends [never]
    ? never
    : Paths
  : never;

/**
 * The routes of the first node in the matching list a request for one of `Methods` reaches, `never` when that node holds a route the path may or may not match.
 */
type FirstReaching<Routes, List, Methods> = List extends [infer Head, ...infer Rest]
  ? Reaching<Routes, Head, Methods> extends infer Found
    ? [Found] extends [never]
      ? FirstReaching<Routes, Rest, Methods>
      : [Extract<Found, OpaqueRoutes<Routes>>] extends [never]
        ? Found
        : never
    : never
  : never;

/**
 * The routes the path may or may not match in the first node of the matching list a request for one of `Methods` reaches, `never` when that node holds none.
 */
type Blocking<Routes, List, Methods> = List extends [infer Head, ...infer Rest]
  ? Reaching<Routes, Head, Methods> extends infer Found
    ? [Found] extends [never]
      ? Blocking<Routes, Rest, Methods>
      : Extract<Found, OpaqueRoutes<Routes>>
    : never
  : never;

type Originals<Routes, List> = { [I in keyof List]: NodeRoutes<Routes, List[I]> };

// A segment type holding a single string, not a template with holes (`${string}`)
type IsLiteral<S extends string> = {} extends Record<S, 1> ? false : true;

/**
 * The route nodes of the static segments a segment type with holes may also be, under the nodes the path matches, as rou3 tries a static node before the dynamic one.
 */
type HoleNodes<Node, Segs> = Segs extends [infer Head extends string, ...infer Rest]
  ? | (IsLiteral<Head> extends true
        ? never
        : {
            [K in keyof Node]: K extends `/${infer S}`
              ? S extends Head
                ? Matches<Node[K], Rest, ClientKeys>[number]
                : never
              : never;
          }[keyof Node])
    | (`/${Head}` extends keyof Node ? HoleNodes<Node[`/${Head}`], Rest> : never)
    | (":" extends keyof Node ? HoleNodes<Node[":"], Rest> : never)
  : never;

/** The routes a request for one of `Methods` may reach through a hole of `Path` instead. */
type HoleRoutes<Routes, Path extends string, Methods> = Reaching<
  Routes,
  NodeRoutes<Routes, HoleNodes<Tree<Routes>, Segments<Path>>>,
  Methods
>;

type PathMatches<Routes, Path extends string> = Originals<
  Routes,
  Matches<Tree<Routes>, Segments<Path>, ClientKeys>
>;

/**
 * The route path a call reaches: the path itself when it is a route answering `Method` (and reached by a HEAD call for HEAD), else the route the matching list leads to, `never` when the node reached declares no operation for `Method` (a `405`).
 */
type RouteOf<Routes, Path extends string, Method> = [
  Answering<
    Routes,
    [Method] extends ["HEAD"] ? Reaching<Routes, Path, Lookup<Method>> : Path,
    Method
  >,
] extends [never]
  ? Answering<Routes, FirstReaching<Routes, PathMatches<Routes, Path>, Lookup<Method>>, Method>
  : Path;

/**
 * A method a call can send, in uppercase or lowercase: every h3 method but `CONNECT` and `TRACE`, which Fetch refuses to send.
 *
 * @example
 * const method: FetchMethodName = "query";
 */
export type FetchMethodName = Exclude<MethodName, ForbiddenMethod | Lowercase<ForbiddenMethod>>;

type MethodsAt<Routes, Path extends string> = {
  [M in Exclude<HTTPMethod, ForbiddenMethod>]: [RouteOf<Routes, Path, M>] extends [never]
    ? never
    : M;
}[Exclude<HTTPMethod, ForbiddenMethod>];

type Upper<M> = Uppercase<M & string>;

type Operation<Routes, Route, M> = Route extends keyof Routes
  ? OperationOf<Routes[Route], Upper<M>>
  : never;

type Part<Op, K extends string> = Op extends { readonly [P in K]: infer V } ? V : unknown;

type Channel<K extends string, V, Loose> = unknown extends V
  ? { [P in K]?: Loose }
  : {} extends V
    ? { [P in K]?: V }
    : { [P in K]: V };

/** The `query` of a call, and ofetch's `params`, its alias, typed alike but optional. */
type QueryOption<V> = Channel<"query", V, FetchOptions["query"]> & {
  params?: unknown extends V ? FetchOptions["query"] : V;
};

/**
 * A route path rou3 reads syntax from, which a call fills with `routerParams`, an empty one included.
 */
type Pattern = `${string}${":" | "*" | "(" | "{" | "\\"}${string}`;

// A call names the route itself, not a concrete path the route's pattern also fits as a type
type ParamsOption<Op, Route, Path> = [Route, Path] extends [Path, Route]
  ? [keyof Part<Op, "params">] extends [never]
    ? Path extends Pattern
      ? { routerParams: {} }
      : { routerParams?: never }
    : { routerParams: Part<Op, "params"> }
  : { routerParams?: never };

/** The media types ofetch sends a JSON value body as, or that take it. */
type JsonDefault = "application/json" | "application/*" | "*/*";

/** The media types a body value kind sets on its own: `FormData` and `URLSearchParams`. */
type ImpliedMedia = "multipart/form-data" | "application/x-www-form-urlencoded";

type ContentType<K> = K extends `${infer Type}/*`
  ? `${Type}/${string}`
  : (K & string) | `${K & string};${string}`;

/**
 * Headers a route does not declare, which reach it as sent: any value but `null` and `undefined` (sent as their text), `null` too when a declared literal takes it.
 */
type OpenHeaders<H> = { readonly [name: string]: {} | Extract<H[keyof H], null> };

/**
 * The `headers` of a call: an open record typing the declared headers and `Extra`, required when either requires a header, else a `Headers` instance too (any `HeadersInit` when neither types any header).
 */
type HeadersOption<Declared, Extra> = (
  unknown extends Declared ? Extra : Declared & Extra
) extends infer H
  ? {} extends H
    ? unknown extends Declared
      ? [keyof Extra] extends [never]
        ? { headers?: HeadersInit }
        : { headers?: (Flat<H> & OpenHeaders<H>) | Headers }
      : { headers?: (Flat<H> & OpenHeaders<H>) | Headers }
    : { headers: Flat<H> & OpenHeaders<H> }
  : never;

type BodyField<B> = undefined extends B ? { body?: B } : { body: B };

/**
 * The `body` and `headers` of a call sending `B` as the media type `K`: a JSON value is sent as ofetch sends it, a form class sets its own content type, any other media type needs its `content-type`.
 */
type MediaOption<K, B, Declared> = BodyField<B> &
  (K extends JsonDefault
    ? HeadersOption<Declared, { "content-type"?: ContentType<"application/json"> }>
    : K extends ImpliedMedia
      ? HeadersOption<Declared, { "content-type"?: never }>
      : HeadersOption<Declared, { "content-type": ContentType<K> }>);

type BodyOption<Op, M> =
  Upper<M> extends "GET" | "HEAD"
    ? { body?: never } & HeadersOption<Part<Op, "headers">, {}>
    : unknown extends Part<Op, "body">
      ? { body?: FetchOptions["body"] } & HeadersOption<Part<Op, "headers">, {}>
      : Part<Op, "body"> extends infer Bodies
        ? { [K in keyof Bodies]: MediaOption<K, Bodies[K], Part<Op, "headers">> }[keyof Bodies]
        : never;

type MethodOption<M> = Upper<M> extends "GET" ? { method?: M } : { method: M };

type BaseOptions = Omit<
  FetchOptions,
  | "method"
  | "params"
  | "query"
  | "headers"
  | "body"
  | "responseType"
  | "ignoreResponseError"
  | "parseResponse"
>;

type Flat<T> = { [K in keyof T]: T[K] };

type RouteOptions<Op, Route, Path, M> = MethodOption<M> &
  Flat<ParamsOption<Op, Route, Path> & QueryOption<Part<Op, "query">> & BodyOption<Op, M>>;

type LooseOptions = Pick<FetchOptions, "method" | "query" | "params" | "headers" | "body">;

/**
 * The options of a call reaching no operation: ofetch's own for a path no route matches or one a route may or may not match, which {@link PathInput} refuses, else a `method` the path answers.
 */
type UnmatchedOptions<Routes, Path extends string, M> =
  PathMatches<Routes, Path> extends infer List extends unknown[]
    ? List extends []
      ? LooseOptions
      : [Blocking<Routes, List, Lookup<Upper<M>>>] extends [never]
        ? MethodsAt<Routes, Path> extends infer A extends string
          ? { method: A | Lowercase<A> }
          : never
        : LooseOptions
    : never;

type CallOptions<
  Routes,
  Path extends string,
  M,
  R,
  E,
  Route = RouteOf<Routes, Path, Upper<M>>,
> = BaseOptions &
  ([Route] extends [never]
    ? UnmatchedOptions<Routes, Path, M>
    : RouteOptions<Operation<Routes, Route, M>, Route, Path, M>) & {
    responseType?: R;
    ignoreResponseError?: E;
  };

type CallArgs<Routes, Path extends string, M, R, E> =
  {} extends CallOptions<Routes, Path, M, R, E>
    ? [options?: CallOptions<Routes, Path, M, R, E>]
    : [options: CallOptions<Routes, Path, M, R, E>];

/**
 * The path of a call: a route path, or a concrete path some route matches, refused with a message when it holds a query or a fragment, when the route a `M` request reaches may or may not match it, or when a hole of its type (`${string}`) may also be a static segment of another route.
 */
type PathInput<Routes, Path extends string, M> = Path extends keyof Routes
  ? Path
  : Path extends `${string}${"?" | "#"}${string}`
    ? `${Path} holds a query or a fragment: pass the query as \`query\``
    : PathMatches<Routes, Path> extends infer List
      ? List extends []
        ? keyof Routes & string
        : Blocking<Routes, List, Lookup<Upper<M>>> extends infer Route extends string
          ? [Route] extends [never]
            ? HoleRoutes<Routes, Path, Lookup<Upper<M>>> extends infer Hole extends string
              ? [Hole] extends [never]
                ? Path
                : `'${Path}' may also reach '${Hole}': call the route with routerParams`
              : Path
            : `'${Path}' may or may not match '${Route}': call the route with routerParams`
          : Path
      : never;

type Body<Status, B, M, R extends ResponseType> = Status extends NullBodyStatus
  ? undefined
  : Upper<M> extends "HEAD"
    ? undefined
    : Status extends RedirectStatus
      ? unknown
      : R extends "json"
        ? B
        : MappedResponseType<R>;

type Declared<Op> = Op extends { readonly response: infer Res } ? Res : never;

/**
 * The error bodies a route answers with on its own: its operation's `errors`, and the `500` a throwing handler gets.
 */
type Implicit<Op> = (Op extends { readonly errors?: infer Errors } ? NonNullable<Errors> : {}) & {
  500: UnhandledErrorWire;
};

/** The responses a call receives: the declared ones, and with `E` the implicit ones they leave. */
type Responses<Op, E> = E extends true
  ? Declared<Op> & Omit<Implicit<Op>, keyof Declared<Op>>
  : Declared<Op>;

type Received<Op, E> = {
  [S in keyof Responses<Op, E>]: E extends true ? S : IsResolved<S> extends true ? S : never;
}[keyof Responses<Op, E>];

/** The body of each received status, `unknown` for a route declaring no success. */
type Data<Op, M, R extends ResponseType, E> = [Received<Op, E>] extends [never]
  ? Upper<M> extends "HEAD"
    ? undefined
    : unknown
  : {
      [S in Received<Op, E>]: Body<S, Responses<Op, E>[S], M, R>;
    }[Received<Op, E>];

/**
 * One response of a route as `$fetch.raw` resolves it: an ofetch `FetchResponse` whose `status` and `_data` are typed together.
 *
 * @example
 * const res: EndpointFetchResponse<201, Issue> = await $fetch.raw("/issues", { method: "POST", body });
 */
export type EndpointFetchResponse<Status, Data> = FetchResponse<Data> & {
  readonly status: Status extends number ? Status : number;
};

type Unredirected = { readonly redirected: false };

/**
 * The responses of an operation declaring a redirect status, told apart by Fetch's `redirected`. One not redirected is the operation's own: a declared status, or the redirect itself where the transport does not follow it (`0` for a browser's opaque redirect). A redirected one is the target's, of any status and body.
 */
type RedirectingRaw<Op, M, R extends ResponseType, E, Rd> =
  | {
      [S in Exclude<Received<Op, E>, RedirectStatus>]: EndpointFetchResponse<
        S,
        Body<S, Responses<Op, E>[S], M, R>
      > &
        Unredirected;
    }[Exclude<Received<Op, E>, RedirectStatus>]
  | (EndpointFetchResponse<Rd | 0, unknown> & Unredirected)
  | (EndpointFetchResponse<number, unknown> & { readonly redirected: true });

type RawData<Op, M, R extends ResponseType, E> = [Received<Op, E>] extends [never]
  ? EndpointFetchResponse<number, Data<Op, M, R, E>>
  : [Extract<keyof Responses<Op, E>, RedirectStatus>] extends [never]
    ? {
        [S in Received<Op, E>]: EndpointFetchResponse<S, Body<S, Responses<Op, E>[S], M, R>>;
      }[Received<Op, E>]
    : RedirectingRaw<Op, M, R, E, Extract<keyof Responses<Op, E>, RedirectStatus>>;

type Reached<Routes, Path extends string, M> = Operation<
  Routes,
  RouteOf<Routes, Path, Upper<M>>,
  M
>;

/**
 * A `$fetch` typed by a route map. Call it with a route path, as its rou3 pattern with `routerParams` or as a concrete path, then ofetch options. The route types `method`, `routerParams`, `query` and its alias `params`, `headers` and `body`.
 *
 * A body is typed per declared media type: a JSON value for JSON, a `FormData` or `URLSearchParams` for the form types. Any other media type needs its lowercase `content-type` header. Headers the route does not declare are passed as sent.
 *
 * `method` takes every method but `CONNECT` and `TRACE`, which Fetch refuses to send.
 *
 * A call resolves to the response body below status 400 and throws a `FetchError` from 400 up, unless `ignoreResponseError` is set. An operation declaring a redirect resolves to `unknown`: the redirect itself or its target's response, which `raw` tells apart by `redirected`. A HEAD call is typed by the operation the route answers HEAD with, the GET one unless it declares its own, and resolves to `undefined`.
 *
 * @example
 * const issue = await $fetch("/projects/:id/issues", { method: "POST", routerParams: { id: "web" }, body });
 * const list = await $fetch("/projects/web/issues", { query: { limit: 10 } });
 */
export interface EndpointFetch<Routes> {
  <
    Path extends string,
    M extends FetchMethodName = "GET",
    R extends ResponseType = "json",
    E extends boolean = false,
  >(
    path: PathInput<Routes, Path, M>,
    ...options: CallArgs<Routes, Path, M, R, E>
  ): Promise<Data<Reached<Routes, Path, M>, M, R, E>>;
  raw<
    Path extends string,
    M extends FetchMethodName = "GET",
    R extends ResponseType = "json",
    E extends boolean = false,
  >(
    path: PathInput<Routes, Path, M>,
    ...options: CallArgs<Routes, Path, M, R, E>
  ): Promise<RawData<Reached<Routes, Path, M>, M, R, E>>;
  native: typeof fetch;
}

/**
 * The routes a client created without a type argument is typed by, keyed by route path with `RouteMap` values. It starts empty and merges every augmentation, so each generated route module or app layer adds its own routes.
 *
 * @example
 * declare module "h3-route-tools/fetch" {
 *   interface EndpointRoutes extends InferRoutes<typeof endpoints> {}
 * }
 */
export interface EndpointRoutes {}

/** The ofetch options that change what a call resolves to, which its types follow per call. */
type Typing = "ignoreResponseError" | "responseType" | "parseResponse";

const TYPING: readonly Typing[] = ["ignoreResponseError", "responseType", "parseResponse"];

type Transport = (
  input: Request | URL | string,
  init?: RequestInit,
) => Response | Promise<Response>;

/**
 * The options of {@link createEndpointFetch}: ofetch defaults for every call, plus either `fetch` or `$fetch`. `fetch` is the raw function requests are sent with, `globalThis.fetch` by default. `$fetch` is an instance to build on.
 *
 * Over a `$fetch` instance, the client keeps its interceptors, defaults and transport, and `.native` is its transport. Each default given here replaces the instance's default of the same key as a whole, `headers` and hooks included, as ofetch's `create` merges them. A call's own `headers` still merge key by key over the defaults.
 *
 * `ignoreResponseError`, `responseType` and `parseResponse` are refused as defaults, since they change what each call resolves to. Set the first two per call instead.
 *
 * @example
 * const remote: EndpointFetchOptions = { baseURL: "https://api.example.com", retry: 0 };
 * const h3: EndpointFetchOptions = { fetch: app.request };
 * const nitro: EndpointFetchOptions = { fetch }; // `import { fetch } from "nitro"`
 * const nuxt: EndpointFetchOptions = { $fetch: useRequestFetch() };
 */
export type EndpointFetchOptions = Omit<FetchOptions, "method" | "body" | Typing> &
  ({ fetch?: Transport; $fetch?: never } | { $fetch?: FetchInstance; fetch?: never });

/**
 * A `$fetch` instance {@link createEndpointFetch} builds on. That is ofetch's `$fetch`, or an instance typed by its app, such as Nuxt's `useRequestFetch()`, whose `create` makes another one. The client sends its requests through the instance `create` makes.
 *
 * @example
 * const instance: FetchInstance = ofetch.create({ baseURL: "/api" });
 */
export interface FetchInstance {
  create(defaults: FetchOptions): FetchInstance;
}

interface Stringable {
  toString(): string;
}

/**
 * The `routerParams` a call fills a route pattern with, by param name. Each value is stringified into its segment, and `undefined` leaves an optional param out.
 *
 * @example
 * const params: EndpointRouterParams = { id: "web", number: 7, path: undefined };
 */
export type EndpointRouterParams = Readonly<Record<string, Stringable | undefined>>;

type CallInit = FetchOptions & { routerParams?: EndpointRouterParams };

const UNSAFE_SEGMENTS = new Set(["", ".", ".."]);
const SEPARATOR = /[/\\]/;

function routerOf(pattern: string): RouterContext<true> {
  try {
    const router = createRouter<true>();
    addRoute(router, "", pattern, true);
    return router;
  } catch (error) {
    throw new TypeError(
      `Invalid route pattern '${pattern}': ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}

interface Fill {
  readonly pattern: string;
  readonly params: EndpointRouterParams;
  /** The encoded value of each capture filled, by key. */
  readonly filled: Map<string, string>;
}

function own(params: EndpointRouterParams, key: string): Stringable | undefined {
  return Object.hasOwn(params, key) ? params[key] : undefined;
}

function paramOf(capture: RouteCapture, { pattern, params }: Fill): string | undefined {
  const keyed = own(params, capture.key);
  const alias = capture.alias ? own(params, capture.alias) : undefined;
  for (const [key, given] of [
    [capture.key, keyed],
    ["_", alias],
  ] as const) {
    if (given === null) {
      throw new TypeError(
        `Invalid param '${key}' for '${pattern}': null is not a param value, leave an optional param out with undefined`,
      );
    }
  }
  if (keyed !== undefined && alias !== undefined && String(keyed) !== String(alias)) {
    throw new TypeError(
      `Invalid param '_' for '${pattern}': it is the alias of '${capture.key}', which it differs from`,
    );
  }
  const value = keyed ?? alias;
  if (value === undefined) return undefined;
  const segments = capture.multi ? String(value).split("/") : [String(value)];
  const unsafe = segments.find((segment) => UNSAFE_SEGMENTS.has(segment));
  if (unsafe !== undefined) {
    throw new TypeError(
      `Invalid param '${capture.key}' for '${pattern}': ${JSON.stringify(unsafe)} is an empty or dot segment`,
    );
  }
  const split = segments.find((segment) => SEPARATOR.test(segment));
  if (split !== undefined) {
    throw new TypeError(
      `Invalid param '${capture.key}' for '${pattern}': ${JSON.stringify(split)} holds a path separator, which a segment cannot carry`,
    );
  }
  return segments.map(encodeURIComponent).join("/");
}

function capturesOf(segments: readonly RouteSegment[]): RouteCapture[] {
  return segments.flat().filter((piece) => piece.kind === "capture");
}

function given(capture: RouteCapture, { params }: Fill): boolean {
  return (
    own(params, capture.key) !== undefined ||
    (capture.alias !== undefined && own(params, capture.alias) !== undefined)
  );
}

/**
 * The route of the pattern a fill takes: the shortest holding every param given and needing none missing.
 */
function variantOf(
  variants: readonly (readonly RouteSegment[])[],
  fill: Fill,
): readonly RouteSegment[] {
  const wanted = new Set(
    variants.flatMap(capturesOf).flatMap((capture) => (given(capture, fill) ? [capture.key] : [])),
  );
  const holding = variants.filter((segments) => {
    const keys = new Set(capturesOf(segments).map((capture) => capture.key));
    return [...wanted].every((key) => keys.has(key));
  });
  const variant = holding.findLast((segments) =>
    capturesOf(segments).every((capture) => capture.optional || given(capture, fill)),
  );
  if (variant) return variant;
  const missing = capturesOf(holding[0] ?? variants[0]!).find(
    (capture) => !capture.optional && !given(capture, fill),
  );
  throw new TypeError(
    missing
      ? `Missing param '${missing.key}' for '${fill.pattern}'`
      : `Invalid params for '${fill.pattern}': no path of it holds ${[...wanted].join(", ")} together`,
  );
}

function fillSegment(pieces: RouteSegment, fill: Fill): string | undefined {
  let path = "";
  for (const piece of pieces) {
    if (piece.kind === "text") {
      path += encodeLiteral(piece.text);
      continue;
    }
    const value = paramOf(piece, fill);
    if (value === undefined && piece.segment) return undefined;
    if (value !== undefined) fill.filled.set(piece.key, value);
    path += value ?? "";
  }
  return path;
}

function fillParams(pattern: string, { params }: { params: EndpointRouterParams }): string {
  const router = routerOf(pattern);
  const fill: Fill = { pattern, params, filled: new Map() };
  const variant = variantOf(readRoute(pattern).variants, fill);
  const aliased = capturesOf(variant).find((capture) => capture.alias)?.key;
  const segments = variant
    .map((pieces) => fillSegment(pieces, fill))
    .filter((segment) => segment !== undefined);
  const path = `/${segments.join("/")}`;
  // URL parsing resolves a dot segment the route's own text leaves alone, as in `/a/.:x?`
  const dot = segments.find((segment) => /^(?:\.|%2e){1,2}$/i.test(segment));
  if (dot !== undefined) {
    throw new TypeError(
      `Invalid params for '${pattern}': '${path}' holds the dot segment ${JSON.stringify(dot)}, which URL parsing resolves away`,
    );
  }
  const match = findRoute(router, "", path);
  if (!match) {
    throw new TypeError(`Invalid params for '${pattern}': '${path}' does not match it`);
  }
  const reads = new Map(Object.entries(match.params ?? {}));
  if (!fill.filled.has("_") && reads.get("_") === reads.get(aliased ?? "")) reads.delete("_");
  for (const key of new Set([...reads.keys(), ...fill.filled.keys()])) {
    const read = reads.get(key);
    const expected = fill.filled.get(key);
    if (read !== expected && !(!read && expected === undefined)) {
      throw new TypeError(
        `Invalid params for '${pattern}': '${path}' reads '${key}' as ${JSON.stringify(read)}, not ${JSON.stringify(expected)}`,
      );
    }
  }
  return path;
}

function checkPath(path: string): void {
  if (path.split("?")[0]!.split("/").includes("**")) {
    throw new TypeError(
      `'${path}' has an unnamed wildcard: fill it with routerParams, or call a concrete path`,
    );
  }
}

/**
 * Creates a `$fetch` typed by a route map, as `InferRoutes` or a generated route module declares it. Without a type argument, it is typed by {@link EndpointRoutes}. Requests go through ofetch, which sends the body and the headers by its own rules.
 *
 * A call with `routerParams` fills its path as a rou3 pattern, by the keys rou3 reads. Unnamed captures take `"0"`, `"1"` and so on, and a bare `**` takes `_` too. An optional param, segment or group whose params are all `undefined` is left out. Each filled segment is percent-encoded.
 *
 * A call throws a `TypeError` for:
 *
 * - a pattern rou3 rejects
 * - a `null` param, or a missing required one
 * - a segment that is empty, `.` or `..`, or holds a `/` or `\`. A multi-segment param splits its value on `/` first.
 * - a filled path holding a dot segment, which URL parsing resolves away
 * - a filled path the route would not match, or would read other params from
 * - a `parseResponse`
 *
 * Creating the client throws a `TypeError` when given both `fetch` and `$fetch`, or an `ignoreResponseError`, `responseType` or `parseResponse` default.
 *
 * @example
 * const $fetch = createEndpointFetch<InferRoutes<typeof endpoints>>({ baseURL: "/api" });
 * const issues = await $fetch("/projects/:id/issues", { routerParams: { id: "web" } });
 * const registered = createEndpointFetch({ $fetch: useRequestFetch() });
 */
export function createEndpointFetch<Routes = EndpointRoutes>(
  options: EndpointFetchOptions = {},
): EndpointFetch<Routes> {
  const { fetch: transport, $fetch: instance, ...defaults } = options;
  if (transport !== undefined && instance !== undefined) {
    throw new TypeError("createEndpointFetch takes either `fetch` or `$fetch`, not both");
  }
  for (const key of TYPING) {
    if (Object.hasOwn(defaults, key)) {
      throw new TypeError(
        `createEndpointFetch takes no \`${key}\` default: it changes what each call resolves to`,
      );
    }
  }
  const base = instance
    ? (instance.create(defaults) as $Fetch)
    : ofetch.create(
        defaults,
        transport && { fetch: async (input, init) => transport(input, init) },
      );
  const resolve = (path: string, { routerParams, ...init }: CallInit = {}) => {
    if (Object.hasOwn(init, "parseResponse")) {
      throw new TypeError("A call takes no `parseResponse`: it changes what the call resolves to");
    }
    if (!routerParams) checkPath(path);
    return [routerParams ? fillParams(path, { params: routerParams }) : path, init] as const;
  };

  const call = async (path: string, init?: CallInit) => base(...resolve(path, init));
  call.raw = async (path: string, init?: CallInit) => base.raw(...resolve(path, init));
  call.native = base.native;
  return call as unknown as EndpointFetch<Routes>;
}
