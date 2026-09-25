import type {
  BodyValidation,
  ComponentsRegistry,
  JSONSchemaDocument,
  RouteMethod,
  SchemaWithJSON,
  StandardJSONSchemaV1,
  StandardTypedV1,
  StatusCodeKey,
  StreamDoc,
  StreamMap,
} from "../internal/types.ts";
import {
  type DocumentableMethodDef,
  type DocumentableRouteHandler,
  METHOD_KEYS,
  type ResponseStreamMap,
  type ResponseValidation,
} from "../route-handler.ts";
import { getStandardJSONSchema } from "./json-schema.ts";
import { extractComponents } from "./extract-components.ts";
import {
  HTTPErrorSchema,
  UnsupportedMediaTypeSchema,
  ValidationErrorSchema,
} from "./error-schemas.ts";

/**
 * Controls auto-registered error response schemas (400, 415, 500).
 * `false` disables auto-registration entirely; a partial map overrides the schema per status.
 */
export type ErrorResponsesOption = false | Partial<Record<StatusCodeKey, SchemaWithJSON>>;

/** The OpenAPI version this library emits. */
export type OpenAPIVersion = "3.2.0";
export const OPENAPI_VERSION: OpenAPIVersion = "3.2.0";

/** OpenAPI Info Object. `title` and `version` are required by the spec. */
export interface OpenAPIInfo {
  title: string;
  version: string;
  summary?: string;
  description?: string;
  termsOfService?: string;
  contact?: { name?: string; url?: string; email?: string };
  license?: { name: string; identifier?: string; url?: string };
}

/** OpenAPI Parameter Object (path / query / header / cookie). */
export interface OpenAPIParameter {
  name: string;
  in: "query" | "header" | "path" | "cookie";
  required?: boolean;
  description?: string;
  schema?: JSONSchemaDocument;
}

/** OpenAPI Media Type Object. */
export interface OpenAPIMediaType {
  schema?: JSONSchemaDocument;
}

/** OpenAPI Request Body Object. */
export interface OpenAPIRequestBody {
  description?: string;
  required?: boolean;
  content: Record<string, OpenAPIMediaType>;
}

/** OpenAPI Response Object. `description` is required by the spec. */
export interface OpenAPIResponse {
  description: string;
  content?: Record<string, OpenAPIMediaType>;
}

/** OpenAPI Operation Object — a single method on a path. */
export interface OpenAPIOperation {
  operationId?: string;
  summary?: string;
  description?: string;
  tags?: string[];
  parameters?: OpenAPIParameter[];
  requestBody?: OpenAPIRequestBody;
  responses?: Record<StatusCodeKey, OpenAPIResponse>;
}

/** Methods with no fixed Path Item field; they are emitted under `additionalOperations`. */
const ADDITIONAL_METHODS = ["connect"] as const satisfies readonly RouteMethod[];
type AdditionalMethod = (typeof ADDITIONAL_METHODS)[number];
/** Methods that are fixed fields on the Path Item Object. */
export type PathItemMethod = Exclude<RouteMethod, AdditionalMethod>;

function isPathItemMethod(method: RouteMethod): method is PathItemMethod {
  return !(ADDITIONAL_METHODS as readonly RouteMethod[]).includes(method);
}

/** OpenAPI Path Item Object — operations keyed by method, plus shared path-level parameters. */
export type OpenAPIPathItem = {
  [M in PathItemMethod]?: OpenAPIOperation;
} & {
  summary?: string;
  description?: string;
  parameters?: OpenAPIParameter[];
  /** Operations for methods without a fixed field (e.g. `CONNECT`), keyed by uppercase HTTP method. */
  additionalOperations?: Record<string, OpenAPIOperation>;
};

/** Every operation on a path item — fixed-field and additional alike. */
function pathItemOperations(pathItem: OpenAPIPathItem): OpenAPIOperation[] {
  const operations: OpenAPIOperation[] = [];
  for (const method of METHOD_KEYS) {
    const operation = isPathItemMethod(method) ? pathItem[method] : undefined;
    if (operation) operations.push(operation);
  }
  if (pathItem.additionalOperations)
    operations.push(...Object.values(pathItem.additionalOperations));
  return operations;
}

/** OpenAPI Components Object. `schemas` reuses the shared `$ref`-able registry shape. */
export interface OpenAPIComponents {
  schemas?: ComponentsRegistry;
}

