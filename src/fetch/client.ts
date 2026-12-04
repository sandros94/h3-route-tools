import type { HTTPMethod } from "h3";
import { ofetch } from "ofetch";
import type { $Fetch, FetchOptions, FetchResponse, MappedResponseType, ResponseType } from "ofetch";
import { addRoute, createRouter, findRoute } from "rou3";

import type { Flat, ForbiddenMethod } from "../_internal/types.ts";
import type { MethodName } from "../endpoint.ts";
import type { UnhandledErrorWire } from "../wire.ts";
import type {
  FilledPath,
  IsResolved,
  Matches,
  OpaqueRoutes,
  NodeRoutes,
  PathTree,
  RedirectStatus,
  Registered,
  ResponseBody,
  RouteNodePaths,
  Segments,
} from "./paths.ts";
import { DOT_SEGMENT, encodeLiteral, parseRoute } from "./route-pattern.ts";
import type { RouteCapture, RouteSegment } from "./route-pattern.ts";

const TYPING = ["ignoreResponseError", "responseType", "parseResponse"] as const;
/** The ofetch options that change what a call resolves to, which its types follow per call. */
type Typing = (typeof TYPING)[number];

const UNSAFE_SEGMENTS = new Set(["", ".", ".."]);
const SEPARATOR = /[/\\]/;

/**
 * A method a call can send, in uppercase or lowercase: every h3 method but `CONNECT` and `TRACE`, which Fetch refuses to send.
 *
 * @example
 * const method: FetchMethodName = "query";
 */
export type FetchMethodName = Exclude<MethodName, ForbiddenMethod | Lowercase<ForbiddenMethod>>;

/**
 * One response of a route as `$fetch.raw` resolves it: an ofetch `FetchResponse` whose `status` and `_data` are typed together.
 *
 * @example
 * const res: EndpointFetchResponse<201, Issue> = await $fetch.raw("/issues", { method: "POST", body });
 */
export type EndpointFetchResponse<Status, Data> = FetchResponse<Data> & {
  readonly status: Status extends number ? Status : number;
};

/**
 * A `$fetch` typed by a route map. Call it with a route path, as its rou3 pattern with `routerParams` or as a concrete path, then ofetch options. The route types `method`, `routerParams`, `query` and its alias `params`, `headers` and `body`.
 *
 * A call is typed by the path it sends: a pattern filled with its `routerParams`, or a concrete path. A hole (`${string}`) in it is typed by every route it may reach, as rou3 tries a static segment before a dynamic one: the response by each of them, `query`, `headers` and `body` by all of them.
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
    const P extends EndpointRouterParams = {},
  >(
    path: PathInput<Routes, Path, M>,
    ...options: CallArgs<Routes, Path, M, R, E, P>
  ): Promise<CallBody<ReachedOperation<Routes, SentPath<Routes, Path, M, P>, M>, M, R, E>>;
  raw<
    Path extends string,
    M extends FetchMethodName = "GET",
    R extends ResponseType = "json",
    E extends boolean = false,
    const P extends EndpointRouterParams = {},
  >(
    path: PathInput<Routes, Path, M>,
    ...options: CallArgs<Routes, Path, M, R, E, P>
  ): Promise<CallResponse<ReachedOperation<Routes, SentPath<Routes, Path, M, P>, M>, M, R, E>>;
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

/**
 * The `routerParams` a call fills a route pattern with, by param name. Each value is stringified into its segment, and `undefined` leaves an optional param out.
 *
 * @example
 * const params: EndpointRouterParams = { id: "web", number: 7, path: undefined };
 */
