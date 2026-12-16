import type { StandardSchemaV1 } from "@standard-schema/spec";
import { getQuery, getRouterParams, readBody } from "h3";
import type {
  ErrorDetails,
  EventHandler,
  EventHandlerRequest,
  EventHandlerWithFetch,
  H3Event,
  H3EventContext,
  HTTPMethod,
  HTTPResponse,
  Middleware,
} from "h3";

import { createEndpointHandler } from "./_internal/dispatch.ts";
import type { IsToken, JSONMediaType } from "./_internal/media-type.ts";
import { createRecord } from "./_internal/object.ts";
import type { REFUSALS } from "./_internal/refusals.ts";
import { shouldDecodeParams } from "./_internal/route-meta.ts";
import type {
  ConstCompatible,
  Flat,
  InputOf,
  MaybePromise,
  OutputOf,
  UnknownKeys,
  ValuesOf,
  Writable,
} from "./_internal/types.ts";
import type { ValidationSource } from "./_internal/validation.ts";
import { parseEndpointDefinition } from "./definition.ts";
import type { JSONSchemaDocument } from "./openapi/json-schema.ts";
import type { OperationPatch } from "./openapi/merge.ts";
import type { OperationObject } from "./openapi/types.ts";
import type {
  ClientInput,
  ErrorWire,
  InvalidBodyErrorWire,
  ResponseWire,
  StringQuery,
  TypedFormData,
  TypedSearchParams,
  ValidationErrorWire,
} from "./wire.ts";

/**
 * A media type or range without parameters, as `body` and `raw` keys take it.
 *
 * @example
 * const type: MediaType = "application/merge-patch+json";
 */
export type MediaType = `${string}/${string}`;

/**
 * Reads an untrusted body before schema validation. The parser owns the native request stream.
 *
 * @example
 * const readText: BodyParser<string> = (req) => req.text();
 */
export type BodyParser<TInput = unknown> = (req: Request, event: H3Event) => MaybePromise<TInput>;

/** A media type with a custom parser. Clients use the schema's input, never the parser's return type. */
export interface BodyDescriptor {
  readonly schema: Schema;
  readonly parse: BodyParser;
}

/**
 * Body schemas keyed by media type.
 *
 * @example
 * const body: MediaTypeSchemas = { "application/json": Issue, "multipart/form-data": Upload };
 */
export type MediaTypeSchemas = { readonly [mediaType: MediaType]: Schema };

/**
 * Response schemas keyed by status code.
 *
 * @example
 * const response: StatusSchemas = { 200: Issue, 404: NotFound };
 */
export type StatusSchemas = { readonly [status: number]: Schema };

/**
 * One status of `validate.response` with headers. `headers` validates the headers sent with the status, by lowercase name, with `set-cookie` as a list. `body` validates the body as a bare schema does.
 *
 * Without `body`, the status takes a `Response`, a `ReadableStream` or a `Blob`, never a plain value. Use `body: z.unknown()` to accept any body, or `body: z.never()` to accept none.
 *
 * @example
 * const found: ResponseDescriptor = { headers: z.object({ location: z.string().min(1) }) };
 */
export interface ResponseDescriptor {
  headers?: Schema;
  body?: Schema;
}

/**
 * Responses keyed by status code: a body schema or a {@link ResponseDescriptor}.
 *
 * @example
 * const response: StatusResponses = { 200: Issue, 302: { headers: Redirect } };
 */
export type StatusResponses = { readonly [status: number]: Schema | ResponseDescriptor };

/**
 * Chooses the client error when a request schema reports issues. Runs synchronously with the failed request part as `source`. Exceptions bypass this hook.
 *
 * Return an `HTTPError` to keep it unchanged, or supply public error details instead of the default `400`.
 *
 * @example
 * const onError: ValidationErrorHook = ({ source }) => ({ status: 422, data: { source } });
 */
export type ValidationErrorHook = (
  result: StandardSchemaV1.FailureResult & {
    source: ValidationSource;
    /** @deprecated Use `source`. */
    _source: ValidationSource;
  },
) => ErrorDetails;

/**
 * The schemas of one method in a multi-method endpoint. A bare `body` schema means `application/json`, and a bare `response` schema means status `200`.
 *
 * @example
 * const validate: MethodValidate = { query: ListQuery, response: { 200: IssueList, 400: Problem } };
 */
export interface MethodValidate {
  query?: Schema;
  headers?: Schema;
  body?: Schema | { readonly [mediaType: MediaType]: Schema | BodyDescriptor };
  response?: Schema | StatusResponses;
  onError?: ValidationErrorHook;
}

/**
 * The schemas of a single-form endpoint: {@link MethodValidate} plus the route `params`.
 *
 * @example
 * const validate: EndpointValidate = { params: IssueParams, body: NewIssue, response: Issue };
 */
export interface EndpointValidate extends MethodValidate {
  params?: Schema;
}

/**
 * The schemas every method of a multi-method endpoint shares: {@link EndpointValidate} without `body`. A method's own `query`, `headers` or `onError` replaces the shared one. Its `response` statuses replace the shared statuses they repeat. A bare `response` schema means status `200`.
 *
 * @example
 * const validate: SharedValidate = { params: IssueParams, response: { 404: NotFound } };
 */
export type SharedValidate = Omit<EndpointValidate, "body">;

/**
 * The media types of a raw body, each `true` or a JSON Schema documenting it. For a sequential media type, such as `application/x-ndjson` or `text/event-stream`, the schema documents one item. For any other, it documents the whole body.
 *
 * @example
 * const media: RawMediaTypes = { "application/x-ndjson": z.toJSONSchema(Click), "application/pdf": true };
 */
export type RawMediaTypes = { readonly [mediaType: MediaType]: true | JSONSchemaDocument };

/**
 * The request bodies and response statuses sent raw, by media type, never validated. Read a raw request body with `arrayBuffer()`, `bytes()`, `blob()` or `body`. Return a `Response` or a stream for a raw status.
 *
 * @example
 * const raw: EndpointRaw = { body: { "image/*": true }, response: { 200: { "text/event-stream": true } } };
 */
export interface EndpointRaw {
  body?: RawMediaTypes;
  response?: { readonly [status: number]: RawMediaTypes };
}

/**
 * The `openapi` field: an object to merge into the generated operation, where `undefined` removes a field. It can also be a function that receives the generated operation and returns the final one.
 *
 * @example
 * const openapi: OpenAPIOperationOverride = (generated) => ({ ...generated, deprecated: true });
 */
export type OpenAPIOperationOverride =
  | OperationPatch
  | ((generated: OperationObject) => OperationObject);

/**
 * One HTTP method, in uppercase or lowercase.
 *
 * @example
 * const method: MethodName = "get";
 */
export type MethodName = HTTPMethod | Lowercase<HTTPMethod>;

/**
 * The `method` field: one method, or a non-empty list of methods sharing one contract.
 *
 * @example
 * const method: EndpointMethod = ["GET", "query"];
 */
