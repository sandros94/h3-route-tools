import type { StandardSchemaV1 } from "@standard-schema/spec";

import { ENDPOINT_KEY, getEndpointDefinition } from "../definition.ts";
import type { OperationDefinition, StreamMediaTypes } from "../endpoint.ts";
import { DIAGNOSTIC_SEVERITY } from "./diagnostics.ts";
import type { Diagnostic, DiagnosticCode, DiagnosticConfig } from "./diagnostics.ts";
import { ERROR_SCHEMAS } from "./error-schemas.ts";
import type { ErrorSchemaName } from "./error-schemas.ts";
import { convertSchema } from "./json-schema.ts";
import type {
  JSONSchemaConverter,
  JSONSchemaDocument,
  VendorLibraryOptions,
} from "./json-schema.ts";
import { define, isPlainObject, mergeObject, mergeOperation } from "./merge.ts";
import { toOpenAPIPath } from "./paths.ts";
import type { OpenAPIPath, RouteTemplateLoss } from "./paths.ts";
import { inlineReferences, rebaseReferences, resolvePointer, toPointer } from "./references.ts";
import type {
  ContentObject,
  OpenAPIObject,
  OperationObject,
  ParameterObject,
  PathItemObject,
  PathsObject,
  ResponseObject,
  SchemaObject,
} from "./types.ts";

/**
 * One route registration: the rou3 route, the registered method (`""` or `undefined` for an
 * all-method registration) and the registered handler.
 *
 * @example
 * const entry: OpenAPIRouteEntry = { route: "/issues/:id", method: "GET", handler: getIssue };
 */
export interface OpenAPIRouteEntry {
  readonly route: string;
  readonly method?: string;
  readonly handler: unknown;
}

/**
 * The request or response part a schema documents.
 *
 * @example
 * const part: SchemaPart = "body";
 */
export type SchemaPart = "params" | "query" | "headers" | "body" | "response";

/**
 * Where a schema passed to the `schema` hook is documented. `vendor` is `undefined` for the
 * JSON Schemas of `stream`, `mediaType` is set for bodies and responses, `status` for responses.
 *
 * @example
 * const context: SchemaHookContext = { route: "/issues", path: "/issues", method: "POST", part: "body", direction: "input", vendor: "zod", mediaType: "application/json" };
 */
export interface SchemaHookContext {
  readonly route: string;
  readonly path: string;
  readonly method: string;
  readonly part: SchemaPart;
  readonly direction: "input" | "output";
  readonly vendor: string | undefined;
  readonly mediaType?: string;
  readonly status?: string;
}

/**
 * Where an operation passed to the `operation` hook is documented.
 *
 * @example
 * const context: OperationHookContext = { route: "/issues/:id", path: "/issues/{id}", method: "GET" };
 */
export interface OperationHookContext {
  readonly route: string;
  readonly path: string;
  readonly method: string;
}

/**
 * Project-wide hooks, run on every generated schema and operation before the endpoint `openapi`
 * layers. Each returns a replacement, or nothing to keep the value it may have mutated.
 *
 * @example
 * const hooks: OpenAPIHooks = { operation: (op, { method }) => ({ ...op, tags: [method.toLowerCase()] }) };
 */
export interface OpenAPIHooks {
  schema?: (schema: JSONSchemaDocument, context: SchemaHookContext) => SchemaObject | void;
  operation?: (operation: OperationObject, context: OperationHookContext) => OperationObject | void;
}

/**
 * The base document the generated paths and components are added to.
 *
 * @example
 * const document: OpenAPIBaseDocument = { info: { title: "Tracker", version: "1.0.0" }, servers: [{ url: "/api" }] };
 */
export type OpenAPIBaseDocument = Omit<OpenAPIObject, "openapi">;

/**
 * Options of {@link generateOpenAPIDocument}. `jsonSchema` converts the schemas without native
 * Standard JSON Schema support, `libraryOptions` are passed to the converter of each vendor and
 * `diagnostics` overrides the severity of diagnostic codes.
 *
 * @example
 * const config: OpenAPIGeneratorConfig = { document: { info: { title: "Tracker", version: "1.0.0" } }, diagnostics: { "missing-response": "off" } };
 */
export interface OpenAPIGeneratorConfig {
  document: OpenAPIBaseDocument;
  hooks?: OpenAPIHooks;
  jsonSchema?: JSONSchemaConverter;
  libraryOptions?: VendorLibraryOptions;
  diagnostics?: DiagnosticConfig;
}

