import { normalizeRoute } from "h3";
import type { H3, H3Plugin, HTTPMethod, Middleware } from "h3";
import type { InferRouteParams } from "h3-route-tools/rou3";

import { getEndpointDefinition } from "./definition.ts";
import type { AnyEndpoint } from "./endpoint.ts";
import { decodeParamsMeta } from "./_internal/route-meta.ts";
import type { UnionToIntersection } from "./_internal/types.ts";
import type { ClientInput, ResponseWire } from "./wire.ts";

/**
 * A route path in rou3 syntax: `:name` matches one segment, `**` the rest of the path and
 * `**:name` the rest of the path as a named param. nitro filenames map as `[id]` to `:id`,
 * `[...slug]` to `:slug(.*)`, which also matches the bare prefix, and `[...]` to `**`.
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
 * The key of the operation that answers `Method` among the operation keys `Operations`: the
 * method's own, GET for a HEAD without its own, else `"*"`, `never` when none answers, as an
 * endpoint dispatches a request.
 *
 * @internal
 * @example
 * type Key = OperationKey<"GET" | "POST", "HEAD">; // "GET"
 */
export type OperationKey<Operations, Method> = Method extends Operations
  ? Method
  : Method extends "HEAD"
    ? "GET" extends Operations
      ? "GET"
      : "*" extends Operations
        ? "*"
        : never
    : "*" extends Operations
      ? "*"
      : never;

/**
 * The operation an endpoint (or a plain h3 handler) answers for `Method` on `Path`, by its
 * {@link OperationKey}, `never` when it answers none.
 *
 * @example
 * type GetIssue = EndpointOperation<typeof import("./server/api/issues/[id].get").default, "/api/issues/:id", "GET">;
 */
export type EndpointOperation<E, Path extends string, Method extends HTTPMethod> =
  WireOf<E> extends infer W
    ? OperationKey<keyof W, Method> extends infer K extends keyof W
      ? [K] extends [never]
        ? never
        : OnPath<W[K], Path>
      : never
    : never;

/**
 * A `{ "/path": endpoint }` record as `defineEndpoints` takes it. A `defineEndpoints` record as
 * value, an open one included, registers its own record under the path as prefix.
 *
 * @example
 * const record = { "/issues": listIssues, "/admin": adminEndpoints } satisfies EndpointRecord;
 */
export type EndpointRecord = {
  readonly [path: RoutePath]: AnyEndpoint | { readonly "~endpoints": EndpointsDefinition };
};

/**
 * The options of `defineEndpoints`.
 *
 * @example
 * const options: EndpointsOptions = { middleware: [requireAdmin] };
 */
export interface EndpointsOptions {
  /**
   * Runs before every endpoint of the record, nested records included, outermost first. A
   * middleware that returns a value answers instead of the endpoint, as h3 middleware does, and
   * that value skips the endpoint's `validate.response`.
   */
  middleware?: Middleware[];
}

/**
 * What a `defineEndpoints` plugin exposes under its `~endpoints` key, as plain data whose record
 * and lists are frozen, the endpoints and middleware it was given kept as they are.
 *
 * @example
 * const { routes, middleware } = adminEndpoints["~endpoints"];
 */
