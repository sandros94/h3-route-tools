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

import type { Flat } from "../core/_internal/types.ts";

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
export type HandlerOf<TModule> =
  IsAny<TModule> extends true
    ? unknown
    : TModule extends { readonly default: infer Handler }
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
export type EndpointOf<THandler> =
  IsAny<THandler> extends true
    ? never
    : THandler extends { readonly "~endpoint": object }
      ? THandler
      : never;

/**
 * The methods nitro serves by the method files of a path, before its file without a method suffix and the registered routes of the path: the method of each file, and HEAD by a GET file.
 *
 * @internal
 * @example
 * type Served = FileMethods<{ GET: typeof import("./server/routes/notes/index.get.ts") }>; // "GET" | "HEAD"
 */
export type FileMethods<TMethods> =
  | Extract<keyof TMethods, HTTPMethod>
  | ("GET" extends keyof TMethods ? "HEAD" : never);

/**
 * The routes of the registered records nitro serves next to an app's handler files: a record route a file without a method suffix serves the path of is left out, and one sharing its path with method files keeps the methods they leave.
 *
 * @example
 * type Served = UnshadowedRoutes<
 *   { "/api/notes": { "": typeof import("./server/api/notes.ts") } },
 *   RegisteredRoutes<"/api", typeof import("./server/lib/api.ts")>
 * >;
 */