export type EndpointRouterParams = Readonly<Record<string, Stringable | undefined>>;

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

  const baseFetch = instance
    ? (instance.create(defaults) as $Fetch)
    : ofetch.create(
        defaults,
        transport && { fetch: async (input, init) => transport(input, init) },
      );
  const resolveCall = (path: string, { routerParams, ...init }: CallInit = {}) => {
    if (Object.hasOwn(init, "parseResponse")) {
      throw new TypeError("A call takes no `parseResponse`: it changes what the call resolves to");
    }
    if (!routerParams && path.split("?")[0]!.split("/").includes("**")) {
      throw new TypeError(
        `'${path}' has an unnamed wildcard: fill it with routerParams, or call a concrete path`,
      );
    }

    if (!routerParams) return [path, init] as const;

    const router = createRouter<true>();
    try {
      addRoute(router, "", path, true);
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      throw new TypeError(`Invalid route pattern '${path}': ${reason}`, { cause: error });
    }

    // the shortest route of the pattern holding every param given and needing none missing, as its variants come fullest first
    const { variants } = parseRoute(path);
    const givenKeys = new Set(
      variants
        .flatMap(getCaptures)
        .flatMap((capture) => (isParamGiven(capture, routerParams) ? [capture.key] : [])),
    );
    const holdingVariants = variants.filter((segments) => {
      const keys = new Set(getCaptures(segments).map((capture) => capture.key));

      return [...givenKeys].every((key) => keys.has(key));
    });
    const variant = holdingVariants.findLast((segments) =>
      getCaptures(segments).every(
        (capture) => capture.optional || isParamGiven(capture, routerParams),
      ),
    );
    if (!variant) {
      const missing = getCaptures(holdingVariants[0] ?? variants[0]!).find(
        (capture) => !capture.optional && !isParamGiven(capture, routerParams),
      );
      throw new TypeError(
        missing
          ? `Missing param '${missing.key}' for '${path}'`
          : `Invalid params for '${path}': no path of it holds ${[...givenKeys].join(", ")} together`,
      );
    }

    // Each capture filled with its own param or its `_` alias, encoded, a segment of an absent optional capture left out
    const filled = new Map<string, string>();
    const segments: string[] = [];
    for (const pieces of variant) {
      let segment: string | undefined = "";
      for (const piece of pieces) {
        if (piece.kind === "text") {
          segment += encodeLiteral(piece.text);
          continue;
        }

        const keyedValue = getOwnParam(routerParams, piece.key);
        const aliasValue = piece.alias ? getOwnParam(routerParams, piece.alias) : undefined;
        for (const [key, given] of [
          [piece.key, keyedValue],
          ["_", aliasValue],
        ] as const) {
          if (given === null) {
            throw new TypeError(
              `Invalid param '${key}' for '${path}': null is not a param value, leave an optional param out with undefined`,
            );
          }
        }
        if (
          keyedValue !== undefined &&
          aliasValue !== undefined &&
          String(keyedValue) !== String(aliasValue)
        ) {
          throw new TypeError(
            `Invalid param '_' for '${path}': it is the alias of '${piece.key}', which it differs from`,
          );
        }
        const value = keyedValue ?? aliasValue;
        if (value === undefined) {
          if (piece.segment) {
            segment = undefined;
            break;
          }
          continue;
        }

        const parts = piece.multi ? String(value).split("/") : [String(value)];
        const unsafePart = parts.find((part) => UNSAFE_SEGMENTS.has(part));
        if (unsafePart !== undefined) {
          throw new TypeError(
            `Invalid param '${piece.key}' for '${path}': ${JSON.stringify(unsafePart)} is an empty or dot segment`,
          );
        }
        const separatedPart = parts.find((part) => SEPARATOR.test(part));
        if (separatedPart !== undefined) {
          throw new TypeError(
            `Invalid param '${piece.key}' for '${path}': ${JSON.stringify(separatedPart)} holds a path separator, which a segment cannot carry`,
          );
        }
        const encoded = parts.map(encodeURIComponent).join("/");
        filled.set(piece.key, encoded);
        segment += encoded;
      }
      if (segment !== undefined) segments.push(segment);
    }
    const filledPath = `/${segments.join("/")}`;
    // URL parsing resolves a dot segment the route's own text leaves alone, as in `/a/.:x?`
    const dotSegment = segments.find((segment) => DOT_SEGMENT.test(segment));
    if (dotSegment !== undefined) {
      throw new TypeError(
        `Invalid params for '${path}': '${filledPath}' holds the dot segment ${JSON.stringify(dotSegment)}, which URL parsing resolves away`,
      );
    }

    const match = findRoute(router, "", filledPath);
    if (!match) {
      throw new TypeError(`Invalid params for '${path}': '${filledPath}' does not match it`);
    }
    const aliasedKey = getCaptures(variant).find((capture) => capture.alias)?.key;
    const readParams = new Map(Object.entries(match.params ?? {}));
    if (!filled.has("_") && readParams.get("_") === readParams.get(aliasedKey ?? "")) {
      readParams.delete("_");
    }
    for (const key of new Set([...readParams.keys(), ...filled.keys()])) {
      const read = readParams.get(key);
      const expected = filled.get(key);
      if (read !== expected && !(!read && expected === undefined)) {
        throw new TypeError(
          `Invalid params for '${path}': '${filledPath}' reads '${key}' as ${JSON.stringify(read)}, not ${JSON.stringify(expected)}`,
        );
      }
    }

    return [filledPath, init] as const;
  };

  const endpointFetch = async (path: string, init?: CallInit) =>
    baseFetch(...resolveCall(path, init));
  endpointFetch.raw = async (path: string, init?: CallInit) =>
    baseFetch.raw(...resolveCall(path, init));
  endpointFetch.native = baseFetch.native;

  return endpointFetch as unknown as EndpointFetch<Routes>;
}

