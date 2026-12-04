import type {
  EndpointOperation,
  EndpointRoute,
  EndpointsDefinition,
  InferRoutes,
  RoutePath,
} from "h3-route-tools";
import type { IsOpaqueRoute, RouteNodes, Segments } from "h3-route-tools/fetch/internal";
import type { OperationKey, RecordNeeds, RouteIssues } from "h3-route-tools/internal";
import type { HTTPMethod } from "nitro/h3";

import type { Flat } from "../_internal/types.ts";

/**
 * The handler files of an app by route path in rou3 syntax, then by registered method (`""` for a file without a method suffix), each as the type of its module.
 *
 * @example
 * type Files = { "/notes": { GET: typeof import("./server/routes/notes/index.get.ts") } };
 */
export type RouteFiles = { readonly [path: string]: { readonly [method: string]: unknown } };

/**
 * The default export of a handler module, `unknown` when the module has none or when the module or its default export is `any`, which is the type of an import TypeScript resolves no types for.
 *
 * @example
 * type Handler = HandlerOf<typeof import("./server/routes/notes/index.get.ts")>;
 */
export type HandlerOf<Module> =
  IsAny<Module> extends true
    ? unknown
    : Module extends { readonly default: infer Handler }
      ? IsAny<Handler> extends true
        ? unknown
        : Handler
      : unknown;

/**
 * A handler when it is a `defineEndpoint` endpoint, else `never`, an `any` handler included.
 *
 * @example
 * type Endpoint = EndpointOf<HandlerOf<typeof import("./server/routes/notes/index.get.ts")>>;
 */
export type EndpointOf<Handler> =
  IsAny<Handler> extends true
    ? never
    : Handler extends { readonly "~endpoint": object }
      ? Handler
      : never;

/**
 * The methods nitro serves by the method files of a path, before its file without a method suffix and the registered routes of the path: the method of each file, and HEAD by a GET file.
 *
 * @internal
 * @example
 * type Served = FileMethods<{ GET: typeof import("./server/routes/notes/index.get.ts") }>; // "GET" | "HEAD"
 */
export type FileMethods<Methods> =
  | Extract<keyof Methods, HTTPMethod>
  | ("GET" extends keyof Methods ? "HEAD" : never);

/**
 * The routes of the registered records nitro serves next to an app's handler files: a record route a file without a method suffix serves the path of is left out, and one sharing its path with method files keeps the methods they leave.
 *
 * @example
 * type Served = UnshadowedRoutes<
 *   { "/api/notes": { "": typeof import("./server/api/notes.ts") } },
 *   RegisteredRoutes<"/api", typeof import("./server/lib/api.ts")>
 * >;
 */
export type UnshadowedRoutes<Files, Registered> = {
  [P in keyof Registered as IsServedWhole<Files, P> extends true ? never : P]: RemainingRoute<
    Files,
    P,
    Registered[P]
  >;
};

/**
 * The route map of an app's handler files and of the records it registers, as `createEndpointFetch` takes it. Each file is typed as `EndpointRoute` types its handler: an endpoint by its operations, a plain handler by its return for every method.
 *
 * A method file registers the path for its method. It contributes the operation its handler answers the method with, as `EndpointOperation` reads it, so a HEAD file's endpoint without a HEAD operation answers by its GET one. It contributes none when its endpoint answers the method with a `405`, or the module has no types.
 *
 * A file without a method suffix registers the path for every method and contributes the operations of its handler. A registered route keeps its registration and its operations, and has none when a file without a method suffix serves the path. Both answer only the methods no method file of the path serves, HEAD served by the GET file when there is one.
 *
 * @example
 * type Routes = NitroRoutes<
 *   { "/notes": { GET: typeof import("./server/routes/notes/index.get.ts") } },
 *   RegisteredRoutes<"/api", typeof import("./server/lib/api.ts")>
 * >;
 */
export type NitroRoutes<Files extends RouteFiles, Registered = {}> = MergeRoutes<
  FileRoutes<Files>,
  UnshadowedRoutes<Files, Registered>
>;

/**
 * The routes of a module registered with `routeTools.register`, mounted under `Route` as nitro serves them: those of its default export when it is a `defineEndpoints` record, an open one included, each with the params of its full path, else none.
 *
 * @example
 * type Api = RegisteredRoutes<"/api", typeof import("./server/lib/api.ts")>;
 */
