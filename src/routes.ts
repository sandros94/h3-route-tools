import type { H3Plugin, HTTPMethod } from "h3";
import type { InferRouteParams } from "rou3";

import type { AnyEndpoint } from "./endpoint.ts";
import type { ClientInput, ResponseWire } from "./wire.ts";

/**
 * A route path in rou3 syntax: `:name` matches one segment, `**` the rest of the path and
 * `**:name` the rest of the path as a named param. nitro filenames map as `[id]` to `:id`,
 * `[...slug]` to `**:slug` and `[...]` to `**`.
 *
 * @example
 * const path: RoutePath = "/projects/:id/files/**:path";
 */
export type RoutePath = `/${string}`;

/**
 * Response bodies of one operation keyed by status, or by `default` for an untyped status.
 *
 * @example
 * const responses: RouteResponses = { 200: { id: 1 }, 404: { message: "Not found" } };
 */
export type RouteResponses = { readonly [status: number]: unknown; readonly default?: unknown };

/**
 * The client wire of one operation: the `params`, `query`, `headers` and `body` it sends
 * (`unknown` when undeclared) and the response body it receives per status.
 *
 * @example
 * type Get = Routes["/projects/:id"]["GET"] satisfies RouteOperation;
 */
export interface RouteOperation {
  params: unknown;
  query: unknown;
  headers: unknown;
  body: unknown;
  response: RouteResponses;
}

/**
 * The operations of one route keyed by method, or by `"*"` for an endpoint answering every method.
 * A method key wins over `"*"` for that method.
 *
 * @example
 * type Project = Routes["/projects/:id"]; // { GET: RouteOperation; DELETE: RouteOperation }
 */
export type RouteMethods = { readonly [M in HTTPMethod | "*"]?: RouteOperation };

/**
 * Every route of an app keyed by its path in rou3 syntax, the model both `defineEndpoints` records
 * and generated route modules produce.
 *
 * @example
 * type Routes = InferRoutes<typeof endpoints> satisfies RouteMap;
 */
export type RouteMap = { readonly [path: RoutePath]: RouteMethods };

/**
 * The named params of a route path, each a `string` (`string | undefined` when optional).
 *
 * @example
 * type Params = RouteParams<"/projects/:id/files/**:path">; // { id: string; path: string }
 */
export type RouteParams<Path extends string> =
  InferRouteParams<Path> extends infer P
    ? { [K in keyof P as K extends `${number}` | "_" ? never : K]: P[K] }
    : never;

type HandlerWire<H> = H extends (...args: never[]) => infer R
  ? {
      "*": {
        [K in keyof RouteOperation]: K extends "response"
          ? { default: ResponseWire<Awaited<R>> }
          : unknown;
      };
    }
  : never;

type WireOf<H> = H extends {
  readonly "~endpoint": { readonly "~types"?: { readonly wire: infer W } };
}
  ? W
  : HandlerWire<H>;

type OnPath<Op, Path extends string> = {
  [K in keyof Op]: K extends "params"
    ? unknown extends Op[K]
      ? ClientInput<RouteParams<Path>, "path">
      : Op[K]
    : Op[K];
};

/**
 * The operations of an endpoint (or a plain h3 handler) registered on `Path`, with path-derived
 * params where the endpoint declares no params schema.
 *
 * @example
 * type Issues = EndpointRoute<typeof import("./server/api/issues").default, "/api/issues">;
 */
export type EndpointRoute<E, Path extends string> = {
  [M in keyof WireOf<E>]: OnPath<WireOf<E>[M], Path>;
};

/**
 * The operation an endpoint (or a plain h3 handler) answers for `Method` on `Path`: its own
 * `Method` operation or else its method-less one, `never` when it answers neither.
 *
 * @example
 * type GetIssue = EndpointOperation<typeof import("./server/api/issues/[id].get").default, "/api/issues/:id", "GET">;
 */
export type EndpointOperation<E, Path extends string, Method extends HTTPMethod> =
  WireOf<E> extends infer W
    ? Method extends keyof W
      ? OnPath<W[Method], Path>
      : "*" extends keyof W
        ? OnPath<W["*"], Path>
        : never
    : never;

