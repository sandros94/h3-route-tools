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
 * severities the inline options set, `jsonSchema` and `libraryOptions` over the ones of the
 * config files of later scan dirs vendor by vendor, and `hooks` are taken as they are.
 *
 * @example
 * const config: OpenAPIConfig = { document: { tags: [{ name: "catalog" }] } };
 */
export type OpenAPIConfig = Omit<Partial<OpenAPIGeneratorConfig>, "document"> & {
  document?: OpenAPIDocumentPatch;
};

/**
 * Declares an OpenAPI config file, the `openapi.config` of a scan dir (`server/openapi.config.ts`
 * for the app), for the options a nitro config cannot hold, such as functions.
 *
 * @example
 * // server/openapi.config.ts
 * export default defineOpenAPIConfig({
 *   jsonSchema: { valibot: (schema) => toStandardJsonSchema(schema as GenericSchema) },
 * });
 */
export function defineOpenAPIConfig(config: OpenAPIConfig): OpenAPIConfig {
  return config;
}