export type EndpointMethod = MethodName | readonly [MethodName, ...MethodName[]];

/**
 * The parts an endpoint can validate. Only declared parts are present.
 */
export interface ValidatedInput {
  params?: unknown;
  query?: unknown;
  headers?: unknown;
  body?: () => Promise<unknown>;
}

/**
 * The validated OUTPUT of the `params`, `query` and `headers` schemas, and a `body` reader resolving to the OUTPUT of the body schema the request matched.
 *
 * @example
 * type Parts = ValidatedOutput<{ params: typeof IssueParams }>; // { params: { id: number } }
 * type Body = ValidatedOutput<{ body: typeof NewIssue }>; // { body: () => Promise<{ title: string }> }
 */
export type ValidatedOutput<TValidate> = {
  -readonly [
    K in keyof TValidate as K extends "params" | "query" | "headers" | "body" ? K : never
  ]-?: K extends "body"
    ? () => Promise<OutputOf<ValuesOf<BodySchemas<Exclude<TValidate[K], undefined>>>>>
    : OutputOf<Exclude<TValidate[K], undefined>>;
};

/**
 * An h3 event with validated application data separate from the native request and router state.
 *
 * @example
 * const authorize = (event: ValidatedEvent<{ params: { id: number } }>) => check(event.validated.params.id);
 */
export type ValidatedEvent<T extends ValidatedInput = ValidatedInput> = H3Event & {
  readonly validated: T;
};

/** The event a handler receives, inferred from the operation's validation schemas. */
export type EndpointEvent<TValidate extends EndpointValidate = {}> = TValidate extends unknown
  ? ValidatedEvent<Flat<ValidatedOutput<TValidate>>>
  : never;

/** An h3 middleware running after validation, with a lazy body reader when declared. */
export type EndpointMiddleware<TEvent extends H3Event = ValidatedEvent> = (
  event: TEvent,
  next: Parameters<Middleware>[1],
) => ReturnType<Middleware>;

/**
 * What a handler may return. For a declared status, it is the INPUT of the status's response schema, a bare schema declaring status `200`. For a status without a schema or without a body, it is a `Response`, an h3 `HTTPResponse`, a `ReadableStream` or a `Blob`. Without a response schema, or for a raw status, it is anything.
 *
 * The INPUT is validated at runtime, and its OUTPUT is sent. A plain value for an undeclared status is refused, and a `Response` without body is validated as `null`.
 *
 * @example
 * type Return = HandlerReturn<{ response: typeof Issue }, {}>;
 */
export type HandlerReturn<TValidate, TRaw> =
  HasRawResponse<TRaw> extends true
    ? unknown
    : TValidate extends { response: infer Rs }
      ? MaybePromise<ResponseInput<Rs>>
      : unknown;

/**
 * A single-form endpoint definition.
 *
 * @example
 * const def: SingleEndpointDefinition = { method: "GET", handler: () => "ok" };
 */
export interface SingleEndpointDefinition<
  TValidate extends EndpointValidate = EndpointValidate,
  TMethod extends EndpointMethod | undefined = EndpointMethod | undefined,
  TRaw extends EndpointRaw = EndpointRaw,
  TReturn = unknown,
> {
  method?: TMethod & CheckMethod<TMethod>;
  /**
   * Passes `validate.params` the route params decoded once, as h3's `getRouterParams(event, { decode: true })` reads them. An encoded `/` or `\` stays encoded. Defaults to `false`: the raw params, as `getRouterParams(event)` reads them.
   */
  decodeParams?: boolean;
  validate?: TValidate &
    CheckValidate<TValidate, EndpointValidate> &
    CheckBodyless<TValidate, TMethod> &
    Pick<EndpointValidate, "onError" | "body">;
  raw?: TRaw & CheckRaw<TRaw> & CheckBodyless<TRaw, TMethod>;
  /**
   * Runs after the method, media type, params, query and headers checks. Returning a value skips the handler and response validation.
   */
  middleware?: EndpointMiddleware<EndpointEvent<NoInfer<TValidate>>>[];
  openapi?: OpenAPIOperationOverride;
  handler: (event: EndpointEvent<TValidate>) => TReturn;
}

/** @deprecated Use {@link SingleEndpointDefinition}. */
export type SingleEndpointDef<
  TValidate extends EndpointValidate = EndpointValidate,
  TMethod extends EndpointMethod | undefined = EndpointMethod | undefined,
  TRaw extends EndpointRaw = EndpointRaw,
  TReturn = unknown,
> = SingleEndpointDefinition<TValidate, TMethod, TRaw, TReturn>;

/**
 * The schemas of one method of a multi-method endpoint: its own over the shared ones, as {@link SharedValidate} describes.
 *
 * @example
 * type Get = MergedValidate<{ params: typeof IssueParams }, { query: typeof ListQuery }>;
 */
export type MergedValidate<TShared, TOwn> = Omit<TShared, keyof TOwn | "response"> &
  Omit<TOwn, "response"> &
  MergedResponse<TShared, TOwn>;

/**
 * One method of a multi-form endpoint. Its schemas apply over the endpoint's shared ones.
 *
 * @example
 * const get: MethodEndpointDefinition = { validate: { query: ListQuery }, handler: () => [] };
 */
export interface MethodEndpointDefinition<
  TValidate extends MethodValidate = MethodValidate,
  TRaw extends EndpointRaw = EndpointRaw,
  TReturn = unknown,
  TShared extends SharedValidate = SharedValidate,
> {
  validate?: TValidate &
    CheckValidate<TValidate, MethodValidate> &
    Pick<MethodValidate, "onError" | "body">;
  raw?: TRaw & CheckRaw<TRaw>;
  /**
   * Runs after shared middleware with the same validated parts and lazy body reader. Returning a value skips the handler and response validation.
   */
  middleware?: EndpointMiddleware<
    EndpointEvent<MergedValidate<NoInfer<TShared>, NoInfer<TValidate>>>
  >[];
  openapi?: OpenAPIOperationOverride;
  handler: (event: EndpointEvent<MergedValidate<TShared, TValidate>>) => TReturn;
}

/** @deprecated Use {@link MethodEndpointDefinition}. */
export type MethodEndpointDef<
  TValidate extends MethodValidate = MethodValidate,
  TRaw extends EndpointRaw = EndpointRaw,
  TReturn = unknown,
  TShared extends SharedValidate = SharedValidate,
> = MethodEndpointDefinition<TValidate, TRaw, TReturn, TShared>;

/**
 * The declared types of one operation: its schemas, route `params` included, its raw bodies and statuses, and its handler return.
 *
 * @example
 * type Get = OperationTypes<{ query: typeof ListQuery }, {}, Issue[]>;
 */
export interface OperationTypes<
  TValidate = EndpointValidate,
  TRaw = EndpointRaw,
  TReturn = unknown,
> {
  readonly validate: TValidate;
  readonly raw: TRaw;
  readonly return: TReturn;
}

