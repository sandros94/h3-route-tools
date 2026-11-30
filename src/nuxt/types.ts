import type { HTTPMethod } from "nitro/h3";
import type { EndpointRoute } from "h3-route-tools";
import type { ToFetchdts } from "h3-route-tools/fetchdts";
import type { HandlerOf, RouteFiles, UnshadowedRoutes } from "h3-route-tools/nitro";

export type {
  MethodIssues,
  NitroRoutes,
  ParamsIssues,
  RecordIssues,
  RegisteredRoutes,
  RouteFiles,
  ShadowIssues,
} from "h3-route-tools/nitro";

type Flat<T> = { [K in keyof T]: T[K] };

type HandlerRoute<Handler, Path extends string> = Handler extends (...args: never[]) => unknown
  ? EndpointRoute<Handler, Path>
  : { "*": {} };

type Expanded<Route> = Omit<Route, "*"> &
  ("*" extends keyof Route ? { [M in Exclude<HTTPMethod, keyof Route>]: Route["*"] } : {});

type MethodlessRoute<Path extends string, Methods> = Flat<
  Omit<Expanded<HandlerRoute<HandlerOf<Methods["" & keyof Methods]>, Path>>, keyof Methods> & {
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
 * The fetchdts route tree of {@link MethodlessRoutes} and of the `Registered` routes of
 * `routeTools.register` records nitro serves next to the files, as Nuxt's `ServerRoutes` takes it.
 *
 * @example
 * declare module "@nuxt/schema" {
 *   interface ServerRoutes extends PreciseServerRoutes<Files, RegisteredRoutes<"/api", typeof import("./server/lib/api.ts")>> {}
 * }
 */
export type PreciseServerRoutes<Files extends RouteFiles, Registered = {}> = ToFetchdts<
  MethodlessRoutes<Files> & UnshadowedRoutes<Files, Registered>
>;