/**
 * The generated document and what could not be documented exactly.
 *
 * @example
 * const { document, diagnostics }: GeneratedOpenAPIDocument = generateOpenAPIDocument(entries, config);
 */
export interface GeneratedOpenAPIDocument {
  document: OpenAPIObject;
  diagnostics: Diagnostic[];
}

const METHOD_FIELDS = [
  "get",
  "put",
  "post",
  "delete",
  "options",
  "head",
  "patch",
  "trace",
  "query",
] as const;

type MethodField = (typeof METHOD_FIELDS)[number];

const SEQUENTIAL_MEDIA_TYPES = new Set([
  "application/jsonl",
  "application/x-ndjson",
  "application/json-seq",
  "application/geo+json-seq",
  "text/event-stream",
  "multipart/mixed",
]);

const LOSSES: Record<RouteTemplateLoss["kind"], string> = {
  "catch-all": "spans several segments",
  "unnamed": "is unnamed",
  "optional": "is optional",
  "pattern": "has a pattern",
};

interface Generator {
  readonly config: OpenAPIGeneratorConfig;
  report(code: DiagnosticCode, diagnostic: Omit<Diagnostic, "code" | "severity">): void;
}

interface Site {
  readonly route: string;
  readonly path: OpenAPIPath;
  readonly method: string;
  /** Segments of the operation location, from the document root. */
  readonly at: readonly string[];
}

interface Pending {
  readonly code: DiagnosticCode;
  /** Segments of the reported location, from the operation. */
  readonly within: readonly string[];
  readonly message: string;
}

interface Built {
  readonly operation: OperationObject;
  readonly pending: readonly Pending[];
}

/**
 * Generates an OpenAPI 3.2 document from route registrations. Endpoints are documented from their
 * definition, plain handlers are skipped. Each operation is built in layers, later wins: the
 * generated operation, the `schema` and `operation` hooks, then the endpoint `openapi` layers
 * outermost first (objects merged by {@link mergeOperation}, functions in full control). A
 * diagnostic about a location that a hook or a layer changes is dropped.
 *
 * @example
 * const { document, diagnostics } = generateOpenAPIDocument(
 *   [{ route: "/issues/:id", method: "GET", handler: getIssue }],
 *   { document: { info: { title: "Tracker", version: "1.0.0" } } },
 * );
 */
export function generateOpenAPIDocument(
  entries: readonly OpenAPIRouteEntry[],
  config: OpenAPIGeneratorConfig,
): GeneratedOpenAPIDocument {
  const diagnostics: Diagnostic[] = [];
  const generator: Generator = {
    config,
    report(code, diagnostic) {
      const severity = config.diagnostics?.[code] ?? DIAGNOSTIC_SEVERITY[code];
      if (severity !== "off") diagnostics.push(defined({ code, severity, ...diagnostic }));
    },
  };
  const paths = new Map<string, Map<string, OperationObject>>();
  const reported = new Set<OpenAPIRouteEntry>();
  for (const { entry, path, method, operation } of resolveClaims(entries, generator)) {
    if (!operation) continue;
    if (path.losses.length > 0 && !reported.has(entry)) {
      reported.add(entry);
      generator.report("route-template", {
        route: entry.route,
        message: `${entry.route} is documented as ${path.path}, where ${path.losses
          .map(({ kind, param }) => `'${param}' ${LOSSES[kind]}`)
          .join(", ")}`,
      });
    }
    const site: Site = { route: entry.route, path, method, at: operationAt(path.path, method) };
    const item = paths.get(path.path) ?? new Map<string, OperationObject>();
    paths.set(path.path, item);
    item.set(
      method,
      customize(build(operation, { site, generator }), { site, operation, generator }),
    );
  }
  return { document: assemble(paths, config.document), diagnostics };
}

interface Claim {
  readonly entry: OpenAPIRouteEntry;
  readonly order: number;
  readonly path: OpenAPIPath;
  readonly method: string;
  /** `undefined` for a method registration its endpoint does not answer. */
  readonly operation: OperationDefinition | undefined;
}

/**
 * Resolves which registration h3 dispatches each (method, path) to: a method registration beats
 * an all-method one whatever their order, and the first of two alike wins. A method registration
 * its endpoint does not answer still claims its slot, since h3 answers it with a 405.
 */