/** A complete OpenAPI 3.2 document. */
export interface OpenAPIDocument {
  openapi: OpenAPIVersion;
  info: OpenAPIInfo;
  paths: Record<string, OpenAPIPathItem>;
  components?: OpenAPIComponents;
}

/** A route binding collected for documentation: its path plus the route handler that serves it. */
export interface RegisteredRoute {
  route: string;
  handler: DocumentableRouteHandler;
}

/** An OpenAPI object of shape `T` plus any spec fields the library doesn't model (`security`, `servers`, …). */
export type OpenAPIObject<T> = T & Record<string, unknown>;

/** Handed to a {@link OpenAPIDocumentHook}: a direction-aware JSON-Schema accessor + the harvested routes. */
export interface OpenAPIDocumentContext {
  jsonSchema(
    schema: StandardTypedV1,
    options?: { direction?: "input" | "output" },
  ): JSONSchemaDocument | undefined;
  routes: RegisteredRoute[];
}

/**
 * Customize the built document: a full-replace value, or a `(doc, ctx) => doc` transform (you merge).
 * `doc` carries an open index so you can add/read spec fields the library doesn't model (`servers`, …)
 * and still `return doc`.
 */
export type OpenAPIDocumentHook =
  | OpenAPIObject<OpenAPIDocument>
  | ((
      doc: OpenAPIObject<OpenAPIDocument>,
      ctx: OpenAPIDocumentContext,
    ) => OpenAPIObject<OpenAPIDocument>);

/** Apply a {@link OpenAPIDocumentHook} to a built document (no-op when absent). */
export function applyDocumentHook(
  doc: OpenAPIDocument,
  hook: OpenAPIDocumentHook | undefined,
  routes: RegisteredRoute[],
): OpenAPIDocument {
  if (hook === undefined) return doc;
  if (typeof hook !== "function") return hook;
  return hook(doc as OpenAPIObject<OpenAPIDocument>, { jsonSchema: getStandardJSONSchema, routes });
}

const STATUS_TEXT: Record<number, string> = {
  200: "OK",
  201: "Created",
  202: "Accepted",
  204: "No Content",
  400: "Bad Request",
  401: "Unauthorized",
  403: "Forbidden",
  404: "Not Found",
  409: "Conflict",
  415: "Unsupported Media Type",
  422: "Unprocessable Entity",
  500: "Internal Server Error",
};

/** Convert an h3 route pattern to an OpenAPI templated path (`:id` / `**:rest` → `{id}` / `{rest}`). */
export function toOpenAPIPath(route: string): string {
  return route.replace(/\*\*:(\w+)/g, "{$1}").replace(/:(\w+)/g, "{$1}");
}

/**
 * Decompose an object schema into OpenAPI parameters, one per property.
 * Non-object schemas (or schemas without an extractable JSON Schema) yield no parameters.
 * Path parameters are always required; query/header use the schema's `required` list.
 */
export function schemaToParameters(
  schema: SchemaWithJSON,
  options: { in: "query" | "header" | "path" },
): OpenAPIParameter[] {
  // Parameters are request-side: document the `input` shape (what the caller sends, pre-coercion).
  const json = getStandardJSONSchema(schema, { direction: "input" });
  const properties = asRecord(json?.["properties"]);
  if (!properties) return [];
  const required = new Set(asStringArray(json?.["required"]));
  return Object.entries(properties).map(([name, propSchema]) => ({
    name,
    in: options.in,
    required: options.in === "path" ? true : required.has(name),
    schema: asRecord(propSchema) ?? {},
  }));
}

/** Convert one method definition to an OpenAPI Operation Object; `meta.openapi` shallow-merges over it. */
export function toOpenAPIOperation(
  method: DocumentableMethodDef,
  options: { hasRouteParams?: boolean; errors?: ErrorResponsesOption } = {},
): OpenAPIOperation {
  const validate = method.validate;
  const body: BodyValidation | undefined = validate?.body;
  const streamBody: StreamMap | undefined = method.stream?.body;
  const streamResponse: ResponseStreamMap | undefined = method.stream?.response;
  const query: SchemaWithJSON | undefined = validate?.query;
  const headers: SchemaWithJSON | undefined = validate?.headers;
  const response: ResponseValidation | undefined = validate?.response;

  const operation: OpenAPIOperation = {};

  const parameters: OpenAPIParameter[] = [];
  if (query) parameters.push(...schemaToParameters(query, { in: "query" }));
  if (headers) parameters.push(...schemaToParameters(headers, { in: "header" }));
  if (parameters.length) operation.parameters = parameters;

  if (body || streamBody) operation.requestBody = toRequestBody(body, streamBody);

  const autoErrors = computeAutoErrors({
    body,
    streamBody,
    headers,
    query,
    response,
    hasRouteParams: options.hasRouteParams ?? false,
    errors: options.errors,
  });
  const responses = toResponses(response, streamResponse, autoErrors);
  if (Object.keys(responses).length) operation.responses = responses;

  // `meta.openapi` (from `defineOperation`) is an open bag on h3's route meta; boundary-cast at the read.
  const openapiMeta = method.meta?.["openapi"];
  return isRecord(openapiMeta) ? ({ ...operation, ...openapiMeta } as OpenAPIOperation) : operation;
}

