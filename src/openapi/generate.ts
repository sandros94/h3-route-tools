import type { StandardSchemaV1 } from "@standard-schema/spec";
import { compareRoutes } from "rou3";

import { resolveBodylessMediaType } from "../_internal/media-type.ts";
import { withoutUndefined, isPlainObject } from "../_internal/object.ts";
import { ENDPOINT_KEY, getEndpointDefinition } from "../definition.ts";
import type { OperationDefinition, RawMediaTypes } from "../endpoint.ts";
import {
  COMPONENT_NAME,
  COMPONENT_REF_PREFIX,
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
import { isEqual, mergeObject, mergeOperation, setOwnProperty } from "./merge.ts";
import { scanRoute, toTemplateKey } from "./paths.ts";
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

const IGNORED_HEADER_PARAMETERS = new Set(["accept", "content-type", "authorization"]);

/** The response headers OpenAPI ignores: a Response Object's `Content-Type` header. */
const IGNORED_RESPONSE_HEADERS = new Set(["content-type"]);

/** The statuses fetch reads no body for. */
const NULL_BODY_STATUSES = new Set(["204", "205", "304"]);

const LOSS_DESCRIPTIONS: Record<RouteTemplateLoss["kind"], string> = {
  "catch-all": "spans several segments",
  "unnamed": "is unnamed",
  "optional": "is optional",
  "pattern": "has a pattern",
};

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

  const documentedClaims: {
    entry: OpenAPIRouteEntry;
    site: OperationSite;
    operation: OperationDefinition;
  }[] = [];
  const claimsByTemplate = new Map<string, RouteClaim>();
  for (const claim of resolveRouteClaims(entries, generator)) {
    const { entry, path, captures, method, operation } = claim;
    if (!operation) continue;
    const templateKey = toTemplateKey(path.path);
    const first = claimsByTemplate.get(templateKey);
    if (!first) claimsByTemplate.set(templateKey, claim);
    else if (first.path.path !== path.path) {
      generator.report("path-template-conflict", {
        route: entry.route,
        method,
        pointer: toPointer(["paths", first.path.path]),
        message: `${method} ${entry.route} is not documented: its template ${path.path} names the params of ${first.path.path}, which ${first.method} ${first.entry.route} documents first, differently`,
      });
      continue;
    }

    const field = method.toLowerCase();
    documentedClaims.push({
      entry,
      site: {
        route: entry.route,
        path,
        captures,
        method,
        at: isMethodField(field)
          ? ["paths", path.path, field]
          : ["paths", path.path, "additionalOperations", method],
      },
      operation,
    });
  }

  const probes = await probeBodies(documentedClaims.map(({ operation }) => operation));
  const builtClaims = documentedClaims.map((claim) => ({
    ...claim,
    built: buildOperation(claim.operation, { site: claim.site, generator, probes }),
  }));

  const { schemas, conflicts } = resolveComponents(generator.components, {
    manual: Object.keys(config.document.components?.schemas ?? {}),
  });
  for (const conflict of conflicts) {
    conflict.origin.pending.push({
      code: "component-conflict",
      within: conflict.origin.within,
      message: toConflictMessage(conflict),
    });
  }

  const basePaths = config.document.paths;
  const idOwners = new Map<string, OperationIdOwner>();
  for (const [path, pathItem] of Object.entries(basePaths ?? {})) {
    const baseOperations: (readonly [string, OperationObject | undefined])[] = [
      ...METHOD_FIELDS.map((field) => [field.toUpperCase(), pathItem[field]] as const),
      ...Object.entries(pathItem.additionalOperations ?? {}),
    ];
    for (const [method, operation] of baseOperations) {
      const id = operation?.operationId;
      if (id !== undefined && !idOwners.has(id)) idOwners.set(id, { path, method, base: true });
    }
  }

  const operationsByPath = new Map<string, Map<string, OperationObject>>();
  const reportedTemplates = new Set<string>();
  for (const { entry, site, operation, built } of builtClaims) {
    const { path, method } = site;
    const routeTemplate = `${entry.route} ${path.path}`;
    if (path.losses.length > 0 && !reportedTemplates.has(routeTemplate)) {
      reportedTemplates.add(routeTemplate);
      const losses = path.losses
        .map(({ kind, param }) => `'${param}' ${LOSS_DESCRIPTIONS[kind]}`)
        .join(", ");
      generator.report("route-template", {
        route: entry.route,
        message: `${entry.route} is documented as ${path.path}, where ${losses}`,
      });
    }

    const pathOperations = operationsByPath.get(path.path) ?? new Map<string, OperationObject>();
    operationsByPath.set(path.path, pathOperations);
    const customized = customizeOperation(built, { site, operation, generator });
    // The base operation this one merges with, as `assembleDocument` merges them.
    const basePathItem =
      basePaths && Object.hasOwn(basePaths, path.path) ? basePaths[path.path] : undefined;
    const field = method.toLowerCase();
    const additional = basePathItem?.additionalOperations;
    const baseOperation = isMethodField(field)
      ? basePathItem?.[field]
      : additional && Object.hasOwn(additional, method)
        ? additional[method]
        : undefined;
    const operationId =
      baseOperation && Object.hasOwn(baseOperation, "operationId")
        ? undefined
        : customized.operationId;
    const owner = operationId === undefined ? undefined : idOwners.get(operationId);
    if (operationId !== undefined && !owner) {
      idOwners.set(operationId, { path: path.path, method, base: false });
    }
    if (!owner) {
      pathOperations.set(method, customized);
      continue;
    }

    const documents = owner.base ? "of the base document documents" : "documents first";
    generator.report("operation-id-conflict", {
      route: entry.route,
      method,
      pointer: toPointer(site.at),
      message: `${method} ${path.path} is documented without its operationId '${operationId}', which ${owner.method} ${owner.path} ${documents}`,
    });
    const { operationId: _, ...withoutOperationId } = customized;
    pathOperations.set(method, withoutOperationId);
  }

  return {
    document: assembleDocument(operationsByPath, { base: config.document, schemas }),
    diagnostics,
  };
}

