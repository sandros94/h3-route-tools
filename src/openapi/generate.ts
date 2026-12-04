import type { StandardSchemaV1 } from "@standard-schema/spec";
import { compareRoutes } from "rou3";

import { resolveBodylessMediaType } from "../_internal/media-type.ts";
import { withoutUndefined, isPlainObject } from "../_internal/object.ts";
import { ENDPOINT_KEY, getEndpointDefinition } from "../definition.ts";
import type { OperationDefinition, RawMediaTypes } from "../endpoint.ts";
import {
  COMPONENT_NAME,
  OPENAPI_REF_KEY,
  extractComponents,
  resolveComponents,
} from "./components.ts";
import type {
  ComponentCollection,
  ComponentConflict,
  ExtractedSchema,
  SchemaDirection,
} from "./components.ts";
import { DIAGNOSTIC_SEVERITY } from "./diagnostics.ts";
import type { Diagnostic, DiagnosticCode, DiagnosticConfig } from "./diagnostics.ts";
import { ERROR_SCHEMAS } from "./error-schemas.ts";
import type { ErrorSchemaName } from "./error-schemas.ts";
import { convertSchema, withoutDefaultDialect } from "./json-schema.ts";
import type {
  JSONSchemaDocument,
  VendorJSONSchemaConverters,
  VendorLibraryOptions,
} from "./json-schema.ts";
import { define, equal, mergeObject, mergeOperation } from "./merge.ts";
import { scanRoute, templateKey } from "./paths.ts";
import type { OpenAPIPath, RouteTemplate, RouteTemplateLoss } from "./paths.ts";
import { resolvePointer, toPointer } from "./pointer.ts";
import type {
  ContentObject,
  HeaderObject,
  OpenAPIObject,
  OperationObject,
  ParameterObject,
  PathItemObject,
  PathsObject,
  ResponseObject,
  SchemaObject,
} from "./types.ts";

/**
 * One route registration: the rou3 route, the registered method, and the registered handler. The method is `""` or `undefined` for a registration of every method.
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
 * Where a schema passed to the `schema` hook is documented. `vendor` is `undefined` for the JSON Schemas of `raw`. `mediaType` is set for bodies and responses, and `status` for responses and response headers, whose part is `headers`.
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
 * Project-wide hooks, run on every generated schema and operation before the endpoint `openapi` layers. Each returns a replacement, or nothing to keep the value as it mutated it. The `schema` hook runs before components are extracted, so it can set {@link OPENAPI_REF_KEY}.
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
 * The options of {@link generateOpenAPIDocument}. `jsonSchema` holds a converter for each vendor (`~standard.vendor`) whose schemas it converts, natively convertible ones included. Where a converter returns `undefined`, the native conversion is used. `libraryOptions` are passed to the converter of each vendor, and `diagnostics` overrides the severity of diagnostic codes.
 *
 * @example
 * const config: OpenAPIGeneratorConfig = {
 *   document: { info: { title: "Tracker", version: "1.0.0" } },
 *   jsonSchema: { valibot: (schema) => toStandardJsonSchema(schema as GenericSchema) },
 *   diagnostics: { "missing-response": "off" },
 * };
 */
export interface OpenAPIGeneratorConfig {
  document: OpenAPIBaseDocument;
  hooks?: OpenAPIHooks;
  jsonSchema?: VendorJSONSchemaConverters;
  libraryOptions?: VendorLibraryOptions;
  diagnostics?: DiagnosticConfig;
}

/**
 * The generated document and what could not be documented exactly.
 *
 * @example
 * const { document, diagnostics }: GeneratedOpenAPIDocument = await generateOpenAPIDocument(entries, config);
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

const IGNORED_HEADERS = new Set(["accept", "content-type", "authorization"]);

/** The response headers OpenAPI ignores: a Response Object's `Content-Type` header. */
const IGNORED_RESPONSE_HEADERS = new Set(["content-type"]);