function resolveClaims(entries: readonly OpenAPIRouteEntry[], generator: Generator): Claim[] {
  const byMethod = new Map<string, Claim>();
  const byAll: Claim[] = [];
  const keyOf = ({ method, path }: Claim) => `${method} ${path.path.replace(/\{[^}]*\}/g, "{}")}`;
  const shadowed = (claim: Claim, reason: string) =>
    generator.report("duplicate-operation", {
      route: claim.entry.route,
      method: claim.method,
      message: `${claim.method} ${claim.entry.route} is never reached: ${reason}`,
    });
  for (const [order, entry] of entries.entries()) {
    const resolved = resolveOperations(entry, generator);
    if (!resolved) continue;
    const path = toOpenAPIPath(entry.route);
    for (const [method, operation] of resolved.operations) {
      const claim: Claim = { entry, order, path, method, operation };
      if (!resolved.explicit) byAll.push(claim);
      else if (byMethod.has(keyOf(claim))) shadowed(claim, "h3 matches an earlier registration");
      else byMethod.set(keyOf(claim), claim);
    }
  }
  const byAllKeys = new Set<string>();
  const claims = [...byMethod.values()];
  for (const claim of byAll) {
    const key = keyOf(claim);
    if (byMethod.has(key)) shadowed(claim, `h3 matches the ${claim.method} registration first`);
    else if (byAllKeys.has(key)) shadowed(claim, "h3 matches an earlier registration");
    else {
      byAllKeys.add(key);
      claims.push(claim);
    }
  }
  return claims.sort((a, b) => a.order - b.order);
}

function resolveOperations(
  { route, method, handler }: OpenAPIRouteEntry,
  generator: Generator,
): { explicit: boolean; operations: [string, OperationDefinition | undefined][] } | undefined {
  const registered = method ? method.toUpperCase() : undefined;
  const definition = getEndpointDefinition(handler);
  if (!definition) {
    const foreign = typeof handler === "function" && Object.hasOwn(handler, ENDPOINT_KEY);
    generator.report(foreign ? "definition-version" : "undocumented-route", {
      route,
      method: registered,
      message: foreign
        ? `${route} is an endpoint of an incompatible h3-route-tools version`
        : `${route} is not an endpoint`,
    });
    return undefined;
  }
  const operations = definition.operations as Partial<Record<string, OperationDefinition>>;
  if (registered) {
    const operation = operations[registered] ?? operations["*"];
    if (!operation) {
      generator.report("method-not-answered", {
        route,
        method: registered,
        message: `${route} is registered for ${registered}, which its endpoint does not answer`,
      });
    }
    return { explicit: true, operations: [[registered, operation]] };
  }
  if (!definition.method) {
    generator.report("method-unresolved", {
      route,
      message: `${route} is registered for every method, as is its endpoint: register it for a method, or declare the endpoint method`,
    });
    return undefined;
  }
  return { explicit: false, operations: definition.method.map((m) => [m, operations[m]]) };
}

function operationAt(path: string, method: string): readonly string[] {
  const field = method.toLowerCase();
  return (METHOD_FIELDS as readonly string[]).includes(field)
    ? ["paths", path, field]
    : ["paths", path, "additionalOperations", method];
}

function build(
  operation: OperationDefinition,
  { site, generator }: { site: Site; generator: Generator },
): Built {
  const pending: Pending[] = [];
  const parts = { site, generator, pending };
  const op: OperationObject = {};
  const parameters = [
    ...pathParameters(operation, parts),
    ...objectParameters(operation.query, { ...parts, part: "query", location: "query" }),
    ...objectParameters(operation.headers, { ...parts, part: "headers", location: "header" }),
  ];
  if (parameters.length > 0) op.parameters = parameters;
  const content = requestContent(operation, parts);
  if (Object.keys(content).length > 0) op.requestBody = { required: true, content };
  op.responses = responses(operation, parts);
  return { operation: op, pending };
}

interface Parts {
  readonly site: Site;
  readonly generator: Generator;
  readonly pending: Pending[];
}

interface SchemaSite {
  readonly part: SchemaPart;
  readonly within: readonly string[];
  readonly mediaType?: string;
  readonly status?: string;
}

interface Converted {
  readonly json: JSONSchemaDocument;
  readonly direction: "input" | "output";
  readonly vendor: string;
  readonly failure?: Omit<Pending, "within">;
}

