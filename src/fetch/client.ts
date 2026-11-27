import type { HTTPMethod } from "h3";
import { ofetch } from "ofetch";
import type { $Fetch, FetchOptions, FetchResponse, MappedResponseType, ResponseType } from "ofetch";
import { encodeLiteral, routeToRegExp } from "h3-route-tools/rou3";

import type { MethodName } from "../endpoint.ts";
import type { ErrorWire } from "../wire.ts";
import type {
  IsSuccess,
  Matches,
  OpaqueRoutes,
  NodeRoutes,
  NullBodyStatus,
  PathTree,
  Registered,
  RouteNodePaths,
  Segments,
} from "./paths.ts";
import { readRoute } from "./route-pattern.ts";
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
 * The routes of one rou3 node a request reaches: those registered for `Method`, else those
 * registered for every method.
 */
type Reaching<Routes, Paths, Method> =
  Named<Routes, Paths, Method> extends infer Named
    ? [Named] extends [never]
      ? CatchAll<Routes, Paths>
      : Named
    : never;

/**
 * The operation a route answers `Method` with: its own, the GET one for a HEAD it declares no
 * operation for (none when the route is registered for HEAD, which a HEAD handler answers), else
 * its method-less one.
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

type Unless<Get, Reached> = [Get] extends [never] ? Reached : never;

/**
 * The routes of the first node in the matching list registered for `Method`. A HEAD request
 * reaches the node h3 and nitro both serve it by: the first node registered for HEAD, else the
 * node a GET request reaches. It reaches `never` when the first node it reaches is registered for
 * every method while a GET request reaches another node, as h3 stops there and nitro serves the
 * GET node, and when that node holds a route the path may or may not match.
 */
type FirstReaching<Routes, List, Method, Get = never> = List extends [infer Head, ...infer Rest]
  ? Reaching<Routes, Head, Method> extends infer Reached
    ? [Extract<Reached, OpaqueRoutes<Routes>>] extends [never]
      ? FirstReachingAt<Routes, Head, Rest, Method, Get, Reached>
      : never
    : never
  : Get;

type FirstReachingAt<Routes, Head, Rest, Method, Get, Reached> = [Reached] extends [never]
  ? FirstReaching<
      Routes,
      Rest,
      Method,
      Method extends "HEAD" ? ([Get] extends [never] ? Named<Routes, Head, "GET"> : Get) : never
    >
  : Method extends "HEAD"
    ? [Named<Routes, Reached, "HEAD">] extends [never]
      ? Unless<Get | Named<Routes, Head, "GET">, Reached>
      : Reached
    : Reached;

type Originals<Routes, List> = { [I in keyof List]: NodeRoutes<Routes, List[I]> };

type PathMatches<Routes, Path extends string> = Originals<
  Routes,
  Matches<Tree<Routes>, Segments<Path>, ClientKeys>
>;

/**
 * The route path a call reaches: the path itself when it is a route answering `Method` (and
 * registered for HEAD itself for a HEAD call), else the route the matching list leads to, `never`
 * when the node reached declares no operation for `Method` (a `405`).
 */
type RouteOf<Routes, Path extends string, Method> = [
  Answering<Routes, [Method] extends ["HEAD"] ? Reaching<Routes, Path, Method> : Path, Method>,
] extends [never]
  ? Answering<Routes, FirstReaching<Routes, PathMatches<Routes, Path>, Method>, Method>
  : Path;

type MethodsAt<Routes, Path extends string> = {
  [M in HTTPMethod]: [RouteOf<Routes, Path, M>] extends [never] ? never : M;
}[HTTPMethod];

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

/** A route path rou3 reads syntax from, which a call fills with `params`, an empty one included. */
type Pattern = `${string}${":" | "*" | "(" | "{" | "\\"}${string}`;

type ParamsOption<Op, Route, Path> = [Route] extends [Path]
  ? [keyof Part<Op, "params">] extends [never]
    ? Path extends Pattern
      ? { params: {} }
      : { params?: never }
    : { params: Part<Op, "params"> }
  : { params?: never };

/** The media types the client sends a JSON value body as, or that take it. */
type JsonDefault = "application/json" | "application/*" | "*/*";

/** The media types a body value kind sets on its own: `FormData` and `URLSearchParams`. */
type ImpliedMedia = "multipart/form-data" | "application/x-www-form-urlencoded";