const LOSSES: Record<RouteTemplateLoss["kind"], string> = {
  "catch-all": "spans several segments",
  "unnamed": "is unnamed",
  "optional": "is optional",
  "pattern": "has a pattern",
};

interface Generator {
  readonly config: OpenAPIGeneratorConfig;
  readonly components: ComponentCollection<Origin>;
  report(code: DiagnosticCode, diagnostic: Omit<Diagnostic, "code" | "severity">): void;
}

interface Site {
  readonly route: string;
  readonly path: OpenAPIPath;
  /** The params the route captures in any of its templates. */
  readonly captures: readonly string[];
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
  readonly pending: Pending[];
}

/** Where a component claim or reference was found. */
interface Origin {
  readonly site: Site;
  readonly within: readonly string[];
  readonly pending: Pending[];
}

/**
 * Generates an OpenAPI 3.2 document from route registrations. Endpoints are documented from their definition, and plain handlers are skipped.
 *
 * Each operation is built in layers, the later one winning:
 *
 * - the generated operation
 * - the `schema` and `operation` hooks
 * - the endpoint `openapi` layers, outermost first: objects merged by {@link mergeOperation}, functions in full control
 *
 * Schemas marked with {@link OPENAPI_REF_KEY} are documented once under `components.schemas`.
 *
 * A request body is `required` unless the endpoint accepts a request without one. That is the case for a raw body, never validated, or a schema that accepts `undefined` for a request without `Content-Type`.
 *
 * A response schema of strings, and `null`, is documented as `text/plain`. A schema of `null` only, a `204`, `205` or `304`, and every HEAD response are documented without content, as h3 and fetch send them. A HEAD registration of an endpoint answering GET documents its GET operation.
 *
 * A route is documented at the template of each route its optional syntax expands into, as rou3 adds them. An object-valued query param is documented as JSON, as the client sends it.
 *
 * An operation of the base document keeps its `operationId`. A generated operation sharing an `operationId` with the base document, or with an earlier generated one, is documented without it. A diagnostic about a location that a hook or a layer changes is dropped.
 *
 * @example
 * const { document, diagnostics } = await generateOpenAPIDocument(
 *   [{ route: "/issues/:id", method: "GET", handler: getIssue }],
 *   { document: { info: { title: "Tracker", version: "1.0.0" } } },
 * );
 */