/** Convert a documentable route handler to an OpenAPI Path Item Object. */
export function toOpenAPIPathItem(
  handler: DocumentableRouteHandler,
  options: { errors?: ErrorResponsesOption } = {},
): OpenAPIPathItem {
  const def = handler["~routeDef"];
  const errors = options.errors;
  const hasRouteParams = !!def.params;

  const pathItem: OpenAPIPathItem = {};
  if (def.params) {
    const params = schemaToParameters(def.params, { in: "path" });
    if (params.length) pathItem.parameters = params;
  }

  for (const method of METHOD_KEYS) {
    const methodDef = def[method];
    if (!methodDef) continue;
    const operation = toOpenAPIOperation(methodDef, { hasRouteParams, errors });
    if (isPathItemMethod(method)) pathItem[method] = operation;
    else (pathItem.additionalOperations ??= {})[method.toUpperCase()] = operation;
  }

  return pathItem;
}

/**
 * Build a complete OpenAPI 3.2 document from a set of route bindings.
 * Pure — requires no `H3` instance, so the same builder serves runtime emission and static builds.
 */
export function buildOpenAPIDocument(options: {
  info: OpenAPIInfo;
  routes: RegisteredRoute[];
  errors?: ErrorResponsesOption;
}): OpenAPIDocument {
  const paths: Record<string, OpenAPIPathItem> = {};
  for (const { route, handler } of options.routes) {
    const key = toOpenAPIPath(route);
    const pathItem = toOpenAPIPathItem(handler, { errors: options.errors });
    // A path item with no operation has nothing to document; skip it rather than emit an empty item.
    if (pathItemOperations(pathItem).length === 0) continue;
    paths[key] = paths[key] ? mergePathItem(paths[key]!, pathItem) : pathItem;
  }

  const { components } = extractDocumentComponents(paths);
  const doc: OpenAPIDocument = { openapi: OPENAPI_VERSION, info: options.info, paths };
  if (Object.keys(components).length) doc.components = { schemas: components };
  return doc;
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

function toRequestBody(
  body: BodyValidation | undefined,
  stream: StreamMap | undefined,
): OpenAPIRequestBody {
  const content: Record<string, OpenAPIMediaType> = {};
  if (body) {
    if (isStandardSchema(body)) {
      content["application/json"] = toMediaType(body, "input");
    } else {
      for (const [mediaType, schema] of Object.entries(body)) {
        content[mediaType] = toMediaType(schema, "input");
      }
    }
  }
  if (stream) {
    for (const [mediaType, doc] of Object.entries(stream)) {
      content[mediaType] = streamMediaType(doc, "input");
    }
  }
  return { required: true, content };
}

/**
 * A streamed content type is documented by its {@link StreamDoc}; `true` emits an empty media-type
 * object — the content-type key already identifies the payload, and OpenAPI 3.1+ has no `format: "binary"`.
 */
function streamMediaType(doc: StreamDoc, direction: "input" | "output"): OpenAPIMediaType {
  if (doc === true) return {};
  return isDocSchema(doc) ? toMediaType(doc, direction) : { schema: doc };
}

function isStandardSchema(value: object): value is SchemaWithJSON {
  return "~standard" in value;
}

function isDocSchema(doc: StandardJSONSchemaV1 | JSONSchemaDocument): doc is StandardJSONSchemaV1 {
  return "~standard" in doc;
}

function toResponses(
  response: ResponseValidation | undefined,
  streamResponse: ResponseStreamMap | undefined,
  autoErrors: Array<[string, StandardTypedV1]>,
): Record<string, OpenAPIResponse> {
  const responses: Record<string, OpenAPIResponse> = {};

  if (response) {
    if (isSchema(response)) {
      responses["200"] = toResponseObject("200", response);
    } else {
      for (const [code, schema] of Object.entries(response)) {
        responses[code] = toResponseObject(code, schema);
      }
    }
  }

  // Streamed responses are doc-only; merge their media types into the status' content (alongside any
  // validated `application/json` for the same status — a status may be content-negotiated).
  if (streamResponse) {
    for (const [code, streamMap] of Object.entries(streamResponse)) {
      const res = responses[code] ?? { description: describeStatus(code), content: {} };
      res.content ??= {};
      for (const [mediaType, doc] of Object.entries(streamMap)) {
        res.content[mediaType] = streamMediaType(doc, "output");
      }
      responses[code] = res;
    }
  }

  for (const [code, schema] of autoErrors) {
    if (!(code in responses)) responses[code] = toResponseObject(code, schema);
  }

  return responses;
}

function toResponseObject(code: StatusCodeKey, schema: StandardTypedV1): OpenAPIResponse {
  return {
    description: describeStatus(code),
    content: { "application/json": toMediaType(schema, "output") },
  };
}

/** `input` = the caller-sent (request) shape; `output` = the validated (response) shape. */
function toMediaType(schema: StandardTypedV1, direction: "input" | "output"): OpenAPIMediaType {
  const json = getStandardJSONSchema(schema, { direction });
  return json ? { schema: json } : {};
}

function computeAutoErrors(input: {
  body: BodyValidation | undefined;
  streamBody: StreamMap | undefined;
  headers: SchemaWithJSON | undefined;
  query: SchemaWithJSON | undefined;
  response: ResponseValidation | undefined;
  hasRouteParams: boolean;
  errors: ErrorResponsesOption | undefined;
}): Array<[string, StandardTypedV1]> {
  if (input.errors === false) return [];
  const overrides = input.errors;
  const out: Array<[string, StandardTypedV1]> = [];

  const needs400 = input.hasRouteParams || !!input.body || !!input.headers || !!input.query;
  const needs415 = (!!input.body && !isSchema(input.body)) || !!input.streamBody;
  const needs500 = !!input.response;

  if (needs400) out.push(["400", overrides?.[400] ?? ValidationErrorSchema]);
  if (needs415) out.push(["415", overrides?.[415] ?? UnsupportedMediaTypeSchema]);
  if (needs500) out.push(["500", overrides?.[500] ?? HTTPErrorSchema]);

  return out;
}

/** Walk every schema slot in the paths object, lifting `$id` subschemas into a shared components map. */
function extractDocumentComponents(paths: Record<string, OpenAPIPathItem>): {
  components: ComponentsRegistry;
} {
  let components: ComponentsRegistry = {};
  const ref = (schema: JSONSchemaDocument | undefined): JSONSchemaDocument | undefined => {
    if (!schema) return schema;
    const result = extractComponents(schema, { components });
    components = result.components;
    return result.schema;
  };
  const refParams = (params: OpenAPIParameter[] | undefined): void => {
    params?.forEach((p) => {
      p.schema = ref(p.schema);
    });
  };
  const refContent = (content: Record<string, OpenAPIMediaType> | undefined): void => {
    if (!content) return;
    for (const mediaType of Object.values(content)) {
      mediaType.schema = ref(mediaType.schema);
    }
  };

  for (const pathItem of Object.values(paths)) {
    refParams(pathItem.parameters);
    for (const operation of pathItemOperations(pathItem)) {
      refParams(operation.parameters);
      refContent(operation.requestBody?.content);
      if (operation.responses) {
        for (const res of Object.values(operation.responses)) refContent(res.content);
      }
    }
  }

  return { components };
}

/** Merge two path items for the same path: different methods compose; a method in both is first-wins (`a`). */
function mergePathItem(a: OpenAPIPathItem, b: OpenAPIPathItem): OpenAPIPathItem {
  const merged: OpenAPIPathItem = { ...b, ...a };
  const params = [...(a.parameters ?? []), ...(b.parameters ?? [])];
  if (params.length) merged.parameters = params;
  const additional = { ...b.additionalOperations, ...a.additionalOperations };
  if (Object.keys(additional).length) merged.additionalOperations = additional;
  return merged;
}

function describeStatus(code: StatusCodeKey): string {
  const n = typeof code === "number" ? code : Number(code);
  return STATUS_TEXT[n] ?? "Response";
}

function isSchema(value: BodyValidation | ResponseValidation): value is SchemaWithJSON {
  return typeof value === "object" && value !== null && "~standard" in value;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return isRecord(value) ? value : undefined;
}

function asStringArray(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string")
    : [];
}
