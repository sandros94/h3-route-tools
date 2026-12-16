import type {
  IsOpaqueRoute as IsOpaqueRouteInternal,
  IsResolved as IsResolvedInternal,
  RedirectStatus as RedirectStatusInternal,
  RouteNodes as RouteNodesInternal,
  Segments as SegmentsInternal,
} from "./paths.ts";

export { createEndpointFetch } from "./client.ts";
export type {
  EndpointErrors,
  EndpointFetch,
  EndpointFetchOptions,
  EndpointFetchResponse,
  EndpointRouterParams,
  EndpointRoutes,
  FetchInstance,
  FetchMethodName,
  Stringable,
  Transport,
} from "./client.ts";

/** @deprecated Internal: import it from `h3-route-tools/fetch/internal`. */
export type IsOpaqueRoute<TPath extends string> = IsOpaqueRouteInternal<TPath>;

/** @deprecated Internal: import it from `h3-route-tools/fetch/internal`. */
export type IsResolved<TStatus> = IsResolvedInternal<TStatus>;

/** @deprecated Internal: import it from `h3-route-tools/fetch/internal`. */
export type RedirectStatus = RedirectStatusInternal;

/** @deprecated Internal: import it from `h3-route-tools/fetch/internal`. */
export type RouteNodes<TPath extends string> = RouteNodesInternal<TPath>;

/** @deprecated Internal: import it from `h3-route-tools/fetch/internal`. */
export type Segments<TPath extends string> = SegmentsInternal<TPath>;