export async function generateOpenAPIDocument(
  entries: readonly OpenAPIRouteEntry[],
  config: OpenAPIGeneratorConfig,
): Promise<GeneratedOpenAPIDocument> {
  const diagnostics: Diagnostic[] = [];
  const generator: Generator = {
    config,
    components: { claims: [], references: [] },
    report(code, diagnostic) {
      const severity = config.diagnostics?.[code] ?? DIAGNOSTIC_SEVERITY[code];
      if (severity !== "off") diagnostics.push(withoutUndefined({ code, severity, ...diagnostic }));
    },
  };
  const claimed: { entry: OpenAPIRouteEntry; site: Site; operation: OperationDefinition }[] = [];
  const templates = new Map<string, Claim>();
  for (const claim of resolveClaims(entries, generator)) {
    const { entry, path, captures, method, operation } = claim;
    if (!operation) continue;
    const first = templates.get(templateKey(path.path));
    if (!first) templates.set(templateKey(path.path), claim);
    else if (first.path.path !== path.path) {
      generator.report("path-template-conflict", {
        route: entry.route,
        method,
        pointer: toPointer(["paths", first.path.path]),
        message: `${method} ${entry.route} is not documented: its template ${path.path} names the params of ${first.path.path}, which ${first.method} ${first.entry.route} documents first, differently`,
      });
      continue;
    }
    const site: Site = {
      route: entry.route,
      path,
      captures,
      method,
      at: operationAt(path.path, { method }),
    };
    claimed.push({ entry, site, operation });
  }
  const probes = await probeBodies(claimed.map(({ operation }) => operation));
  const operations = claimed.map((claim) => ({
    ...claim,
    built: build(claim.operation, { site: claim.site, generator, probes }),
  }));
  const { schemas, conflicts } = resolveComponents(generator.components, {
    manual: Object.keys(config.document.components?.schemas ?? {}),
  });
  for (const conflict of conflicts) {
    conflict.origin.pending.push({
      code: "component-conflict",
      within: conflict.origin.within,
      message: conflictMessage(conflict),
    });
  }
  const paths = new Map<string, Map<string, OperationObject>>();
  const reported = new Set<string>();
  const ids = baseOperationIds(config.document.paths);
  for (const { entry, site, operation, built } of operations) {
    const { path, method } = site;
    if (path.losses.length > 0 && !reported.has(`${entry.route} ${path.path}`)) {
      reported.add(`${entry.route} ${path.path}`);
      generator.report("route-template", {
        route: entry.route,
        message: `${entry.route} is documented as ${path.path}, where ${path.losses
          .map(({ kind, param }) => `'${param}' ${LOSSES[kind]}`)
          .join(", ")}`,
      });
    }
    const item = paths.get(path.path) ?? new Map<string, OperationObject>();
    paths.set(path.path, item);
    const customized = customize(built, { site, operation, generator });
    const manual = baseOperation(config.document.paths, { path: path.path, method });
    const id = manual && Object.hasOwn(manual, "operationId") ? undefined : customized.operationId;
    const first = id === undefined ? undefined : ids.get(id);
    if (id !== undefined && !first) ids.set(id, { path: path.path, method, base: false });
    if (!first) {
      item.set(method, customized);
      continue;
    }
    generator.report("operation-id-conflict", {
      route: entry.route,
      method,
      pointer: toPointer(site.at),
      message: `${method} ${path.path} is documented without its operationId '${id}', which ${first.method} ${first.path} ${first.base ? "of the base document documents" : "documents first"}`,
    });
    const { operationId: _, ...documented } = customized;
    item.set(method, documented);
  }
  return { document: assemble(paths, { base: config.document, schemas }), diagnostics };
}

/** The operation documenting an `operationId` first. */
interface IdOwner {
  readonly path: string;
  readonly method: string;
  /** Whether the operation is one of the base document's own. */
  readonly base: boolean;
}

/** The `operationId` of each operation of the base document's paths, the first one owning it. */
function baseOperationIds(paths: PathsObject | undefined): Map<string, IdOwner> {
  const ids = new Map<string, IdOwner>();
  for (const [path, item] of Object.entries(paths ?? {})) {
    const operations: (readonly [string, OperationObject | undefined])[] = [
      ...METHOD_FIELDS.map((field) => [field.toUpperCase(), item[field]] as const),
      ...Object.entries(item.additionalOperations ?? {}),
    ];
    for (const [method, operation] of operations) {
      const id = operation?.operationId;
      if (id !== undefined && !ids.has(id)) ids.set(id, { path, method, base: true });
    }
  }
  return ids;
}

/** The base document's operation a generated operation merges with, as `assemble` merges them. */
function baseOperation(
  paths: PathsObject | undefined,
  { path, method }: { path: string; method: string },
): OperationObject | undefined {
  const item = paths && Object.hasOwn(paths, path) ? paths[path] : undefined;
  if (!item) return undefined;
  const field = method.toLowerCase();
  if ((METHOD_FIELDS as readonly string[]).includes(field)) return item[field as MethodField];
  const additional = item.additionalOperations;
  return additional && Object.hasOwn(additional, method) ? additional[method] : undefined;
}

interface Claim {
  readonly entry: OpenAPIRouteEntry;
  readonly order: number;
  readonly path: RouteTemplate;
  /** The params the route captures in any of its templates. */
  readonly captures: readonly string[];
  readonly method: string;
  /** `undefined` for a method registration its endpoint does not answer. */
  readonly operation: OperationDefinition | undefined;
}

