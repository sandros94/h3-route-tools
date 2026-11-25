import type { HTTPMethod } from "h3";
import type { EndpointRoute } from "h3-route-tools";
import type { ToFetchdts } from "h3-route-tools/fetchdts";
import type { RouteFiles } from "route-tools-nitro/types";

export type {
  FetchdtsRoutes,
  NitroRoutes,
  ParamsIssues,
  RecordIssues,
  RegisteredRoutes,
  RouteFiles,
} from "route-tools-nitro/types";

type DefaultOf<Module> = Module extends { readonly default: infer Handler } ? Handler : never;

type Flat<T> = { [K in keyof T]: T[K] };

type HandlerRoute<Handler, Path extends string> = Handler extends (...args: never[]) => unknown
  ? EndpointRoute<Handler, Path>
  : { "*": {} };

type Expanded<Route> = Omit<Route, "*"> &
  ("*" extends keyof Route ? { [M in Exclude<HTTPMethod, keyof Route>]: Route["*"] } : {});

type MethodlessRoute<Path extends string, Methods> = Flat<
  Omit<Expanded<HandlerRoute<DefaultOf<Methods["" & keyof Methods]>, Path>>, keyof Methods> & {
    "~registered": Exclude<HTTPMethod, keyof Methods>;
  }
>;

/**
 * The routes of the handler files without a method suffix, each method of their handler on its
 * own and behind the method files of the same path: an endpoint's operations, or a plain
 * handler's response for every method. Each is registered for every method no method file of its
 * path serves.
 *
 * @example
 * type Routes = MethodlessRoutes<{ "/items/:id": { "": typeof import("./server/api/items/[id].ts") } }>;
 */
export type MethodlessRoutes<Files extends RouteFiles> = {
  [P in keyof Files & string as "" extends keyof Files[P] ? P : never]: MethodlessRoute<
    P,
    Files[P]
  >;
};

/**
 * The fetchdts route tree of {@link MethodlessRoutes}, as Nuxt's `ServerRoutes` takes it.
 *
 * @example
 * declare module "@nuxt/schema" {
 *   interface ServerRoutes extends PreciseServerRoutes<Files> {}
 * }
 */
export type PreciseServerRoutes<Files extends RouteFiles> = ToFetchdts<MethodlessRoutes<Files>>;
