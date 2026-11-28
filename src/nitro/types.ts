import type { HTTPMethod } from "nitro/h3";
import type {
  CheckRoutes,
  EndpointOperation,
  EndpointRoute,
  EndpointsPlugin,
  InferRoutes,
  PrefixRoutes,
  RoutePath,
} from "h3-route-tools";

/**
 * The handler files of an app by route path in rou3 syntax, then by registered method (`""` for a
 * file without a method suffix), each as the type of its module.
 *
 * @example
 * type Files = { "/notes": { GET: typeof import("./server/routes/notes/index.get.ts") } };
 */
export type RouteFiles = { readonly [path: string]: { readonly [method: string]: unknown } };

type IsAny<T> = 0 extends 1 & T ? true : false;

/**
 * The default export of a handler module, `unknown` when the module has none or when the module
 * or its default export is `any`, which is the type of an import TypeScript resolves no types for.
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

type ModuleEndpoint<Module> = EndpointOf<HandlerOf<Module>>;

type Flat<T> = { [K in keyof T]: T[K] };

type Answered<Path extends string, Module, Method> = Method extends HTTPMethod
  ? [ModuleEndpoint<Module>] extends [never]
    ? never
    : EndpointOperation<ModuleEndpoint<Module>, Path, Method>
  : never;

type MethodFiles<Path extends string, Methods> = {
  [M in keyof Methods as [Answered<Path, Methods[M], M>] extends [never] ? never : M]: Answered<
    Path,
    Methods[M],
    M
  >;
};

// nitro serves HEAD by the GET file of a path over its file without a method suffix
type Covered<Methods> =
  | Extract<keyof Methods, HTTPMethod>
  | ("GET" extends keyof Methods ? "HEAD" : never);

type Untyped<Methods, Typed> = Exclude<
  Covered<Methods>,
  keyof Typed | ("GET" extends keyof Typed ? "HEAD" : never)
>;

type Expanded<Route, Covered extends PropertyKey> = Omit<Route, "*" | Covered> & {
  [M in Exclude<HTTPMethod, keyof Route | Covered>]: Route["*" & keyof Route];
};

type BehindMethodFiles<Route, Methods, Typed> = "*" extends keyof Route
  ? [Untyped<Methods, Typed>] extends [never]
    ? Omit<Route, Covered<Methods>>
    : Expanded<Route, Covered<Methods>>
  : Omit<Route, Covered<Methods>>;

type AllMethodsFile<Path extends string, Methods, Typed> = "" extends keyof Methods
  ? [ModuleEndpoint<Methods[""]>] extends [never]
    ? {}
    : BehindMethodFiles<EndpointRoute<ModuleEndpoint<Methods[""]>, Path>, Methods, Typed>
  : {};

type Registration<Methods> = "" extends keyof Methods ? "*" : Extract<keyof Methods, HTTPMethod>;

type Marker<Registration> = "*" extends Registration ? {} : { "~registered": Registration };

type PathRoute<Path extends string, Methods> =
  MethodFiles<Path, Methods> extends infer Typed
    ? Flat<Typed & AllMethodsFile<Path, Methods, Typed> & Marker<Registration<Methods>>>
    : never;

type FileRoutes<Files> = { [P in keyof Files & string]: PathRoute<P, Files[P]> };

type ServedWhole<Files, Path> = Path extends keyof Files
  ? "" extends keyof Files[Path]
    ? true
    : false
  : false;

type Remaining<Files, Path, Methods> = Path extends keyof Files & string
  ? BehindMethodFiles<Methods, Files[Path], MethodFiles<Path, Files[Path]>>
  : Methods;

/**
 * The routes of the registered records nitro serves next to an app's handler files: a record
 * route a file without a method suffix serves the path of is left out, and one sharing its path
 * with method files keeps the methods they leave.
 *
 * @example
 * type Served = UnshadowedRoutes<
 *   { "/api/notes": { "": typeof import("./server/api/notes.ts") } },
 *   RegisteredRoutes<"/api", typeof import("./server/lib/api.ts")>
 * >;
 */
export type UnshadowedRoutes<Files, Registered> = {
  [P in keyof Registered as ServedWhole<Files, P> extends true ? never : P]: Remaining<
    Files,
    P,
    Registered[P]
  >;
};

type RegistrationOf<Map, Path> = Path extends keyof Map
  ? Map[Path] extends { readonly "~registered": infer R }
    ? R
    : "*"
  : never;

type MergeRoutes<A, B> = {
  [P in keyof A | keyof B]: Flat<
    Omit<P extends keyof A ? A[P] : {}, "~registered"> &
      Omit<P extends keyof B ? B[P] : {}, "~registered"> &
      Marker<RegistrationOf<A, P> | RegistrationOf<B, P>>
  >;
};

/**
 * The route map of an app's handler files and of the records it registers, as
 * `createEndpointFetch` takes it. A method file registers the path for its method and contributes
 * the operation its endpoint answers for it, none when the endpoint answers it with a `405` or the
 * file is a plain handler. A file without a method suffix registers the path for every method and
 * contributes the operations of its endpoint, none for a plain handler. A registered route keeps
 * its registration and its operations, nothing when a file without a method suffix serves the
 * path. Both answer only the methods no method file of the path serves, HEAD served by the GET
 * file when there is one.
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
 * The routes of a module registered with `routeTools.register`, mounted under `Route`: those of
 * its default export when it is a `defineEndpoints` record, else none.
 *
 * @example
 * type Api = RegisteredRoutes<"/api", typeof import("./server/lib/api.ts")>;
 */
export type RegisteredRoutes<Route extends RoutePath, Module> =
  HandlerOf<Module> extends EndpointsPlugin
    ? PrefixRoutes<Route, InferRoutes<HandlerOf<Module>>>
    : {};

/**
 * `unknown` when the default export of a module registered with `routeTools.register` is a
 * `defineEndpoints` record, else an object whose key names the module.
 *
 * @example
 * undefined as unknown satisfies RecordIssues<"/api", "./server/lib/api.ts", typeof import("./server/lib/api.ts")>;
 */
export type RecordIssues<Route extends string, Handler extends string, Module> =
  HandlerOf<Module> extends EndpointsPlugin ? unknown : RecordIssue<Route, Handler>;

type RecordIssue<Route extends string, Handler extends string> = {
  [
    K in `routeTools.register '${Route}': the default export of '${Handler}' is not a defineEndpoints record`
  ]: never;
};

/**
 * `unknown` when the `validate.params` schema of a handler module's endpoint matches the params
 * of `Path`, else an object whose keys name each mismatch.
 *
 * @example
 * undefined as unknown satisfies ParamsIssues<"/notes/:id", typeof import("./server/routes/notes/[id].ts")>;
 */
export type ParamsIssues<Path extends string, Module> = [ModuleEndpoint<Module>] extends [never]
  ? unknown
  : CheckRoutes<{ [K in Path]: ModuleEndpoint<Module> }>[Path];

/**
 * The fetchdts route tree of the app's endpoints, declared by the generated types when
 * `routeTools.types.fetchdts` is enabled.
 *
 * @example
 * type Note = TypedFetchResponseBody<FetchdtsRoutes, "/notes/1", "GET">;
 */
export interface FetchdtsRoutes {}