type ContentType<K> = K extends `${infer Type}/*`
  ? `${Type}/${string}`
  : (K & string) | `${K & string};${string}`;

/**
 * Headers a route does not declare, which reach it as sent: any value but `null` and `undefined`
 * (sent as their text), `null` too when a declared literal takes it.
 */
type OpenHeaders<H> = { readonly [name: string]: {} | Extract<H[keyof H], null> };

/**
 * The `headers` of a call: an open record typing the declared headers and `Extra`, required when
 * either requires a header, else a `Headers` instance too (any `HeadersInit` when neither types
 * any header).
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
 * The `body` and `headers` of a call sending `B` as the media type `K`: a JSON value is sent as
 * JSON, a form class sets its own content type, any other media type needs its `content-type`.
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
  Flat<
    ParamsOption<Op, Route, Path> &
      Channel<"query", Part<Op, "query">, FetchOptions["query"]> &
      BodyOption<Op, M>
  >;

type UnmatchedOptions<Routes, Path extends string> =
  PathMatches<Routes, Path> extends infer List extends unknown[]
    ? List extends []
      ? Pick<FetchOptions, "method" | "query" | "headers" | "body">
      : MethodsAt<Routes, Path> extends infer A extends string
        ? { method: A | Lowercase<A> }
        : never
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
    ? UnmatchedOptions<Routes, Path>
    : RouteOptions<Operation<Routes, Route, M>, Route, Path, M>) & {
    responseType?: R;
    ignoreResponseError?: E;
  };

type CallArgs<Routes, Path extends string, M, R, E> =
  {} extends CallOptions<Routes, Path, M, R, E>
    ? [options?: CallOptions<Routes, Path, M, R, E>]
    : [options: CallOptions<Routes, Path, M, R, E>];

type PathInput<Routes, Path extends string> = Path extends keyof Routes
  ? Path
  : Path extends `${string}${"?" | "#"}${string}`
    ? `${Path} holds a query or a fragment: pass the query as \`query\``
    : PathMatches<Routes, Path> extends []
      ? keyof Routes & string
      : Path;

type Body<Status, B, M, R extends ResponseType> = Status extends NullBodyStatus
  ? undefined
  : Upper<M> extends "HEAD"
    ? undefined
    : R extends "json"
      ? B extends ReadableStream<Uint8Array>
        ? ReadableStream<Uint8Array> | Blob | string
        : B
      : MappedResponseType<R>;

type Declared<Op> = Op extends { readonly response: infer Res } ? Res : never;

/**
 * The error bodies a route answers with on its own: its operation's `errors`, and the `500` h3
 * answers a throwing handler with.
 */
type Implicit<Op> = (Op extends { readonly errors?: infer Errors } ? NonNullable<Errors> : {}) & {
  500: ErrorWire;
};

/** The responses a call receives: the declared ones, and with `E` the implicit ones they leave. */
type Responses<Op, E> = E extends true
  ? Declared<Op> & Omit<Implicit<Op>, keyof Declared<Op>>
  : Declared<Op>;

