import type { StandardSchemaV1 } from "@standard-schema/spec";
import type { HTTPMethod, Middleware } from "h3";

import type {
  AnyEndpoint,
  EndpointDefinition,
  EndpointRaw,
  MethodEndpointDef,
  MethodValidate,
  MultiEndpointDef,
  OpenAPIOperationOverride,
  OperationDefinition,
  ResponseDescriptor,
  SharedValidate,
  SingleEndpointDef,
  StatusSchemas,
  RawMediaTypes,
} from "./endpoint.ts";
import { defined } from "./_internal/object.ts";

/**
 * The own property of an endpoint handler that holds its definition.
 *
 * @example
 * const isEndpoint = Object.hasOwn(handler, ENDPOINT_KEY);
 */
export const ENDPOINT_KEY = "~endpoint";

const VERSION = 1;

const METHODS = {
  get: "GET",
  head: "HEAD",
  patch: "PATCH",
  post: "POST",
  put: "PUT",
  delete: "DELETE",
  connect: "CONNECT",
  options: "OPTIONS",
  trace: "TRACE",
  query: "QUERY",
} as const satisfies { readonly [M in HTTPMethod as Lowercase<M>]: M };

const BODYLESS: ReadonlySet<HTTPMethod> = new Set(["GET", "HEAD"]);

const METHOD_NAMES = new Map(
  Object.values(METHODS).flatMap((method): [string, HTTPMethod][] => [
    [method, method],
    [method.toLowerCase(), method],
  ]),
);

type KeyList<T> = { readonly [K in keyof Required<T>]: true };

function knownKeys<T>(keys: KeyList<T>): (key: string) => boolean {
  return (key) => Object.hasOwn(keys, key);
}

const isSingleKey = knownKeys<SingleEndpointDef>({
  method: true,
  decodeParams: true,
  validate: true,
  raw: true,
  middleware: true,
  openapi: true,
  handler: true,
});
const isSharedKey = knownKeys<Omit<MultiEndpointDef, Lowercase<HTTPMethod>>>({
  decodeParams: true,
  validate: true,
  middleware: true,
  openapi: true,
});
const isMethodDefKey = knownKeys<MethodEndpointDef>({
  validate: true,
  raw: true,
  middleware: true,
  openapi: true,
  handler: true,
});
const isMethodValidateKey = knownKeys<MethodValidate>({
  query: true,
  headers: true,
  body: true,
  response: true,
  onError: true,
});
const isValidateKey = (key: string) => key === "params" || isMethodValidateKey(key);
const isSharedValidateKey = knownKeys<SharedValidate>({
  params: true,
  query: true,
  headers: true,
  response: true,
  onError: true,
});
const isResponseKey = knownKeys<ResponseDescriptor>({ headers: true, body: true });
const isRawKey = knownKeys<EndpointRaw>({ body: true, response: true });
const isMediaType = (key: string) =>
  /^[^\s/;]+\/[^\s/;]+$/.test(key) && (!key.includes("*") || /^(?:\*|[^*]+)\/\*$/.test(key));
const mediaTypeHint = (key: string) =>
  key.includes(";")
    ? "declare it without parameters"
    : key.includes("*")
      ? "`*` stands only for a whole subtype (type/*) or for both (*/*)"
      : undefined;
const isStatus = (key: string) => /^[1-5]\d\d$/.test(key);

type Raw = { readonly [key: string]: unknown };

interface Layers {
  readonly params: StandardSchemaV1 | undefined;
  readonly query: StandardSchemaV1 | undefined;
  readonly headers: StandardSchemaV1 | undefined;
  readonly responses: Responses;
  readonly onError: Function | undefined;
  readonly decodeParams: boolean | undefined;
  readonly openapi: readonly OpenAPIOperationOverride[];
  readonly middleware: readonly Middleware[];
}

interface At {
  readonly at: string;
}

interface KeyCheck extends At {
  readonly known: (key: string) => boolean;
  readonly what: string;
  readonly hint?: (key: string) => string | undefined;
}

/**
 * Reads the definition of an endpoint. Returns `undefined` for anything else, such as a plain h3 handler or an endpoint of an incompatible h3-route-tools version. A value typed `any`, or cast to an endpoint, can still read as `undefined`.
 *
 * @example
 * const definition = getEndpointDefinition(route.handler);
 * if (definition) for (const method of definition.method ?? []) document(definition.operations[method]);
 */