/**
 * A `fetch` the client sends its requests through, such as the `fetch` of a test server or an h3 app's `request`.
 *
 * @example
 * const transport: Transport = (input, init) => app.request(input, init);
 */
export type Transport = (
  input: Request | URL | string,
  init?: RequestInit,
) => Response | Promise<Response>;

/**
 * A router param value: anything the client turns into a string with its `toString()`, such as a string, a number or a `Date`.
 *
 * @example
 * const params: Record<string, Stringable> = { id: 7 };
 */
export interface Stringable {
  toString(): string;
}

// #region internal

/**
 * The path of a call: a route path, or a concrete path some route matches, refused with a message when it holds a query or a fragment, or when the route a `M` request reaches may or may not match it.
 */
type PathInput<Routes, Path extends string, M> = Path extends keyof Routes
  ? Path
  : Path extends `${string}${"?" | "#"}${string}`
    ? `${Path} holds a query or a fragment: pass the query as \`query\``
    : [MatchedVariants<Routes, Path>] extends [never]
      ? keyof Routes & string
      : BlockedRoutes<Routes, Path, M> extends infer Route extends string
        ? [Route] extends [never]
          ? Path
          : `'${Path}' may or may not match '${Route}': call the route with routerParams`
        : Path;

type CallArgs<Routes, Path extends string, M, R, E, P> =
  {} extends CallOptions<Routes, Path, M, R, E, {}>
    ? [options?: CallOptions<Routes, Path, M, R, E, P>]
    : [options: CallOptions<Routes, Path, M, R, E, P>];

type CallOptions<
  Routes,
  Path extends string,
  M,
  R,
  E,
  P,
  Sent extends string = SentPath<Routes, Path, M, P>,
  Reached = ReachedRoutes<Routes, Sent, Upper<M>>,
> = Omit<FetchOptions, "method" | "params" | "query" | "headers" | "body" | Typing> &
  ParamsOption<Routes, Path, M, P> &
  ([Reached] extends [never]
    ? UnmatchedOptions<Routes, Sent, M>
    : (Upper<M> extends "GET" ? { method?: M } : { method: M }) &
        Flat<ReachedOptions<Routes, Reached, M>>) & {
    responseType?: R;
    ignoreResponseError?: E;
  };

/**
 * The options of a call reaching no operation: ofetch's own for a path no route matches or one a route may or may not match, which {@link PathInput} refuses, else a `method` the path answers.
 */
type UnmatchedOptions<Routes, Path extends string, M> = [MatchedVariants<Routes, Path>] extends [
  never,
]
  ? LooseOptions
  : [BlockedRoutes<Routes, Path, M>] extends [never]
    ? MethodsAt<Routes, Path> extends infer Answered extends string
      ? { method: Answered | Lowercase<Answered> }
      : never
    : LooseOptions;

