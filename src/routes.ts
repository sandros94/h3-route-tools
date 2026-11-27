import { normalizeRoute } from "h3";
import type { H3, H3Plugin, HTTPMethod, Middleware } from "h3";
import type { InferRouteParams } from "h3-route-tools/rou3";

import { getEndpointDefinition } from "./definition.ts";
import type { AnyEndpoint } from "./endpoint.ts";
import { defined } from "./internal/object.ts";
import { decodeParamsMeta } from "./internal/route-meta.ts";
import type { UnionToIntersection } from "./internal/types.ts";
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
 * (`unknown` when undeclared), the response body it receives per status, and the error bodies
 * the endpoint answers with on its own per status.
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
  errors?: RouteResponses;
}

/**
 * The operations of one route keyed by method, or by `"*"` for an endpoint answering every method.
 * A method key wins over `"*"` for that method. `"~registered"` lists the methods the route is
 * registered for, every method without it (as `defineEndpoints` registers its paths). A request
 * with a registered method stops at the route, which answers the methods it declares no operation
 * for with a `405`, while a request with another method falls through to the next route matching
 * its path.
 *
 * @example
 * type Project = Routes["/projects/:id"]; // { GET: RouteOperation; DELETE: RouteOperation }
 * type Search = { QUERY: RouteOperation; "~registered": "QUERY" } satisfies RouteMethods;
 */
export type RouteMethods = { readonly [M in HTTPMethod | "*"]?: RouteOperation } & {
  readonly "~registered"?: HTTPMethod;
};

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
        [K in keyof RouteOperation]-?: K extends "response"
          ? { default: ResponseWire<Awaited<R>> }
          : K extends "errors"
            ? {}
            : unknown;
      };
    }
  : never;

type WireOf<H> = H extends {
  readonly "~endpoint": { readonly "~types"?: { readonly wire: infer W } };
}
  ? W
  : HandlerWire<H>;

type Flat<T> = { [K in keyof T]: T[K] };

/** The params rou3 reads from a route path, each one that may be absent optional. */
type PathParams<Path extends string> =
  InferRouteParams<Path> extends infer P
    ? Flat<
        { [K in keyof P as undefined extends P[K] ? K : never]?: P[K] } & {
          [K in keyof P as undefined extends P[K] ? never : K]: P[K];
        }
      >
    : never;

type ClientParams<Declared, Path extends string> = unknown extends Declared
  ? ClientInput<PathParams<Path>, "path">
  : [Exclude<keyof InferRouteParams<Path>, keyof Declared>] extends [never]
    ? Declared
    : Flat<Omit<ClientInput<PathParams<Path>, "path">, keyof Declared> & Declared>;

type OnPath<Op, Path extends string> = {
  [K in keyof Op]: K extends "params" ? ClientParams<Op[K], Path> : Op[K];
};

/**
 * The operations of an endpoint (or a plain h3 handler) registered on `Path`, with the params rou3
 * reads from `Path` (unnamed captures included), each typed by the endpoint's params schema where
 * it declares it.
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
 * A `{ "/path": endpoint }` record as `defineEndpoints` takes it. A `defineEndpoints` plugin as
 * value registers its own record under the path as prefix.
 *
 * @example
 * const record = { "/issues": listIssues, "/admin": adminEndpoints } satisfies EndpointRecord;
 */
export type EndpointRecord = { readonly [path: RoutePath]: AnyEndpoint | EndpointsPlugin };

/**
 * The options of `defineEndpoints`.
 *
 * @example
 * const options: EndpointsOptions = { middleware: [requireAdmin], decodeParams: false };
 */
export interface EndpointsOptions {
  /**
   * Runs before every endpoint of the record, nested records included, outermost first. A
   * middleware that returns a value answers instead of the endpoint, as h3 middleware does, and
   * that value skips the endpoint's `validate.response`.
   */
  middleware?: Middleware[];
  /**
   * The `decodeParams` of every endpoint of the record that sets none, nested records included
   * unless they set their own.
   */
  decodeParams?: boolean;
}

/**
 * What a `defineEndpoints` plugin exposes under its `~endpoints` key, as plain data whose record
 * and lists are frozen, the endpoints and middleware it was given kept as they are.
 *
 * @example
 * const { routes, middleware, decodeParams } = adminEndpoints["~endpoints"];
 */
export interface EndpointsDefinition<R extends EndpointRecord = EndpointRecord> {
  readonly routes: R;
  readonly middleware: readonly Middleware[];
  readonly decodeParams?: boolean;
}

/**
 * The h3 plugin returned by `defineEndpoints`, carrying its record.
 *
 * @example
 * type Routes = InferRoutes<EndpointsPlugin<{ "/issues": typeof listIssues }>>;
 */
export interface EndpointsPlugin<R extends EndpointRecord = EndpointRecord> extends H3Plugin {
  readonly "~endpoints": EndpointsDefinition<R>;
}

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

type Unmounted<Base extends string, Path> = Path extends Base
  ? "/"
  : Path extends `${Base}${infer Rest}`
    ? Rest
    : never;

type NestedOf<V> = V extends { readonly "~endpoints": EndpointsDefinition<infer Nested> }
  ? Nested
  : never;

type RecordOf<T> = [NestedOf<T>] extends [never] ? T : NestedOf<T>;

