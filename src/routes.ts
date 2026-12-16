import type { H3, H3Plugin, HTTPMethod, Middleware } from "h3";
import type { InferRouteParams } from "rou3";

import { createEndpointHandler } from "./_internal/dispatch.ts";
import { resolveRecordPath, toRecordBase } from "./_internal/record-path.ts";
import type { Flat, UnionToIntersection } from "./_internal/types.ts";
import { getEndpointDefinition } from "./definition.ts";
import type {
  AnyEndpoint,
  EndpointEvent,
  EndpointMiddleware,
  EndpointValidate,
  ValidatedEvent,
} from "./endpoint.ts";
import type { ClientInput, ResponseWire } from "./wire.ts";

const ENDPOINTS_KEY = "~endpoints";

declare const NEEDS: unique symbol;

/**
 * A route path in rou3 syntax. `:name` matches one segment, `**` the rest of the path, and `**:name` the rest of the path as a named param. nitro file names map `[id]` to `:id`, `[...slug]` to `:slug(.*)`, which also matches the bare prefix, and `[...]` to `**`.
 *
 * @example
 * const path: RoutePath = "/projects/:id/files/**:path";
 */
export type RoutePath = `/${string}`;

/**
 * The response bodies of one operation keyed by status, or by `default` for an untyped status.
 *
 * @example
 * const responses: RouteResponses = { 200: { id: 1 }, 404: { message: "Not found" } };
 */
export type RouteResponses = { readonly [status: number]: unknown; readonly default?: unknown };

/**
 * The client wire of one operation: the `params`, `query`, `headers` and `body` it sends, `unknown` when undeclared. It also holds the response body it receives per status, and the error bodies the endpoint answers with on its own per status.
 *
 * @example
 * const getProject = {
 *   params: { id: "1" },
 *   query: undefined,
 *   headers: undefined,
 *   body: undefined,
 *   response: { 200: { id: "1", name: "Tracker" } },
 * } satisfies RouteOperation;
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
 * The operations of one route keyed by method, or by `"*"` for an endpoint answering every method. A method key wins over `"*"` for that method.
 *
 * `"~registered"` lists the methods the route is registered for, every method without it, as `defineEndpoints` registers its paths. A request with a registered method stops at the route, which answers a `405` for a method it declares no operation for. A request with another method falls through to the next route matching its path.
 *
 * @example
 * type Project = Routes["/projects/:id"]; // { GET: RouteOperation; DELETE: RouteOperation }
 * type MethodsOf<TMethods extends RouteMethods> = Exclude<keyof TMethods, "~registered">;
 * type ProjectMethods = MethodsOf<Project>; // "GET" | "DELETE"
 */
export type RouteMethods = { readonly [M in HTTPMethod | "*"]?: RouteOperation } & {
  readonly "~registered"?: HTTPMethod;
};

/**
 * Every route of an app keyed by its path in rou3 syntax. `defineEndpoints` records and generated route modules both produce it.
 *
 * @example
 * type PathsOf<TRoutes extends RouteMap> = keyof TRoutes & RoutePath;
 * type Paths = PathsOf<InferRoutes<typeof endpoints>>; // "/projects" | "/projects/:id"
 */
export type RouteMap = { readonly [path: RoutePath]: RouteMethods };

/**
 * The named params of a route path, each a `string`, or `string | undefined` when optional.
 *
 * @example
 * type Params = RouteParams<"/projects/:id/files/**:path">; // { id: string; path: string }
 */
export type RouteParams<TPath extends string> =
  InferRouteParams<TPath> extends infer P
    ? { [K in keyof P as K extends `${number}` | "_" ? never : K]: P[K] }
    : never;

/**
 * The operations of an endpoint, or a plain h3 handler, registered on `TPath`. Each takes the params rou3 reads from `TPath`, unnamed captures included, typed by the endpoint's params schema where it declares them.
 *
 * @example
 * type Issues = EndpointRoute<typeof import("./server/api/issues").default, "/api/issues">;
 */
export type EndpointRoute<TEndpoint, TPath extends string> =
  WireOf<TEndpoint> extends infer W ? { [M in keyof W]: OnPath<W[M], TPath> } : never;

/**
 * The key of the operation that answers `TMethod` among the keys `TOperations`, as an endpoint dispatches a request. That is the method's own, GET for a HEAD without its own, else `"*"`, and `never` when none answers.
 *
 * @internal
 * @example
 * type Key = OperationKey<"GET" | "POST", "HEAD">; // "GET"
 */
export type OperationKey<TOperations, TMethod> = TMethod extends TOperations
  ? TMethod
  : TMethod extends "HEAD"
    ? "GET" extends TOperations
      ? "GET"
      : "*" extends TOperations
        ? "*"
        : never
    : "*" extends TOperations
      ? "*"
      : never;

