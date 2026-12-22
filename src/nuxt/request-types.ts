import type { Endpoint } from "fetchdts";
import type { EndpointRoute } from "h3-route-tools";
import type { ToFetchdts } from "h3-route-tools/fetchdts";
import type { EndpointOf } from "h3-route-tools/nitro";

/** The Nuxt module adds the server builder's request and response types for `this["handler"]`. */
export interface NuxtHandlerTypes {
  handler: unknown;
}

type Stock<THandler, K extends string> = (NuxtHandlerTypes & { handler: THandler })[K &
  keyof NuxtHandlerTypes];

/**
 * The body a handler accepts: an endpoint's request body as its client sends it, as JSON, form data or a stream. For any other handler, it is what Nuxt reads from it.
 *
 * Nuxt passes no method, so an endpoint is read by every operation it declares, HEAD left out next to GET. The generated checks refuse every other operation nitro never routes to a method file.
 *
 * @example
 * type Body = RequestBodyOf<typeof import("./server/api/upload.post.ts").default>;
 */
export type RequestBodyOf<THandler> = [EndpointOf<THandler>] extends [never]
  ? Stock<THandler, "body">
  : OperationPart<THandler, "body">;

/**
 * The query a handler accepts: an endpoint's query as its client sends it, numbers and booleans included. For any other handler, it is what Nuxt reads from it.
 *
 * Nuxt passes no method, so an endpoint is read by every operation it declares, HEAD left out next to GET. The generated checks refuse every other operation nitro never routes to a method file.
 *
 * @example
 * type Query = RequestQueryOf<typeof import("./server/api/search.get.ts").default>;
 */
export type RequestQueryOf<THandler> = [EndpointOf<THandler>] extends [never]
  ? Stock<THandler, "query">
  : OperationPart<THandler, "query">;

/**
 * The headers a handler accepts: an endpoint's headers as its client sends them. For any other handler, it is what Nuxt reads from it.
 *
 * Nuxt passes no method, so an endpoint is read by every operation it declares, HEAD left out next to GET. The generated checks refuse every other operation nitro never routes to a method file.
 *
 * @example
 * type Headers = RequestHeadersOf<typeof import("./server/api/me.get.ts").default>;
 */
export type RequestHeadersOf<THandler> = [EndpointOf<THandler>] extends [never]
  ? Stock<THandler, "headers">
  : OperationPart<THandler, "headers">;

/**
 * The body of a handler's resolved response: an endpoint's response bodies below status 400, as its client receives them. It is `unknown` for an endpoint declaring a redirect. For any other handler, it is what Nuxt reads from it.
 *
 * Nuxt passes no method, so an endpoint is read by every operation it declares, HEAD left out next to GET. The generated checks refuse every other operation nitro never routes to a method file.
 *
 * @example
 * type Issue = ResponseBodyOf<typeof import("./server/api/issues.post.ts").default>;
 */
export type ResponseBodyOf<THandler> = [EndpointOf<THandler>] extends [never]
  ? Stock<THandler, "response">
  : OperationPart<THandler, "response">;

// #region internal

type Operations<THandler> = ToFetchdts<{ "/": EndpointRoute<THandler, "/"> }>[typeof Endpoint];

type Operation<THandler> = Operations<THandler>[Exclude<
  keyof Operations<THandler>,
  "GET" extends keyof Operations<THandler> ? "HEAD" : never
>];

type OperationPart<THandler, K extends string> =
  Operation<THandler> extends infer Op ? (Op extends { [P in K]: infer V } ? V : never) : never;

// #endregion
