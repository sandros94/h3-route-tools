import type {
  OpenAPIBaseDocument,
  OpenAPIGeneratorConfig,
  OpenAPIPatch,
} from "h3-route-tools/openapi";

/**
 * A partial base document, merged as `mergeObject` merges a patch: objects key by key, `tags`
 * concatenated, other arrays replaced, and `undefined` removing a field.
 *
 * @example
 * const document: OpenAPIDocumentPatch = { info: { description: "Products of the catalog" } };
 */
export type OpenAPIDocumentPatch = OpenAPIPatch<OpenAPIBaseDocument>;

/**
 * The generator options of the OpenAPI config file, all optional: `document` is a partial
 * document merged over the inline `routeTools.openapi.document`, `diagnostics` over the
 * severities the inline options set, and `hooks`, `jsonSchema` and `libraryOptions` are taken as
 * they are.
 *
 * @example
 * const config: OpenAPIConfig = { document: { tags: [{ name: "catalog" }] } };
 */
export type OpenAPIConfig = Omit<Partial<OpenAPIGeneratorConfig>, "document"> & {
  document?: OpenAPIDocumentPatch;
};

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
