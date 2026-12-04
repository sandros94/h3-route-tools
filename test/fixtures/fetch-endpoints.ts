import { defineEndpoint } from "../../src/index.ts";

export const sku = defineEndpoint({ method: "GET", handler: () => "sku" as const });

/**
 * Defines a GET endpoint answering its own name, telling apart the route a path reaches.
 *
 * @example
 * const endpoints = defineEndpoints({ "/opt/:id?": defineNamedGet("opt") });
 */
export function defineNamedGet<const Name extends string>(
  name: Name,
): ReturnType<typeof defineEndpoint<{}, "GET", {}, Name>> {
  return defineEndpoint({ method: "GET", handler: () => name });
}