export function getEndpointDefinition<E extends AnyEndpoint>(handler: E): E["~endpoint"];
export function getEndpointDefinition(handler: unknown): EndpointDefinition | undefined;
export function getEndpointDefinition(handler: unknown): EndpointDefinition | undefined {
  if (typeof handler !== "function" || !Object.hasOwn(handler, ENDPOINT_KEY)) return undefined;
  const definition = (handler as Partial<Record<typeof ENDPOINT_KEY, Raw | null>>)[ENDPOINT_KEY];
  return definition?.version === VERSION
    ? (definition as unknown as EndpointDefinition)
    : undefined;
}

/**
 * Normalizes a `defineEndpoint` definition into frozen plain data. Throws a `TypeError` for a malformed definition.
 *
 * @example
 * const definition = buildEndpointDefinition({ method: "GET", handler: () => "ok" });
 */
export function buildEndpointDefinition(def: object): EndpointDefinition {
  const raw = record(def, { at: "" });
  return raw.handler === undefined ? multiDefinition(raw) : singleDefinition(raw);
}

function singleDefinition(def: Raw): EndpointDefinition {
  checkKeys(def, { at: "", known: isSingleKey, what: "an endpoint key" });
  const method = def.method === undefined ? undefined : methodList(def.method, { at: "method." });
  const layers: Layers = {
    params: undefined,
    query: undefined,
    headers: undefined,
    responses: {},
    onError: undefined,
    decodeParams: optionalBoolean(def.decodeParams, { at: "decodeParams." }),
    openapi: [],
    middleware: [],
  };
  const operation = operationOf(def, { at: "", known: isValidateKey, layers });
  if (method?.every((m) => BODYLESS.has(m))) refuseBody(operation, { at: "" });
  return Object.freeze({
    version: VERSION,
    form: "single",
    method,
    operations: Object.freeze(Object.fromEntries((method ?? ["*"]).map((m) => [m, operation]))),
  });
}

function multiDefinition(def: Raw): EndpointDefinition {
  checkKeys(def, {
    at: "",
    known: (key) => isSharedKey(key) || Object.hasOwn(METHODS, key),
    what: "an endpoint key",
  });
  const validate = def.validate === undefined ? {} : record(def.validate, { at: "validate." });
  checkKeys(validate, {
    at: "validate.",
    known: isSharedValidateKey,
    what: "a shared validate key",
  });
  const layers: Layers = {
    params: optionalSchema(validate.params, { at: "validate.params." }),
    query: optionalSchema(validate.query, { at: "validate.query." }),
    headers: optionalSchema(validate.headers, { at: "validate.headers." }),
    responses: responsesOf(validate.response, { at: "validate.response." }),
    onError: optionalFunction(validate.onError, { at: "validate.onError." }),
    decodeParams: optionalBoolean(def.decodeParams, { at: "decodeParams." }),
    openapi: openapiOf(def.openapi, { at: "openapi." }),
    middleware: middlewareOf(def.middleware, { at: "middleware." }),
  };
  const operations: Partial<Record<HTTPMethod, OperationDefinition>> = {};
  for (const [key, slot] of entries(def)) {
    if (!Object.hasOwn(METHODS, key)) continue;
    const method = METHODS[key as keyof typeof METHODS];
    const at = `${key}.`;
    const def = record(slot, { at });
    checkKeys(def, { at, known: isMethodDefKey, what: "an endpoint key" });
    operations[method] = operationOf(def, { at, known: isMethodValidateKey, layers });
    if (BODYLESS.has(method)) refuseBody(operations[method], { at });
  }
  const method = Object.keys(operations) as HTTPMethod[];
  if (method.length === 0) refuse({ at: "", reason: "declares no method" });
  return Object.freeze({
    version: VERSION,
    form: "multi",
    method: Object.freeze(method),
    operations: Object.freeze(operations),
  });
}