export type RegisteredRoutes<Route extends RoutePath, Module> = [ModuleRecord<Module>] extends [
  never,
]
  ? {}
  : InferRoutes<{ [K in Route]: ModuleRecord<Module> }>;

/**
 * `unknown` when the default export of a module registered with `routeTools.register` is a `defineEndpoints` record whose params schemas fit the full paths of their endpoints under `Route`, else an object whose keys name the module and each mismatch: a key a schema requires that no path captures, or one of the checks of `RouteIssues` on the full paths.
 *
 * @example
 * undefined as unknown satisfies RecordIssues<"/api", "./server/lib/api.ts", typeof import("./server/lib/api.ts")>;
 */
export type RecordIssues<Route extends string, Handler extends string, Module> = [
  ModuleRecord<Module>,
] extends [never]
  ? NotRecordIssue<Route, Handler>
  : BothIssues<
      RecordNeedsIssue<Route, Handler, RecordNeeds<{ [K in Route]: ModuleRecord<Module> }>>,
      PrefixedIssues<Route, RouteIssues<{ [K in Route]: ModuleRecord<Module> }>[Route]>
    >;

/**
 * `unknown` when the `validate.params` schema of a handler module's endpoint matches the params of `Path`, else an object whose keys name each mismatch: a param of `Path` missing from the schema, a schema key that accepts no string, or a schema key `Path` does not capture.
 *
 * @example
 * undefined as unknown satisfies ParamsIssues<"/notes/:id", typeof import("./server/routes/notes/[id].ts")>;
 */
export type ParamsIssues<Path extends string, Module> = [ModuleEndpoint<Module>] extends [never]
  ? unknown
  : BothIssues<
      RouteIssues<{ [K in Path]: ModuleEndpoint<Module> }>[Path],
      NeedsIssue<Path, EndpointNeeds<Path, ModuleEndpoint<Module>>>
    >;

/**
 * `unknown` when nitro serves every path of a module registered with `routeTools.register` under `Route` by the record, else an object whose keys name each record path and method another nitro route serves first: a route of `Files`, which maps each path to the methods it is registered for (`""` for every method), a GET route serving HEAD too, or the route of a record registered under one of the prefixes of `Records`. A route takes a record path when it walks the record's prefix on the same rou3 nodes and either matches every path of the record path off the record's catch-all, or ends on that catch-all and outranks the record there as rou3 ranks the routes of one node. A route for every method ending in a bare `**` on that catch-all, or a record on it, ties with the record, nitro serving the one registered first, and is named too. Under a prefix with params, a route with a static segment for a param of the prefix takes only some of the paths and is not reported, nor is a route rou3 matches by a regex. A file route of the same path as a record path is left to {@link UnshadowedRoutes}.
 *
 * @example
 * undefined as unknown satisfies ShadowIssues<"/api", typeof import("./server/lib/api.ts"), { "/api/:id": "GET" }, never>;
 */
export type ShadowIssues<Route extends RoutePath, Module, Files, Records extends string> = [
  Shadows<Route, RegisteredRoutes<Route, Module>, Files, Records>,
] extends [never]
  ? unknown
  : { [K in Shadows<Route, RegisteredRoutes<Route, Module>, Files, Records>]: never };

/**
 * `unknown` when the endpoint of a method file (`notes.get.ts`) answers the method nitro registers the file for, and declares no operation for a method nitro never routes to it, else an object whose keys name each issue. nitro routes its own method to a method file, and HEAD to a GET file. An endpoint serves HEAD by its GET operation when it declares no HEAD one, so a HEAD file whose endpoint answers GET only passes. A plain handler is not checked. An endpoint with a HEAD operation in a GET file passes next to a HEAD file of the same path, which nitro routes HEAD to instead.
 *
 * @example
 * undefined as unknown satisfies MethodIssues<"/notes", "GET", typeof import("./server/routes/notes/index.get.ts")>;
 */
export type MethodIssues<Path extends string, Method extends string, Module> = [
  ModuleEndpoint<Module>,
] extends [never]
  ? unknown
  : [MethodIssue<Path, Method, keyof EndpointRoute<ModuleEndpoint<Module>, Path>>] extends [never]
    ? unknown
    : {
        [
          Message in MethodIssue<Path, Method, keyof EndpointRoute<ModuleEndpoint<Module>, Path>>
        ]: never;
      };

// #region internal

