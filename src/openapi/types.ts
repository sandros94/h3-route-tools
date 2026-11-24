import type { JSONSchemaDocument } from "./json-schema.ts";

/**
 * Specification extensions (`x-*` fields), allowed on most OpenAPI objects.
 *
 * @example
 * const op: OperationObject = { "x-internal": true };
 */
export type SpecificationExtensions = { [extension: `x-${string}`]: unknown };

/**
 * A JSON Schema (2020-12 dialect), the OpenAPI 3.2 Schema Object.
 *
 * @example
 * const schema: SchemaObject = { type: "string", format: "uuid" };
 */
export type SchemaObject = JSONSchemaDocument | boolean;

/**
 * A reference to a reusable component.
 *
 * @example
 * const ref: ReferenceObject = { $ref: "#/components/schemas/Issue" };
 */
export interface ReferenceObject {
  $ref: string;
  summary?: string;
  description?: string;
}

/**
 * Additional external documentation.
 *
 * @example
 * const docs: ExternalDocumentationObject = { url: "https://example.com/docs" };
 */
export interface ExternalDocumentationObject extends SpecificationExtensions {
  url: string;
  description?: string;
}

/**
 * A tag grouping operations, optionally nested under a `parent` tag.
 *
 * @example
 * const tag: TagObject = { name: "issues", parent: "tracker", kind: "nav" };
 */
export interface TagObject extends SpecificationExtensions {
  name: string;
  summary?: string;
  description?: string;
  externalDocs?: ExternalDocumentationObject;
  parent?: string;
  kind?: string;
}

/**
 * A server serving the API.
 *
 * @example
 * const server: ServerObject = { url: "https://{region}.example.com", variables: { region: { default: "eu" } } };
 */
export interface ServerObject extends SpecificationExtensions {
  url: string;
  description?: string;
  name?: string;
  variables?: Record<string, ServerVariableObject>;
}

/**
 * A substitution variable of a server URL template.
 *
 * @example
 * const region: ServerVariableObject = { default: "eu", enum: ["eu", "us"] };
 */
export interface ServerVariableObject extends SpecificationExtensions {
  default: string;
  enum?: string[];
  description?: string;
}

/**
 * An example value, given either as data or in its serialized form.
 *
 * @example
 * const example: ExampleObject = { summary: "An open issue", dataValue: { id: 1, status: "open" } };
 */
export interface ExampleObject extends SpecificationExtensions {
  summary?: string;
  description?: string;
  dataValue?: unknown;
  serializedValue?: string;
  externalValue?: string;
  value?: unknown;
}

/**
 * How one property of a multipart or form body is encoded.
 *
 * @example
 * const encoding: EncodingObject = { contentType: "image/png" };
 */
export interface EncodingObject extends SpecificationExtensions {
  contentType?: string;
  headers?: Record<string, HeaderObject | ReferenceObject>;
  style?: string;
  explode?: boolean;
  allowReserved?: boolean;
  encoding?: Record<string, EncodingObject>;
  prefixEncoding?: EncodingObject[];
  itemEncoding?: EncodingObject;
}

/**
 * The schema and examples of one media type. `itemSchema` describes each item of a sequential
 * media type such as `text/event-stream` or `application/jsonl`.
 *
 * @example
 * const sse: MediaTypeObject = { itemSchema: { type: "object", properties: { data: { type: "string" } } } };
 */
export interface MediaTypeObject extends SpecificationExtensions {
  schema?: SchemaObject;
  itemSchema?: SchemaObject;
  example?: unknown;
  examples?: Record<string, ExampleObject | ReferenceObject>;
  encoding?: Record<string, EncodingObject>;
  prefixEncoding?: EncodingObject[];
  itemEncoding?: EncodingObject;
}

/**
 * Media types keyed by media type or media-type range.
 *
 * @example
 * const content: ContentObject = { "application/json": { schema: { type: "object" } } };
 */
export type ContentObject = Record<string, MediaTypeObject | ReferenceObject>;

/**
 * Where a parameter is read from. `querystring` describes the whole query string as one value.
 *
 * @example
 * const location: ParameterLocation = "path";
 */
export type ParameterLocation = "query" | "querystring" | "header" | "path" | "cookie";

