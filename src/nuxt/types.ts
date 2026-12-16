import type { EndpointOperation, EndpointRoute } from "h3-route-tools";
import type { IsResolved, RedirectStatus } from "h3-route-tools/fetch/internal";
import type { ToFetchdts } from "h3-route-tools/fetchdts";
import type { EndpointOf, HandlerOf, RouteFiles, UnshadowedRoutes } from "h3-route-tools/nitro";
import type { FileMethods } from "h3-route-tools/nitro/internal";
import type { HTTPMethod } from "nitro/h3";

import type { Flat } from "../core/_internal/types.ts";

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
export type MethodlessRoutes<TFiles extends RouteFiles> = {
  [P in keyof TFiles & string as "" extends keyof TFiles[P] ? P : never]: MethodlessRoute<
    P,
    TFiles[P]
  >;
};

/**
 * The fetchdts route tree of {@link MethodlessRoutes}, of the `TRegistered` routes of `routeTools.register` records nitro serves next to the files, and of the error response bodies (400 and up, declared and implicit) of the method files' endpoints, as Nuxt's `ServerRoutes` takes it. A method file's route holds its `errorResponse` alone, by the method nitro registers the file for, and leaves the rest to the route types Nuxt generates for it.
 *
 * @example
 * declare module "@nuxt/schema" {
 *   interface ServerRoutes extends PreciseServerRoutes<Files, RegisteredRoutes<"/api", typeof import("./server/lib/api.ts")>> {}
 * }
 */
export type PreciseServerRoutes<TFiles extends RouteFiles, TRegistered = {}> = ToFetchdts<
  MethodlessRoutes<TFiles> & RecordRoutes<TFiles, UnshadowedRoutes<TFiles, TRegistered>>
> &
  ToFetchdts<MethodFileErrors<TFiles>>;

// #region internal

type HandlerRoute<THandler, TPath extends string> = THandler extends (...args: never[]) => unknown
  ? EndpointRoute<THandler, TPath>
  : { "*": {} };

// HEAD without its own operation is left to fetchdts, which answers it by GET
type Expanded<TRoute> = Omit<TRoute, "*"> &
  ("*" extends keyof TRoute
    ? { [M in Exclude<HTTPMethod, keyof TRoute | "HEAD">]: TRoute["*"] }
    : {});

/** A route without the methods the method files of its path serve, which Nuxt types itself. */
type BehindFiles<TRoute, TMethods> = Flat<Omit<Expanded<TRoute>, FileMethods<TMethods>>>;

type MethodlessRoute<TPath extends string, TMethods> = BehindFiles<
  HandlerRoute<HandlerOf<TMethods["" & keyof TMethods]>, TPath>,
  TMethods
>;

// A method file's operation keeps its error responses and implicit errors alone, the rest typed by Nuxt
type ErrorOperation<TOperation> = {
  response: TOperation extends { readonly response: infer R }
    ? {
        [
          S in keyof R as IsResolved<S> extends true ? (S extends RedirectStatus ? S : never) : S
        ]: R[S];
      }
    : {};
} & (TOperation extends { readonly errors: infer Errors } ? { errors: Errors } : {});

type FileOperation<TPath extends string, TModule, TMethod> = TMethod extends HTTPMethod
  ? [EndpointOf<HandlerOf<TModule>>] extends [never]
    ? never
    : EndpointOperation<HandlerOf<TModule>, TPath, TMethod>
  : never;

type ErrorMethods<TPath extends string, TMethods> = {
  [
    M in keyof TMethods as [FileOperation<TPath, TMethods[M], M>] extends [never] ? never : M
  ]: ErrorOperation<FileOperation<TPath, TMethods[M], M>>;
};

type MethodFileErrors<TFiles extends RouteFiles> = {
  [
    P in keyof TFiles & string as [keyof ErrorMethods<P, TFiles[P]>] extends [never] ? never : P
  ]: ErrorMethods<P, TFiles[P]>;
};

type RecordRoutes<TFiles extends RouteFiles, TUnshadowed> = {
  [P in keyof TUnshadowed]: P extends keyof TFiles
    ? BehindFiles<TUnshadowed[P], TFiles[P]>
    : TUnshadowed[P];
};

// #endregion
