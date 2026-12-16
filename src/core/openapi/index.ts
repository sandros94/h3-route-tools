export { generateOpenAPIDocument } from "./generate.ts";
export type {
  GeneratedOpenAPIDocument,
  OpenAPIBaseDocument,
  OpenAPIGeneratorOptions,
  OpenAPIGeneratorConfig,
  OpenAPIHooks,
  OpenAPIRouteEntry,
  OperationHookContext,
  SchemaHookContext,
  SchemaPart,
} from "./generate.ts";

export { OPENAPI_REF_KEY } from "./components.ts";

export { defineOpenAPIHandler, getRouteEntries } from "./h3.ts";
export type { OpenAPIHandlerOptions, OpenAPIHandlerConfig } from "./h3.ts";

export { DIAGNOSTIC_SEVERITY, formatDiagnostics } from "./diagnostics.ts";
export type {
  Diagnostic,
  DiagnosticCode,
  DiagnosticConfig,
  DiagnosticSeverity,
} from "./diagnostics.ts";

export { OPERATION_MERGE_RULES, mergeObject, mergeOperation } from "./merge.ts";
export type { MergeStrategy, OpenAPIPatch, OperationPatch } from "./merge.ts";

export { ERROR_SCHEMAS } from "./error-schemas.ts";
export type { ErrorSchemaName } from "./error-schemas.ts";

export { toOpenAPIPath, toOpenAPIPaths } from "./paths.ts";
export type { OpenAPIPath, RouteTemplateLoss } from "./paths.ts";

export { convertSchema, hasJSONSchema } from "./json-schema.ts";
export type {
  ConvertSchemaOptions,
  JSONSchemaConverter,
  JSONSchemaDocument,
  SchemaConversion,
  SchemaDirection,
  VendorJSONSchemaConverters,
  VendorLibraryOptions,
} from "./json-schema.ts";

export type * from "./types.ts";