function operationOf(
  def: Raw,
  { at, known, layers }: At & { known: (key: string) => boolean; layers: Layers },
): OperationDefinition {
  if (typeof def.handler !== "function")
    refuse({ at: `${at}handler.`, reason: "is not a function" });
  const validateAt = `${at}validate.`;
  const validate = def.validate === undefined ? {} : record(def.validate, { at: validateAt });
  checkKeys(validate, { at: validateAt, known, what: "a validate key" });
  return Object.freeze(
    defined({
      params: optionalSchema(validate.params, { at: `${validateAt}params.` }) ?? layers.params,
      decodeParams: layers.decodeParams,
      query: optionalSchema(validate.query, { at: `${validateAt}query.` }) ?? layers.query,
      headers: optionalSchema(validate.headers, { at: `${validateAt}headers.` }) ?? layers.headers,
      body: schemasOf(validate.body, {
        at: `${validateAt}body.`,
        known: isMediaType,
        what: "a media type",
        hint: mediaTypeHint,
        bare: "application/json",
      }),
      ...mergedResponses(
        layers.responses,
        responsesOf(validate.response, { at: `${validateAt}response.` }),
      ),
      raw: rawOf(def.raw, { at: `${at}raw.` }),
      onError:
        optionalFunction(validate.onError, { at: `${validateAt}onError.` }) ?? layers.onError,
      openapi: Object.freeze([
        ...layers.openapi,
        ...openapiOf(def.openapi, { at: `${at}openapi.` }),
      ]),
      middleware: Object.freeze([
        ...layers.middleware,
        ...middlewareOf(def.middleware, { at: `${at}middleware.` }),
      ]),
      handler: def.handler,
    }),
  ) as OperationDefinition;
}

/** Refuses a body on an operation answering only methods Fetch sends no body with. */
function refuseBody({ body, raw }: OperationDefinition, { at }: At): void {
  const reason = "is never sent: Fetch sends no body with GET or HEAD";
  if (body) refuse({ at: `${at}validate.body.`, reason });
  if (raw?.body) refuse({ at: `${at}raw.body.`, reason });
}

function methodList(value: unknown, { at }: At): readonly HTTPMethod[] {
  const names = typeof value === "string" ? [value] : Array.isArray(value) ? value : undefined;
  if (!names) refuse({ at, reason: "is not a method or a list of methods" });
  if (names.length === 0) refuse({ at, reason: "lists no method" });
  const methods = names.map(
    (name: unknown) =>
      (typeof name === "string" ? METHOD_NAMES.get(name) : undefined) ??
      refuse({ at, reason: `'${String(name)}' is not an HTTP method` }),
  );
  const repeated = methods.find((method, index) => methods.indexOf(method) !== index);
  if (repeated) refuse({ at, reason: `lists '${repeated}' twice` });
  return Object.freeze(methods);
}

/** The body and the headers schemas of `validate.response`, each keyed by status. */
interface Responses {
  readonly response?: StatusSchemas;
  readonly responseHeaders?: StatusSchemas;
}

/**
 * Splits `validate.response` into its body and headers schemas. A status maps to a body schema, or to a `{ headers, body }` descriptor told apart by `~standard`. A descriptor without `body` declares no body schema for its status.
 */
function responsesOf(value: unknown, { at }: At): Responses {
  if (value === undefined) return {};
  if (isSchema(value)) return { response: Object.freeze({ 200: value }) };
  const statuses = mapOf(value, { at, known: isStatus, what: "a status code", item: descriptor });
  const response: Record<string, StandardSchemaV1> = {};
  const responseHeaders: Record<string, StandardSchemaV1> = {};
  for (const [status, { headers, body }] of Object.entries(statuses)) {
    if (body) response[status] = body;
    if (headers) responseHeaders[status] = headers;
  }
  return defined({
    response: Object.freeze(response),
    responseHeaders:
      Object.keys(responseHeaders).length > 0 ? Object.freeze(responseHeaders) : undefined,
  });
}

function descriptor(value: unknown, { at }: At): ResponseDescriptor {
  if (isSchema(value)) return { body: value };
  if (!isObject(value))
    refuse({ at, reason: "is not a Standard Schema or a { headers, body } object" });
  checkKeys(value, { at, known: isResponseKey, what: "a response key" });
  const headers = optionalSchema(value.headers, { at: `${at}headers.` });
  const body = optionalSchema(value.body, { at: `${at}body.` });
  if (!headers && !body) refuse({ at, reason: "declares neither headers nor body" });
  return defined({ headers, body });
}

