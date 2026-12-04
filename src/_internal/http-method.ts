import type { HTTPMethod } from "h3";

/**
 * The HTTP method each lowercase method key of an endpoint definition declares.
 *
 * @example
 * const method = METHOD_BY_KEY.get; // "GET"
 */
export const METHOD_BY_KEY = {
  get: "GET",
  head: "HEAD",
  patch: "PATCH",
  post: "POST",
  put: "PUT",
  delete: "DELETE",
  connect: "CONNECT",
  options: "OPTIONS",
  trace: "TRACE",
  query: "QUERY",
} as const satisfies { readonly [M in HTTPMethod as Lowercase<M>]: M };
