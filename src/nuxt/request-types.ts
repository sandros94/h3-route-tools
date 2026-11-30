import type {
  RequestBodyOf as StockBodyOf,
  RequestHeadersOf as StockHeadersOf,
  RequestQueryOf as StockQueryOf,
  ResponseBodyOf as StockResponseOf,
} from "@nuxt/nitro-v3-server/request-types";
import type { Endpoint } from "fetchdts";
import type { EndpointRoute } from "h3-route-tools";
import type { ToFetchdts } from "h3-route-tools/fetchdts";
import type { EndpointOf } from "h3-route-tools/nitro";

type Operations<Handler> = ToFetchdts<{ "/": EndpointRoute<Handler, "/"> }>[typeof Endpoint];

type Operation<Handler> = Operations<Handler>[Exclude<
  keyof Operations<Handler>,
  "GET" extends keyof Operations<Handler> ? "HEAD" : never
>];

type Part<Handler, K extends string> =
  Operation<Handler> extends infer Op ? (Op extends { [P in K]: infer V } ? V : never) : never;

/**
 * The body a handler accepts: the request body of an endpoint as its client sends it, JSON,
 * form data or a stream, or else what Nuxt reads from the handler.
 *
 * Nuxt passes no method, so an endpoint is read by every operation it declares, HEAD left out next
 * to GET. The generated checks refuse every other operation nitro never routes to a method file.
 *
 * @example
 * type Body = RequestBodyOf<typeof import("./server/api/upload.post.ts").default>;
 */
export type RequestBodyOf<Handler> = [EndpointOf<Handler>] extends [never]
  ? StockBodyOf<Handler>
  : Part<Handler, "body">;

/**
 * The query a handler accepts: an endpoint's query as its client sends it, numbers and booleans
 * included, or else what Nuxt reads from the handler.
 *
 * Nuxt passes no method, so an endpoint is read by every operation it declares, HEAD left out next
 * to GET. The generated checks refuse every other operation nitro never routes to a method file.
 *
 * @example
 * type Query = RequestQueryOf<typeof import("./server/api/search.get.ts").default>;
 */
export type RequestQueryOf<Handler> = [EndpointOf<Handler>] extends [never]
  ? StockQueryOf<Handler>
  : Part<Handler, "query">;

/**
 * The headers a handler accepts: an endpoint's headers as its client sends them, or else what
 * Nuxt reads from the handler.
 *
 * Nuxt passes no method, so an endpoint is read by every operation it declares, HEAD left out next
 * to GET. The generated checks refuse every other operation nitro never routes to a method file.
 *
 * @example
 * type Headers = RequestHeadersOf<typeof import("./server/api/me.get.ts").default>;
 */
export type RequestHeadersOf<Handler> = [EndpointOf<Handler>] extends [never]
  ? StockHeadersOf<Handler>
  : Part<Handler, "headers">;

/**
 * The body of a handler's resolved response: the response bodies of an endpoint below status 400
 * as its client receives them, `unknown` for an endpoint declaring a redirect, or else what Nuxt
 * reads from the handler.
 *
 * Nuxt passes no method, so an endpoint is read by every operation it declares, HEAD left out next
 * to GET. The generated checks refuse every other operation nitro never routes to a method file.
 *
 * @example
 * type Issue = ResponseBodyOf<typeof import("./server/api/issues.post.ts").default>;
 */
export type ResponseBodyOf<Handler> = [EndpointOf<Handler>] extends [never]
  ? StockResponseOf<Handler>
  : Part<Handler, "response">;