/**
 * The operation an endpoint, or a plain h3 handler, answers for `TMethod` on `TPath`, by its {@link OperationKey}. `never` when it answers none.
 *
 * @example
 * type GetIssue = EndpointOperation<typeof import("./server/api/issues/[id].get").default, "/api/issues/:id", "GET">;
 */
export type EndpointOperation<TEndpoint, TPath extends string, TMethod extends HTTPMethod> =
  WireOf<TEndpoint> extends infer W
    ? OperationKey<keyof W, TMethod> extends infer K extends keyof W
      ? [K] extends [never]
        ? never
        : OnPath<W[K], TPath>
      : never
    : never;

/**
 * A `{ "/path": endpoint }` record as `defineEndpoints` takes it. A `defineEndpoints` record as a value, an open one included, registers its own record under the path as prefix.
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
export interface EndpointsOptions<TRecord extends EndpointRecord = EndpointRecord> {
  /** Runs after request validation, outermost record first. Returning a value skips the handler and response validation. */
  middleware?: EndpointMiddleware<RecordEvent<TRecord>>[];
}

/**
 * What a `defineEndpoints` plugin exposes under its `~endpoints` key, as frozen plain data. The endpoints and middleware it was given are kept as they are.
 *
 * @example
 * const { routes, middleware } = adminEndpoints["~endpoints"];
 */
export interface EndpointsDefinition<TRecord extends EndpointRecord = EndpointRecord> {
  readonly routes: TRecord;
  readonly middleware: readonly Middleware[];
}

/**
 * The h3 plugin returned by `defineEndpoints`, carrying its record.
 *
 * @example
 * type Routes = InferRoutes<EndpointsPlugin<{ "/issues": typeof listIssues }>>;
 */
export interface EndpointsPlugin<TRecord extends EndpointRecord = EndpointRecord> extends H3Plugin {
  readonly "~endpoints": EndpointsDefinition<TRecord>;
}

/**
 * A `defineEndpoints` record whose params schemas require `TNeeds`, keys no path of the record captures. A record nested under a param prefix receives the params of its full path, which can capture them. h3's `register()` refuses it: nest it in a record under a prefix capturing those keys.
 *
 * @example
 * const tenant = defineEndpoints({ "/x/:id": byTenantAndId }); // OpenEndpoints<..., "tenant">
 * const app = new H3().register(defineEndpoints({ "/p/:tenant": tenant }));
 */
export interface OpenEndpoints<
  TRecord extends EndpointRecord = EndpointRecord,
  TNeeds extends string = string,
> {
  (
    h3: `params schema key '${TNeeds}' is never captured: nest this record under a prefix capturing it`,
  ): void;
  readonly "~endpoints": EndpointsDefinition<TRecord>;
  readonly [NEEDS]?: TNeeds;
}

/**
 * The route map of a `defineEndpoints` plugin or record, nested records keyed by their full path. Maps of several plugins compose with `&`.
 *
 * @example
 * type Routes = InferRoutes<typeof endpoints>; // { "/issues": ...; "/admin/stats": ... }
 * type Mounted = InferRoutes<typeof endpoints> & PrefixedRoutes<"/v2", InferRoutes<typeof v2>>;
 */
export type InferRoutes<T> = FlatRoutes<RecordOf<T>, "">;

/**
 * A route map under `TPrefix`, as a `defineEndpoints` record nests a plugin under its path. A trailing `/` of the prefix is dropped, and the nested `/` path becomes the prefix itself.
 *
 * @example
 * type Routes = PrefixedRoutes<"/api", InferRoutes<typeof api>>; // { "/api/issues": ...; "/api": ... }
 */
export type PrefixedRoutes<TPrefix extends RoutePath | "", TMap> = {
  [P in Mounted<MountBase<TPrefix>, keyof TMap>]: TMap[Unmounted<MountBase<TPrefix>, P> &
    keyof TMap];
};

/** @deprecated Use {@link PrefixedRoutes}. */
export type PrefixRoutes<TPrefix extends RoutePath | "", TMap> = PrefixedRoutes<TPrefix, TMap>;

/**
 * `unknown` for each path whose endpoints' params schemas fit the params of their path in the record. Otherwise, an object whose required keys name each mismatch: a param missing from the schema, or a schema key that accepts no string.
 *
 * A nested `defineEndpoints` record is checked by the full paths of its endpoints in the record. A schema may declare the keys rou3 reads for unnamed captures, `"0"`, `"1"` and so on, and the `_` of a bare `**`. It may also declare keys the path does not capture, which {@link RecordNeeds} lists when required.
 *
 * @internal
 * @example
 * type Issues = RouteIssues<{ "/issues/:id": typeof getIssue }>; // { "/issues/:id": unknown }
 */