/**
 * Resolves which registration h3 dispatches each (method, path) to: of two registrations rou3 reads as one route, a method registration beats an all-method one whatever their order, and the first of two alike wins. A method registration its endpoint does not answer still claims its slot, since h3 answers it with a 405. Of two routes sharing a template and a method but matching other paths, the first is documented. Each template of a route claims its own slot.
 */
function resolveClaims(entries: readonly OpenAPIRouteEntry[], generator: Generator): Claim[] {
  const byMethod = new Map<string, Claim>();
  const byAll = new Map<string, Claim>();
  const pendingAll: Claim[] = [];
  const keyOf = ({ method, path }: Claim) => `${method} ${templateKey(path.path)}`;
  const report = (claim: Claim, first: Claim, { reason }: { reason: string }) => {
    if (compareRoutes(first.path.route, claim.path.route) === "equal") {
      const at = claim.path.route === claim.entry.route ? "" : ` at ${claim.path.path}`;
      generator.report("duplicate-operation", {
        route: claim.entry.route,
        method: claim.method,
        message: `${claim.method} ${claim.entry.route} is never reached${at}: ${reason}`,
      });
    } else {
      generator.report("path-template-conflict", {
        route: claim.entry.route,
        method: claim.method,
        pointer: toPointer(["paths", first.path.path]),
        message: `${claim.method} ${claim.entry.route} is not documented: its template ${claim.path.path} stands for the paths of ${first.path.path}, which ${first.method} ${first.entry.route} documents first, while the two routes match different paths`,
      });
    }
  };
  for (const [order, entry] of entries.entries()) {
    const resolved = resolveOperations(entry, generator);
    if (!resolved) continue;
    const { templates, captures } = scanRoute(entry.route);
    for (const path of templates) {
      for (const [method, operation] of resolved.operations) {
        const claim: Claim = { entry, order, path, captures, method, operation };
        if (!resolved.explicit) pendingAll.push(claim);
        else {
          const first = byMethod.get(keyOf(claim));
          if (first) report(claim, first, { reason: "h3 matches an earlier registration" });
          else byMethod.set(keyOf(claim), claim);
        }
      }
    }
  }
  for (const claim of pendingAll) {
    const key = keyOf(claim);
    const method = byMethod.get(key);
    const all = byAll.get(key);
    if (method)
      report(claim, method, { reason: `h3 matches the ${claim.method} registration first` });
    else if (all) report(claim, all, { reason: "h3 matches an earlier registration" });
    else byAll.set(key, claim);
  }
  return [...byMethod.values(), ...byAll.values()].sort((a, b) => a.order - b.order);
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
    const operation =
      operations[registered] ??
      operations["*"] ??
      (registered === "HEAD" ? operations.GET : undefined);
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

function operationAt(path: string, { method }: { method: string }): readonly string[] {
  const field = method.toLowerCase();
  return (METHOD_FIELDS as readonly string[]).includes(field)
    ? ["paths", path, field]
    : ["paths", path, "additionalOperations", method];
}

type BodyProbe = { readonly accepted: boolean } | { readonly error: unknown };

type BodyProbes = ReadonlyMap<StandardSchemaV1, BodyProbe>;

/** Validates `undefined` against the schema each operation validates a body-less request with. */
async function probeBodies(operations: readonly OperationDefinition[]): Promise<BodyProbes> {
  const schemas = new Set<StandardSchemaV1>();
  for (const { body } of operations) {
    const mediaType = resolveBodylessMediaType(body);
    if (mediaType !== undefined) schemas.add(body![mediaType]!);
  }
  const probe = async (schema: StandardSchemaV1): Promise<BodyProbe> => {
    try {
      return { accepted: !(await schema["~standard"].validate(undefined)).issues };
    } catch (error) {
      return { error };
    }
  };
  return new Map(
    await Promise.all([...schemas].map(async (schema) => [schema, await probe(schema)] as const)),
  );
}

function build(
  operation: OperationDefinition,
  { site, generator, probes }: { site: Site; generator: Generator; probes: BodyProbes },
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
  if (Object.keys(content).length > 0) {
    op.requestBody = { required: bodyRequired(operation, { probes, pending }), content };
  }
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
  const direction = directionOf(part);
  const vendor = schema["~standard"].vendor;
  const result = convertSchema(schema, {
    direction,
    converters: config.jsonSchema,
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
            message: `${name} has no JSON Schema: convert it with a jsonSchema converter for ${vendor}`,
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

/**
 * Places a documented schema at `within`, its marked subschemas referring to their components. With `root`, the schema is a subschema of `root` whose local references are inlined. `subject` names the schema in the diagnostics.
 */
function extract(
  schema: SchemaObject,
  {
    site,
    generator,
    pending,
    part,
    within,
    root,
    subject = "the schema",
  }: Parts & {
    part: SchemaPart;
    within: readonly string[];
    root?: SchemaObject;
    subject?: string;
  },
): ExtractedSchema {
  const result = extractComponents(schema, {
    collection: generator.components,
    direction: directionOf(part),
    origin: { site, within, pending },
    ...(root ? { root } : { at: toPointer([...site.at, ...within]) }),
  });
  for (const name of result.invalid) {
    pending.push({
      code: "component-name-invalid",
      within,
      message: `'${name}' is not a component name, which matches ${COMPONENT_NAME.source}: its schema is inlined`,
    });
  }
  for (const { keyword, ref } of result.dangling) {
    const outcome =
      keyword === "$dynamicRef"
        ? " dynamically, which this document cannot resolve"
        : ", which resolves to nothing";
    pending.push({
      code: "schema-ref-unresolved",
      within,
      message: `${subject} references '${ref}'${outcome}: the reference is left out`,
    });
  }
  return result;
}

function directionOf(part: SchemaPart): SchemaDirection {
  return part === "response" ? "output" : "input";
}

function pathParameters(operation: OperationDefinition, parts: Parts): ParameterObject[] {
  const { site, pending } = parts;
  const within = ["parameters"];
  const root = operation.params
    ? documentSchema(operation.params, { ...parts, part: "params", within })
    : undefined;
  const properties = propertiesOf(root);
  for (const name of Object.keys(properties ?? {})) {
    if (site.captures.includes(name)) continue;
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
      part: "params",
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
  const within = ["parameters"];
  const root = documentSchema(schema, { ...parts, part, within });
  const properties = propertiesOf(root);
  if (!properties) {
    if (location !== "query") {
      parts.pending.push({
        code: "parameters-unsupported",
        within,
        message: `the ${part} schema has no properties, which header parameters need: it is not documented`,
      });
      return [];
    }
    const { schema: whole, unresolved } = extract(root, {
      ...parts,
      part,
      within,
      root,
      subject: "the schema of parameter 'query'",
    });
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
  return Object.entries(properties).flatMap(([name, property]) => {
    if (location === "header" && IGNORED_HEADERS.has(name.toLowerCase())) {
      parts.pending.push({
        code: "header-parameter-ignored",
        within,
        message: `header '${name}' is not documented as a parameter, which OpenAPI ignores for it`,
      });
      return [];
    }
    return [
      parameter(property, {
        ...parts,
        part,
        root,
        name,
        location,
        required: required.includes(name),
      }),
    ];
  });
}

function parameter(
  property: SchemaObject,
  {
    part,
    root,
    name,
    location,
    required,
    ...parts
  }: Parts & {
    part: SchemaPart;
    root: SchemaObject;
    name: string;
    location: ParameterObject["in"];
    required: boolean;
  },
): ParameterObject {
  const { schema, unresolved } = extract(property, {
    ...parts,
    part,
    within: ["parameters"],
    root,
    subject: `the schema of parameter '${name}'`,
  });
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
    message: `the schema of parameter '${name}' is recursive, which a parameter cannot reference: the reference is left out`,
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
    define(content, {
      key: mediaType,
      value: {
        schema: extract(documented, { ...parts, part: "body", within }).schema,
      },
    });
  }
  rawContent(content, operation.raw?.body, {
    ...parts,
    part: "body",
    within: ["requestBody", "content"],
  });
  return content;
}

function bodyRequired(
  { body }: OperationDefinition,
  { probes, pending }: { probes: BodyProbes; pending: Pending[] },
): boolean {
  const mediaType = resolveBodylessMediaType(body);
  if (mediaType === undefined) return false;
  const schema = body![mediaType]!;
  const probe = probes.get(schema)!;
  if ("accepted" in probe) return !probe.accepted;
  pending.push({
    code: "body-probe-failed",
    within: ["requestBody", "required"],
    message: `the body schema of ${mediaType} (${schema["~standard"].vendor}) threw on a body-less request: ${messageOf(probe.error)}`,
  });
  return true;
}

function rawContent(
  content: ContentObject,
  media: RawMediaTypes | undefined,
  { part, within, status, ...parts }: Parts & SchemaSite,
): void {
  for (const [mediaType, item] of Object.entries(media ?? {})) {
    if (Object.hasOwn(content, mediaType)) continue;
    if (item === true) {
      define(content, { key: mediaType, value: {} });
      continue;
    }
    const field = SEQUENTIAL_MEDIA_TYPES.has(mediaType) ? "itemSchema" : "schema";
    const at = [...within, mediaType, field];
    const schema = hookSchema(withoutDefaultDialect(structuredClone(item)), {
      ...parts,
      part,
      within: at,
      mediaType,
      status,
      direction: directionOf(part),
      vendor: undefined,
    });
    define(content, {
      key: mediaType,
      value: { [field]: extract(schema, { ...parts, part, within: at }).schema },
    });
  }
}

/** The statuses fetch reads no body for. */
const NULL_BODY_STATUSES = new Set(["204", "205", "304"]);

type BodyKind = "text" | "empty" | "json";

/** How h3 sends what a response schema describes: a string as text, `null` as an empty body. */
function responseKinds(schema: unknown): Set<BodyKind> {
  if (!isPlainObject(schema)) return new Set(["json"]);
  const alternatives = [schema.anyOf, schema.oneOf].find(Array.isArray);
  if (alternatives && alternatives.length > 0) {
    return new Set(alternatives.flatMap((alternative) => [...responseKinds(alternative)]));
  }
  const kindOf = (value: unknown): BodyKind =>
    value === null ? "empty" : typeof value === "string" ? "text" : "json";
  if (Object.hasOwn(schema, "const")) return new Set([kindOf(schema.const)]);
  if (Array.isArray(schema.enum) && schema.enum.length > 0) return new Set(schema.enum.map(kindOf));
  const types = Array.isArray(schema.type) ? schema.type : [schema.type];
  return new Set(
    types.map((type): BodyKind =>
      type === "null" ? "empty" : type === "string" ? "text" : "json",
    ),
  );
}

function responseMediaType(schema: unknown): string | undefined {
  const kinds = responseKinds(schema);
  if (kinds.has("json")) return "application/json";
  return kinds.has("text") ? "text/plain" : undefined;
}

function responses(operation: OperationDefinition, parts: Parts): Record<string, ResponseObject> {
  const documented: Record<string, ResponseObject> = {};
  const bodiless = (status: string) =>
    parts.site.method === "HEAD" || NULL_BODY_STATUSES.has(status);
  for (const [status, schema] of Object.entries(operation.response ?? {})) {
    if (bodiless(status)) {
      define(documented, { key: status, value: {} });
      continue;
    }
    const converted = convert(schema, { ...parts, part: "response", status });
    const mediaType = responseMediaType(converted.json);
    if (mediaType === undefined) {
      define(documented, { key: status, value: {} });
      continue;
    }
    const within = ["responses", status, "content", mediaType, "schema"];
    const json = documentConverted(converted, {
      ...parts,
      part: "response",
      within,
      mediaType,
      status,
    });
    define(documented, {
      key: status,
      value: {
        content: {
          [mediaType]: { schema: extract(json, { ...parts, part: "response", within }).schema },
        },
      },
    });
  }
  for (const [status, media] of Object.entries(operation.raw?.response ?? {})) {
    const response = documented[status] ?? {};
    define(documented, { key: status, value: response });
    if (bodiless(status)) continue;
    const content: ContentObject = (response.content ??= {});
    rawContent(content, media, {
      ...parts,
      part: "response",
      within: ["responses", status, "content"],
      status,
    });
  }
  for (const [status, schema] of Object.entries(operation.responseHeaders ?? {})) {
    const response = documented[status] ?? {};
    define(documented, { key: status, value: response });
    const headers = responseHeaders(schema, { ...parts, status });
    if (Object.keys(headers).length > 0) response.headers = headers;
  }
  const { params, query, headers, body, raw } = operation;
  if (params || query || headers || body)
    errorResponse(documented, { ...parts, status: "400", name: "ValidationError" });
  if (body || raw?.body) errorResponse(documented, { ...parts, status: "415", name: "HTTPError" });
  errorResponse(documented, { ...parts, status: "500", name: "InternalServerError" });
  if (!operation.response && !operation.responseHeaders && !raw?.response) {
    documented.default = {};
    parts.pending.push({
      code: "missing-response",
      within: ["responses"],
      message: `${parts.site.method} ${parts.site.route} declares no response: document one with validate.response, raw.response or openapi.responses`,
    });
  }
  return sortResponses(documented);
}

/**
 * The Header Objects of a response headers schema, one per property, `required` as the schema requires it. The schema is documented by its INPUT, the headers as they are sent.
 */
function responseHeaders(
  schema: StandardSchemaV1,
  { status, ...parts }: Parts & { status: string },
): Record<string, HeaderObject> {
  const within = ["responses", status, "headers"];
  const root = documentSchema(schema, { ...parts, part: "headers", within, status });
  const properties = propertiesOf(root);
  if (!properties) {
    parts.pending.push({
      code: "response-headers-unsupported",
      within,
      message: `the response headers schema for ${status} has no properties, which response headers need: it is not documented`,
    });
    return {};
  }
  const required = isPlainObject(root) && Array.isArray(root.required) ? root.required : [];
  const documented: Record<string, HeaderObject> = {};
  for (const [name, property] of Object.entries(properties)) {
    if (IGNORED_RESPONSE_HEADERS.has(name.toLowerCase())) {
      parts.pending.push({
        code: "response-header-ignored",
        within,
        message: `response header '${name}' for ${status} is not documented, which OpenAPI ignores for it`,
      });
      continue;
    }
    const { schema: extracted, unresolved } = extract(property, {
      ...parts,
      part: "headers",
      within,
      root,
      subject: `the schema of response header '${name}' for ${status}`,
    });
    if (unresolved) {
      parts.pending.push({
        code: "schema-ref-unresolved",
        within,
        message: `the schema of response header '${name}' for ${status} is recursive, which a header cannot reference: the reference is left out`,
      });
    }
    const base: HeaderObject = required.includes(name) ? { required: true } : {};
    if (!isPlainObject(extracted)) {
      define(documented, { key: name, value: { ...base, schema: extracted } });
      continue;
    }
    const { description, ...rest } = extracted;
    define(documented, {
      key: name,
      value:
        typeof description === "string"
          ? { description, ...base, schema: rest }
          : { ...base, schema: extracted },
    });
  }
  return documented;
}

function errorResponse(
  responses: Record<string, ResponseObject>,
  { status, name, ...parts }: Parts & { status: string; name: ErrorSchemaName },
): void {
  if (Object.hasOwn(responses, status)) return;
  if (parts.site.method === "HEAD") {
    responses[status] = {};
    return;
  }
  const within = ["responses", status, "content", "application/json", "schema"];
  const schema = { ...ERROR_SCHEMAS[name], [OPENAPI_REF_KEY]: name };
  responses[status] = {
    content: {
      "application/json": {
        schema: extract(schema, { ...parts, part: "response", within }).schema,
      },
    },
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
    if (!equal(resolvePointer(baseline, { pointer }), { to: resolvePointer(op, { pointer }) }))
      continue;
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
  { base, schemas }: { base: OpenAPIBaseDocument; schemas: ReadonlyMap<string, SchemaObject> },
): OpenAPIObject {
  const { paths: basePaths, components: baseComponents, ...rest } = base;
  const paths: PathsObject = {};
  for (const path of [...new Set([...generated.keys(), ...Object.keys(basePaths ?? {})])].sort()) {
    const item: PathItemObject = {};
    for (const [method, operation] of generated.get(path) ?? []) {
      const field = method.toLowerCase();
      if ((METHOD_FIELDS as readonly string[]).includes(field))
        item[field as MethodField] = operation;
      else define((item.additionalOperations ??= {}), { key: method, value: operation });
    }
    const manual = basePaths && Object.hasOwn(basePaths, path) ? basePaths[path] : undefined;
    define(paths, { key: path, value: sortPathItem(manual ? mergeObject(item, manual) : item) });
  }
  const components = componentsOf({ paths, base: baseComponents, schemas });
  return { openapi: "3.2.0", ...rest, paths, ...(components && { components }) };
}

function sortPathItem(item: PathItemObject): PathItemObject {
  const { additionalOperations, ...rest } = item;
  const sorted: PathItemObject = {};
  for (const [key, value] of Object.entries(rest)) {
    if (!(METHOD_FIELDS as readonly string[]).includes(key)) define(sorted, { key, value });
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
    define(sorted, { key: status, value: responses[status] });
  }
  return sorted;
}

/**
 * The base components, with the generated schemas the document refers to, from its paths, the base components or the generated schemas it already includes.
 */
function componentsOf({
  paths,
  base,
  schemas,
}: {
  paths: PathsObject;
  base: OpenAPIBaseDocument["components"];
  schemas: ReadonlyMap<string, SchemaObject>;
}): OpenAPIBaseDocument["components"] {
  const baseSchemas = base?.schemas ?? {};
  const added = new Map<string, SchemaObject>();
  const collect = (node: unknown): void => {
    if (Array.isArray(node)) node.forEach(collect);
    else if (isPlainObject(node)) {
      const name =
        typeof node.$ref === "string"
          ? /^#\/components\/schemas\/([^/]+)/.exec(node.$ref)?.[1]
          : undefined;
      const schema = name === undefined ? undefined : schemas.get(name);
      if (name !== undefined && schema !== undefined && !added.has(name)) {
        added.set(name, schema);
        collect(schema);
      }
      Object.values(node).forEach(collect);
    }
  };
  collect(paths);
  collect(base);
  if (added.size === 0) return base;
  const merged: Record<string, SchemaObject> = { ...baseSchemas };
  for (const [name, schema] of added) define(merged, { key: name, value: schema });
  return {
    ...base,
    schemas: Object.fromEntries(Object.entries(merged).sort(([a], [b]) => a.localeCompare(b))),
  };
}

function conflictMessage({ name, first, split }: ComponentConflict<Origin>): string {
  const documents = first ? `${first.site.method} ${first.site.route} documents first` : "";
  if (!split) {
    return `the schema of component '${name}' differs from the one ${documents}, which it refers to`;
  }
  const half = `the ${split.direction} of '${split.name}'`;
  if (!first) {
    return `component '${name}' names both a manual schema and ${half}, which this operation documents with an input and an output that differ`;
  }
  return split.claim === "first"
    ? `component '${name}' names both this schema and ${half}, which ${documents} with an input and an output that differ`
    : `component '${name}' names both ${half}, whose input and output differ, and the schema ${documents}`;
}

function messageOf(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause);
}