type IsAny<T> = [0] extends [1 & T] ? true : false;

type ModuleEndpoint<Module> = EndpointOf<HandlerOf<Module>>;

/**
 * The handler of a module the route map types, as `EndpointRoute` types a handler: an endpoint by its operations, a plain handler by its return for every method. `never` for a module without types or whose default export is no handler.
 */
type ModuleHandler<Module> =
  HandlerOf<Module> extends (...args: never[]) => unknown ? HandlerOf<Module> : never;

type AnsweredOperation<Path extends string, Module, Method> = Method extends HTTPMethod
  ? [ModuleHandler<Module>] extends [never]
    ? never
    : EndpointOperation<ModuleHandler<Module>, Path, Method>
  : never;

type MethodFileOperations<Path extends string, Methods> = {
  [
    M in keyof Methods as [AnsweredOperation<Path, Methods[M], M>] extends [never] ? never : M
  ]: AnsweredOperation<Path, Methods[M], M>;
};

type UntypedMethods<Methods, Typed> = Exclude<
  FileMethods<Methods>,
  keyof Typed | ("GET" extends keyof Typed ? "HEAD" : never)
>;

// HEAD is left to the GET operation, as a route without its own HEAD operation answers it
type ExpandedRoute<Route, Covered extends PropertyKey> = Omit<Route, "*" | Covered> & {
  [M in Exclude<HTTPMethod, keyof Route | Covered | "HEAD">]: Route["*" & keyof Route];
};

type BehindMethodFiles<Route, Methods, Typed> = "*" extends keyof Route
  ? [UntypedMethods<Methods, Typed>] extends [never]
    ? Omit<Route, FileMethods<Methods>>
    : ExpandedRoute<Route, FileMethods<Methods>>
  : Omit<Route, FileMethods<Methods>>;

type AllMethodsFile<Path extends string, Methods, Typed> = "" extends keyof Methods
  ? [ModuleHandler<Methods[""]>] extends [never]
    ? {}
    : BehindMethodFiles<EndpointRoute<ModuleHandler<Methods[""]>, Path>, Methods, Typed>
  : {};

type FileRegistration<Methods> = "" extends keyof Methods
  ? "*"
  : Extract<keyof Methods, HTTPMethod>;

type RegisteredMarker<R> = "*" extends R ? {} : { "~registered": R };

type PathRoute<Path extends string, Methods> =
  MethodFileOperations<Path, Methods> extends infer Typed
    ? Flat<
        Typed & AllMethodsFile<Path, Methods, Typed> & RegisteredMarker<FileRegistration<Methods>>
      >
    : never;

type FileRoutes<Files> = { [P in keyof Files & string]: PathRoute<P, Files[P]> };

type IsServedWhole<Files, Path> = Path extends keyof Files
  ? "" extends keyof Files[Path]
    ? true
    : false
  : false;

type RemainingRoute<Files, Path, Methods> = Path extends keyof Files & string
  ? BehindMethodFiles<Methods, Files[Path], MethodFileOperations<Path, Files[Path]>>
  : Methods;

type RegistrationOf<Routes, Path> = Path extends keyof Routes
  ? Routes[Path] extends { readonly "~registered": infer R }
    ? R
    : "*"
  : never;

type MergeRoutes<A, B> = {
  [P in keyof A | keyof B]: Flat<
    Omit<P extends keyof A ? A[P] : {}, "~registered"> &
      Omit<P extends keyof B ? B[P] : {}, "~registered"> &
      RegisteredMarker<RegistrationOf<A, P> | RegistrationOf<B, P>>
  >;
};

type ModuleRecord<Module> =
  HandlerOf<Module> extends { readonly "~endpoints": EndpointsDefinition }
    ? HandlerOf<Module>
    : never;

type PrefixedIssues<Route extends string, Issues> = unknown extends Issues
  ? unknown
  : { [K in keyof Issues & string as `routeTools.register '${Route}': ${K}`]: never };

type NotRecordIssue<Route extends string, Handler extends string> = {
  [
    K in `routeTools.register '${Route}': the default export of '${Handler}' is not a defineEndpoints record: serve a plain handler as a route file`
  ]: never;
};

type RecordNeedsIssue<Route extends string, Handler extends string, Needs extends string> = [
  Needs,
] extends [never]
  ? unknown
  : {
      [
        K in `routeTools.register '${Route}': params schema key '${Needs}' in '${Handler}' is not a param of its path`
      ]: never;
    };

