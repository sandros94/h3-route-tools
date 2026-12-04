import type { HTTPMethod } from "h3";
import { ofetch } from "ofetch";
import type { $Fetch, FetchOptions, FetchResponse, MappedResponseType, ResponseType } from "ofetch";
import { addRoute, createRouter, findRoute } from "rou3";

import type { Flat, ForbiddenMethod } from "../_internal/types.ts";
import type { MethodName } from "../endpoint.ts";
import type { UnhandledErrorWire } from "../wire.ts";
import type {
  IsResolved,
  MatchingRoutes,
  OpaqueRoutes,
  NodeRoutes,
  PathTree,
  RedirectStatus,
  RegisteredMethods,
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
export type EndpointFetchResponse<TStatus, TData> = FetchResponse<TData> & {
  readonly status: TStatus extends number ? TStatus : number;
};

/**
 * A `$fetch` typed by a route map. Call it with a route path, as its rou3 pattern with `routerParams` or as a concrete path, then ofetch options. The route types `method`, `routerParams`, `query` and its alias `params`, `headers` and `body`.
 *
 * A body is typed per declared media type: a JSON value for JSON, a `FormData` or `URLSearchParams` for the form types. Any other media type needs its lowercase `content-type` header. Headers the route does not declare are passed as sent.
 *
 * `method` takes every method but `CONNECT` and `TRACE`, which Fetch refuses to send.
 *
 * A call resolves to the response body below status 400 and throws a `FetchError` from 400 up, unless `ignoreResponseError` is set. With it, a call also resolves to the errors the route answers on its own, a status the operation declares too typed by either body. An operation declaring a redirect resolves to `unknown`: the redirect itself or its target's response, which `raw` tells apart by `redirected`. A HEAD call is typed by the operation the route answers HEAD with, the GET one unless it declares its own, and resolves to `undefined`.
 *
 * @example
 * const issue = await $fetch("/projects/:id/issues", { method: "POST", routerParams: { id: "web" }, body });
 * const list = await $fetch("/projects/web/issues", { query: { limit: 10 } });
 */
export interface EndpointFetch<TRoutes> {
  <
    TPath extends string,
    TMethod extends FetchMethodName = "GET",
    TResponseType extends ResponseType = "json",
    TIgnoreResponseError extends boolean = false,
  >(
    path: PathInput<TRoutes, TPath, TMethod>,
    ...options: CallArgs<TRoutes, TPath, TMethod, TResponseType, TIgnoreResponseError>
  ): Promise<
    CallBody<
      ReachedOperation<TRoutes, TPath, TMethod>,
      TMethod,
      TResponseType,
      TIgnoreResponseError
    >
  >;
  raw<
    TPath extends string,
    TMethod extends FetchMethodName = "GET",
    TResponseType extends ResponseType = "json",
    TIgnoreResponseError extends boolean = false,
  >(
    path: PathInput<TRoutes, TPath, TMethod>,
    ...options: CallArgs<TRoutes, TPath, TMethod, TResponseType, TIgnoreResponseError>
  ): Promise<
    CallResponse<
      ReachedOperation<TRoutes, TPath, TMethod>,
      TMethod,
      TResponseType,
      TIgnoreResponseError
    >
  >;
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
export function createEndpointFetch<TRoutes = EndpointRoutes>(
  options: EndpointFetchOptions = {},
): EndpointFetch<TRoutes> {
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

  return endpointFetch as unknown as EndpointFetch<TRoutes>;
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
 * The path of a call: a route path, or a concrete path some route matches, refused with a message when it holds a query or a fragment, when the route a `TMethod` request reaches may or may not match it, or when a hole of its type (`${string}`) may also be a static segment of another route.
 */
type PathInput<TRoutes, TPath extends string, TMethod> = TPath extends keyof TRoutes
  ? TPath
  : TPath extends `${string}${"?" | "#"}${string}`
    ? `${TPath} holds a query or a fragment: pass the query as \`query\``
    : PathMatches<TRoutes, TPath> extends infer List
      ? List extends []
        ? keyof TRoutes & string
        : BlockingRoutes<TRoutes, List, LookupMethods<Upper<TMethod>>> extends infer Route extends
              string
          ? [Route] extends [never]
            ? HoleRoutes<TRoutes, TPath, LookupMethods<Upper<TMethod>>> extends infer Hole extends
                string
              ? [Hole] extends [never]
                ? TPath
                : `'${TPath}' may also reach '${Hole}': call the route with routerParams`
              : TPath
            : `'${TPath}' may or may not match '${Route}': call the route with routerParams`
          : TPath
      : never;

type CallArgs<TRoutes, TPath extends string, TMethod, TResponseType, TIgnoreResponseError> =
  {} extends CallOptions<TRoutes, TPath, TMethod, TResponseType, TIgnoreResponseError>
    ? [options?: CallOptions<TRoutes, TPath, TMethod, TResponseType, TIgnoreResponseError>]
    : [options: CallOptions<TRoutes, TPath, TMethod, TResponseType, TIgnoreResponseError>];

type CallOptions<
  TRoutes,
  TPath extends string,
  TMethod,
  TResponseType,
  TIgnoreResponseError,
  TRoute = ReachedRoute<TRoutes, TPath, Upper<TMethod>>,
> = Omit<FetchOptions, "method" | "params" | "query" | "headers" | "body" | Typing> &
  ([TRoute] extends [never]
    ? UnmatchedOptions<TRoutes, TPath, TMethod>
    : RouteOptions<OperationAt<TRoutes, TRoute, TMethod>, TRoute, TPath, TMethod>) & {
    responseType?: TResponseType;
    ignoreResponseError?: TIgnoreResponseError;
  };

/**
 * The options of a call reaching no operation: ofetch's own for a path no route matches or one a route may or may not match, which {@link PathInput} refuses, else a `method` the path answers.
 */
type UnmatchedOptions<TRoutes, TPath extends string, TMethod> =
  PathMatches<TRoutes, TPath> extends infer List extends unknown[]
    ? List extends []
      ? LooseOptions
      : [BlockingRoutes<TRoutes, List, LookupMethods<Upper<TMethod>>>] extends [never]
        ? MethodsAt<TRoutes, TPath> extends infer Answered extends string
          ? { method: Answered | Lowercase<Answered> }
          : never
        : LooseOptions
    : never;

type LooseOptions = Pick<FetchOptions, "method" | "query" | "params" | "headers" | "body">;

type RouteOptions<TOperation, TRoute, TPath, TMethod> = (Upper<TMethod> extends "GET"
  ? { method?: TMethod }
  : { method: TMethod }) &
  Flat<
    ParamsOption<TOperation, TRoute, TPath> &
      QueryOption<Part<TOperation, "query">> &
      BodyOption<TOperation, TMethod>
  >;

// A call names the route itself, not a concrete path the route's pattern also fits as a type
type ParamsOption<TOperation, TRoute, TPath> = [TRoute, TPath] extends [TPath, TRoute]
  ? [keyof Part<TOperation, "params">] extends [never]
    ? // a route path rou3 reads syntax from, which a call fills with `routerParams`, an empty one included
      TPath extends `${string}${":" | "*" | "(" | "{" | "\\"}${string}`
      ? { routerParams: {} }
      : { routerParams?: never }
    : { routerParams: Part<TOperation, "params"> }
  : { routerParams?: never };

/** The `query` of a call, and ofetch's `params`, its alias, typed alike but optional. */
type QueryOption<TQuery> = (unknown extends TQuery
  ? { query?: FetchOptions["query"] }
  : {} extends TQuery
    ? { query?: TQuery }
    : { query: TQuery }) & {
  params?: unknown extends TQuery ? FetchOptions["query"] : TQuery;
};

type BodyOption<TOperation, TMethod> =
  Upper<TMethod> extends "GET" | "HEAD"
    ? { body?: never } & HeadersOption<Part<TOperation, "headers">, {}>
    : unknown extends Part<TOperation, "body">
      ? { body?: FetchOptions["body"] } & HeadersOption<Part<TOperation, "headers">, {}>
      : Part<TOperation, "body"> extends infer Bodies
        ? {
            [K in keyof Bodies]: MediaOption<K, Bodies[K], Part<TOperation, "headers">>;
          }[keyof Bodies]
        : never;

/**
 * The `body` and `headers` of a call sending `TBody` as the media type `K`: a JSON value is sent as ofetch sends it, a form class sets its own content type, any other media type needs its `content-type`.
 */
type MediaOption<K, TBody, TDeclared> = (undefined extends TBody
  ? { body?: TBody }
  : { body: TBody }) &
  // the media types ofetch sends a JSON value body as, or that take it
  (K extends "application/json" | "application/*" | "*/*"
    ? HeadersOption<TDeclared, { "content-type"?: ContentType<"application/json"> }>
    : // the media types a body value kind sets on its own: `FormData` and `URLSearchParams`
      K extends "multipart/form-data" | "application/x-www-form-urlencoded"
      ? HeadersOption<TDeclared, { "content-type"?: never }>
      : HeadersOption<TDeclared, { "content-type": ContentType<K> }>);

/**
 * The `headers` of a call: an open record typing the declared headers and `TExtra`, required when either requires a header, else a `Headers` instance too (any `HeadersInit` when neither types any header).
 */
type HeadersOption<TDeclared, TExtra> = (
  unknown extends TDeclared ? TExtra : TDeclared & TExtra
) extends infer Merged
  ? {} extends Merged
    ? unknown extends TDeclared
      ? [keyof TExtra] extends [never]
        ? { headers?: HeadersInit }
        : { headers?: (Flat<Merged> & OpenHeaders<Merged>) | Headers }
      : { headers?: (Flat<Merged> & OpenHeaders<Merged>) | Headers }
    : { headers: Flat<Merged> & OpenHeaders<Merged> }
  : never;

/**
 * Headers a route does not declare, which reach it as sent: any value but `null` and `undefined` (sent as their text), `null` too when a declared literal takes it.
 */
type OpenHeaders<THeaders> = {
  readonly [name: string]: {} | Extract<THeaders[keyof THeaders], null>;
};

type ContentType<K> = K extends `${infer Type}/*`
  ? `${Type}/${string}`
  : (K & string) | `${K & string};${string}`;

type Part<TOperation, K extends string> = TOperation extends { readonly [P in K]: infer V }
  ? V
  : unknown;

type OperationAt<TRoutes, TRoute, TMethod> = TRoute extends keyof TRoutes
  ? AnsweringOperation<TRoutes[TRoute], Upper<TMethod>>
  : never;

type ReachedOperation<TRoutes, TPath extends string, TMethod> = OperationAt<
  TRoutes,
  ReachedRoute<TRoutes, TPath, Upper<TMethod>>,
  TMethod
>;

type Upper<TMethod> = Uppercase<TMethod & string>;

/** The body of each received status, `unknown` for a route declaring no success. */
type CallBody<TOperation, TMethod, TResponseType extends ResponseType, TIgnoreResponseError> = [
  ReceivedStatus<TOperation, TIgnoreResponseError>,
] extends [never]
  ? Upper<TMethod> extends "HEAD"
    ? undefined
    : unknown
  : {
      [S in ReceivedStatus<TOperation, TIgnoreResponseError>]: StatusBody<
        S,
        Responses<TOperation, TIgnoreResponseError>[S],
        TMethod,
        TResponseType
      >;
    }[ReceivedStatus<TOperation, TIgnoreResponseError>];

type CallResponse<TOperation, TMethod, TResponseType extends ResponseType, TIgnoreResponseError> = [
  ReceivedStatus<TOperation, TIgnoreResponseError>,
] extends [never]
  ? EndpointFetchResponse<
      number,
      CallBody<TOperation, TMethod, TResponseType, TIgnoreResponseError>
    >
  : [Extract<keyof Responses<TOperation, TIgnoreResponseError>, RedirectStatus>] extends [never]
    ? {
        [S in ReceivedStatus<TOperation, TIgnoreResponseError>]: EndpointFetchResponse<
          S,
          StatusBody<S, Responses<TOperation, TIgnoreResponseError>[S], TMethod, TResponseType>
        >;
      }[ReceivedStatus<TOperation, TIgnoreResponseError>]
    : RedirectingResponse<
        TOperation,
        TMethod,
        TResponseType,
        TIgnoreResponseError,
        Extract<keyof Responses<TOperation, TIgnoreResponseError>, RedirectStatus>
      >;

/**
 * The responses of an operation declaring a redirect status, told apart by Fetch's `redirected`. One not redirected is the operation's own: a declared status, or the redirect itself where the transport does not follow it (`0` for a browser's opaque redirect). A redirected one is the target's, of any status and body.
 */
type RedirectingResponse<
  TOperation,
  TMethod,
  TResponseType extends ResponseType,
  TIgnoreResponseError,
  TRedirect,
> =
  | {
      [
        S in Exclude<ReceivedStatus<TOperation, TIgnoreResponseError>, RedirectStatus>
      ]: EndpointFetchResponse<
        S,
        StatusBody<S, Responses<TOperation, TIgnoreResponseError>[S], TMethod, TResponseType>
      > &
        Unredirected;
    }[Exclude<ReceivedStatus<TOperation, TIgnoreResponseError>, RedirectStatus>]
  | (EndpointFetchResponse<TRedirect | 0, unknown> & Unredirected)
  | (EndpointFetchResponse<number, unknown> & { readonly redirected: true });

type Unredirected = { readonly redirected: false };

type StatusBody<TStatus, TBody, TMethod, TResponseType extends ResponseType> = ResponseBody<
  TStatus,
  TResponseType extends "json" ? TBody : MappedResponseType<TResponseType>,
  Upper<TMethod>
>;

type ReceivedStatus<TOperation, TIgnoreResponseError> = {
  [S in keyof Responses<TOperation, TIgnoreResponseError>]: TIgnoreResponseError extends true
    ? S
    : IsResolved<S> extends true
      ? S
      : never;
}[keyof Responses<TOperation, TIgnoreResponseError>];

/**
 * The responses a call receives: the declared ones, and with `TIgnoreResponseError` the implicit ones too. A status both declare receives either body, since a declared status never replaces an error the route answers on its own.
 */
type Responses<TOperation, TIgnoreResponseError> = TIgnoreResponseError extends true
  ? MergedResponses<DeclaredResponses<TOperation>, ImplicitResponses<TOperation>>
  : DeclaredResponses<TOperation>;

/**
 * The declared responses of an operation merged with the ones its route answers on its own, a status both have receiving either body.
 *
 * @internal
 * @example
 * type Received = MergedResponses<{ 400: Rejected }, ImplicitResponses<Operations["POST"]>>; // { 400: Rejected | ValidationErrorWire | InvalidBodyErrorWire; 415: ErrorWire; 500: UnhandledErrorWire }
 */
export type MergedResponses<TDeclared, TImplicit> = [TDeclared] extends [never]
  ? never
  : {
      [S in keyof TDeclared | keyof TImplicit]:
        | (S extends keyof TDeclared ? TDeclared[S] : never)
        | (S extends keyof TImplicit ? TImplicit[S] : never);
    };

type DeclaredResponses<TOperation> = TOperation extends { readonly response: infer Declared }
  ? Declared
  : never;

/**
 * The error bodies a route answers with on its own: its operation's `errors`, and the `500` a throwing handler gets.
 *
 * @internal
 * @example
 * type Errors = ImplicitResponses<Operations["POST"]>; // { 400: ValidationErrorWire | InvalidBodyErrorWire; 415: ErrorWire; 500: UnhandledErrorWire }
 */
export type ImplicitResponses<TOperation> = (TOperation extends { readonly errors?: infer Errors }
  ? NonNullable<Errors>
  : {}) & {
  500: UnhandledErrorWire;
};

/**
 * The route path a call reaches: the path itself when it is a route answering `TMethod` (and reached by a HEAD call for HEAD), else the route the matching list leads to, `never` when the node reached declares no operation for `TMethod` (a `405`).
 */
type ReachedRoute<TRoutes, TPath extends string, TMethod> = [
  AnsweringRoutes<
    TRoutes,
    [TMethod] extends ["HEAD"] ? ReachingRoutes<TRoutes, TPath, LookupMethods<TMethod>> : TPath,
    TMethod
  >,
] extends [never]
  ? AnsweringRoutes<
      TRoutes,
      FirstReachingRoutes<TRoutes, PathMatches<TRoutes, TPath>, LookupMethods<TMethod>>,
      TMethod
    >
  : TPath;

type AnsweringRoutes<TRoutes, TPaths, TMethod> = TPaths extends keyof TRoutes
  ? [AnsweringOperation<TRoutes[TPaths], TMethod>] extends [never]
    ? never
    : TPaths
  : never;

/**
 * The operation a route answers `TMethod` with: its own, the GET one for a HEAD it declares no operation for (none when the route is registered for HEAD, which a HEAD handler answers), else its method-less one.
 */
type AnsweringOperation<TMethods, TMethod> = TMethod extends keyof TMethods
  ? TMethods[TMethod]
  : TMethod extends "HEAD"
    ? "HEAD" extends RegisteredMethods<TMethods>
      ? never
      : AnsweringOperation<TMethods, "GET">
    : "*" extends keyof TMethods
      ? TMethods["*" & keyof TMethods]
      : never;

/**
 * The routes of the first node in the matching list a request for one of `TMethods` reaches, `never` when that node holds a route the path may or may not match.
 */
type FirstReachingRoutes<TRoutes, TList, TMethods> = TList extends [infer Head, ...infer Rest]
  ? ReachingRoutes<TRoutes, Head, TMethods> extends infer Found
    ? [Found] extends [never]
      ? FirstReachingRoutes<TRoutes, Rest, TMethods>
      : [Extract<Found, OpaqueRoutes<TRoutes>>] extends [never]
        ? Found
        : never
    : never
  : never;

/**
 * The routes the path may or may not match in the first node of the matching list a request for one of `TMethods` reaches, `never` when that node holds none.
 */
type BlockingRoutes<TRoutes, TList, TMethods> = TList extends [infer Head, ...infer Rest]
  ? ReachingRoutes<TRoutes, Head, TMethods> extends infer Found
    ? [Found] extends [never]
      ? BlockingRoutes<TRoutes, Rest, TMethods>
      : Extract<Found, OpaqueRoutes<TRoutes>>
    : never
  : never;

/**
 * The routes of one rou3 node a request reaches: those registered for one of `TMethods`, else those registered for every method.
 */
type ReachingRoutes<TRoutes, TPaths, TMethods> =
  RegisteredFor<TRoutes, TPaths, TMethods> extends infer Found
    ? [Found] extends [never]
      ? RegisteredForAll<TRoutes, TPaths>
      : Found
    : never;

type RegisteredFor<TRoutes, TPaths, TMethod> = TPaths extends keyof TRoutes
  ? TMethod extends RegisteredMethods<TRoutes[TPaths]>
    ? TPaths
    : never
  : never;

type RegisteredForAll<TRoutes, TPaths> = TPaths extends keyof TRoutes
  ? "*" extends RegisteredMethods<TRoutes[TPaths]>
    ? TPaths
    : never
  : never;

/** The methods whose routes a `TMethod` request reaches: GET's too for HEAD. */
type LookupMethods<TMethod> = [TMethod] extends ["HEAD"] ? "HEAD" | "GET" : TMethod;

type PathMatches<TRoutes, TPath extends string> = Originals<
  TRoutes,
  MatchingRoutes<ClientTree<TRoutes>, Segments<TPath>, ClientKeys>
>;

type Originals<TRoutes, TList> = { [I in keyof TList]: NodeRoutes<TRoutes, TList[I]> };

/** The routes a request for one of `TMethods` may reach through a hole of `TPath` instead. */
type HoleRoutes<TRoutes, TPath extends string, TMethods> = ReachingRoutes<
  TRoutes,
  NodeRoutes<TRoutes, HoleNodes<ClientTree<TRoutes>, Segments<TPath>>>,
  TMethods
>;

/**
 * The route nodes of the static segments a segment type with holes may also be, under the nodes the path matches, as rou3 tries a static node before the dynamic one.
 */
type HoleNodes<TNode, TSegments> = TSegments extends [infer Head extends string, ...infer Rest]
  ? // a segment type with holes (`${string}`), not one holding a single string
    | ({} extends Record<Head, 1>
        ? {
            [K in keyof TNode]: K extends `/${infer Segment}`
              ? Segment extends Head
                ? MatchingRoutes<TNode[K], Rest, ClientKeys>[number]
                : never
              : never;
          }[keyof TNode]
        : never)
    | (`/${Head}` extends keyof TNode ? HoleNodes<TNode[`/${Head}`], Rest> : never)
    | (":" extends keyof TNode ? HoleNodes<TNode[":"], Rest> : never)
  : never;

type MethodsAt<TRoutes, TPath extends string> = {
  [M in Exclude<HTTPMethod, ForbiddenMethod>]: [ReachedRoute<TRoutes, TPath, M>] extends [never]
    ? never
    : M;
}[Exclude<HTTPMethod, ForbiddenMethod>];

type ClientTree<TRoutes> = PathTree<RouteNodePaths<TRoutes>, ClientKeys>;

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
