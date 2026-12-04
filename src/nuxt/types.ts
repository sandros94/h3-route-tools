import type { EndpointOperation, EndpointRoute } from "h3-route-tools";
import type { IsResolved, RedirectStatus } from "h3-route-tools/fetch/internal";
import type { ToFetchdts } from "h3-route-tools/fetchdts";
import type { EndpointOf, HandlerOf, RouteFiles, UnshadowedRoutes } from "h3-route-tools/nitro";
import type { FileMethods } from "h3-route-tools/nitro/internal";
import type { HTTPMethod } from "nitro/h3";

import type { Flat } from "../_internal/types.ts";

export type {
  MethodIssues,
  NitroRoutes,
  ParamsIssues,
  RecordIssues,
  RegisteredRoutes,
  RouteFiles,
  ShadowIssues,
} from "h3-route-tools/nitro";

/**
 * The routes of the handler files without a method suffix, each method of their handler on its own and behind the method files of the same path: an endpoint's operations, or a plain handler's response for every method. HEAD is left to GET unless the handler declares its own, and to a GET file of the path when there is one.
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
 * The fetchdts route tree of {@link MethodlessRoutes}, of the `Registered` routes of `routeTools.register` records nitro serves next to the files, and of the error response bodies (400 and up, declared and implicit) of the method files' endpoints, as Nuxt's `ServerRoutes` takes it. A method file's route holds its `errorResponse` alone, by the method nitro registers the file for, and leaves the rest to the route types Nuxt generates for it.
 *
 * @example
 * declare module "@nuxt/schema" {
 *   interface ServerRoutes extends PreciseServerRoutes<Files, RegisteredRoutes<"/api", typeof import("./server/lib/api.ts")>> {}
 * }
 */
export type PreciseServerRoutes<Files extends RouteFiles, Registered = {}> = ToFetchdts<
  MethodlessRoutes<Files> & RecordRoutes<Files, UnshadowedRoutes<Files, Registered>>
> &
  ToFetchdts<MethodFileErrors<Files>>;

// #region internal

type HandlerRoute<Handler, Path extends string> = Handler extends (...args: never[]) => unknown
  ? EndpointRoute<Handler, Path>
  : { "*": {} };

// HEAD without its own operation is left to fetchdts, which answers it by GET
type Expanded<Route> = Omit<Route, "*"> &
  ("*" extends keyof Route ? { [M in Exclude<HTTPMethod, keyof Route | "HEAD">]: Route["*"] } : {});

/** A route without the methods the method files of its path serve, which Nuxt types itself. */
type BehindFiles<Route, Methods> = Flat<Omit<Expanded<Route>, FileMethods<Methods>>>;

type MethodlessRoute<Path extends string, Methods> = BehindFiles<
  HandlerRoute<HandlerOf<Methods["" & keyof Methods]>, Path>,
  Methods
>;

// A method file's operation keeps its error responses and implicit errors alone, the rest typed by Nuxt
type ErrorOperation<Op> = {
  response: Op extends { readonly response: infer R }
    ? {
        [
          S in keyof R as IsResolved<S> extends true ? (S extends RedirectStatus ? S : never) : S
        ]: R[S];
      }
    : {};
} & (Op extends { readonly errors: infer Errors } ? { errors: Errors } : {});

type FileOperation<Path extends string, Module, Method> = Method extends HTTPMethod
  ? [EndpointOf<HandlerOf<Module>>] extends [never]
    ? never
    : EndpointOperation<HandlerOf<Module>, Path, Method>
  : never;

type ErrorMethods<Path extends string, Methods> = {
  [
    M in keyof Methods as [FileOperation<Path, Methods[M], M>] extends [never] ? never : M
  ]: ErrorOperation<FileOperation<Path, Methods[M], M>>;
};

type MethodFileErrors<Files extends RouteFiles> = {
  [
    P in keyof Files & string as [keyof ErrorMethods<P, Files[P]>] extends [never] ? never : P
  ]: ErrorMethods<P, Files[P]>;
};

type RecordRoutes<Files extends RouteFiles, Unshadowed> = {
  [P in keyof Unshadowed]: P extends keyof Files
    ? BehindFiles<Unshadowed[P], Files[P]>
    : Unshadowed[P];
};

// #endregion
