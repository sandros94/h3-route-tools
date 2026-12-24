import type { StandardSchemaV1 } from "@standard-schema/spec";
import { compareRoutes } from "rou3";

import { resolveBodylessMediaType } from "../_internal/media-type.ts";
import { withoutUndefined, isPlainObject } from "../_internal/object.ts";
import { ENDPOINT_KEY, getEndpointDefinition, isOperationField } from "../definition.ts";
import type { OperationDefinition, RawMediaTypes } from "../endpoint.ts";
import {
  COMPONENT_NAME,
  COMPONENT_REF_PREFIX,
  DATA_KEYWORDS,
  OPENAPI_REF_KEY,
  extractComponents,
  resolveComponents,
  resolveLocalRef,
} from "./components.ts";
import type { ComponentCollection, ExtractedSchema } from "./components.ts";
import { DIAGNOSTIC_SEVERITY } from "./diagnostics.ts";
import type { Diagnostic, DiagnosticCode, DiagnosticConfig } from "./diagnostics.ts";
import { ERROR_SCHEMAS } from "./error-schemas.ts";
import type { ErrorSchemaName } from "./error-schemas.ts";
import { convertSchema, withoutDefaultDialect } from "./json-schema.ts";
import type {
  JSONSchemaDocument,
  SchemaDirection,
  VendorJSONSchemaConverters,
  VendorLibraryOptions,
} from "./json-schema.ts";
import { isEqual, mergeObject, mergeOperation, setOwnProperty } from "./merge.ts";
import { scanRoute, toTemplateKey } from "./paths.ts";
import type { OpenAPIPath, RouteTemplate, RouteTemplateLoss } from "./paths.ts";
import { getDescendant, toPointer } from "./pointer.ts";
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
 * Where a schema passed to the `schema` hook is documented. `vendor` is `undefined` for the JSON Schemas of `raw`. `mediaType` is set for request bodies, raw media types and a response schema whose values h3 sends with one media type. A response schema documented under several, such as a string or an object, has none. `status` is set for responses and response headers, whose part is `headers`.
 *
 * @example
 * const context: SchemaHookContext = { route: "/issues", path: "/issues", method: "POST", part: "body", direction: "input", vendor: "zod", mediaType: "application/json" };
 */
export interface SchemaHookContext {
  readonly route: string;
  readonly path: string;
  readonly method: string;
  readonly part: SchemaPart;
  readonly direction: SchemaDirection;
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
 * const options: OpenAPIGeneratorOptions = {
 *   document: { info: { title: "Tracker", version: "1.0.0" } },
 *   jsonSchema: { valibot: (schema) => toStandardJsonSchema(schema as GenericSchema) },
 *   diagnostics: { "missing-response": "off" },
 * };
 */
export interface OpenAPIGeneratorOptions {
  document: OpenAPIBaseDocument;
  hooks?: OpenAPIHooks;
  jsonSchema?: VendorJSONSchemaConverters;
  libraryOptions?: VendorLibraryOptions;
  diagnostics?: DiagnosticConfig;
}

/** @deprecated Use {@link OpenAPIGeneratorOptions}. */
export type OpenAPIGeneratorConfig = OpenAPIGeneratorOptions;

/**
 * The generated document and what could not be documented exactly.
 *
 * @example
 * const { document, diagnostics }: GeneratedOpenAPIDocument = await generateOpenAPIDocument(entries, options);
 */
export interface GeneratedOpenAPIDocument {
  document: OpenAPIObject & { paths: PathsObject };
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
 * A response is documented by the bodies h3 sends for its schema: the strings it allows as `text/plain`, its other values but `null` as `application/json`, and both for a schema allowing any value. A schema of `null` only, a `204`, `205` or `304`, and every HEAD response are documented without content, as h3 and fetch send them. A HEAD registration of an endpoint answering GET documents its GET operation.
 *
 * The `400`, `415`, `422` and `500` errors h3 answers on its own are documented under `application/json`, as `anyOf` with the JSON body the operation declares for the same status.
 *
 * A route is documented at the template of each route its optional syntax expands into, as rou3 adds them. An object-valued query param is documented as JSON, as the client sends it.
 *
 * An operation of the base document keeps its `operationId`. A generated operation sharing an `operationId` with the base document, or with an earlier generated one, is documented without it. A field that the `operation` hook or a function layer sets and that is not an Operation Object field is left out. A diagnostic about a location that a hook or a layer changes is dropped.
 *
 * @example
 * const { document, diagnostics } = await generateOpenAPIDocument(
 *   [{ route: "/issues/:id", method: "GET", handler: getIssue }],
 *   { document: { info: { title: "Tracker", version: "1.0.0" } } },
 * );
 */
export async function generateOpenAPIDocument(
  entries: readonly OpenAPIRouteEntry[],
  options: OpenAPIGeneratorOptions,
): Promise<GeneratedOpenAPIDocument> {
  const diagnostics: Diagnostic[] = [];
  const generator: Generator = {
    options,
    components: { claims: [], references: [] },
    report(code, diagnostic) {
      const severity = options.diagnostics?.[code] ?? DIAGNOSTIC_SEVERITY[code];
      if (severity !== "off") diagnostics.push(withoutUndefined({ code, severity, ...diagnostic }));
    },
  };

  // Which registration h3 dispatches each (method, path) to: of two registrations rou3 reads as one route, a method registration beats an all-method one whatever their order, and the first of two alike wins. A method registration its endpoint does not answer still claims its slot, since h3 answers it with a 405. Of two routes sharing a template and a method but matching other paths, the first is documented. Each template of a route claims its own slot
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
    const { route, handler } = entry;
    const registered = entry.method ? entry.method.toUpperCase() : undefined;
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
      continue;
    }