type NestedRoutes<R, Base extends string> = UnionToIntersection<
  {
    [K in keyof R & string]: [NestedOf<R[K]>] extends [never]
      ? never
      : FlatRoutes<NestedOf<R[K]>, MountBase<Mounted<Base, K>>>;
  }[keyof R & string]
>;

type LeafKeys<R> = {
  [K in keyof R & string]: [NestedOf<R[K]>] extends [never] ? K : never;
}[keyof R & string];

type Leaves<R, Base extends string> = {
  [P in Mounted<Base, LeafKeys<R>>]: EndpointRoute<R[Unmounted<Base, P> & keyof R], P>;
};

type FlatRoutes<R, Base extends string> = Leaves<R, Base> & NestedRoutes<R, Base>;

/**
 * The route map of a `defineEndpoints` plugin or record, nested records keyed by their full path.
 * Maps of several plugins compose with `&`.
 *
 * @example
 * type Routes = InferRoutes<typeof endpoints>; // { "/issues": ...; "/admin/stats": ... }
 * type Mounted = InferRoutes<typeof endpoints> & PrefixRoutes<"/v2", InferRoutes<typeof v2>>;
 */
export type InferRoutes<T> = FlatRoutes<RecordOf<T>, "">;

/**
 * A route map under `Prefix`, as a `defineEndpoints` record nests a plugin under its path: a
 * trailing `/` of the prefix is dropped and the nested `/` path becomes the prefix itself.
 *
 * @example
 * type Routes = PrefixRoutes<"/api", InferRoutes<typeof api>>; // { "/api/issues": ...; "/api": ... }
 */
export type PrefixRoutes<Prefix extends RoutePath | "", Map> = {
  [P in Mounted<MountBase<Prefix>, keyof Map>]: Map[Unmounted<MountBase<Prefix>, P> & keyof Map];
};

type ParamsIssue<Path extends string, P> = unknown extends P
  ? never
  : string extends keyof P
    ? never
    : | {
          [
            K in Exclude<keyof P, keyof InferRouteParams<Path>> & string
          ]: `params schema key '${K}' is not a param of '${Path}'`;
        }[Exclude<keyof P, keyof InferRouteParams<Path>> & string]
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
 * `unknown` for each path whose endpoint's params schema matches its params, else an object whose
 * required keys name each mismatch. The schema declares every named param, and may declare the
 * keys rou3 reads for unnamed captures (`"0"`, `"1"`, ... and the `_` of a bare `**`), as
 * `getRouterParams` returns them. Nested `defineEndpoints` plugins are checked where they are
 * defined.
 *
 * @example
 * type Check = CheckRoutes<{ "/issues/:id": typeof getIssue }>; // { "/issues/:id": unknown }
 */
export type CheckRoutes<R> = {
  [K in keyof R]: K extends string
    ? R[K] extends EndpointsPlugin
      ? unknown
      : ParamsCheck<K, R[K]>
    : unknown;
};

/**
 * Registers a `{ "/path": endpoint }` record on an h3 app, each path checked against its
 * endpoint's params schema. Every method of a path reaches its endpoint, which answers undeclared
 * methods with `405`. A nested `defineEndpoints` plugin registers under its path as prefix.
 *
 * @example
 * const admin = defineEndpoints({ "/stats": stats }, { middleware: [requireAdmin] });
 * const app = new H3().register(
 *   defineEndpoints({ "/projects/:id/issues": issues, "/projects/:id": project, "/admin": admin }),
 * );
 */
export function defineEndpoints<const R extends EndpointRecord>(
  routes: R & CheckRoutes<R>,
  { middleware = [], decodeParams }: EndpointsOptions = {},
): EndpointsPlugin<R> {
  const definition: EndpointsDefinition<R> = Object.freeze(
    defined({
      routes: Object.freeze({ ...routes }),
      middleware: Object.freeze([...middleware]),
      decodeParams,
    }),
  );
  const plugin = (app: H3) => {
    const top = { base: "", middleware: [], decodeParams: undefined };
    for (const route of flatRoutes(definition, top)) {
      app.all(route.path, route.endpoint, {
        middleware: route.middleware,
        meta: decodeParamsMeta(getEndpointDefinition(route.endpoint), route),
      });
    }
  };
  return Object.defineProperty(plugin, ENDPOINTS_KEY, {
    value: definition,
    enumerable: true,
  }) as EndpointsPlugin<R>;
}

const ENDPOINTS_KEY = "~endpoints";

interface FlatRoute {
  readonly path: string;
  readonly endpoint: AnyEndpoint;
  readonly middleware: Middleware[];
  readonly decodeParams: boolean | undefined;
}

function flatRoutes(
  definition: EndpointsDefinition,
  {
    base,
    middleware,
    decodeParams: outer,
  }: { base: string; middleware: readonly Middleware[]; decodeParams: boolean | undefined },
): FlatRoute[] {
  const layers = [...middleware, ...definition.middleware];
  const decodeParams = definition.decodeParams ?? outer;
  return Object.entries(definition.routes).flatMap(([key, value]) => {
    const path = key === "/" ? base || "/" : base + key;
    return Object.hasOwn(value, ENDPOINTS_KEY)
      ? flatRoutes((value as EndpointsPlugin)[ENDPOINTS_KEY], {
          base: path === "/" ? "" : normalizeRoute(path).replace(/\/$/, ""),
          middleware: layers,
          decodeParams,
        })
      : [{ path, endpoint: value as AnyEndpoint, middleware: layers, decodeParams }];
  });
}