function convert(
  schema: StandardSchemaV1,
  { generator, part, mediaType, status }: Pick<Parts, "generator"> & Omit<SchemaSite, "within">,
): Converted {
  const { config } = generator;
  const direction = part === "response" ? "output" : "input";
  const vendor = schema["~standard"].vendor;
  const result = convertSchema(schema, {
    direction,
    converter: config.jsonSchema,
    libraryOptions: config.libraryOptions,
  });
  if ("schema" in result) return { json: result.schema, direction, vendor };
  const name = `the ${part} schema${mediaType ? ` of ${mediaType}` : ""}${status ? ` for ${status}` : ""} (${vendor})`;
  return {
    json: {},
    direction,
    vendor,
    failure:
      result.error === "unsupported"
        ? {
            code: "schema-unsupported",
            message: `${name} has no JSON Schema: convert it with the jsonSchema option`,
          }
        : {
            code: "schema-conversion-failed",
            message: `${name} failed to convert: ${messageOf(result.cause)}`,
          },
  };
}

function documentConverted(
  { json, direction, vendor, failure }: Converted,
  { pending, ...parts }: Parts & SchemaSite,
): SchemaObject {
  if (failure) pending.push({ ...failure, within: parts.within });
  return hookSchema(json, { ...parts, direction, vendor });
}

function documentSchema(schema: StandardSchemaV1, parts: Parts & SchemaSite): SchemaObject {
  return documentConverted(convert(schema, parts), parts);
}

function hookSchema(
  schema: JSONSchemaDocument,
  {
    site,
    generator,
    direction,
    vendor,
    part,
    mediaType,
    status,
  }: Omit<Parts, "pending"> &
    SchemaSite & { direction: "input" | "output"; vendor: string | undefined },
): SchemaObject {
  const hook = generator.config.hooks?.schema;
  if (!hook) return schema;
  const copy = structuredClone(schema);
  const context: SchemaHookContext = {
    route: site.route,
    path: site.path.path,
    method: site.method,
    part,
    direction,
    vendor,
    ...(mediaType && { mediaType }),
    ...(status && { status }),
  };
  return hook(copy, context) ?? copy;
}

function placed(
  schema: SchemaObject,
  { site, within }: { site: Site; within: readonly string[] },
): SchemaObject {
  return rebaseReferences(schema, { at: toPointer([...site.at, ...within]) });
}

function pathParameters(operation: OperationDefinition, parts: Parts): ParameterObject[] {
  const { site, pending } = parts;
  const within = ["parameters"];
  const root = operation.params
    ? documentSchema(operation.params, { ...parts, part: "params", within })
    : undefined;
  const properties = propertiesOf(root);
  for (const name of Object.keys(properties ?? {})) {
    if (site.path.params.includes(name)) continue;
    pending.push({
      code: "params-mismatch",
      within,
      message: `validate.params declares '${name}', which ${site.route} does not capture`,
    });
  }
  return site.path.params.map((name) => {
    const property = properties && Object.hasOwn(properties, name) ? properties[name] : undefined;
    return parameter(property ?? { type: "string" }, {
      ...parts,
      root: root ?? {},
      name,
      location: "path",
      required: true,
    });
  });
}

function objectParameters(
  schema: StandardSchemaV1 | undefined,
  { part, location, ...parts }: Parts & { part: "query" | "headers"; location: "query" | "header" },
): ParameterObject[] {
  if (!schema) return [];
  const root = documentSchema(schema, { ...parts, part, within: ["parameters"] });
  const properties = propertiesOf(root);
  if (!properties) {
    if (location !== "query") return [];
    const { schema: whole, unresolved } = inlineReferences(root, { root });
    if (unresolved) reportUnresolved(parts, { name: "query" });
    return [
      {
        name: "query",
        in: "querystring",
        content: { "application/x-www-form-urlencoded": { schema: whole } },
      },
    ];
  }
  const required = isPlainObject(root) && Array.isArray(root.required) ? root.required : [];
  return Object.entries(properties).map(([name, property]) =>
    parameter(property, { ...parts, root, name, location, required: required.includes(name) }),
  );
}

function parameter(
  property: SchemaObject,
  {
    root,
    name,
    location,
    required,
    ...parts
  }: Parts & {
    root: SchemaObject;
    name: string;
    location: ParameterObject["in"];
    required: boolean;
  },
): ParameterObject {
  const { schema, unresolved } = inlineReferences(property, { root });
  if (unresolved) reportUnresolved(parts, { name });
  const base = { name, in: location, ...(required && { required }) };
  if (!isPlainObject(schema)) return { ...base, schema };
  const { description, ...rest } = schema;
  return typeof description === "string"
    ? { ...base, description, schema: rest }
    : { ...base, schema };
}