/**
 * Operations keyed by method, or by `"*"` for an endpoint answering every method.
 *
 * @example
 * type Ops = OperationMap; // { GET?: OperationTypes; "*"?: OperationTypes; ... }
 */
export type OperationMap = { readonly [M in HTTPMethod | "*"]?: OperationTypes };

/**
 * Which `defineEndpoint` form produced an endpoint.
 *
 * @example
 * const form: EndpointForm = "single";
 */
export type EndpointForm = "single" | "multi";

/**
 * The type-only payload of an endpoint: its form, its operations and their wire contracts. It is never set at runtime.
 *
 * @example
 * type Ops = NonNullable<(typeof endpoint)["~endpoint"]["~types"]>["operations"];
 * type Wire = NonNullable<(typeof endpoint)["~endpoint"]["~types"]>["wire"];
 */
export interface EndpointTypes<
  TOperations extends OperationMap = OperationMap,
  TForm extends EndpointForm = EndpointForm,
> {
  readonly form: TForm;
  readonly operations: TOperations;
  readonly wire: EndpointWire<TOperations>;
}

/**
 * One operation of an endpoint, normalized:
 *
 * - A bare `body` is keyed by `application/json`, and a bare `response` by status `200`.
 * - The shared schemas of a multi-form endpoint are merged into each method's own.
 * - `openapi` and `middleware` are layered outermost first, the top level before the method.
 * - `decodeParams` is the top-level value, unset when not set.
 * - `handler` is the operation's own handler, without validation.
 *
 * @example
 * const { body, response, openapi } = getEndpointDefinition(createIssue).operations.POST;
 */
export interface OperationDefinition extends Readonly<
  Pick<EndpointValidate, "params" | "query" | "headers" | "onError"> &
    Pick<SingleEndpointDefinition, "decodeParams">
> {
  readonly body?: MediaTypeSchemas;
  /** Custom readers of the normalized schemas, keyed by their declared media types. */
  readonly bodyParsers?: Readonly<Record<MediaType, BodyParser>>;
  readonly response?: StatusSchemas;
  /** The response headers schema of each status, validated against the headers sent with it. */
  readonly responseHeaders?: StatusSchemas;
  readonly raw?: Readonly<EndpointRaw>;
  readonly openapi: readonly OpenAPIOperationOverride[];
  readonly middleware: readonly Middleware[];
  readonly handler: EventHandler;
}

/**
 * What an endpoint exposes under its `~endpoint` key, as frozen plain data. The values it was given, such as schemas, JSON Schemas, `openapi` overrides and functions, are kept as they are. `method` lists the methods it answers, `undefined` for every method. `operations` is keyed by method, or by `"*"` for every method.
 *
 * @example
 * const { form, method, operations } = getEndpointDefinition(issues);
 */
export interface EndpointDefinition<
  TOperations extends OperationMap = OperationMap,
  TForm extends EndpointForm = EndpointForm,
  TMethod extends readonly HTTPMethod[] | undefined = DefinitionMethod<TOperations>,
> {
  readonly "version": 1;
  readonly "form": TForm;
  readonly "method": TMethod;
  readonly "operations": { readonly [M in keyof TOperations]: OperationDefinition };
  readonly "~types"?: EndpointTypes<TOperations, TForm>;
}

/**
 * The wire contract of one operation, as this library's client sends and receives it:
 *
 * - `params`, `query`, `headers` and `body`: the client inputs, `unknown` when undeclared. `body` is keyed by media type.
 * - `response`: the body the client receives for each status, or `default` without a response schema.
 * - `errors`: the errors the endpoint answers on its own. That is a `400` for a request failing its schemas or with an unreadable body, or the status `onError` returns instead. A body of an undeclared media type gets a `415`, and a `Content-Type` that is no media type a `422`.
 *
 * @example
 * type Get = OperationWire<Operations["GET"]>;
 * const query: Get["query"] = { limit: 10 };
 */
export type OperationWire<TOperation> =
  TOperation extends OperationTypes<infer V, infer St, infer R>
    ? {
        params: ClientInput<PartInput<V, "params">, "path">;
        query: ClientInput<PartInput<V, "query">, "query">;
        headers: ClientInput<PartInput<V, "headers">, "headers">;
        body: BodyInput<V, St>;
        response: Flat<MergedStatuses<SchemaWires<V, R>, RawWires<St>>>;
        errors: Flat<ImplicitErrors<V, St>>;
      }
    : never;

/**
 * The wire contract of every operation of an endpoint, keyed like its operations.
 *
 * @example
 * type Wire = EndpointWire<Operations>; // { GET: OperationWire<...>; POST: ... }
 */
export type EndpointWire<TOperations extends OperationMap> = {
  [M in keyof TOperations]: OperationWire<NonNullable<TOperations[M]>>;
};

/**
 * The request stock clients, such as Nuxt's `$fetch` and fetchdts, read from an endpoint. That is the JSON body input, a string-only query and the headers input, each a union over methods.
 *
 * @example
 * type Req = EndpointClientRequest<Operations>;
 */
export type EndpointClientRequest<TOperations extends OperationMap> = {
  body: ClientRequests<TOperations>["body"];
  query: ClientRequests<TOperations>["query"];
  headers: ClientRequests<TOperations>["headers"];
};

/**
 * The response body of an endpoint before serialization. That is the OUTPUT of each status's response schema, each raw status's body by media type, or the handler return without a response schema.
 *
 * @example
 * type Res = EndpointResponse<Operations>;
 */
export type EndpointResponse<TOperations extends OperationMap> = {
  [M in keyof TOperations]-?: ValuesOf<Responses<NonNullable<TOperations[M]>>>;
}[keyof TOperations];

/**
 * An endpoint: an h3 handler that carries its operation types.
 *
 * @example
 * const app = new H3().get("/issues", endpoint satisfies Endpoint<OperationMap>);
 */
export type Endpoint<
  TOperations extends OperationMap,
  TForm extends EndpointForm = EndpointForm,
> = EventHandlerWithFetch<EndpointClientRequest<TOperations>, EndpointResponse<TOperations>> & {
  readonly "~endpoint": EndpointDefinition<TOperations, TForm>;
};

/**
 * Any endpoint returned by {@link defineEndpoint}.
 *
 * @example
 * const endpoints: AnyEndpoint[] = [listIssues, getIssue];
 */
export type AnyEndpoint = EventHandlerWithFetch<any, any> & {
  readonly "~endpoint": EndpointDefinition;
};

/**
 * A multi-form endpoint definition: the schemas its methods share, then one definition per method.
 *
 * @example
 * const def = { validate: { params: IssueParams }, get: { handler: () => issue }, delete: { handler: remove } };
 */
