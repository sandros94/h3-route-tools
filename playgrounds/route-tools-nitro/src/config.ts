import type { OpenAPIGeneratorConfig } from "h3-route-tools/openapi";

/**
 * The generator options of the OpenAPI config file, all optional: `document` merges over the
 * inline `routeTools.openapi.document`, `diagnostics` over the severities the inline options set,
 * and `hooks`, `jsonSchema` and `libraryOptions` are taken as they are.
 *
 * @example
 * const config: OpenAPIConfig = { libraryOptions: { zod: { unrepresentable: "any" } } };
 */
export type OpenAPIConfig = Partial<OpenAPIGeneratorConfig>;

/**
 * Declares the OpenAPI config file, `server/openapi.config.ts` by default, for the options a
 * nitro config cannot hold, such as functions.
 *
 * @example
 * // server/openapi.config.ts
 * export default defineOpenAPIConfig({
 *   jsonSchema: (schema) => (schema["~standard"].vendor === "valibot" ? toStandardJsonSchema(schema) : undefined),
 * });
 */
export function defineOpenAPIConfig(config: OpenAPIConfig): OpenAPIConfig {
  return config;
}
