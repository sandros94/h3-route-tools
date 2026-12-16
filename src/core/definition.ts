import type { StandardSchemaV1 } from "@standard-schema/spec";
import type { HTTPMethod, Middleware } from "h3";

import { METHOD_BY_KEY } from "./_internal/http-method.ts";
import { explainMediaTypeKey, isMediaTypeKey } from "./_internal/media-type.ts";
import { withoutUndefined } from "./_internal/object.ts";
import { REFUSALS } from "./_internal/refusals.ts";
import type {
  AnyEndpoint,
  BodyDescriptor,
  BodyParser,
  EndpointDefinition,
  EndpointRaw,
  MethodEndpointDefinition,
  MethodValidate,
  MultiEndpointDefinition,
  OpenAPIOperationOverride,
  OperationDefinition,
  RawMediaTypes,
  ResponseDescriptor,
  SharedValidate,
  SingleEndpointDefinition,
  StatusSchemas,
} from "./endpoint.ts";
import type { OperationObject } from "./openapi/types.ts";

const VERSION = 1;

const BODYLESS_METHODS: ReadonlySet<HTTPMethod> = new Set(["GET", "HEAD"]);

const METHOD_BY_NAME = new Map(
  Object.values(METHOD_BY_KEY).flatMap((method): [string, HTTPMethod][] => [
    [method, method],
    [method.toLowerCase(), method],
  ]),
);

const isSingleKey = createKeyPredicate<SingleEndpointDefinition>({
  method: true,
  decodeParams: true,
  validate: true,
  raw: true,
  middleware: true,
  openapi: true,
  handler: true,
});
const isSharedKey = createKeyPredicate<Omit<MultiEndpointDefinition, Lowercase<HTTPMethod>>>({
  decodeParams: true,
  validate: true,
  middleware: true,
  openapi: true,
});
const isMethodDefKey = createKeyPredicate<MethodEndpointDefinition>({
  validate: true,
  raw: true,
  middleware: true,
  openapi: true,
  handler: true,
});
const isMethodValidateKey = createKeyPredicate<MethodValidate>({
  query: true,
  headers: true,
  body: true,
  response: true,
  onError: true,
});
const isSharedValidateKey = createKeyPredicate<SharedValidate>({
  params: true,
  query: true,
  headers: true,
  response: true,
  onError: true,
});
const isBodyKey = createKeyPredicate<BodyDescriptor>({ schema: true, parse: true });
const isResponseKey = createKeyPredicate<ResponseDescriptor>({ headers: true, body: true });
const isRawKey = createKeyPredicate<EndpointRaw>({ body: true, response: true });
const isFixedOperationField = createKeyPredicate<OperationObject>({
  tags: true,
  summary: true,
  description: true,
  externalDocs: true,
  operationId: true,
  parameters: true,
  requestBody: true,
  responses: true,
  callbacks: true,
  deprecated: true,
  security: true,
  servers: true,
});

/**
 * The own property of an endpoint handler that holds its definition.
 *
 * @example
 * const isEndpoint = Object.hasOwn(handler, ENDPOINT_KEY);
 */
export const ENDPOINT_KEY = "~endpoint";

/**
 * Reads the definition of an endpoint. Returns `undefined` for anything else, such as a plain h3 handler or an endpoint of an incompatible h3-route-tools version. A value typed `any`, or cast to an endpoint, can still read as `undefined`.
 *
 * @example
 * const definition = getEndpointDefinition(route.handler);
 * if (definition) for (const method of definition.method ?? []) document(definition.operations[method]);
 */
export function getEndpointDefinition<TEndpoint extends AnyEndpoint>(
  handler: TEndpoint,
): TEndpoint["~endpoint"];
export function getEndpointDefinition(handler: unknown): EndpointDefinition | undefined;

export function getEndpointDefinition(handler: unknown): EndpointDefinition | undefined {
  if (typeof handler !== "function" || !Object.hasOwn(handler, ENDPOINT_KEY)) return undefined;

  const definition = (handler as Partial<Record<typeof ENDPOINT_KEY, UnknownRecord | null>>)[
    ENDPOINT_KEY
  ];

  // SAFETY: the versioned marker identifies the normalized definition across package copies.
  return definition?.version === VERSION
    ? (definition as unknown as EndpointDefinition)
    : undefined;
}