export interface MultiEndpointDefinition<
  TSharedValidate extends SharedValidate = SharedValidate,
  TGetValidate extends MethodValidate = MethodValidate,
  TGetRaw extends EndpointRaw = EndpointRaw,
  TGetReturn = unknown,
  THeadValidate extends MethodValidate = MethodValidate,
  THeadRaw extends EndpointRaw = EndpointRaw,
  THeadReturn = unknown,
  TPatchValidate extends MethodValidate = MethodValidate,
  TPatchRaw extends EndpointRaw = EndpointRaw,
  TPatchReturn = unknown,
  TPostValidate extends MethodValidate = MethodValidate,
  TPostRaw extends EndpointRaw = EndpointRaw,
  TPostReturn = unknown,
  TPutValidate extends MethodValidate = MethodValidate,
  TPutRaw extends EndpointRaw = EndpointRaw,
  TPutReturn = unknown,
  TDeleteValidate extends MethodValidate = MethodValidate,
  TDeleteRaw extends EndpointRaw = EndpointRaw,
  TDeleteReturn = unknown,
  TConnectValidate extends MethodValidate = MethodValidate,
  TConnectRaw extends EndpointRaw = EndpointRaw,
  TConnectReturn = unknown,
  TOptionsValidate extends MethodValidate = MethodValidate,
  TOptionsRaw extends EndpointRaw = EndpointRaw,
  TOptionsReturn = unknown,
  TTraceValidate extends MethodValidate = MethodValidate,
  TTraceRaw extends EndpointRaw = EndpointRaw,
  TTraceReturn = unknown,
  TQueryValidate extends MethodValidate = MethodValidate,
  TQueryRaw extends EndpointRaw = EndpointRaw,
  TQueryReturn = unknown,
  TKeys extends PropertyKey = Lowercase<HTTPMethod>,
> {
  /**
   * Passes every method's params schema the route params decoded once, as h3's `getRouterParams(event, { decode: true })` reads them. An encoded `/` or `\` stays encoded. Defaults to `false`: the raw params, as `getRouterParams(event)` reads them.
   */
  decodeParams?: boolean;
  validate?: TSharedValidate &
    CheckValidate<TSharedValidate, SharedValidate, Refusal<"sharedValidateKey">> &
    Pick<SharedValidate, "onError">;
  /**
   * Runs after validation, before the selected method's middleware. Narrow the union of methods' validated parts before reading one only some declare.
   */
  middleware?: EndpointMiddleware<
    SharedEvent<
      TSharedValidate,
      {
        get: TGetValidate;
        head: THeadValidate;
        patch: TPatchValidate;
        post: TPostValidate;
        put: TPutValidate;
        delete: TDeleteValidate;
        connect: TConnectValidate;
        options: TOptionsValidate;
        trace: TTraceValidate;
        query: TQueryValidate;
      },
      TKeys
    >
  >[];
  openapi?: OpenAPIOperationOverride;
  get?: MethodEndpointDefinition<TGetValidate, TGetRaw, TGetReturn, TSharedValidate> &
    BodylessDef<TGetValidate, TGetRaw>;
  head?: MethodEndpointDefinition<THeadValidate, THeadRaw, THeadReturn, TSharedValidate> &
    BodylessDef<THeadValidate, THeadRaw>;
  patch?: MethodEndpointDefinition<TPatchValidate, TPatchRaw, TPatchReturn, TSharedValidate>;
  post?: MethodEndpointDefinition<TPostValidate, TPostRaw, TPostReturn, TSharedValidate>;
  put?: MethodEndpointDefinition<TPutValidate, TPutRaw, TPutReturn, TSharedValidate>;
  delete?: MethodEndpointDefinition<TDeleteValidate, TDeleteRaw, TDeleteReturn, TSharedValidate>;
  connect?: MethodEndpointDefinition<
    TConnectValidate,
    TConnectRaw,
    TConnectReturn,
    TSharedValidate
  >;
  options?: MethodEndpointDefinition<
    TOptionsValidate,
    TOptionsRaw,
    TOptionsReturn,
    TSharedValidate
  >;
  trace?: MethodEndpointDefinition<TTraceValidate, TTraceRaw, TTraceReturn, TSharedValidate>;
  query?: MethodEndpointDefinition<TQueryValidate, TQueryRaw, TQueryReturn, TSharedValidate>;
}

/** @deprecated Use {@link MultiEndpointDefinition}. */
export type MultiEndpointDef<
  TSharedValidate extends SharedValidate = SharedValidate,
  TGetValidate extends MethodValidate = MethodValidate,
  TGetRaw extends EndpointRaw = EndpointRaw,
  TGetReturn = unknown,
  THeadValidate extends MethodValidate = MethodValidate,
  THeadRaw extends EndpointRaw = EndpointRaw,
  THeadReturn = unknown,
  TPatchValidate extends MethodValidate = MethodValidate,
  TPatchRaw extends EndpointRaw = EndpointRaw,
  TPatchReturn = unknown,
  TPostValidate extends MethodValidate = MethodValidate,
  TPostRaw extends EndpointRaw = EndpointRaw,
  TPostReturn = unknown,
  TPutValidate extends MethodValidate = MethodValidate,
  TPutRaw extends EndpointRaw = EndpointRaw,
  TPutReturn = unknown,
  TDeleteValidate extends MethodValidate = MethodValidate,
  TDeleteRaw extends EndpointRaw = EndpointRaw,
  TDeleteReturn = unknown,
  TConnectValidate extends MethodValidate = MethodValidate,
  TConnectRaw extends EndpointRaw = EndpointRaw,
  TConnectReturn = unknown,
  TOptionsValidate extends MethodValidate = MethodValidate,
  TOptionsRaw extends EndpointRaw = EndpointRaw,
  TOptionsReturn = unknown,
  TTraceValidate extends MethodValidate = MethodValidate,
  TTraceRaw extends EndpointRaw = EndpointRaw,
  TTraceReturn = unknown,
  TQueryValidate extends MethodValidate = MethodValidate,
  TQueryRaw extends EndpointRaw = EndpointRaw,
  TQueryReturn = unknown,
> = MultiEndpointDefinition<
  TSharedValidate,
  TGetValidate,
  TGetRaw,
  TGetReturn,
  THeadValidate,
  THeadRaw,
  THeadReturn,
  TPatchValidate,
  TPatchRaw,
  TPatchReturn,
  TPostValidate,
  TPostRaw,
  TPostReturn,
  TPutValidate,
  TPutRaw,
  TPutReturn,
  TDeleteValidate,
  TDeleteRaw,
  TDeleteReturn,
  TConnectValidate,
  TConnectRaw,
  TConnectReturn,
  TOptionsValidate,
  TOptionsRaw,
  TOptionsReturn,
  TTraceValidate,
  TTraceRaw,
  TTraceReturn,
  TQueryValidate,
  TQueryRaw,
  TQueryReturn
>;

/**
 * The input of an endpoint's handler event: the validated `params`, `query` and `headers`, a `body` reader resolving to the body OUTPUT, and the request. Parts without a schema hold h3's raw values.
 *
 * @example
 * type Input = EndpointInput<EndpointEvent<{ params: typeof IssueParams }>>;
 */