// #region internal

interface Generator {
  readonly config: OpenAPIGeneratorConfig;
  readonly components: ComponentCollection<Origin>;
  report(code: DiagnosticCode, diagnostic: Omit<Diagnostic, "code" | "severity">): void;
}

interface OperationSite {
  readonly route: string;
  readonly path: OpenAPIPath;
  /** The params the route captures in any of its templates. */
  readonly captures: readonly string[];
  readonly method: string;
  /** Segments of the operation location, from the document root. */
  readonly at: readonly string[];
}

interface PendingDiagnostic {
  readonly code: DiagnosticCode;
  /** Segments of the reported location, from the operation. */
  readonly within: readonly string[];
  readonly message: string;
}

interface BuiltOperation {
  readonly operation: OperationObject;
  readonly pending: PendingDiagnostic[];
}

/** Where a component claim or reference was found. */
interface Origin {
  readonly site: OperationSite;
  readonly within: readonly string[];
  readonly pending: PendingDiagnostic[];
}

/** The operation documenting an `operationId` first. */
interface OperationIdOwner {
  readonly path: string;
  readonly method: string;
  /** Whether the operation is one of the base document's own. */
  readonly base: boolean;
}

interface RouteClaim {
  readonly entry: OpenAPIRouteEntry;
  readonly order: number;
  readonly path: RouteTemplate;
  /** The params the route captures in any of its templates. */
  readonly captures: readonly string[];
  readonly method: string;
  /** `undefined` for a method registration its endpoint does not answer. */
  readonly operation: OperationDefinition | undefined;
}

type BodyProbe = { readonly accepted: boolean } | { readonly error: unknown };

type BodyProbes = ReadonlyMap<StandardSchemaV1, BodyProbe>;

interface BuildContext {
  readonly site: OperationSite;
  readonly generator: Generator;
  readonly pending: PendingDiagnostic[];
}

interface SchemaSite {
  readonly part: SchemaPart;
  readonly within: readonly string[];
  readonly mediaType?: string;
  readonly status?: string;
}