export type UnshadowedRoutes<TFiles, TRegistered> = {
  [P in keyof TRegistered as IsServedWhole<TFiles, P> extends true ? never : P]: RemainingRoute<
    TFiles,
    P,
    TRegistered[P]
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
export type NitroRoutes<TFiles extends RouteFiles, TRegistered = {}> = MergeRoutes<
  FileRoutes<TFiles>,
  UnshadowedRoutes<TFiles, TRegistered>
>;

/**
 * The routes of a module registered with `routeTools.register`, mounted under `TRoute` as nitro serves them: those of its default export when it is a `defineEndpoints` record, an open one included, each with the params of its full path, else none.
 *
 * @example
 * type Api = RegisteredRoutes<"/api", typeof import("./server/lib/api.ts")>;
 */
export type RegisteredRoutes<TRoute extends RoutePath, TModule> = [ModuleRecord<TModule>] extends [
  never,
]
  ? {}
  : InferRoutes<{ [K in TRoute]: ModuleRecord<TModule> }>;

/**
 * `unknown` when the default export of a module registered with `routeTools.register` is a `defineEndpoints` record whose params schemas fit the full paths of their endpoints under `TRoute`, else an object whose keys name the module and each mismatch: a key a schema requires that no path captures, or one of the checks of `RouteIssues` on the full paths.
 *
 * @example
 * undefined as unknown satisfies RecordIssues<"/api", "./server/lib/api.ts", typeof import("./server/lib/api.ts")>;
 */
export type RecordIssues<TRoute extends string, THandler extends string, TModule> = [
  ModuleRecord<TModule>,
] extends [never]
  ? NotRecordIssue<TRoute, THandler>
  : BothIssues<
      RecordNeedsIssue<TRoute, THandler, RecordNeeds<{ [K in TRoute]: ModuleRecord<TModule> }>>,
      PrefixedIssues<TRoute, RouteIssues<{ [K in TRoute]: ModuleRecord<TModule> }>[TRoute]>
    >;

/**
 * `unknown` when the `validate.params` schema of a handler module's endpoint matches the params of `TPath`, else an object whose keys name each mismatch: a param of `TPath` missing from the schema, a schema key that accepts no string, or a schema key `TPath` does not capture.
 *
 * @example
 * undefined as unknown satisfies ParamsIssues<"/notes/:id", typeof import("./server/routes/notes/[id].ts")>;
 */
export type ParamsIssues<TPath extends string, TModule> = [ModuleEndpoint<TModule>] extends [never]
  ? unknown
  : BothIssues<
      RouteIssues<{ [K in TPath]: ModuleEndpoint<TModule> }>[TPath],
      NeedsIssue<TPath, EndpointNeeds<TPath, ModuleEndpoint<TModule>>>
    >;

/**
 * `unknown` when nitro serves every path of a module registered with `routeTools.register` under `TRoute` by the record, else an object whose keys name each record path and method another nitro route serves first: a route of `TFiles`, which maps each path to the methods it is registered for (`""` for every method), a GET route serving HEAD too, or the route of a record registered under one of the prefixes of `TRecords`. A route takes a record path when it walks the record's prefix on the same rou3 nodes and either matches every path of the record path off the record's catch-all, or ends on that catch-all and outranks the record there as rou3 ranks the routes of one node. A route for every method ending in a bare `**` on that catch-all, or a record on it, ties with the record, nitro serving the one registered first, and is named too. At the base root, where a record registered at `/` lands, nitro chains them instead, each serving the requests the ones before it leave unhandled or answer with a `404` response, so such a route is not named. Under a prefix with params, a route with a static segment for a param of the prefix takes only some of the paths and is not reported, nor is a route rou3 matches by a regex. A file route of the same path as a record path is left to {@link UnshadowedRoutes}.
 *
 * @example
 * undefined as unknown satisfies ShadowIssues<"/api", typeof import("./server/lib/api.ts"), { "/api/health": "GET" }, never>;
 */
export type ShadowIssues<TRoute extends RoutePath, TModule, TFiles, TRecords extends string> = [
  Shadows<TRoute, RegisteredRoutes<TRoute, TModule>, TFiles, TRecords>,
] extends [never]
  ? unknown
  : { [K in Shadows<TRoute, RegisteredRoutes<TRoute, TModule>, TFiles, TRecords>]: never };

/**
 * `unknown` when the endpoint of a method file (`notes.get.ts`) answers the method nitro registers the file for, and declares no operation for a method nitro never routes to it, else an object whose keys name each issue. nitro routes its own method to a method file, and HEAD to a GET file. An endpoint serves HEAD by its GET operation when it declares no HEAD one, so a HEAD file whose endpoint answers GET only passes. A plain handler is not checked. An endpoint with a HEAD operation in a GET file passes next to a HEAD file of the same path, which nitro routes HEAD to instead.
 *
 * @example
 * undefined as unknown satisfies MethodIssues<"/notes", "GET", typeof import("./server/routes/notes/index.get.ts")>;
 */
export type MethodIssues<TPath extends string, TMethod extends string, TModule> = [
  ModuleEndpoint<TModule>,
] extends [never]
  ? unknown
  : [MethodIssue<TPath, TMethod, keyof EndpointRoute<ModuleEndpoint<TModule>, TPath>>] extends [
        never,
      ]
    ? unknown
    : {
        [
          Message in MethodIssue<
            TPath,
            TMethod,
            keyof EndpointRoute<ModuleEndpoint<TModule>, TPath>
          >
        ]: never;
      };

// #region internal

type IsAny<T> = [0] extends [1 & T] ? true : false;

type ModuleEndpoint<TModule> = EndpointOf<HandlerOf<TModule>>;

/**
 * The handler of a module the route map types, as `EndpointRoute` types a handler: an endpoint by its operations, a plain handler by its return for every method. `never` for a module without types or whose default export is no handler.
 */
type ModuleHandler<TModule> =
  HandlerOf<TModule> extends (...args: never[]) => unknown ? HandlerOf<TModule> : never;

type AnsweredOperation<TPath extends string, TModule, TMethod> = TMethod extends HTTPMethod
  ? [ModuleHandler<TModule>] extends [never]
    ? never
    : EndpointOperation<ModuleHandler<TModule>, TPath, TMethod>
  : never;

type MethodFileOperations<TPath extends string, TMethods> = {
  [
    M in keyof TMethods as [AnsweredOperation<TPath, TMethods[M], M>] extends [never] ? never : M
  ]: AnsweredOperation<TPath, TMethods[M], M>;
};

type UntypedMethods<TMethods, TTyped> = Exclude<
  FileMethods<TMethods>,
  keyof TTyped | ("GET" extends keyof TTyped ? "HEAD" : never)
>;

// HEAD is left to the GET operation, as a route without its own HEAD operation answers it
type ExpandedRoute<TRoute, TCovered extends PropertyKey> = Omit<TRoute, "*" | TCovered> & {
  [M in Exclude<HTTPMethod, keyof TRoute | TCovered | "HEAD">]: TRoute["*" & keyof TRoute];
};

type BehindMethodFiles<TRoute, TMethods, TTyped> = "*" extends keyof TRoute
  ? [UntypedMethods<TMethods, TTyped>] extends [never]
    ? Omit<TRoute, FileMethods<TMethods>>
    : ExpandedRoute<TRoute, FileMethods<TMethods>>
  : Omit<TRoute, FileMethods<TMethods>>;

type AllMethodsFile<TPath extends string, TMethods, TTyped> = "" extends keyof TMethods
  ? [ModuleHandler<TMethods[""]>] extends [never]
    ? {}
    : BehindMethodFiles<EndpointRoute<ModuleHandler<TMethods[""]>, TPath>, TMethods, TTyped>
  : {};

type FileRegistration<TMethods> = "" extends keyof TMethods
  ? "*"
  : Extract<keyof TMethods, HTTPMethod>;

type RegisteredMarker<TRegistered> = "*" extends TRegistered ? {} : { "~registered": TRegistered };

type PathRoute<TPath extends string, TMethods> =
  MethodFileOperations<TPath, TMethods> extends infer Typed
    ? Flat<
        Typed &
          AllMethodsFile<TPath, TMethods, Typed> &
          RegisteredMarker<FileRegistration<TMethods>>
      >
    : never;

type FileRoutes<TFiles> = { [P in keyof TFiles & string]: PathRoute<P, TFiles[P]> };

type IsServedWhole<TFiles, TPath> = TPath extends keyof TFiles
  ? "" extends keyof TFiles[TPath]
    ? true
    : false
  : false;

type RemainingRoute<TFiles, TPath, TMethods> = TPath extends keyof TFiles & string
  ? BehindMethodFiles<TMethods, TFiles[TPath], MethodFileOperations<TPath, TFiles[TPath]>>
  : TMethods;

type RegistrationOf<TRoutes, TPath> = TPath extends keyof TRoutes
  ? TRoutes[TPath] extends { readonly "~registered": infer R }
    ? R
    : "*"
  : never;

type MergeRoutes<TLeft, TRight> = {
  [P in keyof TLeft | keyof TRight]: Flat<
    Omit<P extends keyof TLeft ? TLeft[P] : {}, "~registered"> &
      Omit<P extends keyof TRight ? TRight[P] : {}, "~registered"> &
      RegisteredMarker<RegistrationOf<TLeft, P> | RegistrationOf<TRight, P>>
  >;
};

type ModuleRecord<TModule> =
  HandlerOf<TModule> extends { readonly "~endpoints": EndpointsDefinition }
    ? HandlerOf<TModule>
    : never;

type PrefixedIssues<TRoute extends string, TIssues> = unknown extends TIssues
  ? unknown
  : { [K in keyof TIssues & string as `routeTools.register '${TRoute}': ${K}`]: never };

type NotRecordIssue<TRoute extends string, THandler extends string> = {
  [
    K in `routeTools.register '${TRoute}': the default export of '${THandler}' is not a defineEndpoints record: serve a plain handler as a route file`
  ]: never;
};

type RecordNeedsIssue<TRoute extends string, THandler extends string, TNeeds extends string> = [
  TNeeds,
] extends [never]
  ? unknown
  : {
      [
        K in `routeTools.register '${TRoute}': params schema key '${TNeeds}' in '${THandler}' is not a param of its path`
      ]: never;
    };

type EndpointNeeds<TPath extends string, TEndpoint> = RecordNeeds<{ [K in TPath]: TEndpoint }>;

type NeedsIssue<TPath extends string, TNeeds extends string> = [TNeeds] extends [never]
  ? unknown
  : { [K in `params schema key '${TNeeds}' is not a param of '${TPath}'`]: never };

type BothIssues<TLeft, TRight> = unknown extends TLeft
  ? TRight
  : unknown extends TRight
    ? TLeft
    : Flat<TLeft & TRight>;

type IsWildcard<TSegment> = TSegment extends "**" | `**:${string}` ? true : false;

type IsDynamic<TSegment> = TSegment extends `:${string}` ? true : false;

type HasMinOneSegment<TPath> = TPath extends [] ? false : TPath extends ["**"] ? false : true;

/** Whether the node segments `TFile` match every path of the node segments `TPath`. */
type IsCovering<TFile, TPath> = TFile extends [infer FH extends string, ...infer FR]
  ? FH extends "**"
    ? true
    : FH extends `**:${string}`
      ? HasMinOneSegment<TPath>
      : TPath extends [infer PH extends string, ...infer PR]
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
  : TPath extends []
    ? true
    : false;

/**
 * How rou3 ranks a route ending in a catch-all against the record's bare `**` on the same node: a bare `**` ties with it, a `**:name` (or `:name+`, which rou3 adds as one) outranks it on one segment or more, a `*` or a `:name(.*)` outranks it on every path.
 */
type CatchAllKind<TFile extends string> = TFile extends `${string}/**`
  ? "bare"
  : TFile extends `${string}/**:${string}` | `${string}/:${string}+`
    ? "named"
    : "any";

/**
 * Whether nitro's router serves every path of the record path `TPath` by the route `TFile`, both as node segments, before the route of the record, which is the wildcard of the node its prefix `TDepth` lands on: `TFile` walks the prefix on the same nodes, then sits below it, or on it but off its wildcard, and matches every path of `TPath`, or ends on that wildcard and outranks the record there (`TKind`, see {@link CatchAllKind}). A bare `**` there takes the methods it is registered for, which {@link FileShadows} narrows.
 */
type IsTaking<TFile, TPath, TDepth extends unknown[], TKind> = TDepth extends [unknown, ...infer NR]
  ? TFile extends [infer FH extends string, ...infer FR]
    ? TPath extends [infer PH extends string, ...infer PR]
      ? IsDynamic<PH> extends true
        ? IsDynamic<FH> extends true
          ? IsTaking<FR, PR, NR, TKind>
          : false
        : FH extends PH
          ? IsTaking<FR, PR, NR, TKind>
          : false
      : false
    : false
  : TFile extends [infer FH extends string, ...infer FR]
    ? IsWildcard<FH> extends true
      ? FR extends []
        ? TKind extends "named"
          ? HasMinOneSegment<TPath>
          : true
        : false
      : IsCovering<TFile, TPath>
    : TPath extends []
      ? true
      : false;

/** Whether the node segments `TFile` end on the wildcard of the node the prefix segments `TNodeSegments` land on. */
type IsOnCatchAll<TFile, TNodeSegments> = TNodeSegments extends [
  infer NH extends string,
  ...infer NR,
]
  ? TFile extends [infer FH extends string, ...infer FR]
    ? (IsDynamic<NH> extends true ? IsDynamic<FH> : FH extends NH ? true : false) extends true
      ? IsOnCatchAll<FR, NR>
      : false
    : false
  : TFile extends [infer FH extends string]
    ? IsWildcard<FH>
    : false;

/** Whether the route `TFile` ends on the catch-all of the record under the prefix segments `TDepth`. */
type IsOnRecordCatchAll<TFile extends string, TDepth extends unknown[]> = true extends (
  RouteNodes<TFile> extends infer FN extends string
    ? FN extends unknown
      ? IsOnCatchAll<Segments<FN>, TDepth>
      : never
    : never
)
  ? true
  : false;

// The methods a route registered for `TMethods` takes from the record: a bare `**` on the record's
// catch-all ties with the record for every method, which `CatchAllTies` reports instead
type TakingMethods<TFile extends string, TMethods, TDepth extends unknown[]> =
  CatchAllKind<TFile> extends "bare"
    ? IsOnRecordCatchAll<TFile, TDepth> extends true
      ? Exclude<TMethods, "">
      : TMethods
    : TMethods;

type UntakenNodes<TFile extends string, TPath extends string, TDepth extends unknown[]> =
  RouteNodes<TPath> extends infer PN extends string
    ? PN extends unknown
      ? true extends (
          RouteNodes<TFile> extends infer FN extends string
            ? FN extends unknown
              ? IsTaking<Segments<FN>, Segments<PN>, TDepth, CatchAllKind<TFile>>
              : never
            : never
        )
        ? never
        : PN
      : never
    : never;

type IsTakingRoute<TFile extends string, TPath extends string, TDepth extends unknown[]> =
  IsOpaqueRoute<TFile> extends true
    ? false
    : IsOpaqueRoute<TPath> extends true
      ? false
      : [UntakenNodes<TFile, TPath, TDepth>] extends [never]
        ? true
        : false;

// The methods nitro serves by a route registered for `TMethod`, `"*"` for every method: a GET route
// also serves HEAD, by itself or by the HEAD route of the same pattern
type ServedMethods<TMethod> = TMethod extends ""
  ? "*"
  : TMethod extends "GET"
    ? "GET" | "HEAD"
    : TMethod;

type ShadowedMethods<TOperations, TServed> = "*" extends TServed
  ? TOperations
  : TOperations extends "*"
    ? TServed
    : Extract<TOperations, TServed>;

type ShadowMessage<
  TPrefix extends string,
  TPath extends string,
  TMethod,
  TBy extends string,
> = TMethod extends "*"
  ? `routeTools.register '${TPrefix}': nitro serves '${TPath}' by ${TBy}, never by this record`
  : `routeTools.register '${TPrefix}': nitro serves ${TMethod & string} '${TPath}' by ${TBy}, never by this record`;

type FileShadows<TPrefix extends string, TRoutes, TFiles, TDepth extends unknown[]> = {
  [P in keyof TRoutes & string]: {
    [F in keyof TFiles & string]: F extends P
      ? never
      : IsTakingRoute<F, P, TDepth> extends true
        ? ShadowMessage<
            TPrefix,
            P,
            ShadowedMethods<keyof TRoutes[P], ServedMethods<TakingMethods<F, TFiles[F], TDepth>>>,
            `the route '${F}'`
          >
        : never;
  }[keyof TFiles & string];
}[keyof TRoutes & string];

type RecordShadows<
  TPrefix extends string,
  TRoutes,
  TRecords extends string,
  TDepth extends unknown[],
> = {
  [P in keyof TRoutes & string]: {
    [R in TRecords]: IsOnRecordCatchAll<`${R extends "/" ? "" : R}/**`, TDepth> extends true
      ? never
      : IsTakingRoute<`${R extends "/" ? "" : R}/**`, P, TDepth> extends true
        ? ShadowMessage<TPrefix, P, "*", `the record '${R}'`>
        : never;
  }[TRecords];
}[keyof TRoutes & string];

type TieMessage<
  TPrefix extends string,
  TBy extends string,
> = `routeTools.register '${TPrefix}': ${TBy} shares this record's catch-all, nitro serves only the one registered first`;

// Routes for every method ending in a bare `**` on the record's catch-all, and records on it. At
// the base root nitro chains such routes instead, each serving the requests the ones before it
// leave unhandled or answer with a 404 response, so a record registered at `/` has no tie
type CatchAllTies<
  TPrefix extends string,
  TFiles,
  TRecords extends string,
  TDepth extends unknown[],
> =
  | {
      [F in keyof TFiles & string]: "" extends TFiles[F]
        ? CatchAllKind<F> extends "bare"
          ? IsOnRecordCatchAll<F, TDepth> extends true
            ? TieMessage<TPrefix, `the route '${F}'`>
            : never
          : never
        : never;
    }[keyof TFiles & string]
  | {
      [R in TRecords]: IsOnRecordCatchAll<`${R extends "/" ? "" : R}/**`, TDepth> extends true
        ? TieMessage<TPrefix, `the record '${R}'`>
        : never;
    }[TRecords];

type Shadows<TPrefix extends string, TRoutes, TFiles, TRecords extends string> =
  | FileShadows<TPrefix, TRoutes, TFiles, Segments<TPrefix>>
  | RecordShadows<TPrefix, TRoutes, TRecords, Segments<TPrefix>>
  | (TPrefix extends "/" ? never : CatchAllTies<TPrefix, TFiles, TRecords, Segments<TPrefix>>);

// The operations the methods nitro routes to a method file reach: its own, and HEAD for a GET file
type ReachedOperations<TMethod, TOperations> =
  | OperationKey<TOperations, TMethod>
  | (TMethod extends "GET" ? OperationKey<TOperations, "HEAD"> : never);

type MethodIssue<TPath extends string, TMethod extends string, TOperations> =
  | (Exclude<TOperations, ReachedOperations<TMethod, TOperations>> extends infer Unreached extends
      string
      ? `'${TPath}' is registered for ${TMethod}, which never reaches the ${Unreached} operation of its endpoint`
      : never)
  | ([OperationKey<TOperations, TMethod>] extends [never]
      ? `'${TPath}' is registered for ${TMethod}, which its endpoint does not answer`
      : never);

// #endregion