export interface EndpointInput<TEvent extends H3Event = H3Event> {
  params: PartOr<ValidatedOf<TEvent>, "params", NonNullable<H3EventContext["params"]>>;
  query: PartOr<ValidatedOf<TEvent>, "query", NonNullable<EventHandlerRequest["query"]>>;
  headers: PartOr<ValidatedOf<TEvent>, "headers", Record<string, string>>;
  body: PartOr<ValidatedOf<TEvent>, "body", () => Promise<unknown>>;
  req: TEvent["req"];
}

/**
 * Defines an endpoint for one contract, a `handler` with an optional `method`. It can also define several methods sharing schemas, with `get`, `post` and the other method keys. Returns a plain h3 handler.
 *
 * @example
 * const getIssue = defineEndpoint({
 *   method: "GET",
 *   validate: { params: z.object({ id: z.coerce.number() }), response: Issue },
 *
 *   handler: (event) => findIssue(getEndpointInput(event).params.id),
 * });
 *
 * const issue = defineEndpoint({
 *   validate: { params: z.object({ id: z.coerce.number() }) },
 *
 *   get: { handler: (event) => findIssue(getEndpointInput(event).params.id) },
 *   delete: { handler: (event) => removeIssue(getEndpointInput(event).params.id) },
 * });
 */
export function defineEndpoint<
  const TValidate extends EndpointValidate = {},
  const TMethod extends EndpointMethod | undefined = undefined,
  const TRaw extends EndpointRaw = {},
  const TReturn extends HandlerReturn<TValidate, TRaw> | Absent = Absent,
  const TSharedValidate extends SharedValidate = {},
  const TGetValidate extends MethodValidate = {},
  const TGetRaw extends EndpointRaw = {},
  const TGetReturn extends
    | HandlerReturn<MergedValidate<TSharedValidate, TGetValidate>, TGetRaw>
    | Absent = Absent,
  const THeadValidate extends MethodValidate = {},
  const THeadRaw extends EndpointRaw = {},
  const THeadReturn extends
    | HandlerReturn<MergedValidate<TSharedValidate, THeadValidate>, THeadRaw>
    | Absent = Absent,
  const TPatchValidate extends MethodValidate = {},
  const TPatchRaw extends EndpointRaw = {},
  const TPatchReturn extends
    | HandlerReturn<MergedValidate<TSharedValidate, TPatchValidate>, TPatchRaw>
    | Absent = Absent,
  const TPostValidate extends MethodValidate = {},
  const TPostRaw extends EndpointRaw = {},
  const TPostReturn extends
    | HandlerReturn<MergedValidate<TSharedValidate, TPostValidate>, TPostRaw>
    | Absent = Absent,
  const TPutValidate extends MethodValidate = {},
  const TPutRaw extends EndpointRaw = {},
  const TPutReturn extends
    | HandlerReturn<MergedValidate<TSharedValidate, TPutValidate>, TPutRaw>
    | Absent = Absent,
  const TDeleteValidate extends MethodValidate = {},
  const TDeleteRaw extends EndpointRaw = {},
  const TDeleteReturn extends
    | HandlerReturn<MergedValidate<TSharedValidate, TDeleteValidate>, TDeleteRaw>
    | Absent = Absent,
  const TConnectValidate extends MethodValidate = {},
  const TConnectRaw extends EndpointRaw = {},
  const TConnectReturn extends
    | HandlerReturn<MergedValidate<TSharedValidate, TConnectValidate>, TConnectRaw>
    | Absent = Absent,
  const TOptionsValidate extends MethodValidate = {},
  const TOptionsRaw extends EndpointRaw = {},
  const TOptionsReturn extends
    | HandlerReturn<MergedValidate<TSharedValidate, TOptionsValidate>, TOptionsRaw>
    | Absent = Absent,
  const TTraceValidate extends MethodValidate = {},
  const TTraceRaw extends EndpointRaw = {},
  const TTraceReturn extends
    | HandlerReturn<MergedValidate<TSharedValidate, TTraceValidate>, TTraceRaw>
    | Absent = Absent,
  const TQueryValidate extends MethodValidate = {},
  const TQueryRaw extends EndpointRaw = {},
  const TQueryReturn extends
    | HandlerReturn<MergedValidate<TSharedValidate, TQueryValidate>, TQueryRaw>
    | Absent = Absent,
  const THandler = unknown,
  const TKeys extends keyof MultiEndpointDefinition | "handler" | "method" | "raw" = never,
>(
  // Infer the keys before the handlers' returns, so middleware can precede the methods it serves.
  def: { [K in TKeys]?: unknown } & {
    middleware?: EndpointMiddleware<
      "handler" extends TKeys
        ? EndpointEvent<NoInfer<TValidate>>
        : SharedEvent<
            TSharedValidate,
            {
              get: TGetValidate;
              head: THeadValidate;
              patch: TPatchValidate;
              post: TPostValidate;
              put: TPutValidate;
              delete: TDeleteValidate;
              connect: TConnectValidate;
              options: TOptionsValidate;
              trace: TTraceValidate;
              query: TQueryValidate;
            },
            TKeys
          >
    >[];
  } & (
      | (Omit<SingleEndpointDefinition<TValidate, TMethod, TRaw, TReturn>, "middleware"> & {
          readonly handler: THandler;
        } & NotMulti)
      | (Omit<
          MultiEndpointDefinition<
            TSharedValidate,
            TGetValidate,
            TGetRaw,
            TGetReturn,
            THeadValidate,
            THeadRaw,
            THeadReturn,
            TPatchValidate,
            TPatchRaw,
            TPatchReturn,
            TPostValidate,
            TPostRaw,
            TPostReturn,
            TPutValidate,
            TPutRaw,
            TPutReturn,
            TDeleteValidate,
            TDeleteRaw,
            TDeleteReturn,
            TConnectValidate,
            TConnectRaw,
            TConnectReturn,
            TOptionsValidate,
            TOptionsRaw,
            TOptionsReturn,
            TTraceValidate,
            TTraceRaw,
            TTraceReturn,
            TQueryValidate,
            TQueryRaw,
            TQueryReturn
          >,
          "middleware"
        > &
          NotSingle &
          SomeMethod)
    ),
): IsAbsent<TReturn> extends true
  ? // A handler typed `any`, such as Nuxt's auto-imported `defineEventHandler`, returns `unknown`
    [0] extends [1 & THandler]
    ? Endpoint<SingleOperations<TValidate, TMethod, TRaw, unknown>, "single">
    : Endpoint<
        MultiOperations<
          TSharedValidate,
          TGetValidate,
          TGetRaw,
          TGetReturn,
          THeadValidate,
          THeadRaw,
          THeadReturn,
          TPatchValidate,
          TPatchRaw,
          TPatchReturn,
          TPostValidate,
          TPostRaw,
          TPostReturn,
          TPutValidate,
          TPutRaw,
          TPutReturn,
          TDeleteValidate,
          TDeleteRaw,
          TDeleteReturn,
          TConnectValidate,
          TConnectRaw,
          TConnectReturn,
          TOptionsValidate,
          TOptionsRaw,
          TOptionsReturn,
          TTraceValidate,
          TTraceRaw,
          TTraceReturn,
          TQueryValidate,
          TQueryRaw,
          TQueryReturn
        >,
        "multi"
      >
  : Endpoint<SingleOperations<TValidate, TMethod, TRaw, TReturn>, "single">;

