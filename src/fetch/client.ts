import type { HTTPMethod } from "h3";
import { ofetch } from "ofetch";
import type { $Fetch, FetchOptions, FetchResponse, MappedResponseType, ResponseType } from "ofetch";

import type { MethodName } from "../endpoint.ts";
import type { IsSuccess, Matches, PathTree, Registered, Segments } from "./paths.ts";

interface ClientKeys {
  readonly leaf: "";
  readonly dynamic: ":";
  readonly wildcard: "**";
  readonly namedWildcard: "**:";
}

type Tree<Routes> = PathTree<keyof Routes & string, ClientKeys>;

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
 * operation for, else its method-less one.
 */
type OperationOf<Methods, Method> = Method extends keyof Methods
  ? Methods[Method]
  : Method extends "HEAD"
    ? OperationOf<Methods, "GET">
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
 * GET node.
 */
type FirstReaching<Routes, List, Method, Get = never> = List extends [infer Head, ...infer Rest]
  ? Reaching<Routes, Head, Method> extends infer Reached
    ? [Reached] extends [never]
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
        : Reached
    : never
  : Get;

type PathMatches<Routes, Path extends string> = Matches<Tree<Routes>, Segments<Path>, ClientKeys>;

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

type ParamsOption<Op, Route, Path> = [Route] extends [Path]
  ? [keyof Part<Op, "params">] extends [never]
    ? { params?: never }
    : { params: Part<Op, "params"> }
  : { params?: never };

type BodyOption<Op, M> =
  Upper<M> extends "GET" | "HEAD"
    ? { body?: never }
    : unknown extends Part<Op, "body">
      ? { body?: FetchOptions["body"] }
      : undefined extends Part<Op, "body">
        ? { body?: Part<Op, "body"> }
        : { body: Part<Op, "body"> };

type MethodOption<M> = Upper<M> extends "GET" ? { method?: M } : { method: M };

type BaseOptions = Omit<
  FetchOptions,
  "method" | "params" | "query" | "headers" | "body" | "responseType" | "ignoreResponseError"
>;

type Flat<T> = { [K in keyof T]: T[K] };

type RouteOptions<Op, Route, Path, M> = MethodOption<M> &
  Flat<
    ParamsOption<Op, Route, Path> &
      Channel<"query", Part<Op, "query">, FetchOptions["query"]> &
      Channel<"headers", Part<Op, "headers">, HeadersInit> &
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
  ? "**" extends Segments<Path>[number]
    ? `${Path} has an unnamed wildcard: call it with a concrete path`
    : Path
  : PathMatches<Routes, Path> extends []
    ? keyof Routes & string
    : Path;

type NullBodyStatus = 204 | 205 | 304;

type Body<Status, B, M, R extends ResponseType> = Status extends NullBodyStatus
  ? undefined
  : Upper<M> extends "HEAD"
    ? undefined
    : R extends "json"
      ? B extends ReadableStream<Uint8Array>
        ? ReadableStream<Uint8Array> | Blob | string
        : B
      : MappedResponseType<R>;

type Responses<Op> = Op extends { readonly response: infer Res } ? Res : never;

type Received<Op, E> = {
  [S in keyof Responses<Op>]: E extends true ? S : IsSuccess<S> extends true ? S : never;
}[keyof Responses<Op>];

type Data<Op, M, R extends ResponseType, E> = {
  [S in Received<Op, E>]: Body<S, Responses<Op>[S], M, R>;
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

type RawData<Op, M, R extends ResponseType, E> = {
  [S in Received<Op, E>]: EndpointFetchResponse<S, Body<S, Responses<Op>[S], M, R>>;
}[Received<Op, E>];

type Reached<Routes, Path extends string, M> = Operation<
  Routes,
  RouteOf<Routes, Path, Upper<M>>,
  M
>;

/**
 * A `$fetch` typed by a route map: a route path, as its rou3 pattern with `params` or as a
 * concrete path, then ofetch options whose `method`, `params`, `query`, `headers` and `body` are
 * typed by the route. It resolves to the 2xx response body and throws a `FetchError` otherwise,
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
 * still merge key by key over the defaults.
 *
 * @example
 * const remote: EndpointFetchOptions = { baseURL: "https://api.example.com", retry: 0 };
 * const h3: EndpointFetchOptions = { fetch: app.request };
 * const nitro: EndpointFetchOptions = { fetch }; // `import { fetch } from "nitro"`
 * const nuxt: EndpointFetchOptions = { $fetch: useRequestFetch() };
 */
export type EndpointFetchOptions = Omit<FetchOptions, "method" | "params" | "body"> &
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

const PARAM = /(\/?)(\*\*)?:(\w+)(?:\([^)]*\))?([?*+])?/g;
const UNSAFE_SEGMENTS = new Set(["", ".", ".."]);
const SEPARATOR = /[/\\]/;

function fillParams(pattern: string, { params }: { params: EndpointPathParams }): string {
  return pattern.replace(PARAM, (_match, slash: string, wildcard, name: string, modifier) => {
    const value = params[name];
    if (value === null) {
      throw new TypeError(
        `Invalid param '${name}' for '${pattern}': null is not a param value, leave an optional param out with undefined`,
      );
    }
    if (value === undefined) {
      if (modifier === "?" || modifier === "*") return "";
      throw new TypeError(`Missing param '${name}' for '${pattern}'`);
    }
    const multi = wildcard !== undefined || modifier === "*" || modifier === "+";
    const segments = multi ? String(value).split("/") : [String(value)];
    const unsafe = segments.find((segment) => UNSAFE_SEGMENTS.has(segment));
    if (unsafe !== undefined) {
      throw new TypeError(
        `Invalid param '${name}' for '${pattern}': ${JSON.stringify(unsafe)} is an empty or dot segment`,
      );
    }
    const split = segments.find((segment) => SEPARATOR.test(segment));
    if (split !== undefined) {
      throw new TypeError(
        `Invalid param '${name}' for '${pattern}': ${JSON.stringify(split)} holds a path separator, which a segment cannot carry`,
      );
    }
    return slash + segments.map(encodeURIComponent).join("/");
  });
}

function checkPath(path: string): void {
  if (path.split("?")[0]!.split("/").includes("**")) {
    throw new TypeError(`'${path}' has an unnamed wildcard: call it with a concrete path`);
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

function toFetchOptions(
  init: FetchOptions,
  { defaults }: { defaults: FetchOptions },
): FetchOptions {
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
 * non-JSON `content-type`. Each `params` segment is percent-encoded, and a call throws a
 * `TypeError` for a `null` param, a missing required one, or a segment that is empty, `.` or `..`,
 * or holds a `/` or `\` (a wildcard param splits its value on `/` into segments). It throws a `TypeError` when given both `fetch` and
 * `$fetch`.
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
  const base = instance
    ? (instance.create(defaults) as $Fetch)
    : ofetch.create(
        defaults,
        transport && { fetch: async (input, init) => transport(input, init) },
      );
  const resolve = (path: string, { params, ...init }: CallInit = {}) => {
    checkPath(path);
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