interface ConvertedSchema {
  readonly json: JSONSchemaDocument;
  readonly direction: SchemaDirection;
  readonly vendor: string;
  readonly failure?: Omit<PendingDiagnostic, "within">;
}

type ResponseBodyKind = "text" | "empty" | "json";

/**
 * Resolves which registration h3 dispatches each (method, path) to: of two registrations rou3 reads as one route, a method registration beats an all-method one whatever their order, and the first of two alike wins. A method registration its endpoint does not answer still claims its slot, since h3 answers it with a 405. Of two routes sharing a template and a method but matching other paths, the first is documented. Each template of a route claims its own slot.
 */
function resolveRouteClaims(
  entries: readonly OpenAPIRouteEntry[],
  generator: Generator,
): RouteClaim[] {
  const methodClaims = new Map<string, RouteClaim>();
  const allMethodClaims = new Map<string, RouteClaim>();
  const pendingAllMethodClaims: RouteClaim[] = [];
  const toSlot = ({ method, path }: RouteClaim) => `${method} ${toTemplateKey(path.path)}`;
  const reportShadowed = (claim: RouteClaim, first: RouteClaim, { reason }: { reason: string }) => {
    if (compareRoutes(first.path.route, claim.path.route) === "equal") {
      const atTemplate = claim.path.route === claim.entry.route ? "" : ` at ${claim.path.path}`;
      generator.report("duplicate-operation", {
        route: claim.entry.route,
        method: claim.method,
        message: `${claim.method} ${claim.entry.route} is never reached${atTemplate}: ${reason}`,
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
        const claim: RouteClaim = { entry, order, path, captures, method, operation };
        if (!resolved.explicit) pendingAllMethodClaims.push(claim);
        else {
          const first = methodClaims.get(toSlot(claim));
          if (first) reportShadowed(claim, first, { reason: "h3 matches an earlier registration" });
          else methodClaims.set(toSlot(claim), claim);
        }
      }
    }
  }

  for (const claim of pendingAllMethodClaims) {
    const slot = toSlot(claim);
    const methodClaim = methodClaims.get(slot);
    const allMethodClaim = allMethodClaims.get(slot);
    if (methodClaim) {
      reportShadowed(claim, methodClaim, {
        reason: `h3 matches the ${claim.method} registration first`,
      });
    } else if (allMethodClaim) {
      reportShadowed(claim, allMethodClaim, { reason: "h3 matches an earlier registration" });
    } else allMethodClaims.set(slot, claim);
  }

  return [...methodClaims.values(), ...allMethodClaims.values()].sort((a, b) => a.order - b.order);
}

function resolveOperations(
  { route, method, handler }: OpenAPIRouteEntry,
  generator: Generator,
): { explicit: boolean; operations: [string, OperationDefinition | undefined][] } | undefined {
  const registered = method ? method.toUpperCase() : undefined;
  const definition = getEndpointDefinition(handler);
  if (!definition) {
    const isForeign = typeof handler === "function" && Object.hasOwn(handler, ENDPOINT_KEY);
    generator.report(isForeign ? "definition-version" : "undocumented-route", {
      route,
      method: registered,
      message: isForeign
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

/** Validates `undefined` against the schema each operation validates a body-less request with. */
async function probeBodies(operations: readonly OperationDefinition[]): Promise<BodyProbes> {
  const schemas = new Set<StandardSchemaV1>();
  for (const { body } of operations) {
    const mediaType = resolveBodylessMediaType(body);
    if (mediaType !== undefined) schemas.add(body![mediaType]!);
  }

  return new Map(
    await Promise.all(
      [...schemas].map(async (schema): Promise<readonly [StandardSchemaV1, BodyProbe]> => {
        try {
          return [schema, { accepted: !(await schema["~standard"].validate(undefined)).issues }];
        } catch (error) {
          return [schema, { error }];
        }
      }),
    ),
  );
}

function buildOperation(
  operation: OperationDefinition,
  { site, generator, probes }: { site: OperationSite; generator: Generator; probes: BodyProbes },
): BuiltOperation {
  const pending: PendingDiagnostic[] = [];
  const context = { site, generator, pending };
  const built: OperationObject = {};

  const parameters = [
    ...documentPathParameters(operation, context),
    ...documentObjectParameters(operation.query, { ...context, part: "query", location: "query" }),
    ...documentObjectParameters(operation.headers, {
      ...context,
      part: "headers",
      location: "header",
    }),
  ];
  if (parameters.length > 0) built.parameters = parameters;

  const content = documentRequestContent(operation, context);
  if (Object.keys(content).length > 0) {
    built.requestBody = { required: documentBodyRequired(operation, { probes, pending }), content };
  }

  built.responses = documentResponses(operation, context);

  return { operation: built, pending };
}

function convert(
  schema: StandardSchemaV1,
  {
    generator,
    part,
    mediaType,
    status,
  }: Pick<BuildContext, "generator"> & Omit<SchemaSite, "within">,
): ConvertedSchema {
  const { config } = generator;
  const direction = toDirection(part);
  const vendor = schema["~standard"].vendor;
  const conversion = convertSchema(schema, {
    direction,
    converters: config.jsonSchema,
    libraryOptions: config.libraryOptions,
  });
  if ("schema" in conversion) return { json: conversion.schema, direction, vendor };

  const ofMediaType = mediaType ? ` of ${mediaType}` : "";
  const forStatus = status ? ` for ${status}` : "";
  const subject = `the ${part} schema${ofMediaType}${forStatus} (${vendor})`;

  return {
    json: {},
    direction,
    vendor,
    failure:
      conversion.error === "unsupported"
        ? {
            code: "schema-unsupported",
            message: `${subject} has no JSON Schema: convert it with a jsonSchema converter for ${vendor}`,
          }
        : {
            code: "schema-conversion-failed",
            message: `${subject} failed to convert: ${toMessage(conversion.cause)}`,
          },
  };
}

function documentConverted(
  { json, direction, vendor, failure }: ConvertedSchema,
  { pending, ...context }: BuildContext & SchemaSite,
): SchemaObject {
  if (failure) pending.push({ ...failure, within: context.within });

  return runSchemaHook(json, { ...context, direction, vendor });
}

function documentSchema(
  schema: StandardSchemaV1,
  context: BuildContext & SchemaSite,
): SchemaObject {
  return documentConverted(convert(schema, context), context);
}

function runSchemaHook(
  schema: JSONSchemaDocument,
  {
    site,
    generator,
    direction,
    vendor,
    part,
    mediaType,
    status,
  }: Omit<BuildContext, "pending"> &
    SchemaSite & { direction: SchemaDirection; vendor: string | undefined },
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
function placeSchema(
  schema: SchemaObject,
  {
    site,
    generator,
    pending,
    part,
    within,
    root,
    subject = "the schema",
  }: BuildContext & {
    part: SchemaPart;
    within: readonly string[];
    root?: SchemaObject;
    subject?: string;
  },
): ExtractedSchema {
  const extracted = extractComponents(schema, {
    collection: generator.components,
    direction: toDirection(part),
    origin: { site, within, pending },
    ...(root ? { root } : { at: toPointer([...site.at, ...within]) }),
  });
  for (const name of extracted.invalid) {
    pending.push({
      code: "component-name-invalid",
      within,
      message: `'${name}' is not a component name, which matches ${COMPONENT_NAME.source}: its schema is inlined`,
    });
  }
  for (const { keyword, ref } of extracted.dangling) {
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

  return extracted;
}

function documentPathParameters(
  operation: OperationDefinition,
  context: BuildContext,
): ParameterObject[] {
  const { site, pending } = context;

  const within = ["parameters"];
  const root = operation.params
    ? documentSchema(operation.params, { ...context, part: "params", within })
    : undefined;
  const properties = getProperties(root);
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

    return documentParameter(property ?? { type: "string" }, {
      ...context,
      part: "params",
      root: root ?? {},
      name,
      location: "path",
      required: true,
    });
  });
}

function documentObjectParameters(
  schema: StandardSchemaV1 | undefined,
  {
    part,
    location,
    ...context
  }: BuildContext & { part: "query" | "headers"; location: "query" | "header" },
): ParameterObject[] {
  if (!schema) return [];
  const within = ["parameters"];
  const root = documentSchema(schema, { ...context, part, within });
  const properties = getProperties(root);
  if (!properties) {
    if (location !== "query") {
      context.pending.push({
        code: "parameters-unsupported",
        within,
        message: `the ${part} schema has no properties, which header parameters need: it is not documented`,
      });

      return [];
    }
    const { schema: placed, unresolved } = placeSchema(root, {
      ...context,
      part,
      within,
      root,
      subject: "the schema of parameter 'query'",
    });
    if (unresolved) reportUnresolvedParameter(context, { name: "query" });

    return [
      {
        name: "query",
        in: "querystring",
        content: { "application/x-www-form-urlencoded": { schema: placed } },
      },
    ];
  }

  const required = getRequiredNames(root);

  return Object.entries(properties).flatMap(([name, property]) => {
    if (location === "header" && IGNORED_HEADER_PARAMETERS.has(name.toLowerCase())) {
      context.pending.push({
        code: "header-parameter-ignored",
        within,
        message: `header '${name}' is not documented as a parameter, which OpenAPI ignores for it`,
      });

      return [];
    }

    return [
      documentParameter(property, {
        ...context,
        part,
        root,
        name,
        location,
        required: required.includes(name),
      }),
    ];
  });
}

function documentParameter(
  property: SchemaObject,
  {
    part,
    root,
    name,
    location,
    required,
    ...context
  }: BuildContext & {
    part: SchemaPart;
    root: SchemaObject;
    name: string;
    location: ParameterObject["in"];
    required: boolean;
  },
): ParameterObject {
  const { schema, unresolved } = placeSchema(property, {
    ...context,
    part,
    within: ["parameters"],
    root,
    subject: `the schema of parameter '${name}'`,
  });
  if (unresolved) reportUnresolvedParameter(context, { name });
  const base = { name, in: location, ...(required && { required }) };
  if (!isPlainObject(schema)) return { ...base, schema };

  const { description, ...withoutDescription } = schema;

  return typeof description === "string"
    ? { ...base, description, schema: withoutDescription }
    : { ...base, schema };
}

function reportUnresolvedParameter({ pending }: BuildContext, { name }: { name: string }): void {
  pending.push({
    code: "schema-ref-unresolved",
    within: ["parameters"],
    message: `the schema of parameter '${name}' is recursive, which a parameter cannot reference: the reference is left out`,
  });
}

function documentRequestContent(
  operation: OperationDefinition,
  context: BuildContext,
): ContentObject {
  const content: ContentObject = {};
  for (const [mediaType, schema] of Object.entries(operation.body ?? {})) {
    const within = ["requestBody", "content", mediaType, "schema"];
    const documented = documentSchema(schema, { ...context, part: "body", within, mediaType });
    setOwnProperty(content, {
      key: mediaType,
      value: {
        schema: placeSchema(documented, { ...context, part: "body", within }).schema,
      },
    });
  }
  documentRawContent(content, operation.raw?.body, {
    ...context,
    part: "body",
    within: ["requestBody", "content"],
  });

  return content;
}

function documentBodyRequired(
  { body }: OperationDefinition,
  { probes, pending }: { probes: BodyProbes; pending: PendingDiagnostic[] },
): boolean {
  const mediaType = resolveBodylessMediaType(body);
  if (mediaType === undefined) return false;
  const schema = body![mediaType]!;
  const probe = probes.get(schema)!;
  if ("accepted" in probe) return !probe.accepted;

  pending.push({
    code: "body-probe-failed",
    within: ["requestBody", "required"],
    message: `the body schema of ${mediaType} (${schema["~standard"].vendor}) threw on a body-less request: ${toMessage(probe.error)}`,
  });

  return true;
}

function documentRawContent(
  content: ContentObject,
  rawMediaTypes: RawMediaTypes | undefined,
  { part, within, status, ...context }: BuildContext & SchemaSite,
): void {
  for (const [mediaType, rawSchema] of Object.entries(rawMediaTypes ?? {})) {
    if (Object.hasOwn(content, mediaType)) continue;
    if (rawSchema === true) {
      setOwnProperty(content, { key: mediaType, value: {} });
      continue;
    }

    const field = SEQUENTIAL_MEDIA_TYPES.has(mediaType) ? "itemSchema" : "schema";
    const fieldWithin = [...within, mediaType, field];
    const schema = runSchemaHook(withoutDefaultDialect(structuredClone(rawSchema)), {
      ...context,
      part,
      within: fieldWithin,
      mediaType,
      status,
      direction: toDirection(part),
      vendor: undefined,
    });
    setOwnProperty(content, {
      key: mediaType,
      value: { [field]: placeSchema(schema, { ...context, part, within: fieldWithin }).schema },
    });
  }
}

function documentResponses(
  operation: OperationDefinition,
  context: BuildContext,
): Record<string, ResponseObject> {
  const responses: Record<string, ResponseObject> = {};
  const isBodyless = (status: string) =>
    context.site.method === "HEAD" || NULL_BODY_STATUSES.has(status);

  for (const [status, schema] of Object.entries(operation.response ?? {})) {
    if (isBodyless(status)) {
      setOwnProperty(responses, { key: status, value: {} });
      continue;
    }

    const converted = convert(schema, { ...context, part: "response", status });
    const kinds = toResponseBodyKinds(converted.json);
    const mediaType = kinds.has("json")
      ? "application/json"
      : kinds.has("text")
        ? "text/plain"
        : undefined;
    if (mediaType === undefined) {
      setOwnProperty(responses, { key: status, value: {} });
      continue;
    }

    const within = ["responses", status, "content", mediaType, "schema"];
    const responseSchema = documentConverted(converted, {
      ...context,
      part: "response",
      within,
      mediaType,
      status,
    });
    setOwnProperty(responses, {
      key: status,
      value: {
        content: {
          [mediaType]: {
            schema: placeSchema(responseSchema, { ...context, part: "response", within }).schema,
          },
        },
      },
    });
  }
  for (const [status, rawMediaTypes] of Object.entries(operation.raw?.response ?? {})) {
    const response = responses[status] ?? {};
    setOwnProperty(responses, { key: status, value: response });
    if (isBodyless(status)) continue;
    const content: ContentObject = (response.content ??= {});
    documentRawContent(content, rawMediaTypes, {
      ...context,
      part: "response",
      within: ["responses", status, "content"],
      status,
    });
  }
  for (const [status, schema] of Object.entries(operation.responseHeaders ?? {})) {
    const response = responses[status] ?? {};
    setOwnProperty(responses, { key: status, value: response });
    const headers = documentResponseHeaders(schema, { ...context, status });
    if (Object.keys(headers).length > 0) response.headers = headers;
  }

  const { params, query, headers, body, raw } = operation;
  if (params || query || headers || body) {
    addErrorResponse(responses, { ...context, status: "400", name: "ValidationError" });
  }
  if (body || raw?.body)
    addErrorResponse(responses, { ...context, status: "415", name: "HTTPError" });
  addErrorResponse(responses, { ...context, status: "500", name: "InternalServerError" });
  if (!operation.response && !operation.responseHeaders && !raw?.response) {
    responses.default = {};
    context.pending.push({
      code: "missing-response",
      within: ["responses"],
      message: `${context.site.method} ${context.site.route} declares no response: document one with validate.response, raw.response or openapi.responses`,
    });
  }

  return sortResponses(responses);
}

/**
 * The Header Objects of a response headers schema, one per property, `required` as the schema requires it. The schema is documented by its INPUT, the headers as they are sent.
 */
function documentResponseHeaders(
  schema: StandardSchemaV1,
  { status, ...context }: BuildContext & { status: string },
): Record<string, HeaderObject> {
  const within = ["responses", status, "headers"];
  const root = documentSchema(schema, { ...context, part: "headers", within, status });
  const properties = getProperties(root);
  if (!properties) {
    context.pending.push({
      code: "response-headers-unsupported",
      within,
      message: `the response headers schema for ${status} has no properties, which response headers need: it is not documented`,
    });

    return {};
  }

  const required = getRequiredNames(root);
  const headers: Record<string, HeaderObject> = {};
  for (const [name, property] of Object.entries(properties)) {
    if (IGNORED_RESPONSE_HEADERS.has(name.toLowerCase())) {
      context.pending.push({
        code: "response-header-ignored",
        within,
        message: `response header '${name}' for ${status} is not documented, which OpenAPI ignores for it`,
      });
      continue;
    }

    const { schema: placed, unresolved } = placeSchema(property, {
      ...context,
      part: "headers",
      within,
      root,
      subject: `the schema of response header '${name}' for ${status}`,
    });
    if (unresolved) {
      context.pending.push({
        code: "schema-ref-unresolved",
        within,
        message: `the schema of response header '${name}' for ${status} is recursive, which a header cannot reference: the reference is left out`,
      });
    }
    const base: HeaderObject = required.includes(name) ? { required: true } : {};
    if (!isPlainObject(placed)) {
      setOwnProperty(headers, { key: name, value: { ...base, schema: placed } });
      continue;
    }

    const { description, ...withoutDescription } = placed;
    setOwnProperty(headers, {
      key: name,
      value:
        typeof description === "string"
          ? { description, ...base, schema: withoutDescription }
          : { ...base, schema: placed },
    });
  }

  return headers;
}

function addErrorResponse(
  responses: Record<string, ResponseObject>,
  { status, name, ...context }: BuildContext & { status: string; name: ErrorSchemaName },
): void {
  if (Object.hasOwn(responses, status)) return;
  if (context.site.method === "HEAD") {
    responses[status] = {};

    return;
  }

  const within = ["responses", status, "content", "application/json", "schema"];
  const schema = { ...ERROR_SCHEMAS[name], [OPENAPI_REF_KEY]: name };
  responses[status] = {
    content: {
      "application/json": {
        schema: placeSchema(schema, { ...context, part: "response", within }).schema,
      },
    },
  };
}

function customizeOperation(
  { operation: generated, pending }: BuiltOperation,
  {
    site,
    operation,
    generator,
  }: { site: OperationSite; operation: OperationDefinition; generator: Generator },
): OperationObject {
  const baseline = structuredClone(generated);
  let customized = generated;
  const hook = generator.config.hooks?.operation;
  if (hook) {
    customized =
      hook(customized, { route: site.route, path: site.path.path, method: site.method }) ??
      customized;
  }
  for (const layer of operation.openapi) {
    customized =
      typeof layer === "function" ? layer(customized) : mergeOperation(customized, layer);
  }

  for (const { code, within, message } of pending) {
    const pointer = toPointer(within);
    if (
      !isEqual(resolvePointer(baseline, { pointer }), {
        to: resolvePointer(customized, { pointer }),
      })
    ) {
      continue;
    }
    generator.report(code, {
      route: site.route,
      method: site.method,
      pointer: toPointer([...site.at, ...within]),
      message,
    });
  }

  return customized.responses
    ? { ...customized, responses: sortResponses(customized.responses) }
    : customized;
}

function assembleDocument(
  operationsByPath: Map<string, Map<string, OperationObject>>,
  { base, schemas }: { base: OpenAPIBaseDocument; schemas: ReadonlyMap<string, SchemaObject> },
): OpenAPIObject {
  const { paths: basePaths, components: baseComponents, ...baseFields } = base;

  const paths: PathsObject = {};
  const documentedPaths = new Set([...operationsByPath.keys(), ...Object.keys(basePaths ?? {})]);
  for (const path of [...documentedPaths].sort()) {
    const pathItem: PathItemObject = {};
    for (const [method, operation] of operationsByPath.get(path) ?? []) {
      const field = method.toLowerCase();
      if (isMethodField(field)) pathItem[field] = operation;
      else
        setOwnProperty((pathItem.additionalOperations ??= {}), { key: method, value: operation });
    }
    const basePathItem = basePaths && Object.hasOwn(basePaths, path) ? basePaths[path] : undefined;
    const { additionalOperations, ...fields } = basePathItem
      ? mergeObject(pathItem, basePathItem)
      : pathItem;
    const sorted: PathItemObject = {};
    for (const [key, value] of Object.entries(fields)) {
      if (!isMethodField(key)) setOwnProperty(sorted, { key, value });
    }
    for (const field of METHOD_FIELDS) if (fields[field]) sorted[field] = fields[field];
    if (additionalOperations) {
      sorted.additionalOperations = Object.fromEntries(
        Object.entries(additionalOperations).sort(([a], [b]) => a.localeCompare(b)),
      );
    }
    setOwnProperty(paths, { key: path, value: sorted });
  }

  const components = withReferencedSchemas(baseComponents, { paths, schemas });

  return { openapi: "3.2.0", ...baseFields, paths, ...(components && { components }) };
}

function sortResponses<T>(responses: Record<string, T>): Record<string, T> {
  const toRank = (status: string) => (status === "default" ? "9" : status.toUpperCase());

  const sorted: Record<string, T> = {};
  for (const status of Object.keys(responses).sort((a, b) => toRank(a).localeCompare(toRank(b)))) {
    setOwnProperty(sorted, { key: status, value: responses[status] });
  }

  return sorted;
}

/**
 * The base components, with the generated schemas the document refers to, from its paths, the base components or the generated schemas it already includes.
 */
function withReferencedSchemas(
  base: OpenAPIBaseDocument["components"],
  { paths, schemas }: { paths: PathsObject; schemas: ReadonlyMap<string, SchemaObject> },
): OpenAPIBaseDocument["components"] {
  const added = new Map<string, SchemaObject>();
  const collect = (node: unknown): void => {
    if (Array.isArray(node)) node.forEach(collect);
    else if (isPlainObject(node)) {
      const name =
        typeof node.$ref === "string" && node.$ref.startsWith(COMPONENT_REF_PREFIX)
          ? node.$ref.slice(COMPONENT_REF_PREFIX.length).split("/", 1)[0]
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

  const merged: Record<string, SchemaObject> = { ...base?.schemas };
  for (const [name, schema] of added) setOwnProperty(merged, { key: name, value: schema });

  return {
    ...base,
    schemas: Object.fromEntries(Object.entries(merged).sort(([a], [b]) => a.localeCompare(b))),
  };
}

function toConflictMessage({ name, first, split }: ComponentConflict<Origin>): string {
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

/** How h3 sends what a response schema describes: a string as text, `null` as an empty body. */
function toResponseBodyKinds(schema: unknown): Set<ResponseBodyKind> {
  if (!isPlainObject(schema)) return new Set(["json"]);
  const alternatives = [schema.anyOf, schema.oneOf].find(Array.isArray);
  if (alternatives && alternatives.length > 0) {
    return new Set(alternatives.flatMap((alternative) => [...toResponseBodyKinds(alternative)]));
  }

  const toKind = (value: unknown): ResponseBodyKind =>
    value === null ? "empty" : typeof value === "string" ? "text" : "json";
  if (Object.hasOwn(schema, "const")) return new Set([toKind(schema.const)]);
  if (Array.isArray(schema.enum) && schema.enum.length > 0) return new Set(schema.enum.map(toKind));
  const types = Array.isArray(schema.type) ? schema.type : [schema.type];

  return new Set(
    types.map((type): ResponseBodyKind =>
      type === "null" ? "empty" : type === "string" ? "text" : "json",
    ),
  );
}

function toDirection(part: SchemaPart): SchemaDirection {
  return part === "response" ? "output" : "input";
}

function getProperties(schema: SchemaObject | undefined): Record<string, SchemaObject> | undefined {
  return isPlainObject(schema) && isPlainObject(schema.properties)
    ? (schema.properties as Record<string, SchemaObject>)
    : undefined;
}

function getRequiredNames(schema: SchemaObject): unknown[] {
  return isPlainObject(schema) && Array.isArray(schema.required) ? schema.required : [];
}

function isMethodField(field: string): field is MethodField {
  return (METHOD_FIELDS as readonly string[]).includes(field);
}

function toMessage(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause);
}

// #endregion