/**
 * Whether a key is a field of an OpenAPI 3.2 Operation Object: one of its fixed fields, or a specification extension (`x-*`).
 *
 * @example
 * isOperationField("operationId"); // true
 * isOperationField("operationID"); // false
 */
export function isOperationField(key: string): boolean {
  return isFixedOperationField(key) || key.startsWith("x-");
}

/**
 * Normalizes a `defineEndpoint` definition into frozen plain data. Throws a `TypeError` for a malformed definition.
 *
 * @example
 * const definition = parseEndpointDefinition({ method: "GET", handler: () => "ok" });
 */
export function parseEndpointDefinition(input: unknown): EndpointDefinition {
  const def = requireObject(input, { at: "" });

  if (def.handler !== undefined) {
    assertKnownKeys(def, { at: "", isKnownKey: isSingleKey, reason: "is not an endpoint key" });

    const names =
      typeof def.method === "string"
        ? [def.method]
        : Array.isArray(def.method)
          ? def.method
          : undefined;

    if (def.method !== undefined && !names) {
      refuse({ at: "method.", reason: "is not a method or a list of methods" });
    }

    if (names?.length === 0) refuse({ at: "method.", reason: "lists no method" });
    const methods =
      names &&
      Object.freeze(
        names.map(
          (name: unknown) =>
            (typeof name === "string" ? METHOD_BY_NAME.get(name) : undefined) ??
            refuse({ at: "method.", reason: `'${String(name)}' is not an HTTP method` }),
        ),
      );
    const repeated = methods?.find((method, index) => methods.indexOf(method) !== index);
    if (repeated) refuse({ at: "method.", reason: `lists '${repeated}' twice` });

    const topLevel: TopLevel = {
      params: undefined,
      query: undefined,
      headers: undefined,
      responses: {},
      onError: undefined,
      decodeParams: parseOptionalBoolean(def.decodeParams, { at: "decodeParams." }),
      openapi: [],
      middleware: [],
    };
    const operation = parseOperation(def, {
      at: "",
      isKnownKey: (key) => key === "params" || isMethodValidateKey(key),
      topLevel,
    });

    if (methods?.every((method) => BODYLESS_METHODS.has(method))) {
      assertBodyless(operation, { at: "" });
    }

    return Object.freeze({
      version: VERSION,
      form: "single",
      method: methods,
      operations: Object.freeze(
        Object.fromEntries((methods ?? ["*"]).map((method) => [method, operation])),
      ),
    });
  }

  assertKnownKeys(def, {
    at: "",
    isKnownKey: (key) => isSharedKey(key) || Object.hasOwn(METHOD_BY_KEY, key),
    reason: "is not an endpoint key",
  });

  const validate =
    def.validate === undefined ? {} : requireObject(def.validate, { at: "validate." });
  assertKnownKeys(validate, {
    at: "validate.",
    isKnownKey: isSharedValidateKey,
    reason: REFUSALS.sharedValidateKey,
  });
  const topLevel: TopLevel = {
    params: parseOptionalSchema(validate.params, { at: "validate.params." }),
    query: parseOptionalSchema(validate.query, { at: "validate.query." }),
    headers: parseOptionalSchema(validate.headers, { at: "validate.headers." }),
    responses: parseResponses(validate.response, { at: "validate.response." }),
    onError: parseOptionalFunction(validate.onError, { at: "validate.onError." }),
    decodeParams: parseOptionalBoolean(def.decodeParams, { at: "decodeParams." }),
    openapi: parseOpenAPIOverrides(def.openapi, { at: "openapi." }),
    middleware: parseMiddleware(def.middleware, { at: "middleware." }),
  };

  const operations: Partial<Record<HTTPMethod, OperationDefinition>> = {};
  for (const [key, entry] of toDefinedEntries(def)) {
    if (!Object.hasOwn(METHOD_BY_KEY, key)) continue;
    const method = METHOD_BY_KEY[key as keyof typeof METHOD_BY_KEY];
    const at = `${key}.`;
    const methodDef = requireObject(entry, { at });
    assertKnownKeys(methodDef, {
      at,
      isKnownKey: isMethodDefKey,
      reason: "is not an endpoint key",
    });

    operations[method] = parseOperation(methodDef, {
      at,
      isKnownKey: isMethodValidateKey,
      topLevel,
    });
    if (BODYLESS_METHODS.has(method)) assertBodyless(operations[method], { at });
  }

  const methods = Object.keys(operations) as HTTPMethod[];
  if (methods.length === 0) refuse({ at: "", reason: "declares no method" });

  return Object.freeze({
    version: VERSION,
    form: "multi",
    method: Object.freeze(methods),
    operations: Object.freeze(operations),
  });
}