type LooseOptions = Pick<FetchOptions, "method" | "query" | "params" | "headers" | "body">;

/**
 * The `routerParams` of a call: those of the route a pattern call names when it answers `M`, none for a concrete path. `P`, the params the call passes, fills the path it sends.
 */
type ParamsOption<Routes, Path, M, P> = [OperationAt<Routes, Path, M>] extends [never]
  ? { routerParams?: never }
  : [keyof RouteParams<Routes, Path, M>] extends [never]
    ? // a route path rou3 reads syntax from, which a call fills with `routerParams`, an empty one included
      Path extends `${string}${":" | "*" | "(" | "{" | "\\"}${string}`
      ? { routerParams: {} }
      : { routerParams?: never }
    : {
        routerParams: P &
          RouteParams<Routes, Path, M> &
          UnknownParams<NoInfer<P>, RouteParams<Routes, Path, M>>;
      };

type RouteParams<Routes, Path, M> = Part<OperationAt<Routes, Path, M>, "params">;

/** The params a call passes that the route does not take, `never` each. A numeric key is the same param as its text. */
type UnknownParams<P, Params> = {
  [
    K in keyof P as `${K & (string | number)}` extends `${keyof Params & (string | number)}`
      ? never
      : K
  ]: never;
};

/** The `query`, `body` and `headers` of a call, which satisfy every route it may reach. */
type ReachedOptions<Routes, Reached, M> = (
  Reached extends unknown
    ? (
        options: QueryOption<Part<OperationAt<Routes, Reached, M>, "query">> &
          BodyOption<OperationAt<Routes, Reached, M>, M>,
      ) => void
    : never
) extends (options: infer Options) => void
  ? Options
  : never;

/** The `query` of a call, and ofetch's `params`, its alias, typed alike but optional. */
type QueryOption<V> = (unknown extends V
  ? { query?: FetchOptions["query"] }
  : {} extends V
    ? { query?: V }
    : { query: V }) & {
  params?: unknown extends V ? FetchOptions["query"] : V;
};

type BodyOption<Op, M> =
  Upper<M> extends "GET" | "HEAD"
    ? { body?: never } & HeadersOption<Part<Op, "headers">, {}>
    : unknown extends Part<Op, "body">
      ? { body?: FetchOptions["body"] } & HeadersOption<Part<Op, "headers">, {}>
      : Part<Op, "body"> extends infer Bodies
        ? { [K in keyof Bodies]: MediaOption<K, Bodies[K], Part<Op, "headers">> }[keyof Bodies]
        : never;

/**
 * The `body` and `headers` of a call sending `B` as the media type `K`: a JSON value is sent as ofetch sends it, a form class sets its own content type, any other media type needs its `content-type`.
 */
type MediaOption<K, B, Declared> = (undefined extends B ? { body?: B } : { body: B }) &
  // the media types ofetch sends a JSON value body as, or that take it
  (K extends "application/json" | "application/*" | "*/*"
    ? HeadersOption<Declared, { "content-type"?: ContentType<"application/json"> }>
    : // the media types a body value kind sets on its own: `FormData` and `URLSearchParams`
      K extends "multipart/form-data" | "application/x-www-form-urlencoded"
      ? HeadersOption<Declared, { "content-type"?: never }>
      : HeadersOption<Declared, { "content-type": ContentType<K> }>);

/**
 * The `headers` of a call: an open record typing the declared headers and `Extra`, required when either requires a header, else a `Headers` instance too (any `HeadersInit` when neither types any header).
 */
type HeadersOption<Declared, Extra> = (
  unknown extends Declared ? Extra : Declared & Extra
) extends infer Merged
  ? {} extends Merged
    ? unknown extends Declared
      ? [keyof Extra] extends [never]
        ? { headers?: HeadersInit }
        : { headers?: (Flat<Merged> & OpenHeaders<Merged>) | Headers }
      : { headers?: (Flat<Merged> & OpenHeaders<Merged>) | Headers }
    : { headers: Flat<Merged> & OpenHeaders<Merged> }
  : never;