export function defineEndpoint(def: unknown): AnyEndpoint {
  return createEndpointHandler(parseEndpointDefinition(def));
}

/**
 * Reads the input of an endpoint's handler event in one call: the validated `params`, `query` and `headers`, a `body()` reader, and the request. Parts without a schema hold h3's values. Params without a schema are read as a params schema receives them: decoded once with `decodeParams: true`, raw otherwise.
 *
 * `body()` resolves to the OUTPUT of the body schema the request matched, whatever its media type and its shape, typed as the union of every body schema's OUTPUT. It shares one promise with `event.validated.body()`. Native request readers bypass validation. A body sent as a media type declared under `raw.body` rejects with a `415`: read it with `req.arrayBuffer()`, `req.bytes()`, `req.blob()` or `req.body`. Without a body schema, `body()` reads as h3's `readBody(event)`.
 *
 * Endpoint and record middleware see the same outputs as the handler. On a plain h3 event all parts use h3's readers.
 *
 * @example
 * defineEndpoint({
 *   method: "POST",
 *   validate: { params: ProjectParams, body: NewIssue },
 *
 *   handler: async (event) => {
 *     const { params, body } = getEndpointInput(event);
 *     return createIssue(params.key, await body());
 *   },
 * });
 */
export function getEndpointInput<TEvent extends H3Event>(event: TEvent): EndpointInput<TEvent> {
  const validated = (event as Partial<ValidatedEvent>).validated ?? {};
  return {
    params: Object.hasOwn(validated, "params")
      ? validated.params
      : getRouterParams(event, { decode: shouldDecodeParams(event) }),
    query: Object.hasOwn(validated, "query") ? validated.query : getQuery(event),
    headers: Object.hasOwn(validated, "headers")
      ? validated.headers
      : createRecord(event.req.headers),
    body: validated.body ?? (() => readBody(event)),
    req: event.req,
  } as EndpointInput<TEvent>;
}

// #region internal

type Schema = StandardSchemaV1;

type BodySchema<T> = T extends Schema ? T : T extends BodyDescriptor ? T["schema"] : never;

type BodySchemas<TBody> = TBody extends Schema
  ? { readonly "application/json": TBody }
  : { [M in keyof TBody]: BodySchema<TBody[M]> };

type JSONBodySchema<TBody> = ValuesOf<
  Pick<BodySchemas<TBody>, Extract<keyof BodySchemas<TBody>, JSONMediaType>>
>;

type OrUnknown<T> = [T] extends [never] ? unknown : T;

type HasRawResponse<TRaw> = TRaw extends { response: infer R }
  ? [keyof R] extends [never]
    ? false
    : true
  : false;

type Parameterized<K> = K extends `${string}${";" | " " | "\t" | "\n" | "\r"}${string}` ? K : never;

type Unmatchable<K> = K extends "*/*" ? never : K extends `*/${string}` ? K : never;

// Keys made of RFC 9110 tokens, each part checked by character. `Parameterized` alone refuses a key with parameters
type TokenKeys<K> =
  K extends Parameterized<K>
    ? K
    : K extends `${infer Type}/${infer Subtype}`
      ? [IsToken<Type>, IsToken<Subtype>] extends [true, true]
        ? K
        : never
      : K;

type Refusal<K extends keyof typeof REFUSALS> = (typeof REFUSALS)[K];

type CheckMediaTypes<T> = UnknownKeys<T, MediaType, Refusal<"mediaType">> &
  UnknownKeys<
    T,
    Exclude<keyof T, Parameterized<keyof T>>,
    `${Refusal<"mediaType">}: ${Refusal<"mediaTypeParameters">}`
  > &
  UnknownKeys<
    T,
    Exclude<keyof T, Unmatchable<keyof T>>,
    `${Refusal<"mediaType">}: ${Refusal<"mediaTypeWildcard">}`
  > &
  UnknownKeys<T, LowercaseKeys<T>, `${Refusal<"mediaType">}: ${Refusal<"mediaTypeCase">}`> &
  UnknownKeys<T, TokenKeys<keyof T>, `${Refusal<"mediaType">}: ${Refusal<"mediaTypeToken">}`>;

type CanTake<TValidate, TItem> = unknown extends TValidate
  ? true
  : [Extract<TValidate, TItem>] extends [never]
    ? false
    : true;

type LowercaseKeys<TInput> = {
  [K in keyof TInput]: string extends K ? K : K extends Lowercase<K & string> ? K : never;
}[keyof TInput];

type HeaderValueKeys<TInput> = {
  [K in keyof TInput]-?: CanTake<
    TInput[K],
    K extends "set-cookie" ? readonly unknown[] : string
  > extends true
    ? K
    : never;
}[keyof TInput];

type CheckHeaders<THeaders> = THeaders extends Schema
  ? InputOf<THeaders> extends infer I
    ? I extends object
      ? UnknownKeys<I, LowercaseKeys<I>, "is not lowercase, as Headers names are"> &
          UnknownKeys<
            I,
            Exclude<keyof I, "content-type" | "content-length">,
            "is not a response header to validate: h3 derives it from the body"
          > &
          UnknownKeys<
            I,
            HeaderValueKeys<I>,
            "takes no string, the value of a header (set-cookie takes a list of strings)"
          >
      : { "the headers schema takes no object of header names": never }
    : never
  : {};

type CheckDescriptor<TDescriptor> = TDescriptor extends Schema
  ? {}
  : [keyof TDescriptor] extends [never]
    ? { [M in Refusal<"emptyDescriptor">]: never }
    : UnknownKeys<TDescriptor, keyof ResponseDescriptor, Refusal<"responseKey">> &
        (TDescriptor extends { headers: infer H } ? { headers: CheckHeaders<H> } : {});

type CheckValidate<
  TValidate,
  TKnown,
  TMessage extends string = Refusal<"validateKey">,
> = UnknownKeys<TValidate, keyof TKnown, TMessage> &
  (TValidate extends { body: infer B }
    ? {
        body: B extends Schema
          ? {}
          : CheckMediaTypes<B> & {
              [M in keyof B]: B[M] extends Schema
                ? {}
                : UnknownKeys<B[M], keyof BodyDescriptor, Refusal<"bodyKey">>;
            };
      }
    : {}) &
  (TValidate extends { response: infer Rs }
    ? {
        response: Rs extends Schema
          ? {}
          : UnknownKeys<Rs, StatusCodeKeys<Rs>, Refusal<"statusCode">> & {
              [S in keyof Rs]: CheckDescriptor<Rs[S]>;
            };
      }
    : {});

