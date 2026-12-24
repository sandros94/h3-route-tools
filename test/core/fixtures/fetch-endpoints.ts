import { defineEndpoint } from "../../../src/core/index.ts";

export const sku = defineNamedGet("sku");

/**
 * Defines a GET endpoint answering its own name, also in an `x-route` header, telling apart the route a path reaches, a HEAD request included.
 *
 * @example
 * const endpoints = defineEndpoints({ "/opt/:id?": defineNamedGet("opt") });
 */
export function defineNamedGet<const TName extends string>(
  name: TName,
): ReturnType<typeof defineEndpoint<{}, "GET", {}, TName>> {
  return defineEndpoint({
    method: "GET",

    handler: (event) => {
      event.res.headers.set("x-route", name);
      return name;
    },
  });
}