/**
 * Headers a route does not declare, which reach it as sent: any value but `null` and `undefined` (sent as their text), `null` too when a declared literal takes it.
 */
type OpenHeaders<H> = { readonly [name: string]: {} | Extract<H[keyof H], null> };

type ContentType<K> = K extends `${infer Type}/*`
  ? `${Type}/${string}`
  : (K & string) | `${K & string};${string}`;

type Part<Op, K extends string> = Op extends { readonly [P in K]: infer V } ? V : unknown;

type OperationAt<Routes, Route, M> = Route extends keyof Routes
  ? AnsweringOperation<Routes[Route], Upper<M>>
  : never;

type ReachedOperation<Routes, Path extends string, M> = OperationAt<
  Routes,
  ReachedRoutes<Routes, Path, Upper<M>>,
  M
>;

type Upper<M> = Uppercase<M & string>;

/** The body of each received status of every operation a call may reach, `unknown` for one declaring no success. */
type CallBody<Op, M, R extends ResponseType, E> = [Op] extends [never]
  ? OperationBody<Op, M, R, E>
  : Op extends unknown
    ? OperationBody<Op, M, R, E>
    : never;

type OperationBody<Op, M, R extends ResponseType, E> = [ReceivedStatus<Op, E>] extends [never]
  ? Upper<M> extends "HEAD"
    ? undefined
    : unknown
  : {
      [S in ReceivedStatus<Op, E>]: StatusBody<S, Responses<Op, E>[S], M, R>;
    }[ReceivedStatus<Op, E>];

type CallResponse<Op, M, R extends ResponseType, E> = [Op] extends [never]
  ? OperationResponse<Op, M, R, E>
  : Op extends unknown
    ? OperationResponse<Op, M, R, E>
    : never;

type OperationResponse<Op, M, R extends ResponseType, E> = [ReceivedStatus<Op, E>] extends [never]
  ? EndpointFetchResponse<number, OperationBody<Op, M, R, E>>
  : [Extract<keyof Responses<Op, E>, RedirectStatus>] extends [never]
    ? {
        [S in ReceivedStatus<Op, E>]: EndpointFetchResponse<
          S,
          StatusBody<S, Responses<Op, E>[S], M, R>
        >;
      }[ReceivedStatus<Op, E>]
    : RedirectingResponse<Op, M, R, E, Extract<keyof Responses<Op, E>, RedirectStatus>>;

/**
 * The responses of an operation declaring a redirect status, told apart by Fetch's `redirected`. One not redirected is the operation's own: a declared status, or the redirect itself where the transport does not follow it (`0` for a browser's opaque redirect). A redirected one is the target's, of any status and body.
 */
type RedirectingResponse<Op, M, R extends ResponseType, E, Rd> =
  | {
      [S in Exclude<ReceivedStatus<Op, E>, RedirectStatus>]: EndpointFetchResponse<
        S,
        StatusBody<S, Responses<Op, E>[S], M, R>
      > &
        Unredirected;
    }[Exclude<ReceivedStatus<Op, E>, RedirectStatus>]
  | (EndpointFetchResponse<Rd | 0, unknown> & Unredirected)
  | (EndpointFetchResponse<number, unknown> & { readonly redirected: true });

type Unredirected = { readonly redirected: false };

type StatusBody<Status, B, M, R extends ResponseType> = ResponseBody<
  Status,
  R extends "json" ? B : MappedResponseType<R>,
  Upper<M>
>;

type ReceivedStatus<Op, E> = {
  [S in keyof Responses<Op, E>]: E extends true ? S : IsResolved<S> extends true ? S : never;
}[keyof Responses<Op, E>];

/** The responses a call receives: the declared ones, and with `E` the implicit ones they leave. */
type Responses<Op, E> = E extends true
  ? DeclaredResponses<Op> & Omit<ImplicitResponses<Op>, keyof DeclaredResponses<Op>>
  : DeclaredResponses<Op>;

type DeclaredResponses<Op> = Op extends { readonly response: infer Declared } ? Declared : never;