type Received<Op, E> = {
  [S in keyof Responses<Op, E>]: E extends true ? S : IsSuccess<S> extends true ? S : never;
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
 * One response of a route as `$fetch.raw` resolves it: an ofetch `FetchResponse` whose `status`
 * and `_data` are typed together.
 *
 * @example
 * const res: EndpointFetchResponse<201, Issue> = await $fetch.raw("/issues", { method: "POST", body });
 */
export type EndpointFetchResponse<Status, Data> = FetchResponse<Data> & {
  readonly status: Status extends number ? Status : number;
};

type RawData<Op, M, R extends ResponseType, E> = [Received<Op, E>] extends [never]
  ? EndpointFetchResponse<number, Data<Op, M, R, E>>
  : {
      [S in Received<Op, E>]: EndpointFetchResponse<S, Body<S, Responses<Op, E>[S], M, R>>;
    }[Received<Op, E>];

type Reached<Routes, Path extends string, M> = Operation<
  Routes,
  RouteOf<Routes, Path, Upper<M>>,
  M
>;

/**
 * A `$fetch` typed by a route map: a route path, as its rou3 pattern with `params` or as a
 * concrete path, then ofetch options whose `method`, `params`, `query`, `headers` and `body` are
 * typed by the route. A body is typed per declared media type: a JSON value for JSON, a
 * `FormData` or `URLSearchParams` for the form types, and any other media type needs its
 * lowercase `content-type` header. Headers the route does not declare are passed as sent. It resolves to the 2xx response body and throws a `FetchError` otherwise,
 * unless `ignoreResponseError` is set. A HEAD call is typed by the operation the route answers
 * HEAD with, the GET one unless it declares its own, and resolves to `undefined`.
 *
 * @example
 * const issue = await $fetch("/projects/:id/issues", { method: "POST", params: { id: "web" }, body });
 * const list = await $fetch("/projects/web/issues", { query: { limit: 10 } });
 */
export interface EndpointFetch<Routes> {
  <
    Path extends string,
    M extends MethodName = "GET",
    R extends ResponseType = "json",
    E extends boolean = false,
  >(
    path: PathInput<Routes, Path>,
    ...options: CallArgs<Routes, Path, M, R, E>
  ): Promise<Data<Reached<Routes, Path, M>, M, R, E>>;
  raw<
    Path extends string,
    M extends MethodName = "GET",
    R extends ResponseType = "json",
    E extends boolean = false,
  >(
    path: PathInput<Routes, Path>,
    ...options: CallArgs<Routes, Path, M, R, E>
  ): Promise<RawData<Reached<Routes, Path, M>, M, R, E>>;
  native: typeof fetch;
}

/**
 * The routes a client created without a type argument is typed by, keyed by route path with
 * `RouteMap` values. It starts empty and merges every augmentation, each generated route module or
 * app layer adding its own routes.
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
 * Options of {@link createEndpointFetch}: ofetch defaults for every call, plus either the raw
 * `fetch` it sends requests with (`globalThis.fetch` by default) or the `$fetch` instance it builds
 * on. Over a `$fetch` instance, the client keeps its interceptors, defaults and transport, `.native`
 * is its transport, and each default given here replaces the instance's one of the same key as a
 * whole (`headers` and hooks included), as ofetch's `create` merges them. A call's own `headers`
 * still merge key by key over the defaults. `ignoreResponseError`, `responseType` and
 * `parseResponse` are refused as defaults, since they change what each call resolves to: set the
 * first two per call.
 *
 * @example
 * const remote: EndpointFetchOptions = { baseURL: "https://api.example.com", retry: 0 };
 * const h3: EndpointFetchOptions = { fetch: app.request };
 * const nitro: EndpointFetchOptions = { fetch }; // `import { fetch } from "nitro"`
 * const nuxt: EndpointFetchOptions = { $fetch: useRequestFetch() };
 */
export type EndpointFetchOptions = Omit<FetchOptions, "method" | "params" | "body" | Typing> &
  ({ fetch?: Transport; $fetch?: never } | { $fetch?: FetchInstance; fetch?: never });

/**
 * A `$fetch` instance {@link createEndpointFetch} builds on: ofetch's `$fetch`, or an instance
 * typed by its app such as Nuxt's `useRequestFetch()`, whose `create` makes another one. The
 * client sends its requests through the ofetch instance `create` makes.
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
 * The `params` a call fills a route pattern with, by param name: each value is stringified into
 * its segment, and an `undefined` one leaves an optional param out.
 *
 * @example
 * const params: EndpointPathParams = { id: "web", number: 7, path: undefined };
 */
export type EndpointPathParams = Readonly<Record<string, Stringable | undefined>>;

type CallInit = FetchOptions & { params?: EndpointPathParams };

const UNSAFE_SEGMENTS = new Set(["", ".", ".."]);
const SEPARATOR = /[/\\]/;

function routeRegExp(pattern: string): RegExp {
  try {
    return routeToRegExp(pattern);
  } catch (error) {
    throw new TypeError(
      `Invalid route pattern '${pattern}': ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}

interface Fill {
  readonly pattern: string;
  readonly params: EndpointPathParams;
  /** The encoded value of each capture filled, by key. */
  readonly filled: Map<string, string>;
}

function own(params: EndpointPathParams, key: string): Stringable | undefined {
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

/** The route of the pattern a fill takes: the shortest holding every param given and needing none missing. */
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

function groupKey(name: string): string {
  return /^_\d+$/.test(name) ? name.slice(1) : name;
}

function fillParams(pattern: string, { params }: { params: EndpointPathParams }): string {
  const regexp = routeRegExp(pattern);
  const fill: Fill = { pattern, params, filled: new Map() };
  const segments = variantOf(readRoute(pattern).variants, fill)
    .map((pieces) => fillSegment(pieces, fill))
    .filter((segment) => segment !== undefined);
  const path = `/${segments.join("/")}`;
  const match = regexp.exec(path);
  if (!match) {
    throw new TypeError(`Invalid params for '${pattern}': '${path}' does not match it`);
  }
  for (const [name, read] of Object.entries(match.groups ?? {})) {
    const key = groupKey(name);
    const expected = fill.filled.get(key);
    if (read !== expected && !(read === undefined && expected === undefined)) {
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
      `'${path}' has an unnamed wildcard: fill it with params, or call a concrete path`,
    );
  }
}

function isJsonValue(value: unknown): boolean {
  if (value === null || ["string", "number", "boolean"].includes(typeof value)) return true;
  if (typeof value !== "object") return false;
  if (Array.isArray(value) || typeof (value as { toJSON?: unknown }).toJSON === "function") {
    return true;
  }
  const proto: unknown = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function isJsonType(type: string): boolean {
  const media = type.split(";")[0]!.trim().toLowerCase();
  return media === "application/json" || media.endsWith("+json");
}

/** A headers record without its `undefined` entries, which `Headers` would send as text. */
function definedHeaders(headers: FetchOptions["headers"]): FetchOptions["headers"] {
  if (!headers || headers instanceof Headers || Array.isArray(headers)) return headers;
  return Object.fromEntries(Object.entries(headers).filter(([, value]) => value !== undefined));
}

function toFetchOptions(
  call: FetchOptions,
  { defaults }: { defaults: FetchOptions },
): FetchOptions {
  const init = call.headers ? { ...call, headers: definedHeaders(call.headers) } : call;
  if (!isJsonValue(init.body)) return init;
  const headers = new Headers(init.headers);
  const type = headers.get("content-type") ?? new Headers(defaults.headers).get("content-type");
  if (type && !isJsonType(type)) return init;
  if (!type) headers.set("content-type", "application/json");
  return { ...init, headers, body: JSON.stringify(init.body) };
}

/**
 * Creates a `$fetch` typed by a route map, as `InferRoutes` or a generated route module declares
 * it, or by {@link EndpointRoutes} without a type argument. Requests go through ofetch. A JSON
 * value body (a string included) is sent as JSON with every method, unless the call sets a
 * non-JSON `content-type`, and a headers record entry whose value is `undefined` is left out. A
 * call with `params` fills its path as a rou3 pattern, by the keys rou3
 * reads (`"0"`, `"1"`, ... for unnamed captures, `_` too for a bare `**`), leaving out an optional
 * param, an optional segment or an optional group whose params are all `undefined`. Each `params`
 * segment is percent-encoded, and a call throws a `TypeError` for a pattern rou3 rejects, a `null`
 * param, a missing required one, a segment that is empty, `.` or `..`, or holds a `/` or `\` (a
 * multi-segment param splits its value on `/` into segments), or a filled path the route would
 * not match or would read other params from, and for a `parseResponse`. It throws a `TypeError`
 * when given both `fetch` and `$fetch`, or an `ignoreResponseError`, `responseType` or
 * `parseResponse` default.
 *
 * @example
 * const $fetch = createEndpointFetch<InferRoutes<typeof endpoints>>({ baseURL: "/api" });
 * const issues = await $fetch("/projects/:id/issues", { params: { id: "web" } });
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
  const resolve = (path: string, { params, ...init }: CallInit = {}) => {
    if (Object.hasOwn(init, "parseResponse")) {
      throw new TypeError("A call takes no `parseResponse`: it changes what the call resolves to");
    }
    if (!params) checkPath(path);
    return [
      params ? fillParams(path, { params }) : path,
      toFetchOptions(init, { defaults }),
    ] as const;
  };

  const call = async (path: string, init?: CallInit) => base(...resolve(path, init));
  call.raw = async (path: string, init?: CallInit) => base.raw(...resolve(path, init));
  call.native = base.native;
  return call as unknown as EndpointFetch<Routes>;
}