/**
 * A `{ "/path": endpoint }` record as `defineEndpoints` takes it.
 *
 * @example
 * const record = { "/issues": listIssues } satisfies EndpointRecord;
 */
export type EndpointRecord = { readonly [path: RoutePath]: AnyEndpoint };

/**
 * The h3 plugin returned by `defineEndpoints`, carrying its record type.
 *
 * @example
 * type Routes = InferRoutes<EndpointsPlugin<{ "/issues": typeof listIssues }>>;
 */
export type EndpointsPlugin<R extends EndpointRecord = EndpointRecord> = H3Plugin & {
  readonly "~routes"?: R;
};

type RecordOf<T> = T extends { readonly "~routes"?: infer R } ? NonNullable<R> : T;

/**
 * The route map of a `defineEndpoints` plugin or record. Maps of several plugins or mounted
 * sub-apps compose with `&`.
 *
 * @example
 * type Routes = InferRoutes<typeof endpoints> & PrefixRoutes<"/admin", InferRoutes<typeof admin>>;
 */
export type InferRoutes<T> =
  RecordOf<T> extends infer R ? { [K in keyof R & string]: EndpointRoute<R[K], K> } : never;

type MountBase<Prefix extends string> = Prefix extends "" | "/"
  ? ""
  : Prefix extends `${infer Base}/`
    ? Base
    : Prefix;

type Mounted<Base extends string, Path> = Path extends "/"
  ? Base extends ""
    ? "/"
    : Base
  : `${Base}${Path & string}`;

/**
 * A route map mounted under `Prefix`, as h3 `app.mount(prefix, subApp)` registers it.
 *
 * @example
 * type Routes = PrefixRoutes<"/api", InferRoutes<typeof api>>; // { "/api/issues": ... }
 */
export type PrefixRoutes<Prefix extends RoutePath | "", Map> = {
  [K in keyof Map as Mounted<MountBase<Prefix>, K>]: Map[K];
};

type ParamsIssue<Path extends string, P> = unknown extends P
  ? never
  : string extends keyof P
    ? never
    : | {
          [
            K in Exclude<keyof P, keyof RouteParams<Path>> & string
          ]: `params schema key '${K}' is not a param of '${Path}'`;
        }[Exclude<keyof P, keyof RouteParams<Path>> & string]
      | {
          [
            K in Exclude<keyof RouteParams<Path>, keyof P>
          ]: `param '${K & string}' of '${Path}' is missing from the params schema`;
        }[Exclude<keyof RouteParams<Path>, keyof P>]
      | {
          [K in keyof P & string]: [P[K]] extends [never]
            ? `params schema key '${K}' accepts no string (path segments are strings)`
            : never;
        }[keyof P & string];

type RouteIssue<Path extends string, E> = {
  [M in keyof WireOf<E>]: WireOf<E>[M] extends { params: infer P } ? ParamsIssue<Path, P> : never;
}[keyof WireOf<E>];

type ParamsCheck<Path extends string, E> = [RouteIssue<Path, E>] extends [never]
  ? unknown
  : { [Message in RouteIssue<Path, E>]: never };

/**
 * `unknown` for each path whose endpoint's params schema matches its `:name` params, else an object
 * whose required keys name each mismatch.
 *
 * @example
 * type Check = CheckRoutes<{ "/issues/:id": typeof getIssue }>; // { "/issues/:id": unknown }
 */
export type CheckRoutes<R> = { [K in keyof R]: K extends string ? ParamsCheck<K, R[K]> : unknown };

/**
 * Registers a `{ "/path": endpoint }` record on an h3 app, each path checked against its
 * endpoint's params schema.
 *
 * @example
 * const app = new H3().register(
 *   defineEndpoints({ "/projects/:id/issues": issues, "/projects/:id": project }),
 * );
 */
export function defineEndpoints<const R extends EndpointRecord>(
  _routes: R & CheckRoutes<R>,
): EndpointsPlugin<R> {
  return () => {
    throw new Error("defineEndpoints() is not implemented");
  };
}