// #region internal

type UnknownRecord = { readonly [key: string]: unknown };

/** The values every operation of an endpoint takes from its top level, under its own. */
interface TopLevel {
  readonly params: StandardSchemaV1 | undefined;
  readonly query: StandardSchemaV1 | undefined;
  readonly headers: StandardSchemaV1 | undefined;
  readonly responses: ResponseSchemas;
  readonly onError: Function | undefined;
  readonly decodeParams: boolean | undefined;
  readonly openapi: readonly OpenAPIOperationOverride[];
  readonly middleware: readonly Middleware[];
}

/** The body and the headers schemas of `validate.response`, each keyed by status. */
interface ResponseSchemas {
  readonly response?: StatusSchemas;
  readonly responseHeaders?: StatusSchemas;
}

interface ParseOptions {
  readonly at: string;
}

interface KnownKeysOptions extends ParseOptions {
  readonly isKnownKey: (key: string) => boolean;
  /** Why a key is refused, after the quoted key. */
  readonly reason: string;
  readonly explain?: (key: string) => string | undefined;
}

type KeyList<T> = { readonly [K in keyof Required<T>]: true };

function createKeyPredicate<T>(keys: KeyList<T>): (key: string) => boolean {
  return (key) => Object.hasOwn(keys, key);
}

