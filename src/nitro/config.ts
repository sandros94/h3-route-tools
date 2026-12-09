import type {
  OpenAPIBaseDocument,
  OpenAPIGeneratorOptions,
  OpenAPIPatch,
} from "h3-route-tools/openapi";

/**
 * A partial base document, merged as `mergeObject` merges a patch. Objects merge key by key, `tags` are concatenated, other arrays are replaced, and `undefined` removes a field.
 *
 * @example
 * const document: OpenAPIDocumentPatch = { info: { description: "Products of the catalog" } };
 */
export type OpenAPIDocumentPatch = OpenAPIPatch<OpenAPIBaseDocument>;

/**
 * The generator options of the OpenAPI config file, all optional:
 *
 * - `document`: a partial document merged over the inline `routeTools.openapi.document`
 * - `diagnostics`: merged over the severities the inline options set
 * - `jsonSchema` and `libraryOptions`: merged vendor by vendor over the ones of the config files of later scan dirs
 * - `hooks`: taken as they are
 *
 * @example
 * const config: OpenAPIConfig = { document: { tags: [{ name: "catalog" }] } };
 */
export type OpenAPIConfig = Omit<Partial<OpenAPIGeneratorOptions>, "document"> & {
  document?: OpenAPIDocumentPatch;
};

/**
 * Declares an OpenAPI config file: the `openapi.config` of a scan dir, `server/openapi.config.ts` for the app. Use it for the options a nitro config cannot hold, such as functions.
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