function reportUnresolved({ pending }: Parts, { name }: { name: string }): void {
  pending.push({
    code: "schema-ref-unresolved",
    within: ["parameters"],
    message: `the schema of parameter '${name}' is recursive, which a parameter cannot reference: it is documented as {}`,
  });
}

function propertiesOf(schema: SchemaObject | undefined): Record<string, SchemaObject> | undefined {
  return isPlainObject(schema) && isPlainObject(schema.properties)
    ? (schema.properties as Record<string, SchemaObject>)
    : undefined;
}

function requestContent(operation: OperationDefinition, parts: Parts): ContentObject {
  const content: ContentObject = {};
  for (const [mediaType, schema] of Object.entries(operation.body ?? {})) {
    const within = ["requestBody", "content", mediaType, "schema"];
    const documented = documentSchema(schema, { ...parts, part: "body", within, mediaType });
    define(content, mediaType, { schema: placed(documented, { site: parts.site, within }) });
  }
  streamContent(content, operation.stream?.body, {
    ...parts,
    part: "body",
    within: ["requestBody", "content"],
  });
  return content;
}

function streamContent(
  content: ContentObject,
  media: StreamMediaTypes | undefined,
  { part, within, status, ...parts }: Parts & SchemaSite,
): void {
  for (const [mediaType, item] of Object.entries(media ?? {})) {
    if (Object.hasOwn(content, mediaType)) continue;
    if (item === true) {
      define(content, mediaType, {});
      continue;
    }
    const field = SEQUENTIAL_MEDIA_TYPES.has(mediaType) ? "itemSchema" : "schema";
    const at = [...within, mediaType, field];
    const schema = hookSchema(structuredClone(item), {
      ...parts,
      part,
      within: at,
      mediaType,
      status,
      direction: part === "response" ? "output" : "input",
      vendor: undefined,
    });
    define(content, mediaType, { [field]: placed(schema, { site: parts.site, within: at }) });
  }
}

function responses(operation: OperationDefinition, parts: Parts): Record<string, ResponseObject> {
  const documented: Record<string, ResponseObject> = {};
  for (const [status, schema] of Object.entries(operation.response ?? {})) {
    const converted = convert(schema, { ...parts, part: "response", status });
    const mediaType = converted.json.type === "string" ? "text/plain" : "application/json";
    const within = ["responses", status, "content", mediaType, "schema"];
    const json = documentConverted(converted, {
      ...parts,
      part: "response",
      within,
      mediaType,
      status,
    });
    define(documented, status, {
      content: { [mediaType]: { schema: placed(json, { site: parts.site, within }) } },
    });
  }
  for (const [status, media] of Object.entries(operation.stream?.response ?? {})) {
    const response = documented[status] ?? {};
    define(documented, status, response);
    const content: ContentObject = (response.content ??= {});
    streamContent(content, media, {
      ...parts,
      part: "response",
      within: ["responses", status, "content"],
      status,
    });
  }
  const { params, query, headers, body, stream, onError } = operation;
  if ((params || query || headers || body) && !onError)
    errorResponse(documented, "400", "ValidationError");
  if (body || stream?.body) errorResponse(documented, "415", "HTTPError");
  if (operation.response) errorResponse(documented, "500", "InternalServerError");
  if (!operation.response && !stream?.response) {
    documented.default = {};
    parts.pending.push({
      code: "missing-response",
      within: ["responses"],
      message: `${parts.site.method} ${parts.site.route} declares no response: document one with validate.response, stream.response or openapi.responses`,
    });
  }
  return sortResponses(documented);
}

function errorResponse(
  responses: Record<string, ResponseObject>,
  status: string,
  name: ErrorSchemaName,
): void {
  if (Object.hasOwn(responses, status)) return;
  responses[status] = {
    content: { "application/json": { schema: { $ref: `#/components/schemas/${name}` } } },
  };
}