function parseOperation(
  def: UnknownRecord,
  {
    at,
    isKnownKey,
    topLevel,
  }: ParseOptions & { isKnownKey: (key: string) => boolean; topLevel: TopLevel },
): OperationDefinition {
  if (typeof def.handler !== "function")
    refuse({ at: `${at}handler.`, reason: "is not a function" });

  const validateAt = `${at}validate.`;
  const validate =
    def.validate === undefined ? {} : requireObject(def.validate, { at: validateAt });
  assertKnownKeys(validate, { at: validateAt, isKnownKey, reason: REFUSALS.validateKey });

  const params =
    parseOptionalSchema(validate.params, { at: `${validateAt}params.` }) ?? topLevel.params;
  const query =
    parseOptionalSchema(validate.query, { at: `${validateAt}query.` }) ?? topLevel.query;
  const headers =
    parseOptionalSchema(validate.headers, { at: `${validateAt}headers.` }) ?? topLevel.headers;
  const parsers: Record<string, BodyParser> = {};
  const body =
    validate.body === undefined
      ? undefined
      : isSchema(validate.body)
        ? Object.freeze({ "application/json": validate.body })
        : parseRecord(validate.body, {
            at: `${validateAt}body.`,
            isKnownKey: isMediaTypeKey,
            reason: REFUSALS.mediaType,
            explain: explainMediaTypeKey,
            parseEntry(entry, { at, key }) {
              if (isSchema(entry)) return entry;
              const descriptor = requireObject(entry, { at });
              assertKnownKeys(descriptor, { at, isKnownKey: isBodyKey, reason: REFUSALS.bodyKey });
              const schema = requireSchema(descriptor.schema, { at: `${at}schema.` });
              const { parse } = descriptor;
              if (typeof parse !== "function")
                refuse({ at: `${at}parse.`, reason: "is not a function" });
              parsers[key] = parse as BodyParser;
              return schema;
            },
          });

  const own = parseResponses(validate.response, { at: `${validateAt}response.` });
  const owned = new Set([
    ...Object.keys(own.response ?? {}),
    ...Object.keys(own.responseHeaders ?? {}),
  ]);

  // A status the method declares replaces the shared one whole.
  const mergeStatuses = (shared: StatusSchemas | undefined, over: StatusSchemas | undefined) => {
    if (!shared) return over;
    const kept = Object.entries(shared).filter(([status]) => !owned.has(status));
    return Object.freeze({ ...Object.fromEntries(kept), ...over });
  };

  const rawAt = `${at}raw.`;
  const rawDef = def.raw === undefined ? undefined : requireObject(def.raw, { at: rawAt });
  if (rawDef) assertKnownKeys(rawDef, { at: rawAt, isKnownKey: isRawKey, reason: REFUSALS.rawKey });
  const raw =
    rawDef &&
    Object.freeze(
      withoutUndefined({
        body:
          rawDef.body === undefined
            ? undefined
            : parseRawMediaTypes(rawDef.body, { at: `${rawAt}body.` }),
        response:
          rawDef.response === undefined
            ? undefined
            : parseRecord(rawDef.response, {
                at: `${rawAt}response.`,
                isKnownKey: isStatusKey,
                reason: REFUSALS.statusCode,
                parseEntry: parseRawMediaTypes,
              }),
      }),
    );

  return Object.freeze(
    withoutUndefined({
      params,
      decodeParams: topLevel.decodeParams,
      query,
      headers,
      body,
      bodyParsers: Object.keys(parsers).length ? Object.freeze(parsers) : undefined,
      response: mergeStatuses(topLevel.responses.response, own.response),
      responseHeaders: mergeStatuses(topLevel.responses.responseHeaders, own.responseHeaders),
      raw,
      onError:
        parseOptionalFunction(validate.onError, { at: `${validateAt}onError.` }) ??
        topLevel.onError,
      openapi: Object.freeze([
        ...topLevel.openapi,
        ...parseOpenAPIOverrides(def.openapi, { at: `${at}openapi.` }),
      ]),
      middleware: Object.freeze([
        ...topLevel.middleware,
        ...parseMiddleware(def.middleware, { at: `${at}middleware.` }),
      ]),
      handler: def.handler,
    }),
  ) as OperationDefinition;
}

/** Refuses a body on an operation answering only methods Fetch sends no body with. */
function assertBodyless({ body, raw }: OperationDefinition, { at }: ParseOptions): void {
  if (body) refuse({ at: `${at}validate.body.`, reason: REFUSALS.bodyless });
  if (raw?.body) refuse({ at: `${at}raw.body.`, reason: REFUSALS.bodyless });
}

/**
 * Splits `validate.response` into its body and headers schemas. A status maps to a body schema, or to a `{ headers, body }` descriptor told apart by `~standard`. A descriptor without `body` declares no body schema for its status.
 */
function parseResponses(value: unknown, { at }: ParseOptions): ResponseSchemas {
  if (value === undefined) return {};
  if (isSchema(value)) return { response: Object.freeze({ 200: value }) };

  const statuses = parseRecord(value, {
    at,
    isKnownKey: isStatusKey,
    reason: REFUSALS.statusCode,
    parseEntry: (entry, { at: statusAt }): ResponseDescriptor => {
      if (isSchema(entry)) return { body: entry };
      if (!isObject(entry))
        refuse({ at: statusAt, reason: "is not a Standard Schema or a { headers, body } object" });
      assertKnownKeys(entry, {
        at: statusAt,
        isKnownKey: isResponseKey,
        reason: REFUSALS.responseKey,
      });

      const headers = parseOptionalSchema(entry.headers, { at: `${statusAt}headers.` });
      const body = parseOptionalSchema(entry.body, { at: `${statusAt}body.` });
      if (!headers && !body) refuse({ at: statusAt, reason: REFUSALS.emptyDescriptor });

      return withoutUndefined({ headers, body });
    },
  });

  const response: Record<string, StandardSchemaV1> = {};
  const responseHeaders: Record<string, StandardSchemaV1> = {};
  for (const [status, { headers, body }] of Object.entries(statuses)) {
    if (body) response[status] = body;
    if (headers) responseHeaders[status] = headers;
  }

  return withoutUndefined({
    response: Object.freeze(response),
    responseHeaders:
      Object.keys(responseHeaders).length > 0 ? Object.freeze(responseHeaders) : undefined,
  });
}