/**
 * The error bodies a route answers with on its own: its operation's `errors`, and the `500` a throwing handler gets.
 *
 * @internal
 * @example
 * type Errors = ImplicitResponses<Operations["POST"]>; // { 400: ValidationErrorWire | InvalidBodyErrorWire; 415: ErrorWire; 500: UnhandledErrorWire }
 */
export type ImplicitResponses<Op> = (Op extends { readonly errors?: infer Errors }
  ? NonNullable<Errors>
  : {}) & {
  500: UnhandledErrorWire;
};

/**
 * The route path a call reaches: the path itself when it is a route answering `Method` (and reached by a HEAD call for HEAD), else the route the matching list leads to, `never` when the node reached declares no operation for `Method` (a `405`).
 */
type ReachedRoute<Routes, Path extends string, Method> = [
  AnsweringRoutes<
    Routes,
    [Method] extends ["HEAD"] ? ReachingRoutes<Routes, Path, LookupMethods<Method>> : Path,
    Method
  >,
] extends [never]
  ? AnsweringRoutes<
      Routes,
      FirstReachingRoutes<Routes, PathMatches<Routes, Path>, LookupMethods<Method>>,
      Method
    >
  : Path;

type AnsweringRoutes<Routes, Paths, Method> = Paths extends keyof Routes
  ? [AnsweringOperation<Routes[Paths], Method>] extends [never]
    ? never
    : Paths
  : never;

/**
 * The operation a route answers `Method` with: its own, the GET one for a HEAD it declares no operation for (none when the route is registered for HEAD, which a HEAD handler answers), else its method-less one.
 */
type AnsweringOperation<Methods, Method> = Method extends keyof Methods
  ? Methods[Method]
  : Method extends "HEAD"
    ? "HEAD" extends Registered<Methods>
      ? never
      : AnsweringOperation<Methods, "GET">
    : "*" extends keyof Methods
      ? Methods["*" & keyof Methods]
      : never;

/**
 * The routes of the first node in the matching list a request for one of `Methods` reaches, `never` when that node holds a route the path may or may not match.
 */
type FirstReachingRoutes<Routes, List, Methods> = List extends [infer Head, ...infer Rest]
  ? ReachingRoutes<Routes, Head, Methods> extends infer Found
    ? [Found] extends [never]
      ? FirstReachingRoutes<Routes, Rest, Methods>
      : [Extract<Found, OpaqueRoutes<Routes>>] extends [never]
        ? Found
        : never
    : never
  : never;

/**
 * The routes the path may or may not match in the first node of the matching list a request for one of `Methods` reaches, `never` when that node holds none.
 */
type BlockingRoutes<Routes, List, Methods> = List extends [infer Head, ...infer Rest]
  ? ReachingRoutes<Routes, Head, Methods> extends infer Found
    ? [Found] extends [never]
      ? BlockingRoutes<Routes, Rest, Methods>
      : Extract<Found, OpaqueRoutes<Routes>>
    : never
  : never;

/**
 * The routes of one rou3 node a request reaches: those registered for one of `Methods`, else those registered for every method.
 */
type ReachingRoutes<Routes, Paths, Methods> =
  RegisteredFor<Routes, Paths, Methods> extends infer Found
    ? [Found] extends [never]
      ? RegisteredForAll<Routes, Paths>
      : Found
    : never;

type RegisteredFor<Routes, Paths, Method> = Paths extends keyof Routes
  ? Method extends Registered<Routes[Paths]>
    ? Paths
    : never
  : never;

type RegisteredForAll<Routes, Paths> = Paths extends keyof Routes
  ? "*" extends Registered<Routes[Paths]>
    ? Paths
    : never
  : never;

/** The methods whose routes a `Method` request reaches: GET's too for HEAD. */
type LookupMethods<Method> = [Method] extends ["HEAD"] ? "HEAD" | "GET" : Method;

type PathMatches<Routes, Path extends string> = Originals<
  Routes,
  Matches<ClientTree<Routes>, Segments<Path>, ClientKeys>
>;