export interface EndpointsDefinition<R extends EndpointRecord = EndpointRecord> {
  readonly routes: R;
  readonly middleware: readonly Middleware[];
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

declare const NEEDS: unique symbol;

/**
 * A `defineEndpoints` record whose params schemas require `Needs`, keys no path of the record
 * captures, as a record nested under a param prefix receives the params of its full path. h3's
 * `register()` refuses it: nest it in a record under a prefix capturing those keys.
 *
 * @internal
 * @example
 * const tenant = defineEndpoints({ "/x/:id": byTenantAndId }); // OpenEndpoints<..., "tenant">
 * const app = new H3().register(defineEndpoints({ "/p/:tenant": tenant }));
 */
export interface OpenEndpoints<
  R extends EndpointRecord = EndpointRecord,
  Needs extends string = string,
> {
  (
    h3: `params schema key '${Needs}' is never captured: nest this record under a prefix capturing it`,
  ): void;
  readonly "~endpoints": EndpointsDefinition<R>;
  readonly [NEEDS]?: Needs;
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

type RequiredKeys<P> = { [K in keyof P]-?: {} extends Pick<P, K> ? never : K }[keyof P];

type ExtraKeys<Path extends string, P> = unknown extends P
  ? never
  : string extends keyof P
    ? never
    : Exclude<RequiredKeys<P>, keyof InferRouteParams<Path>> & string;

type ParamsIssue<Path extends string, P> = unknown extends P
  ? never
  : string extends keyof P
    ? never
    : | {
          [
            K in Exclude<keyof RouteParams<Path>, keyof P>
          ]: `param '${K & string}' of '${Path}' is missing from the params schema`;
        }[Exclude<keyof RouteParams<Path>, keyof P>]
      | {
          [K in keyof P & string]: [P[K]] extends [never]
            ? `params schema key '${K}' accepts no string (path segments are strings)`
            : never;
        }[keyof P & string];

type EndpointIssue<Path extends string, E> = {
  [M in keyof WireOf<E>]: WireOf<E>[M] extends { params: infer P } ? ParamsIssue<Path, P> : never;
}[keyof WireOf<E>];

type Issues<I> = [I] extends [never] ? unknown : { [Message in I & string]: never };

type NestedIssue<R, Base extends string> = RoutePath extends keyof R
  ? never
  : {
      [K in keyof R & string]: [NestedOf<R[K]>] extends [never]
        ? EndpointIssue<Mounted<Base, K>, R[K]>
        : NestedIssue<NestedOf<R[K]>, MountBase<Mounted<Base, K>>>;
    }[keyof R & string];

/**
 * `unknown` for each path whose endpoints' params schemas fit the params of their path in the
 * record, else an object whose required keys name each mismatch: a param of the path missing from
 * the schema, or a schema key that accepts no string. A nested `defineEndpoints` record is checked
 * by the full paths of its endpoints in the record. A schema may declare the keys rou3 reads for
 * unnamed captures (`"0"`, `"1"`, ... and the `_` of a bare `**`), as `getRouterParams` returns
 * them, and keys the path does not capture, which {@link RecordNeeds} lists when required.
 *
 * @internal
 * @example
 * type Issues = RouteIssues<{ "/issues/:id": typeof getIssue }>; // { "/issues/:id": unknown }
 */
export type RouteIssues<R> = {
  [K in keyof R]: K extends string
    ? [NestedOf<R[K]>] extends [never]
      ? Issues<EndpointIssue<K, R[K]>>
      : Issues<NestedIssue<NestedOf<R[K]>, MountBase<K>>>
    : unknown;
};

type EndpointNeeds<Path extends string, E> = {
  [M in keyof WireOf<E>]: WireOf<E>[M] extends { params: infer P } ? ExtraKeys<Path, P> : never;
}[keyof WireOf<E>];

/**
 * The params schema keys a record's endpoints require, nested records included, that their full
 * path in the record does not capture, as `defineEndpoints` registers them. `never` for a record
 * whose paths capture every required key.
 *
 * @internal
 * @example
 * type Needs = RecordNeeds<{ "/x/:id": typeof byTenantAndId }>; // "tenant"
 * type None = RecordNeeds<{ "/p/:tenant/x/:id": typeof byTenantAndId }>; // never
 */
export type RecordNeeds<R, Base extends string = ""> = RoutePath extends keyof R
  ? never
  : {
      [K in keyof R & string]: [NestedOf<R[K]>] extends [never]
        ? EndpointNeeds<Mounted<Base, K>, R[K]>
        : RecordNeeds<NestedOf<R[K]>, MountBase<Mounted<Base, K>>>;
    }[keyof R & string];

/**
 * Registers a `{ "/path": endpoint }` record on an h3 app, each path checked against its
 * endpoint's params schema. Every method of a path reaches its endpoint, which answers undeclared
 * methods with `405`. A nested `defineEndpoints` record registers under its path as prefix, its
 * endpoints receiving the params of their full path. A record whose params schemas require keys
 * its paths do not capture is an {@link OpenEndpoints} record, to nest under a prefix capturing
 * them.
 *
 * @example
 * const admin = defineEndpoints({ "/stats": stats }, { middleware: [requireAdmin] });
 * const app = new H3().register(
 *   defineEndpoints({ "/projects/:id/issues": issues, "/projects/:id": project, "/admin": admin }),
 * );
 */
export function defineEndpoints<const R extends EndpointRecord>(
  routes: R & RouteIssues<R>,
  { middleware = [] }: EndpointsOptions = {},
): [RecordNeeds<R>] extends [never] ? EndpointsPlugin<R> : OpenEndpoints<R, RecordNeeds<R>> {
  const definition: EndpointsDefinition<R> = Object.freeze({
    routes: Object.freeze({ ...routes }),
    middleware: Object.freeze([...middleware]),
  });
  const plugin = (app: H3) => {
    for (const route of flatRoutes(definition, { base: "", middleware: [] })) {
      app.all(route.path, route.endpoint, {
        middleware: route.middleware,
        meta: decodeParamsMeta(getEndpointDefinition(route.endpoint)),
      });
    }
  };
  return Object.defineProperty(plugin, ENDPOINTS_KEY, {
    value: definition,
    enumerable: true,
  }) as EndpointsPlugin<R> as never;
}

const ENDPOINTS_KEY = "~endpoints";

interface FlatRoute {
  readonly path: string;
  readonly endpoint: AnyEndpoint;
  readonly middleware: Middleware[];
}

function flatRoutes(
  definition: EndpointsDefinition,
  { base, middleware }: { base: string; middleware: readonly Middleware[] },
): FlatRoute[] {
  const layers = [...middleware, ...definition.middleware];
  return Object.entries(definition.routes).flatMap(([key, value]) => {
    const path = key === "/" ? base || "/" : base + key;
    return Object.hasOwn(value, ENDPOINTS_KEY)
      ? flatRoutes((value as EndpointsPlugin)[ENDPOINTS_KEY], {
          base: path === "/" ? "" : normalizeRoute(path).replace(/\/$/, ""),
          middleware: layers,
        })
      : [{ path, endpoint: value as AnyEndpoint, middleware: layers }];
  });
}