function parseRawMediaTypes(value: unknown, { at }: ParseOptions): RawMediaTypes {
  return parseRecord(value, {
    at,
    isKnownKey: isMediaTypeKey,
    reason: REFUSALS.mediaType,
    explain: explainMediaTypeKey,
    parseEntry: (entry, { at: entryAt }) =>
      entry === true || isObject(entry)
        ? entry
        : refuse({ at: entryAt, reason: "is not true or a JSON Schema" }),
  }) as RawMediaTypes;
}

function parseRecord<T>(
  value: unknown,
  {
    parseEntry,
    ...check
  }: KnownKeysOptions & {
    parseEntry: (entry: unknown, options: ParseOptions & { key: string }) => T;
  },
): Readonly<Record<string, T>> {
  const record = requireObject(value, { at: check.at });
  assertKnownKeys(record, check);
  return Object.freeze(
    Object.fromEntries(
      toDefinedEntries(record).map(([key, entry]) => [
        key,
        parseEntry(entry, { at: `${check.at}${key}.`, key }),
      ]),
    ),
  );
}

function requireSchema(value: unknown, { at }: ParseOptions): StandardSchemaV1 {
  return isSchema(value) ? value : refuse({ at, reason: "is not a Standard Schema" });
}

function parseOptionalSchema(value: unknown, options: ParseOptions): StandardSchemaV1 | undefined {
  return value === undefined ? undefined : requireSchema(value, options);
}

function parseOptionalBoolean(value: unknown, { at }: ParseOptions): boolean | undefined {
  if (value === undefined || typeof value === "boolean") return value;
  refuse({ at, reason: "is not a boolean" });
}

function parseOptionalFunction(value: unknown, { at }: ParseOptions): Function | undefined {
  if (value === undefined || typeof value === "function") return value;
  refuse({ at, reason: "is not a function" });
}

function parseOpenAPIOverrides(
  value: unknown,
  { at }: ParseOptions,
): readonly OpenAPIOperationOverride[] {
  if (value === undefined) return [];
  if (typeof value === "function") return [value as OpenAPIOperationOverride];
  if (!isObject(value)) refuse({ at, reason: "is not an object or a function" });
  assertKnownKeys(value, {
    at,
    isKnownKey: isOperationField,
    reason: "is not an Operation Object field",
  });

  return [value as OpenAPIOperationOverride];
}

function parseMiddleware(value: unknown, { at }: ParseOptions): readonly Middleware[] {
  if (value === undefined) return [];
  if (Array.isArray(value) && value.every((entry) => typeof entry === "function")) return value;
  refuse({ at, reason: "is not a list of functions" });
}

function assertKnownKeys(
  value: UnknownRecord,
  { at, isKnownKey, reason, explain }: KnownKeysOptions,
): void {
  for (const [key] of toDefinedEntries(value)) {
    if (isKnownKey(key)) continue;
    const explanation = explain?.(key);
    const detail = explanation ? `: ${explanation}` : "";

    refuse({ at, reason: `'${key}' ${reason}${detail}` });
  }
}

function requireObject(value: unknown, { at }: ParseOptions): UnknownRecord {
  return isObject(value) ? value : refuse({ at, reason: "is not an object" });
}

function toDefinedEntries(value: UnknownRecord): [string, unknown][] {
  return Object.entries(value).filter(([, entry]) => entry !== undefined);
}

function isStatusKey(key: string): boolean {
  return /^[1-5]\d\d$/.test(key);
}

function isObject(value: unknown): value is UnknownRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isSchema(value: unknown): value is StandardSchemaV1 {
  return (typeof value === "object" || typeof value === "function") && value !== null
    ? "~standard" in value
    : false;
}

function refuse({ at, reason }: ParseOptions & { reason: string }): never {
  const field = at ? `${at.slice(0, -1)}: ` : "";

  throw new TypeError(`defineEndpoint: ${field}${reason}`);
}

// #endregion