function customize(
  { operation: generated, pending }: Built,
  {
    site,
    operation,
    generator,
  }: { site: Site; operation: OperationDefinition; generator: Generator },
): OperationObject {
  const baseline = structuredClone(generated);
  let op = generated;
  const hook = generator.config.hooks?.operation;
  if (hook) op = hook(op, { route: site.route, path: site.path.path, method: site.method }) ?? op;
  for (const layer of operation.openapi) {
    op = typeof layer === "function" ? layer(op) : mergeOperation(op, layer);
  }
  for (const { code, within, message } of pending) {
    const pointer = toPointer(within);
    if (!equal(resolvePointer(baseline, pointer), resolvePointer(op, pointer))) continue;
    generator.report(code, {
      route: site.route,
      method: site.method,
      pointer: toPointer([...site.at, ...within]),
      message,
    });
  }
  return op.responses ? { ...op, responses: sortResponses(op.responses) } : op;
}

function assemble(
  generated: Map<string, Map<string, OperationObject>>,
  { paths: basePaths, components: baseComponents, ...base }: OpenAPIBaseDocument,
): OpenAPIObject {
  const paths: PathsObject = {};
  for (const path of [...new Set([...generated.keys(), ...Object.keys(basePaths ?? {})])].sort()) {
    const item: PathItemObject = {};
    for (const [method, operation] of generated.get(path) ?? []) {
      const field = method.toLowerCase();
      if ((METHOD_FIELDS as readonly string[]).includes(field))
        item[field as MethodField] = operation;
      else define((item.additionalOperations ??= {}), method, operation);
    }
    const manual = basePaths && Object.hasOwn(basePaths, path) ? basePaths[path] : undefined;
    define(paths, path, sortPathItem(manual ? mergeObject(item, manual) : item));
  }
  const components = componentsOf(paths, baseComponents);
  return { openapi: "3.2.0", ...base, paths, ...(components && { components }) };
}

function sortPathItem(item: PathItemObject): PathItemObject {
  const { additionalOperations, ...rest } = item;
  const sorted: PathItemObject = {};
  for (const [key, value] of Object.entries(rest)) {
    if (!(METHOD_FIELDS as readonly string[]).includes(key)) define(sorted, key, value);
  }
  for (const field of METHOD_FIELDS) if (rest[field]) sorted[field] = rest[field];
  if (additionalOperations) {
    sorted.additionalOperations = Object.fromEntries(
      Object.entries(additionalOperations).sort(([a], [b]) => a.localeCompare(b)),
    );
  }
  return sorted;
}

function sortResponses<T>(responses: Record<string, T>): Record<string, T> {
  const rank = (status: string) => (status === "default" ? "9" : status.toUpperCase());
  const sorted: Record<string, T> = {};
  for (const status of Object.keys(responses).sort((a, b) => rank(a).localeCompare(rank(b)))) {
    define(sorted, status, responses[status]);
  }
  return sorted;
}

function componentsOf(
  paths: PathsObject,
  base: OpenAPIBaseDocument["components"],
): OpenAPIBaseDocument["components"] {
  const referenced = new Set<string>();
  const collect = (node: unknown): void => {
    if (Array.isArray(node)) node.forEach(collect);
    else if (isPlainObject(node)) {
      const name =
        typeof node.$ref === "string"
          ? /^#\/components\/schemas\/(.+)$/.exec(node.$ref)?.[1]
          : undefined;
      if (name) referenced.add(name);
      Object.values(node).forEach(collect);
    }
  };
  collect(paths);
  const baseSchemas = base?.schemas ?? {};
  const missing = (Object.keys(ERROR_SCHEMAS) as ErrorSchemaName[]).filter(
    (name) => referenced.has(name) && !Object.hasOwn(baseSchemas, name),
  );
  if (missing.length === 0) return base;
  const schemas: Record<string, SchemaObject> = { ...baseSchemas };
  for (const name of missing) schemas[name] = structuredClone(ERROR_SCHEMAS[name]) as SchemaObject;
  return {
    ...base,
    schemas: Object.fromEntries(Object.entries(schemas).sort(([a], [b]) => a.localeCompare(b))),
  };
}

function equal(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (Array.isArray(a)) {
    return Array.isArray(b) && a.length === b.length && a.every((item, i) => equal(item, b[i]));
  }
  if (!isPlainObject(a) || !isPlainObject(b)) return false;
  const keys = Object.keys(a);
  return (
    keys.length === Object.keys(b).length &&
    keys.every((key) => Object.hasOwn(b, key) && equal(a[key], b[key]))
  );
}

function messageOf(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause);
}

function defined<T extends object>(value: T): T {
  return Object.fromEntries(Object.entries(value).filter(([, entry]) => entry !== undefined)) as T;
}