type EndpointNeeds<Path extends string, E> = RecordNeeds<{ [K in Path]: E }>;

type NeedsIssue<Path extends string, Needs extends string> = [Needs] extends [never]
  ? unknown
  : { [K in `params schema key '${Needs}' is not a param of '${Path}'`]: never };

type BothIssues<A, B> = unknown extends A ? B : unknown extends B ? A : Flat<A & B>;

type IsWildcard<S> = S extends "**" | `**:${string}` ? true : false;

type IsDynamic<S> = S extends `:${string}` ? true : false;

type HasMinOneSegment<P> = P extends [] ? false : P extends ["**"] ? false : true;

/** Whether the node segments `F` match every path of the node segments `P`. */
type IsCovering<F, P> = F extends [infer FH extends string, ...infer FR]
  ? FH extends "**"
    ? true
    : FH extends `**:${string}`
      ? HasMinOneSegment<P>
      : P extends [infer PH extends string, ...infer PR]
        ? IsWildcard<PH> extends true
          ? false
          : IsDynamic<FH> extends true
            ? IsCovering<FR, PR>
            : IsDynamic<PH> extends true
              ? false
              : FH extends PH
                ? IsCovering<FR, PR>
                : false
        : false
  : P extends []
    ? true
    : false;

/**
 * How rou3 ranks a route ending in a catch-all against the record's bare `**` on the same node: a bare `**` ties with it, a `**:name` (or `:name+`, which rou3 adds as one) outranks it on one segment or more, a `*` or a `:name(.*)` outranks it on every path.
 */
type CatchAllKind<F extends string> = F extends `${string}/**`
  ? "bare"
  : F extends `${string}/**:${string}` | `${string}/:${string}+`
    ? "named"
    : "any";

/**
 * Whether nitro's router serves every path of the record path `P` by the route `F`, both as node segments, before the route of the record, which is the wildcard of the node its prefix `N` lands on: `F` walks the prefix on the same nodes, then sits below it, or on it but off its wildcard, and matches every path of `P`, or ends on that wildcard and outranks the record there (`K`, see {@link CatchAllKind}). A bare `**` there takes the methods it is registered for, which {@link FileShadows} narrows.
 */
type IsTaking<F, P, N extends unknown[], K> = N extends [unknown, ...infer NR]
  ? F extends [infer FH extends string, ...infer FR]
    ? P extends [infer PH extends string, ...infer PR]
      ? IsDynamic<PH> extends true
        ? IsDynamic<FH> extends true
          ? IsTaking<FR, PR, NR, K>
          : false
        : FH extends PH
          ? IsTaking<FR, PR, NR, K>
          : false
      : false
    : false
  : F extends [infer FH extends string, ...infer FR]
    ? IsWildcard<FH> extends true
      ? FR extends []
        ? K extends "named"
          ? HasMinOneSegment<P>
          : true
        : false
      : IsCovering<F, P>
    : P extends []
      ? true
      : false;

/** Whether the node segments `F` end on the wildcard of the node the prefix segments `N` land on. */
type IsOnCatchAll<F, N> = N extends [infer NH extends string, ...infer NR]
  ? F extends [infer FH extends string, ...infer FR]
    ? (IsDynamic<NH> extends true ? IsDynamic<FH> : FH extends NH ? true : false) extends true
      ? IsOnCatchAll<FR, NR>
      : false
    : false
  : F extends [infer FH extends string]
    ? IsWildcard<FH>
    : false;

/** Whether the route `F` ends on the catch-all of the record under the prefix segments `N`. */
type IsOnRecordCatchAll<F extends string, N extends unknown[]> = true extends (
  RouteNodes<F> extends infer FN extends string
    ? FN extends unknown
      ? IsOnCatchAll<Segments<FN>, N>
      : never
    : never
)
  ? true
  : false;

// The methods a route registered for `Methods` takes from the record: a bare `**` on the record's
// catch-all ties with the record for every method, which `CatchAllTies` reports instead
type TakingMethods<F extends string, Methods, N extends unknown[]> =
  CatchAllKind<F> extends "bare"
    ? IsOnRecordCatchAll<F, N> extends true
      ? Exclude<Methods, "">
      : Methods
    : Methods;