export type RouteIssues<TRecord> = {
  [K in keyof TRecord]: K extends string
    ? [NestedOf<TRecord[K]>] extends [never]
      ? Issues<EndpointIssue<K, TRecord[K]>>
      : Issues<NestedIssue<NestedOf<TRecord[K]>, MountBase<K>>>
    : unknown;
};

/**
 * The params schema keys a record's endpoints require, nested records included, that their full path in the record does not capture. `never` for a record whose paths capture every required key.
 *
 * @internal
 * @example
 * type Needs = RecordNeeds<{ "/x/:id": typeof byTenantAndId }>; // "tenant"
 * type None = RecordNeeds<{ "/p/:tenant/x/:id": typeof byTenantAndId }>; // never
 */
export type RecordNeeds<TRecord, TBase extends string = ""> = RoutePath extends keyof TRecord
  ? never
  : {
      [K in keyof TRecord & string]: [NestedOf<TRecord[K]>] extends [never]
        ? EndpointNeeds<Mounted<TBase, K>, TRecord[K]>
        : RecordNeeds<NestedOf<TRecord[K]>, MountBase<Mounted<TBase, K>>>;
    }[keyof TRecord & string];

/**
 * Registers a `{ "/path": endpoint }` record on an h3 app, each path checked against its endpoint's params schema. Every method of a path reaches its endpoint, which answers undeclared methods with `405`.
 *
 * A nested `defineEndpoints` record registers under its path as prefix, and its endpoints receive the params of their full path. A record whose params schemas require keys its paths do not capture is an {@link OpenEndpoints} record. Nest it under a prefix capturing them.
 *
 * @example
 * const admin = defineEndpoints({ "/stats": stats }, { middleware: [requireAdmin] });
 * const app = new H3().register(
 *   defineEndpoints({ "/projects/:id/issues": issues, "/projects/:id": project, "/admin": admin }),
 * );
 */
export function defineEndpoints<const TRecord extends EndpointRecord>(
  routes: TRecord & RouteIssues<TRecord>,
  { middleware = [] }: EndpointsOptions<NoInfer<TRecord>> = {},
): [RecordNeeds<TRecord>] extends [never]
  ? EndpointsPlugin<TRecord>
  : OpenEndpoints<TRecord, RecordNeeds<TRecord>> {
  const definition: EndpointsDefinition<TRecord> = Object.freeze({
    routes: Object.freeze({ ...routes }),
    // Only the matched operation invokes these callbacks, with its own validated event.
    middleware: Object.freeze([...middleware]) as readonly Middleware[],
  });

  const plugin = (app: H3) => {
    for (const route of flattenRoutes(definition, { base: "", middleware: [] })) {
      const handler = route.middleware.length
        ? createEndpointHandler(getEndpointDefinition(route.endpoint), {
            middleware: route.middleware,
          })
        : route.endpoint;
      app.all(route.path, handler);
    }
  };

  return Object.defineProperty(plugin, ENDPOINTS_KEY, {
    value: definition,
    enumerable: true,
  }) as never;
}

// #region internal

type OperationEvent<T> = T extends { validate: infer V extends EndpointValidate }
  ? EndpointEvent<V>
  : never;

type TargetEvent<T> = T extends { readonly "~endpoints": { readonly routes: infer R } }
  ? RecordEvent<R>
  : T extends { readonly "~endpoint": { readonly "~types"?: { operations: infer O } } }
    ? OperationEvent<O[keyof O]>
    : never;

type RecordEvent<T> = RoutePath extends keyof T ? ValidatedEvent : TargetEvent<T[keyof T]>;

type HandlerWire<THandler> = THandler extends (...args: never[]) => infer R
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

type WireOf<THandler> = THandler extends {
  readonly "~endpoint": { readonly "~types"?: { readonly wire: infer W } };
}
  ? W
  : HandlerWire<THandler>;

/** The params rou3 reads from a route path, each one that may be absent optional. */
type PathParams<TPath extends string> =
  InferRouteParams<TPath> extends infer P
    ? Flat<
        { [K in keyof P as undefined extends P[K] ? K : never]?: P[K] } & {
          [K in keyof P as undefined extends P[K] ? never : K]: P[K];
        }
      >
    : never;

type ClientParams<TDeclared, TPath extends string> = unknown extends TDeclared
  ? ClientInput<PathParams<TPath>, "path">
  : [Exclude<keyof InferRouteParams<TPath>, keyof TDeclared>] extends [never]
    ? TDeclared
    : Flat<Omit<ClientInput<PathParams<TPath>, "path">, keyof TDeclared> & TDeclared>;

