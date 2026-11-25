import type {
  RequestBodyOf as StockBodyOf,
  RequestHeadersOf as StockHeadersOf,
  RequestQueryOf as StockQueryOf,
  ResponseBodyOf as StockResponseOf,
} from "@nuxt/nitro-v3-server/request-types";
import type { Endpoint } from "fetchdts";
import type { EndpointRoute } from "h3-route-tools";
import type { ToFetchdts } from "h3-route-tools/fetchdts";

type IsEndpoint<Handler> = Handler extends { readonly "~endpoint": object } ? true : false;

type Operations<Handler> = ToFetchdts<{ "/": EndpointRoute<Handler, "/"> }>[typeof Endpoint];

type Operation<Handler> = Operations<Handler>[keyof Operations<Handler>];

type Part<Handler, K extends string> =
  Operation<Handler> extends infer Op ? (Op extends { [P in K]: infer V } ? V : never) : never;

/**
 * The body a handler accepts: the request body of an endpoint as its client sends it, JSON,
 * form data or a stream, or else what Nuxt reads from the handler.
 *
 * @example
 * type Body = RequestBodyOf<typeof import("./server/api/upload.post.ts").default>;
 */
export type RequestBodyOf<Handler> =
  IsEndpoint<Handler> extends true ? Part<Handler, "body"> : StockBodyOf<Handler>;

/**
 * The query a handler accepts: an endpoint's query as its client sends it, numbers and booleans
 * included, or else what Nuxt reads from the handler.
 *
 * @example
 * type Query = RequestQueryOf<typeof import("./server/api/search.get.ts").default>;
 */
export type RequestQueryOf<Handler> =
  IsEndpoint<Handler> extends true ? Part<Handler, "query"> : StockQueryOf<Handler>;

/**
 * The headers a handler accepts: an endpoint's headers as its client sends them, or else what
 * Nuxt reads from the handler.
 *
 * @example
 * type Headers = RequestHeadersOf<typeof import("./server/api/me.get.ts").default>;
 */
export type RequestHeadersOf<Handler> =
  IsEndpoint<Handler> extends true ? Part<Handler, "headers"> : StockHeadersOf<Handler>;

/**
 * The body of a handler's successful response: the 2xx response bodies of an endpoint as its
 * client receives them, or else what Nuxt reads from the handler.
 *
 * @example
 * type Issue = ResponseBodyOf<typeof import("./server/api/issues.post.ts").default>;
 */
export type ResponseBodyOf<Handler> =
  IsEndpoint<Handler> extends true ? Part<Handler, "response"> : StockResponseOf<Handler>;
