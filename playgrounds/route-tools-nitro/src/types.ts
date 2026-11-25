import type { HTTPMethod } from "h3";
import type {
  CheckRoutes,
  EndpointOperation,
  EndpointRoute,
  EndpointsPlugin,
  InferRoutes,
} from "h3-route-tools";

/**
 * The handler files of an app by route path in rou3 syntax, then by registered method (`""` for a
 * file without a method suffix), each as the type of its module.
 *
 * @example
 * type Files = { "/notes": { GET: typeof import("./server/routes/notes/index.get.ts") } };
 */
export type RouteFiles = { readonly [path: string]: { readonly [method: string]: unknown } };

type DefaultOf<Module> = Module extends { readonly default: infer Handler } ? Handler : never;

type IsEndpoint<Handler> = Handler extends { readonly "~endpoint": object } ? true : false;

type Flat<T> = { [K in keyof T]: T[K] };

type UnionToIntersection<U> = (U extends unknown ? (union: U) => void : never) extends (
  intersection: infer I,
) => void
  ? I
  : never;

type Answered<Path extends string, Module, Method> = Method extends HTTPMethod
  ? IsEndpoint<DefaultOf<Module>> extends true
    ? EndpointOperation<DefaultOf<Module>, Path, Method>
    : never
  : never;

type MethodFiles<Path extends string, Methods> = {
  [M in keyof Methods as [Answered<Path, Methods[M], M>] extends [never] ? never : M]: Answered<
    Path,
    Methods[M],
    M
  >;
};

type AllMethodsFile<Path extends string, Methods> = "" extends keyof Methods
  ? IsEndpoint<DefaultOf<Methods[""]>> extends true
    ? EndpointRoute<DefaultOf<Methods[""]>, Path>
    : {}
  : {};

type PathRoute<Path extends string, Methods> = Flat<
  MethodFiles<Path, Methods> & Omit<AllMethodsFile<Path, Methods>, keyof MethodFiles<Path, Methods>>
>;

type FileRoutes<Files> = {
  [
    P in keyof Files & string as [keyof PathRoute<P, Files[P]>] extends [never] ? never : P
  ]: PathRoute<P, Files[P]>;
};

type SubAppOf<Module> = Module extends { readonly endpoints: infer Plugin extends EndpointsPlugin }
  ? InferRoutes<Plugin>
  : never;

type StaticPrefix<
  Path extends string,
  Prefix extends string = "",
> = Path extends `/${infer Segment}`
  ? Segment extends `${infer Head}/${infer Rest}`
    ? Head extends `:${string}` | `**${string}`
      ? Prefix
      : StaticPrefix<`/${Rest}`, `${Prefix}/${Head}`>
    : Segment extends `:${string}` | `**${string}`
      ? Prefix
      : `${Prefix}/${Segment}`
  : Prefix;

type Reachable<Key, Path extends string> = Path extends `${string}/**` | `${string}/**:${string}`
  ? StaticPrefix<Path> extends infer Prefix extends string
    ? Prefix extends ""
      ? Key
      : Key extends Prefix | `${Prefix}/${string}`
        ? Key
        : never
    : never
  : Key extends Path
    ? Key
    : never;

type SubAppRoutes<Path extends string, Methods> = "" extends keyof Methods
  ? SubAppOf<Methods[""]> extends infer Routes
    ? [Routes] extends [never]
      ? {}
      : { [K in keyof Routes as Reachable<K, Path>]: Routes[K] }
    : {}
  : {};

type SubApps<Files> = UnionToIntersection<
  { [P in keyof Files & string]: SubAppRoutes<P, Files[P]> }[keyof Files & string]
>;

/**
 * The route map of an app's handler files, as `createEndpointFetch` takes it. A method file
 * contributes the operation its endpoint answers for that method, and nothing when the endpoint
 * answers it with a `405`. A file without a method suffix contributes every operation of its
 * endpoint, behind the method files of the same path. Plain handlers contribute nothing. A file
 * without a method suffix whose module exports a `defineEndpoints` plugin as `endpoints`, as an
 * h3 sub-app registering it does, contributes the plugin routes it receives: those under the
 * static prefix of a catch-all path, or the path itself. A route of a file wins over a sub-app
 * route of the same path.
 *
 * @example
 * type Routes = NitroRoutes<{
 *   "/notes": { GET: typeof import("./server/routes/notes/index.get.ts") };
 *   "/api/**": { "": typeof import("./server/routes/api/[...].ts") };
 * }>;
 */
export type NitroRoutes<Files extends RouteFiles> = Flat<
  FileRoutes<Files> & Omit<SubApps<Files>, keyof FileRoutes<Files>>
>;

/**
 * `unknown` when the `validate.params` schema of a handler module's endpoint matches the params
 * of `Path`, else an object whose keys name each mismatch.
 *
 * @example
 * undefined as unknown satisfies ParamsIssues<"/notes/:id", typeof import("./server/routes/notes/[id].ts")>;
 */
export type ParamsIssues<Path extends string, Module> =
  IsEndpoint<DefaultOf<Module>> extends true
    ? CheckRoutes<{ [K in Path]: DefaultOf<Module> }>[Path]
    : unknown;

/**
 * The fetchdts route tree of the app's endpoints, declared by the generated types when
 * `routeTools.types.fetchdts` is enabled.
 *
 * @example
 * type Note = TypedFetchResponseBody<FetchdtsRoutes, "/notes/1", "GET">;
 */
export interface FetchdtsRoutes {}
