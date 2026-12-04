import { defineEndpoint } from "../../src/index.ts";

export const sku = defineEndpoint({ method: "GET", handler: () => "sku" as const });

/**
 * Defines a GET endpoint answering its own name, telling apart the route a path reaches.
 *
 * @example
 * const endpoints = defineEndpoints({ "/opt/:id?": defineNamedGet("opt") });
 */
export function defineNamedGet<const TName extends string>(
  name: TName,
): ReturnType<typeof defineEndpoint<{}, "GET", {}, TName>> {
  return defineEndpoint({ method: "GET", handler: () => name });
}