type Originals<Routes, List> = { [I in keyof List]: NodeRoutes<Routes, List[I]> };

/**
 * The path a call sends: a pattern call's route filled with its params, see {@link FilledPath}, else the path itself. A pattern call keeps its route when the filled path may or may not match another one.
 */
type SentPath<Routes, Path extends string, M, P> = Path extends keyof Routes
  ? FilledPath<Path, P> extends infer Filled extends string
    ? [BlockedRoutes<Routes, Filled, M>] extends [never]
      ? Filled
      : Path
    : Path
  : Path;

/** The routes a `Method` request for any concrete path `Path` stands for reaches, see {@link PathVariants}. */
type ReachedRoutes<Routes, Path extends string, Method> = Path extends keyof Routes
  ? ReachedRoute<Routes, Path, Method>
  : PathVariants<Routes, Path> extends infer Variants
    ? Variants extends [infer Variant extends string]
      ? ReachedRoute<Routes, Variant, Method>
      : never
    : never;

/** The variants of {@link PathVariants} some route matches. */
type MatchedVariants<Routes, Path extends string> =
  PathVariants<Routes, Path> extends infer Variants
    ? Variants extends [infer Variant extends string]
      ? PathMatches<Routes, Variant> extends []
        ? never
        : Variant
      : never
    : never;

/** The routes some variant of {@link PathVariants} may or may not match, see {@link BlockingRoutes}. */
type BlockedRoutes<Routes, Path extends string, M> =
  PathVariants<Routes, Path> extends infer Variants
    ? Variants extends [infer Variant extends string]
      ? BlockingRoutes<Routes, PathMatches<Routes, Variant>, LookupMethods<Upper<M>>>
      : never
    : never;

/**
 * The paths rou3 tells apart for a path with holes (`${string}`), each in a tuple, since a union would fold a static path into the one with the hole: the path itself, for a hole no static segment is, and the path with a hole as each static segment it may be, which rou3 tries before the dynamic one.
 */
type PathVariants<Routes, Path extends string> = Path extends unknown
  ? [Path] | HoleFills<ClientTree<Routes>, Segments<Path>, "">
  : never;

type HoleFills<Node, Segs, Prefix extends string> = Segs extends [
  infer Head extends string,
  ...infer Rest,
]
  ? | ({} extends Record<Head, 1>
        ? {
            [K in keyof Node]: K extends `/${infer Segment}`
              ? Segment extends Head
                ? HoleFills<Node[K], Rest, `${Prefix}/${Segment}`>
                : never
              : never;
          }[keyof Node]
        : `/${Head}` extends keyof Node
          ? HoleFills<Node[`/${Head}`], Rest, `${Prefix}/${Head}`>
          : never)
    | (":" extends keyof Node ? HoleFills<Node[":"], Rest, `${Prefix}/${Head}`> : never)
  : [Prefix extends "" ? "/" : Prefix];

type MethodsAt<Routes, Path extends string> = {
  [M in Exclude<HTTPMethod, ForbiddenMethod>]: [ReachedRoutes<Routes, Path, M>] extends [never]
    ? never
    : M;
}[Exclude<HTTPMethod, ForbiddenMethod>];

type ClientTree<Routes> = PathTree<RouteNodePaths<Routes>, ClientKeys>;

interface ClientKeys {
  readonly leaf: "";
  readonly dynamic: ":";
  readonly wildcard: "**";
  readonly namedWildcard: "**:";
}

type CallInit = FetchOptions & { routerParams?: EndpointRouterParams };

function getCaptures(segments: readonly RouteSegment[]): RouteCapture[] {
  return segments.flat().filter((piece) => piece.kind === "capture");
}

function isParamGiven(capture: RouteCapture, params: EndpointRouterParams): boolean {
  return (
    getOwnParam(params, capture.key) !== undefined ||
    (capture.alias !== undefined && getOwnParam(params, capture.alias) !== undefined)
  );
}

function getOwnParam(params: EndpointRouterParams, key: string): Stringable | undefined {
  return Object.hasOwn(params, key) ? params[key] : undefined;
}

// #endregion