type CheckRaw<TRaw> = UnknownKeys<TRaw, keyof EndpointRaw, Refusal<"rawKey">> &
  (TRaw extends { body: infer B } ? { body: CheckMediaTypes<B> } : {}) &
  (TRaw extends { response: infer R }
    ? {
        response: UnknownKeys<R, StatusCodeKeys<R>, Refusal<"statusCode">> & {
          [S in keyof R]: CheckMediaTypes<R[S]>;
        };
      }
    : {});

/** The keys of `T` that are status codes, `100` to `599` as numbers or numeric strings, and a wide `number` or numeric string key. */
type StatusCodeKeys<T> = {
  [K in keyof T]-?: number extends K
    ? K
    : `${number}` extends K
      ? K
      : `${K & (string | number)}` extends `${1 | 2 | 3 | 4 | 5}${Digit}${Digit}`
        ? K
        : never;
}[keyof T];

type Digit = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9;

type IsBodylessOnly<TMethod> = [TMethod] extends [undefined]
  ? false
  : [TMethod extends readonly MethodName[] ? TMethod[number] : TMethod] extends [
        "GET" | "HEAD" | "get" | "head",
      ]
    ? true
    : false;

type RefusedBody<T> = UnknownKeys<T, Exclude<keyof T, "body">, Refusal<"bodyless">>;

type CheckBodyless<T, TMethod> = IsBodylessOnly<TMethod> extends true ? RefusedBody<T> : {};

type StatusMap<TResponses> = TResponses extends Schema
  ? { 200: TResponses }
  : { [K in keyof TResponses as StatusKey<K>]: TResponses[K] };

type BodyOf<TDescriptor> = TDescriptor extends Schema
  ? TDescriptor
  : TDescriptor extends { readonly body: infer B extends Schema }
    ? B
    : never;

/** The body schema of each status, without the statuses that declare none. */
type BodyMap<TResponses> = {
  [
    K in keyof StatusMap<TResponses> as [BodyOf<StatusMap<TResponses>[K]>] extends [never]
      ? never
      : K
  ]: BodyOf<StatusMap<TResponses>[K]>;
};

type MergedResponse<TShared, TOwn> = TShared extends { readonly response: infer SharedRs }
  ? TOwn extends { readonly response: infer OwnRs }
    ? { readonly response: Omit<StatusMap<SharedRs>, keyof StatusMap<OwnRs>> & StatusMap<OwnRs> }
    : { readonly response: SharedRs }
  : Pick<TOwn, Extract<keyof TOwn, "response">>;

type DefinitionMethod<TOperations> = "*" extends keyof TOperations
  ? keyof TOperations extends "*"
    ? undefined
    : readonly HTTPMethod[] | undefined
  : readonly Extract<keyof TOperations, HTTPMethod>[];

type SchemaOf<TValidate, K extends string> = TValidate extends { readonly [P in K]: infer S }
  ? S
  : never;

type PartInput<TValidate, K extends string> = [SchemaOf<TValidate, K>] extends [never]
  ? unknown
  : InputOf<SchemaOf<TValidate, K>>;

type JSONBodyInput<TValidate> =
  JSONBodySchema<SchemaOf<TValidate, "body">> extends infer S
    ? [S] extends [never]
      ? never
      : ClientInput<InputOf<S>, "json">
    : never;

type MediaBody<TMethod, TSchema> = TMethod extends "multipart/form-data"
  ? TypedFormData<ClientInput<InputOf<TSchema>, "form-data">>
  : TMethod extends "application/x-www-form-urlencoded"
    ? TypedSearchParams<ClientInput<InputOf<TSchema>, "urlencoded">>
    : BodyInit;

type SchemaBodyInput<TValidate> = [SchemaOf<TValidate, "body">] extends [never]
  ? {}
  : BodySchemas<SchemaOf<TValidate, "body">> extends infer B
    ? {
        [M in keyof B]: M extends JSONMediaType
          ? ClientInput<InputOf<B[M]>, "json">
          : M extends "*/*"
            ? ClientInput<InputOf<B[M]>, "json"> | BodyInit
            : MediaBody<M, B[M]>;
      }
    : never;

type RawBodyInput<TRaw> = TRaw extends { readonly body: infer B }
  ? { [M in keyof B]: BodyInit }
  : {};

type BodyInput<TValidate, TRaw> =
  SchemaBodyInput<TValidate> extends infer Schemas
    ? RawBodyInput<TRaw> extends infer Raws
      ? [keyof Schemas | keyof Raws] extends [never]
        ? unknown
        : {
            [M in keyof Schemas | keyof Raws]: M extends keyof Schemas
              ? Schemas[M]
              : Raws[M & keyof Raws];
          }
      : never
    : never;

type StatusKey<K> = K extends `${infer N extends number}` ? N : K;

// A status declaring no body schema sends a Response of any body
type WireBody<TDescriptor> = [BodyOf<TDescriptor>] extends [never]
  ? unknown
  : OutputOf<BodyOf<TDescriptor>>;

type SchemaResponses<TValidate, TReturn> = TValidate extends { readonly response: infer Rs }
  ? { [K in keyof StatusMap<Rs>]: WireBody<StatusMap<Rs>[K]> }
  : { default: Writable<Awaited<TReturn>> };

type RawResponses<TRaw> = TRaw extends { readonly response: infer R }
  ? { [K in keyof R as StatusKey<K>]: ReadableStream<Uint8Array> }
  : {};

/**
 * A raw media type as ofetch's `detectResponseType` resolves it by default: a JSON one (or a range taking JSON) is parsed as JSON, `text/event-stream` stays a byte stream, other text is read as a string and any other media type as a `Blob`.
 */
type DetectedBody<TMethod> = TMethod extends JSONMediaType | "*/*"
  ? unknown
  : TMethod extends "text/event-stream"
    ? ReadableStream<Uint8Array>
    : TMethod extends "text/*"
      ? string | ReadableStream<Uint8Array>
      : TMethod extends
            | `text/${string}`
            | "image/svg"
            | "application/xml"
            | "application/xhtml"
            | "application/html"
        ? string
        : Blob;

/** A raw status as the client receives it by default, per media type it is sent as. */
type RawWire<TMedia> = { [M in keyof TMedia]: DetectedBody<M> }[keyof TMedia];

type RawWires<TRaw> = TRaw extends { readonly response: infer R }
  ? { [K in keyof R as StatusKey<K>]: RawWire<R[K]> }
  : {};

type SchemaWires<TValidate, TReturn> = {
  [S in keyof SchemaResponses<TValidate, TReturn>]: ResponseWire<
    SchemaResponses<TValidate, TReturn>[S]
  >;
};

type MergedStatuses<TLeft, TRight> = {
  [K in keyof TLeft | keyof TRight]:
    | (K extends keyof TLeft ? TLeft[K] : never)
    | (K extends keyof TRight ? TRight[K] : never);
};

type Responses<TOperation> =
  TOperation extends OperationTypes<infer V, infer St, infer R>
    ? MergedStatuses<SchemaResponses<V, R>, RawResponses<St>>
    : never;