    const definedOperations = definition.operations as Partial<Record<string, OperationDefinition>>;

    let operations: [string, OperationDefinition | undefined][];
    if (registered) {
      const operation =
        definedOperations[registered] ??
        definedOperations["*"] ??
        (registered === "HEAD" ? definedOperations.GET : undefined);

      if (!operation) {
        generator.report("method-not-answered", {
          route,
          method: registered,
          message: `${route} is registered for ${registered}, which its endpoint does not answer`,
        });
      }

      operations = [[registered, operation]];
    } else if (definition.method) {
      operations = definition.method.map((m) => [m, definedOperations[m]]);
    } else {
      generator.report("method-unresolved", {
        route,
        message: `${route} is registered for every method, as is its endpoint: register it for a method, or declare the endpoint method`,
      });
      continue;
    }

    const { templates, captures } = scanRoute(route);

    for (const path of templates) {
      for (const [method, operation] of operations) {
        const claim: RouteClaim = { entry, order, path, captures, method, operation };

        if (!registered) pendingAllMethodClaims.push(claim);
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

  const claims = [...methodClaims.values(), ...allMethodClaims.values()].sort(
    (a, b) => a.order - b.order,
  );

  // The claims documented, the first of a template naming its params differently kept
  const documentedClaims: {
    entry: OpenAPIRouteEntry;
    site: OperationSite;
    operation: OperationDefinition;
  }[] = [];
  const claimsByTemplate = new Map<string, RouteClaim>();
  for (const claim of claims) {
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

  // `undefined` validated against the schema each operation validates a body-less request with
  const probedSchemas = new Set<StandardSchemaV1>();
  for (const { operation } of documentedClaims) {
    const mediaType = resolveBodylessMediaType(operation.body);
    if (mediaType !== undefined) probedSchemas.add(operation.body![mediaType]!);
  }

  const probes = new Map(
    await Promise.all(
      [...probedSchemas].map(async (schema): Promise<readonly [StandardSchemaV1, BodyProbe]> => {
        try {
          return [schema, { accepted: !(await schema["~standard"].validate(undefined)).issues }];
        } catch (error) {
          return [schema, { error }];
        }
      }),
    ),
  );

  // Each operation built: its parameters, request body and responses, with the diagnostics about them pending until the hooks and layers ran
  const builtClaims: ((typeof documentedClaims)[number] & {
    built: OperationObject;
    pending: PendingDiagnostic[];
  })[] = [];
  for (const claim of documentedClaims) {
    const { site, operation } = claim;
    const pending: PendingDiagnostic[] = [];
    const context: BuildContext = { site, generator, pending };
    const built: OperationObject = {};

    // A path param documented by its property of validate.params, as a string without one
    const parameters: ParameterObject[] = [];
    const paramsRoot = operation.params
      ? documentSchema(operation.params, { ...context, part: "params", within: ["parameters"] })
      : undefined;
    const paramProperties = getProperties(paramsRoot);

    for (const name of Object.keys(paramProperties ?? {})) {
      if (site.captures.includes(name)) continue;
      pending.push({
        code: "params-mismatch",
        within: ["parameters"],
        message: `validate.params declares '${name}', which ${site.route} does not capture`,
      });
    }

    for (const name of site.path.params) {
      const property =
        paramProperties && Object.hasOwn(paramProperties, name) ? paramProperties[name] : undefined;
      parameters.push(
        documentParameter(property ?? { type: "string" }, {
          ...context,
          part: "params",
          root: paramsRoot ?? {},
          name,
          location: "path",
          required: true,
        }),
      );
    }

    parameters.push(
      ...documentObjectParameters(operation.query, {
        ...context,
        part: "query",
        location: "query",
      }),
      ...documentObjectParameters(operation.headers, {
        ...context,
        part: "headers",
        location: "header",
      }),
    );
    if (parameters.length > 0) built.parameters = parameters;

    // The request body, `required` unless the schema of a body-less request accepts `undefined`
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

    if (Object.keys(content).length > 0) {
      const bodylessMediaType = resolveBodylessMediaType(operation.body);

      let required = false;
      if (bodylessMediaType !== undefined) {
        const schema = operation.body![bodylessMediaType]!;
        const probe = probes.get(schema)!;
        required = "accepted" in probe ? !probe.accepted : true;

        if ("error" in probe) {
          pending.push({
            code: "body-probe-failed",
            within: ["requestBody", "required"],
            message: `the body schema of ${bodylessMediaType} (${schema["~standard"].vendor}) threw on a body-less request: ${toMessage(probe.error)}`,
          });
        }
      }

      built.requestBody = { required, content };
    }

    // The errors h3 answers with on its own. A failed validation answers with the error of `validate.onError` when declared, which the operation documents itself, while an unreadable body stays a 400
    const { params, query, headers, body, raw, onError } = operation;
    const implicitErrors = new Map<string, ErrorSchemaName>();

    if (!onError && (params || query || headers || body)) {
      implicitErrors.set("400", "ValidationError");
    } else if (body) {
      implicitErrors.set("400", "HTTPError");
    }

    if (body || raw?.body) {
      implicitErrors.set("415", "HTTPError");
      implicitErrors.set("422", "HTTPError");
    }

    implicitErrors.set("500", "InternalServerError");

    // The responses: each validated status by the bodies h3 sends for its schema, each raw one by its media types, a JSON body of a status h3 answers an error with documented next to that error
    const responses: Record<string, ResponseObject> = {};
    const isBodyless = (status: string) => site.method === "HEAD" || NULL_BODY_STATUSES.has(status);

    for (const [status, schema] of Object.entries(operation.response ?? {})) {
      const responseContent: ContentObject = {};

      if (!isBodyless(status)) {
        const converted = convert(schema, { ...context, part: "response", status });
        const jsonError = implicitErrors.get(status);
        const jsonWithin = ["responses", status, "content", "application/json", "schema"];
        // The hook sees the one media type h3 sends the schema's values with, none where it sends several
        const sentAs = converted.failure
          ? ["application/json"]
          : Object.keys(toResponseBodies(converted.json));
        const documented = documentConverted(converted, {
          ...context,
          part: "response",
          within: jsonError ? [...jsonWithin, "anyOf", "0"] : jsonWithin,
          ...(sentAs.length === 1 ? { mediaType: sentAs[0] } : {}),
          status,
        });
        const bodies = converted.failure
          ? { "application/json": documented }
          : toResponseBodies(documented);

        for (const [mediaType, json] of Object.entries(bodies)) {
          const within = ["responses", status, "content", mediaType, "schema"];
          const error = mediaType === "application/json" ? jsonError : undefined;
          const at = error ? [...within, "anyOf", "0"] : within;
          const placed = placeSchema(json, { ...context, part: "response", within: at });

          setOwnProperty(responseContent, {
            key: mediaType,
            value: {
              schema: error
                ? {
                    anyOf: [
                      placed.schema,
                      placeErrorSchema(error, { ...context, within: [...within, "anyOf", "1"] }),
                    ],
                  }
                : placed.schema,
            },
          });
        }
      }

      setOwnProperty(responses, {
        key: status,
        value: Object.keys(responseContent).length > 0 ? { content: responseContent } : {},
      });
    }

    for (const [status, rawMediaTypes] of Object.entries(operation.raw?.response ?? {})) {
      const response = responses[status] ?? {};
      setOwnProperty(responses, { key: status, value: response });
      if (isBodyless(status)) continue;
      const rawContent: ContentObject = (response.content ??= {});
      documentRawContent(rawContent, rawMediaTypes, {
        ...context,
        part: "response",
        within: ["responses", status, "content"],
        status,
        error: implicitErrors.get(status),
      });
    }

    // The headers of each response, one Header Object per property, `required` as the schema requires it. The schema is documented by its INPUT, the headers as they are sent
    for (const [status, schema] of Object.entries(operation.responseHeaders ?? {})) {
      const response = responses[status] ?? {};
      setOwnProperty(responses, { key: status, value: response });
      const within = ["responses", status, "headers"];
      const root = documentSchema(schema, { ...context, part: "headers", within, status });
      const properties = getProperties(root);

      if (!properties) {
        pending.push({
          code: "response-headers-unsupported",
          within,
          message: `the response headers schema for ${status} has no properties, which response headers need: it is not documented`,
        });
        continue;
      }

      const required = getRequiredNames(root);
      const headers: Record<string, HeaderObject> = {};

      for (const [name, property] of Object.entries(properties)) {
        if (IGNORED_RESPONSE_HEADERS.has(name.toLowerCase())) {
          pending.push({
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
          pending.push({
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

      if (Object.keys(headers).length > 0) response.headers = headers;
    }

    // The errors h3 answers with, under `application/json` of their status unless a declared JSON body documents them already, and a `default` for an operation declaring no response
    for (const [status, name] of implicitErrors) {
      const response = responses[status] ?? {};
      setOwnProperty(responses, { key: status, value: response });
      if (site.method === "HEAD" || Object.hasOwn(response.content ?? {}, "application/json")) {
        continue;
      }

      const within = ["responses", status, "content", "application/json", "schema"];
      setOwnProperty((response.content ??= {}), {
        key: "application/json",
        value: { schema: placeErrorSchema(name, { ...context, within }) },
      });
    }

    if (!operation.response && !operation.responseHeaders && !raw?.response) {
      responses.default = {};
      pending.push({
        code: "missing-response",
        within: ["responses"],
        message: `${site.method} ${site.route} declares no response: document one with validate.response, raw.response or openapi.responses`,
      });
    }

    built.responses = sortResponses(responses);

    builtClaims.push({ ...claim, built, pending });
  }

  // The schemas documented once under `components.schemas`, a conflict reported on the operation that refers to it
  const { schemas, conflicts } = resolveComponents(generator.components, {
    manual: Object.keys(options.document.components?.schemas ?? {}),
  });

  for (const { origin, name, first, split } of conflicts) {
    const documents = first ? `${first.site.method} ${first.site.route} documents first` : "";
    const half = split && `the ${split.direction} of '${split.name}'`;

    let message: string;
    if (!split) {
      message = `the schema of component '${name}' differs from the one ${documents}, which it refers to`;
    } else if (!first) {
      message = `component '${name}' names both a manual schema and ${half}, which this operation documents with an input and an output that differ`;
    } else if (split.claim === "first") {
      message = `component '${name}' names both this schema and ${half}, which ${documents} with an input and an output that differ`;
    } else {
      message = `component '${name}' names both ${half}, whose input and output differ, and the schema ${documents}`;
    }

    origin.pending.push({ code: "component-conflict", within: origin.within, message });
  }

  // The `operationId` each operation of the base document owns
  const { paths: basePaths, components: baseComponents, ...baseFields } = options.document;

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

  // Each operation customized by the hook then its layers, its pending diagnostics reported where they left the document alone, and placed under its path without an `operationId` documented before
  const operationsByPath = new Map<string, Map<string, OperationObject>>();
  const reportedTemplates = new Set<string>();
  for (const { entry, site, operation, built, pending } of builtClaims) {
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
    const baseline = structuredClone(built);
    let customized = built;
    const hook = options.hooks?.operation;

    // The fields of a hook or a layer result that an Operation Object does not have, left out
    const withoutUnknownFields = (result: OperationObject): OperationObject => {
      const kept: OperationObject = {};

      for (const [key, value] of Object.entries(result)) {
        if (isOperationField(key)) {
          setOwnProperty(kept, { key, value });
          continue;
        }

        generator.report("operation-field-unknown", {
          route: entry.route,
          method,
          pointer: toPointer(site.at),
          message: `${method} ${path.path} is documented without '${key}', which is not an Operation Object field`,
        });
      }

      return kept;
    };

    if (hook) {
      customized = withoutUnknownFields(
        hook(customized, { route: site.route, path: path.path, method }) ?? customized,
      );
    }

    for (const layer of operation.openapi) {
      customized = withoutUnknownFields(
        typeof layer === "function" ? layer(customized) : mergeOperation(customized, layer),
      );
    }

    for (const { code, within, message } of pending) {
      if (
        !isEqual(getDescendant(baseline, { segments: within }), {
          to: getDescendant(customized, { segments: within }),
        })
      ) {
        continue;
      }

      generator.report(code, {
        route: site.route,
        method,
        pointer: toPointer([...site.at, ...within]),
        message,
      });
    }

    if (customized.responses) {
      customized = { ...customized, responses: sortResponses(customized.responses) };
    }

    // The base operation this one merges with, as the document below merges them.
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

  // The paths, sorted, each merged with its base path item, its fields first, then its methods in order, then its additional operations sorted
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

  // The base components, with the generated schemas the document refers to, from its paths, the base components or the generated schemas it already includes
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
  collect(baseComponents);

  let components = baseComponents;
  if (added.size > 0) {
    const merged: Record<string, SchemaObject> = { ...baseComponents?.schemas };
    for (const [name, schema] of added) setOwnProperty(merged, { key: name, value: schema });
    components = {
      ...baseComponents,
      schemas: Object.fromEntries(Object.entries(merged).sort(([a], [b]) => a.localeCompare(b))),
    };
  }

  return {
    document: { openapi: "3.2.0", ...baseFields, paths, ...(components && { components }) },
    diagnostics,
  };
}

// #region internal

interface Generator {
  readonly options: OpenAPIGeneratorOptions;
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

type ResponseMediaType = "application/json" | "text/plain";

type BodyKind = "json" | "text";

type BodyKindParts = { readonly [K in BodyKind]?: SchemaObject };

function convert(
  schema: StandardSchemaV1,
  {
    generator,
    part,
    mediaType,
    status,
  }: Pick<BuildContext, "generator"> & Omit<SchemaSite, "within">,
): ConvertedSchema {
  const { options } = generator;
  const direction = toDirection(part);
  const vendor = schema["~standard"].vendor;
  const conversion = convertSchema(schema, {
    direction,
    converters: options.jsonSchema,
    libraryOptions: options.libraryOptions,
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
  const hook = generator.options.hooks?.schema;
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

/**
 * Documents raw media types into `content`. With `error`, a JSON schema is documented next to the error h3 answers with on its own, as `anyOf`.
 */
function documentRawContent(
  content: ContentObject,
  rawMediaTypes: RawMediaTypes | undefined,
  {
    part,
    within,
    status,
    error,
    ...context
  }: BuildContext & SchemaSite & { error?: ErrorSchemaName },
): void {
  for (const [mediaType, rawSchema] of Object.entries(rawMediaTypes ?? {})) {
    if (Object.hasOwn(content, mediaType)) continue;

    if (rawSchema === true) {
      setOwnProperty(content, { key: mediaType, value: {} });
      continue;
    }

    const field = SEQUENTIAL_MEDIA_TYPES.has(mediaType) ? "itemSchema" : "schema";
    const fieldWithin = [...within, mediaType, field];
    const withError = error && mediaType === "application/json" ? error : undefined;
    const at = withError ? [...fieldWithin, "anyOf", "0"] : fieldWithin;
    const schema = runSchemaHook(withoutDefaultDialect(structuredClone(rawSchema)), {
      ...context,
      part,
      within: at,
      mediaType,
      status,
      direction: toDirection(part),
      vendor: undefined,
    });
    const placed = placeSchema(schema, { ...context, part, within: at }).schema;
    setOwnProperty(content, {
      key: mediaType,
      value: {
        [field]: withError
          ? {
              anyOf: [
                placed,
                placeErrorSchema(withError, { ...context, within: [...fieldWithin, "anyOf", "1"] }),
              ],
            }
          : placed,
      },
    });
  }
}

/** Places the schema of an error h3 answers with on its own at `within`, as a reference to its shared component. */
function placeErrorSchema(
  name: ErrorSchemaName,
  { within, ...context }: BuildContext & { within: readonly string[] },
): SchemaObject {
  const schema = { ...ERROR_SCHEMAS[name], [OPENAPI_REF_KEY]: name };
  return placeSchema(schema, { ...context, part: "response", within }).schema;
}

function sortResponses<T>(responses: Record<string, T>): Record<string, T> {
  // A record lists integer keys first, ascending, so the sort only places the ranges and puts `default` last
  const toRank = (status: string) => (status === "default" ? "9" : status);

  const sorted: Record<string, T> = {};

  for (const status of Object.keys(responses).sort((a, b) => toRank(a).localeCompare(toRank(b)))) {
    setOwnProperty(sorted, { key: status, value: responses[status] });
  }

  return sorted;
}

/**
 * The parts of a response schema by the media type h3 sends each with: a string as `text/plain`, any other value but `null`, which h3 sends as an empty body, as `application/json`. A schema allowing any value has both parts. A local reference, a JSON Pointer or an anchor, is split by the kinds of the schema it points to. A schema constrained only by `not`, `if`, a `$dynamicRef`, which the document leaves out, or a reference it cannot resolve has both parts. A schema named with {@link OPENAPI_REF_KEY}, and a schema with a local reference into its own root, which a part would change, are not split: each part is the whole schema.
 */
function toResponseBodies(schema: SchemaObject): Partial<Record<ResponseMediaType, SchemaObject>> {
  const parts = splitByBodyKind(schema, { root: schema, resolving: [] });
  const { json, text } = refersToOwnRoot(schema)
    ? withoutUndefined({ json: parts.json && schema, text: parts.text && schema })
    : parts;
  const bodies: Partial<Record<ResponseMediaType, SchemaObject>> = {};

  if (json !== undefined) bodies["application/json"] = json;
  if (text !== undefined) bodies["text/plain"] = text;

  return bodies;
}

/** Whether a local reference of `schema` resolves into the root of its schema resource rather than into one of its `$defs`. */
function refersToOwnRoot(schema: unknown, base: unknown = schema): boolean {
  if (Array.isArray(schema)) return schema.some((entry) => refersToOwnRoot(entry, base));
  if (!isPlainObject(schema)) return false;

  const resource = typeof schema.$id === "string" ? schema : base;
  if (typeof schema.$ref === "string") {
    const location = resolveLocalRef(resource, { ref: schema.$ref });
    if (location && location.definition === undefined) return true;
  }

  return Object.entries(schema).some(
    ([keyword, value]) => !DATA_KEYWORDS.has(keyword) && refersToOwnRoot(value, resource),
  );
}

function splitByBodyKind(
  schema: SchemaObject,
  { root, resolving }: { root: SchemaObject; resolving: readonly unknown[] },
): BodyKindParts {
  if (!isPlainObject(schema)) return schema ? { json: schema, text: { type: "string" } } : {};

  // A schema named as a component is documented whole, under each kind it allows
  const name = schema[OPENAPI_REF_KEY];
  if (typeof name === "string" && COMPONENT_NAME.test(name) && typeof schema.$id !== "string") {
    const { json, text } = splitByBodyKind(withoutMark(schema), { root, resolving });
    return withoutUndefined({ json: json && schema, text: text && schema });
  }

  // A local reference in a schema declaring `$id` resolves against that schema
  const base = typeof schema.$id === "string" ? schema : root;
  const split = (subschema: SchemaObject) => splitByBodyKind(subschema, { root: base, resolving });

  const toKind = (value: unknown): BodyKind | undefined =>
    value === null ? undefined : typeof value === "string" ? "text" : "json";

  if (Object.hasOwn(schema, "const")) {
    const kind = toKind(schema.const);
    return kind ? { [kind]: schema } : {};
  }

  const types =
    schema.type === undefined
      ? undefined
      : Array.isArray(schema.type)
        ? schema.type
        : [schema.type];
  const values = Array.isArray(schema.enum) && schema.enum.length > 0 ? schema.enum : undefined;

  if (types || values) {
    const narrow = (kind: BodyKind): SchemaObject | undefined => {
      const kindTypes = types?.filter((type) =>
        kind === "text" ? type === "string" : type !== "string" && type !== "null",
      );
      const kindValues = values?.filter((value) => toKind(value) === kind);
      if (kindTypes?.length === 0 || kindValues?.length === 0) return undefined;
      if (kindTypes?.length === types?.length && kindValues?.length === values?.length) {
        return schema;
      }

      return {
        ...withoutMark(schema),
        ...(kindTypes && { type: kindTypes.length === 1 ? kindTypes[0] : kindTypes }),
        ...(kindValues && { enum: kindValues }),
      };
    };

    return withoutUndefined({ json: narrow("json"), text: narrow("text") });
  }

  // A value of `anyOf` or `oneOf` is of each kind one of its schemas allows
  const alternativesKey = (["anyOf", "oneOf"] as const).find(
    (key) => Array.isArray(schema[key]) && schema[key].length > 0,
  );

  if (alternativesKey) {
    const alternatives = schema[alternativesKey] as SchemaObject[];
    const parts = alternatives.map(split);
    const { [alternativesKey]: _, ...siblings } = withoutMark(schema);

    const combine = (kind: BodyKind): SchemaObject | undefined => {
      const kept = parts.flatMap((part) => (part[kind] === undefined ? [] : [part[kind]]));
      if (kept.length === 0) return undefined;
      if (
        kept.length === alternatives.length &&
        kept.every((part, i) => part === alternatives[i])
      ) {
        return schema;
      }

      const [only] = kept;
      return kept.length === 1 && isPlainObject(only) && Object.keys(siblings).length === 0
        ? only
        : { ...siblings, [alternativesKey]: kept };
    };

    return withoutUndefined({ json: combine("json"), text: combine("text") });
  }

  // A value of `allOf` is of each kind all of its schemas allow
  if (Array.isArray(schema.allOf) && schema.allOf.length > 0) {
    const schemas = schema.allOf as SchemaObject[];
    const parts = schemas.map(split);
    const { allOf: _, ...siblings } = withoutMark(schema);

    const intersect = (kind: BodyKind): SchemaObject | undefined => {
      if (parts.some((part) => part[kind] === undefined)) return undefined;
      if (parts.every((part, i) => part[kind] === schemas[i])) return schema;
      return { ...siblings, allOf: parts.map((part) => part[kind]) };
    };

    return withoutUndefined({ json: intersect("json"), text: intersect("text") });
  }

  // A value of a local reference is of each kind the schema it points to allows. A reference cycling back to one it follows, and a `$dynamicRef`, which the document leaves out, allow any value
  const target =
    typeof schema.$ref === "string"
      ? resolveLocalRef(base, { ref: schema.$ref })?.chain.at(-1)
      : undefined;

  if ((isPlainObject(target) || typeof target === "boolean") && !resolving.includes(target)) {
    const parts = splitByBodyKind(target, { root: base, resolving: [...resolving, target] });
    const { $ref: _, ...siblings } = withoutMark(schema);

    const follow = (kind: BodyKind): SchemaObject | undefined => {
      const part = parts[kind];
      if (part === undefined) return undefined;
      if (part === target) return schema;

      return Object.keys(siblings).length === 0 && isPlainObject(part)
        ? part
        : { ...siblings, allOf: [part] };
    };

    return withoutUndefined({ json: follow("json"), text: follow("text") });
  }

  return { json: schema, text: { ...withoutMark(schema), type: "string" } };
}

function withoutMark(schema: JSONSchemaDocument): JSONSchemaDocument {
  const { [OPENAPI_REF_KEY]: _, ...rest } = schema;
  return rest;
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