type UntakenNodes<F extends string, P extends string, N extends unknown[]> =
  RouteNodes<P> extends infer PN extends string
    ? PN extends unknown
      ? true extends (
          RouteNodes<F> extends infer FN extends string
            ? FN extends unknown
              ? IsTaking<Segments<FN>, Segments<PN>, N, CatchAllKind<F>>
              : never
            : never
        )
        ? never
        : PN
      : never
    : never;

type IsTakingRoute<F extends string, P extends string, N extends unknown[]> =
  IsOpaqueRoute<F> extends true
    ? false
    : IsOpaqueRoute<P> extends true
      ? false
      : [UntakenNodes<F, P, N>] extends [never]
        ? true
        : false;

// The methods nitro serves by a route registered for `Method`, `"*"` for every method: a GET route
// also serves HEAD, by itself or by the HEAD route of the same pattern
type ServedMethods<Method> = Method extends ""
  ? "*"
  : Method extends "GET"
    ? "GET" | "HEAD"
    : Method;

type ShadowedMethods<Operations, Served> = "*" extends Served
  ? Operations
  : Operations extends "*"
    ? Served
    : Extract<Operations, Served>;

type ShadowMessage<
  Prefix extends string,
  Path extends string,
  Method,
  By extends string,
> = Method extends "*"
  ? `routeTools.register '${Prefix}': nitro serves '${Path}' by ${By}, never by this record`
  : `routeTools.register '${Prefix}': nitro serves ${Method & string} '${Path}' by ${By}, never by this record`;

type FileShadows<Prefix extends string, Routes, Files, N extends unknown[]> = {
  [P in keyof Routes & string]: {
    [F in keyof Files & string]: F extends P
      ? never
      : IsTakingRoute<F, P, N> extends true
        ? ShadowMessage<
            Prefix,
            P,
            ShadowedMethods<keyof Routes[P], ServedMethods<TakingMethods<F, Files[F], N>>>,
            `the route '${F}'`
          >
        : never;
  }[keyof Files & string];
}[keyof Routes & string];

type RecordShadows<Prefix extends string, Routes, Records extends string, N extends unknown[]> = {
  [P in keyof Routes & string]: {
    [R in Records]: IsOnRecordCatchAll<`${R extends "/" ? "" : R}/**`, N> extends true
      ? never
      : IsTakingRoute<`${R extends "/" ? "" : R}/**`, P, N> extends true
        ? ShadowMessage<Prefix, P, "*", `the record '${R}'`>
        : never;
  }[Records];
}[keyof Routes & string];

type TieMessage<
  Prefix extends string,
  By extends string,
> = `routeTools.register '${Prefix}': ${By} shares this record's catch-all, nitro serves only the one registered first`;

// Routes for every method ending in a bare `**` on the record's catch-all, and records on it
type CatchAllTies<Prefix extends string, Files, Records extends string, N extends unknown[]> =
  | {
      [F in keyof Files & string]: "" extends Files[F]
        ? CatchAllKind<F> extends "bare"
          ? IsOnRecordCatchAll<F, N> extends true
            ? TieMessage<Prefix, `the route '${F}'`>
            : never
          : never
        : never;
    }[keyof Files & string]
  | {
      [R in Records]: IsOnRecordCatchAll<`${R extends "/" ? "" : R}/**`, N> extends true
        ? TieMessage<Prefix, `the record '${R}'`>
        : never;
    }[Records];

type Shadows<Prefix extends string, Routes, Files, Records extends string> =
  | FileShadows<Prefix, Routes, Files, Segments<Prefix>>
  | RecordShadows<Prefix, Routes, Records, Segments<Prefix>>
  | CatchAllTies<Prefix, Files, Records, Segments<Prefix>>;

// The operations the methods nitro routes to a method file reach: its own, and HEAD for a GET file
type ReachedOperations<Method, Operations> =
  | OperationKey<Operations, Method>
  | (Method extends "GET" ? OperationKey<Operations, "HEAD"> : never);

type MethodIssue<Path extends string, Method extends string, Operations> =
  | (Exclude<Operations, ReachedOperations<Method, Operations>> extends infer Unreached extends
      string
      ? `'${Path}' is registered for ${Method}, which never reaches the ${Unreached} operation of its endpoint`
      : never)
  | ([OperationKey<Operations, Method>] extends [never]
      ? `'${Path}' is registered for ${Method}, which its endpoint does not answer`
      : never);

// #endregion