type HasRequestSchema<TValidate> = [
  | SchemaOf<TValidate, "params">
  | SchemaOf<TValidate, "query">
  | SchemaOf<TValidate, "headers">
  | SchemaOf<TValidate, "body">,
] extends [never]
  ? false
  : true;

// The 400 bodies are joined here, not in an alias of their own, so a hover lists them instead of naming that alias
type ImplicitErrors<TValidate, TRaw> = (
  | FailedValidation<TValidate>
  | UnreadableBody<TValidate> extends infer BadRequest
  ? [BadRequest] extends [never]
    ? {}
    : { 400: BadRequest }
  : never) &
  ([SchemaOf<TValidate, "body"> | SchemaOf<TRaw, "body">] extends [never]
    ? {}
    : { 415: ErrorWire; 422: ErrorWire });

// A failed validation answers with the error of `validate.onError` when declared, which the endpoint declares itself
type FailedValidation<TValidate> =
  HasRequestSchema<TValidate> extends true
    ? TValidate extends { onError: ValidationErrorHook }
      ? never
      : ValidationErrorWire
    : never;

type UnreadableBody<TValidate> = [SchemaOf<TValidate, "body">] extends [never]
  ? never
  : InvalidBodyErrorWire;

type ClientRequest<TOperation> =
  TOperation extends OperationTypes<infer V>
    ? {
        body: OrUnknown<JSONBodyInput<V>>;
        query: StringQuery<PartInput<V, "query">, OutputOf<SchemaOf<V, "query">>>;
        headers: OperationWire<TOperation>["headers"];
      }
    : never;

type ClientRequests<TOperations> = ClientRequest<NonNullable<ValuesOf<TOperations>>>;

/** The type argument of a handler return that is not declared. */
interface Absent {
  readonly "~absent": true;
}

/**
 * Whether a handler return is not declared. A handler returning `any`, or `never` (one that only throws), still declares one.
 */
type IsAbsent<TReturn> = [0] extends [1 & TReturn]
  ? false
  : [TReturn] extends [never]
    ? false
    : [TReturn] extends [Absent]
      ? true
      : false;

type BodylessDef<TValidate, TRaw> = { validate?: RefusedBody<TValidate>; raw?: RefusedBody<TRaw> };

type NotMulti = { readonly [M in Lowercase<HTTPMethod>]?: undefined };

/** Requires one method slot at least, as a multi-form endpoint without one declares no method. */
type SomeMethod = {
  [M in Lowercase<HTTPMethod>]: { readonly [K in M]: object };
}[Lowercase<HTTPMethod>];

/** The first method a method list repeats, whatever its case. */
type RepeatedMethod<TMethods, TSeen = never> = TMethods extends readonly [
  infer THead extends MethodName,
  ...infer TRest,
]
  ? Uppercase<THead> extends TSeen
    ? Uppercase<THead>
    : RepeatedMethod<TRest, TSeen | Uppercase<THead>>
  : never;

type CheckMethod<TMethod> = [RepeatedMethod<TMethod>] extends [never]
  ? unknown
  : { [M in `lists '${RepeatedMethod<TMethod>}' twice`]: never };

type NotSingle = {
  readonly handler?: undefined;
  readonly method?: undefined;
  readonly raw?: undefined;
};

type SingleOperationKeys<TMethod> = TMethod extends MethodName
  ? Uppercase<TMethod>
  : TMethod extends readonly MethodName[]
    ? Uppercase<TMethod[number]>
    : "*";

type SingleOperations<
  TValidate extends EndpointValidate,
  TMethod,
  TRaw extends EndpointRaw,
  TReturn,
> = {
  readonly [K in SingleOperationKeys<TMethod>]: OperationTypes<TValidate, TRaw, TReturn>;
};

type MethodOperationKey<TMethod extends HTTPMethod, TReturn> =
  IsAbsent<TReturn> extends true ? never : TMethod;

type ResponseInput<TResponses> = [TResponses] extends [unknown]
  ? | ConstCompatible<InputOf<ValuesOf<BodyMap<TResponses>>>>
    | Response
    | HTTPResponse
    | ReadableStream
    | Blob
  : never;

type MultiOperations<
  TSharedValidate,
  TGetValidate,
  TGetRaw,
  TGetReturn,
  THeadValidate,
  THeadRaw,
  THeadReturn,
  TPatchValidate,
  TPatchRaw,
  TPatchReturn,
  TPostValidate,
  TPostRaw,
  TPostReturn,
  TPutValidate,
  TPutRaw,
  TPutReturn,
  TDeleteValidate,
  TDeleteRaw,
  TDeleteReturn,
  TConnectValidate,
  TConnectRaw,
  TConnectReturn,
  TOptionsValidate,
  TOptionsRaw,
  TOptionsReturn,
  TTraceValidate,
  TTraceRaw,
  TTraceReturn,
  TQueryValidate,
  TQueryRaw,
  TQueryReturn,
> = MethodOperation<"GET", TSharedValidate, TGetValidate, TGetRaw, TGetReturn> &
  MethodOperation<"HEAD", TSharedValidate, THeadValidate, THeadRaw, THeadReturn> &
  MethodOperation<"PATCH", TSharedValidate, TPatchValidate, TPatchRaw, TPatchReturn> &
  MethodOperation<"POST", TSharedValidate, TPostValidate, TPostRaw, TPostReturn> &
  MethodOperation<"PUT", TSharedValidate, TPutValidate, TPutRaw, TPutReturn> &
  MethodOperation<"DELETE", TSharedValidate, TDeleteValidate, TDeleteRaw, TDeleteReturn> &
  MethodOperation<"CONNECT", TSharedValidate, TConnectValidate, TConnectRaw, TConnectReturn> &
  MethodOperation<"OPTIONS", TSharedValidate, TOptionsValidate, TOptionsRaw, TOptionsReturn> &
  MethodOperation<"TRACE", TSharedValidate, TTraceValidate, TTraceRaw, TTraceReturn> &
  MethodOperation<"QUERY", TSharedValidate, TQueryValidate, TQueryRaw, TQueryReturn>;

type MethodOperation<TMethod extends HTTPMethod, TSharedValidate, TValidate, TRaw, TReturn> =
  IsAbsent<TReturn> extends true
    ? {}
    : {
        readonly [K in MethodOperationKey<TMethod, TReturn>]: OperationTypes<
          MergedValidate<TSharedValidate, TValidate>,
          TRaw,
          TReturn
        >;
      };

type SharedEvent<
  TShared extends SharedValidate,
  TMethods extends Record<Lowercase<HTTPMethod>, MethodValidate>,
  TKeys extends PropertyKey,
> = {
  [M in keyof TMethods & TKeys]: EndpointEvent<MergedValidate<TShared, TMethods[M]>>;
}[keyof TMethods & TKeys];

type ValidatedOf<TEvent extends H3Event> = TEvent extends {
  readonly validated: infer Parts;
}
  ? Parts
  : {};

type PartOr<TParts, K extends string, TUnvalidated> = TParts extends {
  readonly [P in K]: infer Out;
}
  ? Out
  : TUnvalidated;

// #endregion