/**
 * A single operation parameter, described by `schema` or by `content`.
 *
 * @example
 * const id: ParameterObject = { name: "id", in: "path", required: true, schema: { type: "integer" } };
 */
export interface ParameterObject extends SpecificationExtensions {
  name: string;
  in: ParameterLocation;
  description?: string;
  required?: boolean;
  deprecated?: boolean;
  allowEmptyValue?: boolean;
  style?: string;
  explode?: boolean;
  allowReserved?: boolean;
  schema?: SchemaObject;
  content?: ContentObject;
  example?: unknown;
  examples?: Record<string, ExampleObject | ReferenceObject>;
}

/**
 * A response or request header.
 *
 * @example
 * const header: HeaderObject = { description: "Remaining requests", schema: { type: "integer" } };
 */
export interface HeaderObject extends SpecificationExtensions {
  description?: string;
  required?: boolean;
  deprecated?: boolean;
  style?: string;
  explode?: boolean;
  schema?: SchemaObject;
  content?: ContentObject;
  example?: unknown;
  examples?: Record<string, ExampleObject | ReferenceObject>;
}

/**
 * The request body of an operation, keyed by media type.
 *
 * @example
 * const body: RequestBodyObject = { required: true, content: { "application/json": { schema: { type: "object" } } } };
 */
export interface RequestBodyObject extends SpecificationExtensions {
  content: ContentObject;
  description?: string;
  required?: boolean;
}

/**
 * A design-time link from a response to another operation.
 *
 * @example
 * const link: LinkObject = { operationId: "getIssue", parameters: { id: "$response.body#/id" } };
 */
export interface LinkObject extends SpecificationExtensions {
  operationRef?: string;
  operationId?: string;
  parameters?: Record<string, unknown>;
  requestBody?: unknown;
  description?: string;
  server?: ServerObject;
}

/**
 * One response of an operation.
 *
 * @example
 * const notFound: ResponseObject = { description: "Issue not found" };
 */
export interface ResponseObject extends SpecificationExtensions {
  summary?: string;
  description?: string;
  headers?: Record<string, HeaderObject | ReferenceObject>;
  content?: ContentObject;
  links?: Record<string, LinkObject | ReferenceObject>;
}

/**
 * Responses keyed by status code, status range (`4XX`) or `default`.
 *
 * @example
 * const responses: ResponsesObject = { "200": { description: "OK" }, default: { description: "Error" } };
 */
export type ResponsesObject = Record<string, ResponseObject | ReferenceObject>;

/**
 * Security schemes, with the scopes each one requires.
 *
 * @example
 * const security: SecurityRequirementObject = { oauth: ["issues:write"] };
 */
export type SecurityRequirementObject = Record<string, string[]>;

/**
 * Out-of-band requests the API may send, keyed by a runtime expression.
 *
 * @example
 * const callback: CallbackObject = { "{$request.body#/url}": { post: { responses: {} } } };
 */
export type CallbackObject = Record<string, PathItemObject | ReferenceObject>;

/**
 * The operations available on one path.
 *
 * @example
 * const item: PathItemObject = { get: { operationId: "listIssues" } };
 */
export interface PathItemObject extends SpecificationExtensions {
  $ref?: string;
  summary?: string;
  description?: string;
  get?: OperationObject;
  put?: OperationObject;
  post?: OperationObject;
  delete?: OperationObject;
  options?: OperationObject;
  head?: OperationObject;
  patch?: OperationObject;
  trace?: OperationObject;
  query?: OperationObject;
  additionalOperations?: Record<string, OperationObject>;
  servers?: ServerObject[];
  parameters?: (ParameterObject | ReferenceObject)[];
}

/**
 * A single API operation on a path.
 *
 * @example
 * const op: OperationObject = { operationId: "getIssue", tags: ["issues"], responses: { "200": { description: "OK" } } };
 */
export interface OperationObject extends SpecificationExtensions {
  tags?: string[];
  summary?: string;
  description?: string;
  externalDocs?: ExternalDocumentationObject;
  operationId?: string;
  parameters?: (ParameterObject | ReferenceObject)[];
  requestBody?: RequestBodyObject | ReferenceObject;
  responses?: ResponsesObject;
  callbacks?: Record<string, CallbackObject | ReferenceObject>;
  deprecated?: boolean;
  security?: SecurityRequirementObject[];
  servers?: ServerObject[];
}