/** A method's statuses over the shared ones: a status the method declares replaces the shared one whole. */
function mergedResponses(shared: Responses, own: Responses): Responses {
  const owned = new Set([
    ...Object.keys(own.response ?? {}),
    ...Object.keys(own.responseHeaders ?? {}),
  ]);
  const merged = (base: StatusSchemas | undefined, over: StatusSchemas | undefined) => {
    if (!base) return over;
    const kept = Object.entries(base).filter(([status]) => !owned.has(status));
    return Object.freeze({ ...Object.fromEntries(kept), ...over });
  };
  return defined({
    response: merged(shared.response, own.response),
    responseHeaders: merged(shared.responseHeaders, own.responseHeaders),
  });
}

function schemasOf(
  value: unknown,
  { bare, ...check }: KeyCheck & { bare: string },
): Readonly<Record<string, StandardSchemaV1>> | undefined {
  if (value === undefined) return undefined;
  if (isSchema(value)) return Object.freeze({ [bare]: value });
  return mapOf(value, { ...check, item: schema });
}

function rawOf(value: unknown, { at }: At): Readonly<EndpointRaw> | undefined {
  if (value === undefined) return undefined;
  const raw = record(value, { at });
  checkKeys(raw, { at, known: isRawKey, what: "a raw key" });
  return Object.freeze(
    defined({
      body: raw.body === undefined ? undefined : rawMediaTypes(raw.body, { at: `${at}body.` }),
      response:
        raw.response === undefined
          ? undefined
          : mapOf(raw.response, {
              at: `${at}response.`,
              known: isStatus,
              what: "a status code",
              item: rawMediaTypes,
            }),
    }),
  );
}

function rawMediaTypes(value: unknown, { at }: At): RawMediaTypes {
  return mapOf(value, {
    at,
    known: isMediaType,
    what: "a media type",
    hint: mediaTypeHint,
    item: (item, { at: itemAt }) =>
      item === true || isObject(item)
        ? item
        : refuse({ at: itemAt, reason: "is not true or a JSON Schema" }),
  }) as RawMediaTypes;
}

function mapOf<T>(
  value: unknown,
  { item, ...check }: KeyCheck & { item: (value: unknown, options: At) => T },
): Readonly<Record<string, T>> {
  const map = record(value, { at: check.at });
  checkKeys(map, check);
  return Object.freeze(
    Object.fromEntries(
      entries(map).map(([key, entry]) => [key, item(entry, { at: `${check.at}${key}.` })]),
    ),
  );
}

function schema(value: unknown, { at }: At): StandardSchemaV1 {
  return isSchema(value) ? value : refuse({ at, reason: "is not a Standard Schema" });
}

function optionalSchema(value: unknown, options: At): StandardSchemaV1 | undefined {
  return value === undefined ? undefined : schema(value, options);
}

function optionalBoolean(value: unknown, { at }: At): boolean | undefined {
  if (value === undefined || typeof value === "boolean") return value;
  refuse({ at, reason: "is not a boolean" });
}

function optionalFunction(value: unknown, { at }: At): Function | undefined {
  if (value === undefined || typeof value === "function") return value;
  refuse({ at, reason: "is not a function" });
}

function openapiOf(value: unknown, { at }: At): readonly OpenAPIOperationOverride[] {
  if (value === undefined) return [];
  if (typeof value === "function" || isObject(value)) return [value as OpenAPIOperationOverride];
  refuse({ at, reason: "is not an object or a function" });
}

function middlewareOf(value: unknown, { at }: At): readonly Middleware[] {
  if (value === undefined) return [];
  if (Array.isArray(value) && value.every((entry) => typeof entry === "function")) return value;
  refuse({ at, reason: "is not a list of functions" });
}

function checkKeys(value: Raw, { at, known, what, hint }: KeyCheck): void {
  for (const [key] of entries(value)) {
    if (known(key)) continue;
    const why = hint?.(key);
    refuse({ at, reason: `'${key}' is not ${what}${why ? `: ${why}` : ""}` });
  }
}

function record(value: unknown, { at }: At): Raw {
  return isObject(value) ? value : refuse({ at, reason: "is not an object" });
}

function entries(value: Raw): [string, unknown][] {
  return Object.entries(value).filter(([, entry]) => entry !== undefined);
}

function isObject(value: unknown): value is Raw {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isSchema(value: unknown): value is StandardSchemaV1 {
  return (typeof value === "object" || typeof value === "function") && value !== null
    ? "~standard" in value
    : false;
}

function refuse({ at, reason }: At & { reason: string }): never {
  throw new TypeError(`defineEndpoint: ${at ? `${at.slice(0, -1)}: ` : ""}${reason}`);
}