// A mapped type inside a resolving conditional, so editors list the operation instead of naming this alias
type OnPath<TOperation, TPath extends string> = [TOperation] extends [unknown]
  ? {
      [K in keyof TOperation]: K extends "params"
        ? ClientParams<TOperation[K], TPath>
        : TOperation[K];
    }
  : never;

type MountBase<TPrefix extends string> = TPrefix extends "" | "/"
  ? ""
  : TPrefix extends `${infer Base}/`
    ? Base
    : TPrefix;

type Mounted<TBase extends string, TPath> = TPath extends "/"
  ? TBase extends ""
    ? "/"
    : TBase
  : `${TBase}${TPath & string}`;

type Unmounted<TBase extends string, TPath> = TPath extends TBase
  ? "/"
  : TPath extends `${TBase}${infer Rest}`
    ? Rest
    : never;

type NestedOf<V> = V extends { readonly "~endpoints": EndpointsDefinition<infer Nested> }
  ? Nested
  : never;

type RecordOf<T> = [NestedOf<T>] extends [never] ? T : NestedOf<T>;

type NestedRoutes<TRecord, TBase extends string> = UnionToIntersection<
  {
    [K in keyof TRecord & string]: [NestedOf<TRecord[K]>] extends [never]
      ? never
      : FlatRoutes<NestedOf<TRecord[K]>, MountBase<Mounted<TBase, K>>>;
  }[keyof TRecord & string]
>;

type LeafKeys<TRecord> = {
  [K in keyof TRecord & string]: [NestedOf<TRecord[K]>] extends [never] ? K : never;
}[keyof TRecord & string];

type Leaves<TRecord, TBase extends string> = {
  [P in Mounted<TBase, LeafKeys<TRecord>>]: EndpointRoute<
    TRecord[Unmounted<TBase, P> & keyof TRecord],
    P
  >;
};

type FlatRoutes<TRecord, TBase extends string> = Leaves<TRecord, TBase> &
  NestedRoutes<TRecord, TBase>;

type RequiredKeys<TParams> = {
  [K in keyof TParams]-?: {} extends Pick<TParams, K> ? never : K;
}[keyof TParams];

type ExtraKeys<TPath extends string, TParams> = unknown extends TParams
  ? never
  : string extends keyof TParams
    ? never
    : Exclude<RequiredKeys<TParams>, keyof InferRouteParams<TPath>> & string;

type ParamsIssue<TPath extends string, TParams> = unknown extends TParams
  ? never
  : string extends keyof TParams
    ? never
    : | {
          [
            K in Exclude<keyof RouteParams<TPath>, keyof TParams>
          ]: `param '${K & string}' of '${TPath}' is missing from the params schema`;
        }[Exclude<keyof RouteParams<TPath>, keyof TParams>]
      | {
          [K in keyof TParams & string]: [TParams[K]] extends [never]
            ? `params schema key '${K}' accepts no string (path segments are strings)`
            : never;
        }[keyof TParams & string];

type EndpointIssue<TPath extends string, TEndpoint> = {
  [M in keyof WireOf<TEndpoint>]: WireOf<TEndpoint>[M] extends { params: infer P }
    ? ParamsIssue<TPath, P>
    : never;
}[keyof WireOf<TEndpoint>];

type Issues<TIssues> = [TIssues] extends [never]
  ? unknown
  : { [Message in TIssues & string]: never };

type NestedIssue<TRecord, TBase extends string> = RoutePath extends keyof TRecord
  ? never
  : {
      [K in keyof TRecord & string]: [NestedOf<TRecord[K]>] extends [never]
        ? EndpointIssue<Mounted<TBase, K>, TRecord[K]>
        : NestedIssue<NestedOf<TRecord[K]>, MountBase<Mounted<TBase, K>>>;
    }[keyof TRecord & string];

type EndpointNeeds<TPath extends string, TEndpoint> = {
  [M in keyof WireOf<TEndpoint>]: WireOf<TEndpoint>[M] extends { params: infer P }
    ? ExtraKeys<TPath, P>
    : never;
}[keyof WireOf<TEndpoint>];

function flattenRoutes(
  definition: EndpointsDefinition,
  { base, middleware: outerMiddleware }: { base: string; middleware: readonly Middleware[] },
): { readonly path: string; readonly endpoint: AnyEndpoint; readonly middleware: Middleware[] }[] {
  const middleware = [...outerMiddleware, ...definition.middleware];
  return Object.entries(definition.routes).flatMap(([key, target]) => {
    const path = resolveRecordPath(base, key);
    return Object.hasOwn(target, ENDPOINTS_KEY)
      ? flattenRoutes((target as EndpointsPlugin)[ENDPOINTS_KEY], {
          base: toRecordBase(path),
          middleware,
        })
      : [{ path, endpoint: target as AnyEndpoint, middleware }];
  });
}

// #endregion
