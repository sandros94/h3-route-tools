import type { StandardSchemaV1 } from "@standard-schema/spec";
import { getQuery, getRouterParams } from "h3";
import type {
  EventHandler,
  EventHandlerRequest,
  EventHandlerWithFetch,
  H3Event,
  H3EventContext,
  HTTPMethod,
  HTTPResponse,
  Middleware,
  TypedServerRequest,
  defineValidatedHandler,
  getRequestHeaders,
} from "h3";

import type {
  ConstCompatible,
  InputOf,
  MaybePromise,
  OutputOf,
  UnknownKeys,
  ValuesOf,
  Writable,
} from "./internal/types.ts";
import { ENDPOINT_KEY, buildEndpointDefinition } from "./definition.ts";
import { endpointHandler } from "./internal/dispatch.ts";
import { endpointParamsDecoding } from "./internal/route-meta.ts";
import type { JSONSchemaDocument } from "./openapi/json-schema.ts";
import type { OperationPatch } from "./openapi/merge.ts";
import type { OperationObject } from "./openapi/types.ts";
import type {
  ClientInput,
  ErrorWire,
  ResponseWire,
  StringQuery,
  TypedFormData,
  TypedSearchParams,
} from "./wire.ts";

type Schema = StandardSchemaV1;

/**
 * A media type or media-type range, as used for body and stream keys, without parameters.
 *
 * @example
 * const type: MediaType = "application/merge-patch+json";
 */
export type MediaType = `${string}/${string}`;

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
 * Maps a failed validation to the error thrown instead of the default 400.
 *
 * @example
 * const onError: ValidationErrorHook = (result) => ({ status: 422, message: result.issues[0]?.message });
 */
export type ValidationErrorHook = NonNullable<
  NonNullable<Parameters<typeof defineValidatedHandler>[0]["validate"]>["onError"]
>;

/**
 * Schemas of one method in a multi-method endpoint. A bare `body` schema means `application/json`,
 * a bare `response` schema means status 200.
 *
 * @example
 * const validate: MethodValidate = { query: ListQuery, response: { 200: IssueList, 400: Problem } };
 */
export interface MethodValidate {
  query?: Schema;
  headers?: Schema;
  body?: Schema | MediaTypeSchemas;
  response?: Schema | StatusSchemas;
  onError?: ValidationErrorHook;
}

/**
 * Schemas of a single-form endpoint: {@link MethodValidate} plus the route `params`.
 *
 * @example
 * const validate: EndpointValidate = { params: IssueParams, body: NewIssue, response: Issue };
 */
export interface EndpointValidate extends MethodValidate {
  params?: Schema;
}

/**
 * Streamed media types, each `true` or the JSON Schema of one streamed item.
 *
 * @example
 * const media: StreamMediaTypes = { "text/event-stream": { type: "object" }, "application/octet-stream": true };
 */
export type StreamMediaTypes = { readonly [mediaType: MediaType]: true | JSONSchemaDocument };

/**
 * Streamed request bodies and responses, for documentation only. Streams are never validated, and
 * a streamed status lifts the response-schema constraint from the handler return.
 *
 * @example
 * const stream: EndpointStream = { response: { 200: { "text/event-stream": true } } };
 */
export interface EndpointStream {
  body?: StreamMediaTypes;
  response?: { readonly [status: number]: StreamMediaTypes };
}

/**
 * The `openapi` field: an object merged into the generated operation (`undefined` removes a field),
 * or a function that receives the generated operation and returns the final one.
 *
 * @example
 * const openapi: OpenAPIOperationOverride = (generated) => ({ ...generated, deprecated: true });
 */
export type OpenAPIOperationOverride =
  | OperationPatch
  | ((generated: OperationObject) => OperationObject);

/**
 * One HTTP method, uppercase or lowercase.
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

type JSONMediaType = "application/json" | `${string}+json` | "application/*";

type BodySchemas<B> = B extends Schema ? { readonly "application/json": B } : B;

type JsonBodySchema<B> = ValuesOf<
  Pick<BodySchemas<B>, Extract<keyof BodySchemas<B>, JSONMediaType>>
>;

type OrUnknown<T> = [T] extends [never] ? unknown : T;

type JsonOutput<V> = V extends { body: infer B } ? OutputOf<JsonBodySchema<B>> : never;

/**
 * The request of a handler event: an h3 request whose `json()` resolves to the validated JSON body
 * OUTPUT. `text()` and `formData()` resolve to the original body once it is valid, `clone()` is
 * validated alike, while `arrayBuffer()`, `bytes()`, `blob()` and the `body` stream are raw and
 * never validated. For a media type declared under `stream.body`, `json()`, `text()` and
 * `formData()` reject with a `415`. h3's `readBody(event)` reads through `text()` or `formData()`,
 * so it resolves to the body as sent, not to the schema OUTPUT: read `req.json()` for the OUTPUT.
 * A request assigned to `event.req` (as h3's `assertBodySize` assigns one) is validated alike.
 *
 * It stays assignable to h3's request, as a proxy of the incoming one: like h3's own request
 * proxies, `new Request(req)` and `fetch(req)` refuse it, so build a new request from its `url`,
 * `method`, `headers` and `body` instead.
 *
 * @example
 * const title = async (req: EndpointRequest<{ title: string }>) => (await req.json()).title;
 */
export interface EndpointRequest<Json = unknown> extends Omit<
  TypedServerRequest,
  "json" | "clone"
> {
  json: (() => Promise<Json>) & TypedServerRequest["json"];
  clone: (() => EndpointRequest<Json>) & TypedServerRequest["clone"];
}

/**
 * The validated OUTPUT of the declared `params`, `query` and `headers` schemas.
 *
 * @example
 * type Parts = ValidatedInput<{ params: typeof IssueParams }>; // { params: { id: number } }
 */
export type ValidatedInput<V> = {
  -readonly [K in keyof V as K extends "params" | "query" | "headers" ? K : never]-?: OutputOf<
    Exclude<V[K], undefined>
  >;
};

type WithJsonBody<V> = [JsonOutput<V>] extends [never]
  ? H3Event
  : Omit<H3Event, "req"> & { readonly req: EndpointRequest<JsonOutput<V>> };

/**
 * The event a handler receives: an h3 `H3Event` with the validated parts on
 * `context.validated` and the body OUTPUT behind `req.json()`.
 *
 * @example
 * const handler = (event: EndpointEvent<{ params: typeof IssueParams }>) => event.context.validated.params.id;
 */
export type EndpointEvent<V extends EndpointValidate = {}> = WithJsonBody<V> & {
  readonly context: { readonly validated: ValidatedInput<V> };
};

type Streamed<St> = St extends { response: infer R }
  ? [keyof R] extends [never]
    ? false
    : true
  : false;

type ResponseInput<Rs> = Rs extends Schema
  ? ConstCompatible<InputOf<Rs>>
  : ConstCompatible<InputOf<ValuesOf<Rs>>> | Response | HTTPResponse;

/**
 * What a handler may return: the response schema INPUT (any declared status's INPUT, or, with a
 * status map, a `Response` or h3 `HTTPResponse` for a status without a schema or without a body),
 * or anything without a response schema or with a streamed status. The INPUT is validated at
 * runtime and its OUTPUT is sent. A `Response` without body is validated as `undefined`.
 *
 * @example
 * type Return = HandlerReturn<{ response: typeof Issue }, {}>;
 */
export type HandlerReturn<V, St> =
  Streamed<St> extends true
    ? unknown
    : V extends { response: infer Rs }
      ? MaybePromise<ResponseInput<Rs>>
      : unknown;

type CheckMap<T, Known, Message extends string> = T extends Schema
  ? {}
  : UnknownKeys<T, Known, Message>;

type Parameterized<K> = K extends `${string}${";" | " " | "\t" | "\n" | "\r"}${string}` ? K : never;

type Unmatchable<K> = K extends "*/*"
  ? never
  : K extends `${infer Type}/*`
    ? Type extends `${string}*${string}`
      ? K
      : never
    : K extends `${string}*${string}`
      ? K
      : never;

type CheckMediaTypes<T> = UnknownKeys<T, MediaType, "is not a media type"> &
  UnknownKeys<
    T,
    Exclude<keyof T, Parameterized<keyof T>>,
    "is not a media type: declare it without parameters or whitespace"
  > &
  UnknownKeys<
    T,
    Exclude<keyof T, Unmatchable<keyof T>>,
    "is not a media type: `*` stands only for a whole subtype (type/*) or for both (*/*)"
  >;

type CheckValidate<V, Known> = UnknownKeys<V, keyof Known, "is not a validate key"> &
  (V extends { body: infer B } ? { body: B extends Schema ? {} : CheckMediaTypes<B> } : {}) &
  (V extends { response: infer Rs }
    ? { response: CheckMap<Rs, number | `${number}`, "is not a status code"> }
    : {});

type CheckStream<St> = UnknownKeys<St, keyof EndpointStream, "is not a stream key"> &
  (St extends { body: infer B } ? { body: CheckMediaTypes<B> } : {}) &
  (St extends { response: infer R }
    ? {
        response: UnknownKeys<R, number | `${number}`, "is not a status code"> & {
          [S in keyof R]: CheckMediaTypes<R[S]>;
        };
      }
    : {});

/**
 * A single-form endpoint definition.
 *
 * @example
 * const def: SingleEndpointDef = { method: "GET", handler: () => "ok" };
 */
export interface SingleEndpointDef<
  V extends EndpointValidate = EndpointValidate,
  M extends EndpointMethod | undefined = EndpointMethod | undefined,
  St extends EndpointStream = EndpointStream,
  R = unknown,
> {
  method?: M;
  /**
   * Whether `validate.params` receives the route params decoded once, as h3's
   * `getRouterParams(event, { decode: true })` reads them (an encoded `/` or `\` stays encoded).
   * Defaults to the `decodeParams` of the registering `defineEndpoints` record, else `true`.
   */
  decodeParams?: boolean;
  validate?: V & CheckValidate<V, EndpointValidate> & Pick<EndpointValidate, "onError">;
  stream?: St & CheckStream<St>;
  /**
   * Runs before the handler, outermost first. A middleware that returns a value answers instead
   * of the handler, as h3 middleware does, and that value skips `validate.response`.
   */
  middleware?: Middleware[];
  openapi?: OpenAPIOperationOverride;
  handler: (event: EndpointEvent<V>) => R;
}

type WithParams<V, P> = [P] extends [Schema] ? V & { readonly params: P } : V;

/**
 * One inline method of a multi-form endpoint. The route `params` come from the endpoint's top level.
 *
 * @example
 * const get: MethodEndpointDef = { validate: { query: ListQuery }, handler: () => [] };
 */
export interface MethodEndpointDef<
  V extends EndpointValidate = MethodValidate,
  St extends EndpointStream = EndpointStream,
  R = unknown,
  P extends Schema | undefined = Schema | undefined,
> {
  validate?: V & CheckValidate<V, MethodValidate> & Pick<MethodValidate, "onError">;
  stream?: St & CheckStream<St>;
  /**
   * Runs before the handler, outermost first. A middleware that returns a value answers instead
   * of the handler, as h3 middleware does, and that value skips `validate.response`.
   */
  middleware?: Middleware[];
  openapi?: OpenAPIOperationOverride;
  handler: (event: EndpointEvent<WithParams<V, P>>) => R;
}

/**
 * The types of one operation, as declared: its schemas (route `params` included), its streams and
 * its handler return.
 *
 * @example
 * type Get = OperationTypes<{ query: typeof ListQuery }, {}, Issue[]>;
 */
export interface OperationTypes<V = EndpointValidate, St = EndpointStream, R = unknown> {
  readonly validate: V;
  readonly stream: St;
  readonly return: R;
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
 * The type-only payload of an endpoint: its form, its operations and their wire contracts. It is
 * never set at runtime.
 *
 * @example
 * type Ops = NonNullable<(typeof endpoint)["~endpoint"]["~types"]>["operations"];
 * type Wire = NonNullable<(typeof endpoint)["~endpoint"]["~types"]>["wire"];
 */
export interface EndpointTypes<
  Ops extends OperationMap = OperationMap,
  Form extends EndpointForm = EndpointForm,
> {
  readonly form: Form;
  readonly operations: Ops;
  readonly wire: EndpointWire<Ops>;
}

/**
 * One operation of an endpoint, normalized: a bare `body` is keyed by `application/json`, a bare
 * `response` by status 200, `openapi` and `middleware` are layered outermost first (top-level,
 * embedded endpoint, method), `decodeParams` is the embedded endpoint's own value, else the
 * top-level one, unset when neither sets it, and `handler` is the operation's own handler,
 * without validation.
 *
 * @example
 * const { body, response, openapi } = getEndpointDefinition(createIssue).operations.POST;
 */
export interface OperationDefinition extends Readonly<
  Pick<EndpointValidate, "params" | "query" | "headers" | "onError"> &
    Pick<SingleEndpointDef, "decodeParams">
> {
  readonly body?: MediaTypeSchemas;
  readonly response?: StatusSchemas;
  readonly stream?: Readonly<EndpointStream>;
  readonly openapi: readonly OpenAPIOperationOverride[];
  readonly middleware: readonly Middleware[];
  readonly handler: EventHandler;
  readonly embedded?: EndpointDefinition;
}

type DefinitionMethod<Ops> = "*" extends keyof Ops
  ? keyof Ops extends "*"
    ? undefined
    : readonly HTTPMethod[] | undefined
  : readonly Extract<keyof Ops, HTTPMethod>[];

/**
 * What an endpoint exposes under its `~endpoint` key, as plain data whose records and lists are
 * frozen, the values it was given (schemas, JSON Schemas, `openapi` overrides, functions) kept as
 * they are. `method` lists the
 * answered methods (`undefined` for every method), and `operations` is keyed by method, or by
 * `"*"` for every method.
 *
 * @example
 * const { form, method, operations } = getEndpointDefinition(issues);
 */
export interface EndpointDefinition<
  Ops extends OperationMap = OperationMap,
  Form extends EndpointForm = EndpointForm,
  Method extends readonly HTTPMethod[] | undefined = DefinitionMethod<Ops>,
> {
  readonly "version": 1;
  readonly "form": Form;
  readonly "method": Method;
  readonly "operations": { readonly [M in keyof Ops]: OperationDefinition };
  readonly "~types"?: EndpointTypes<Ops, Form>;
}

type SchemaOf<V, K extends string> = V extends { readonly [P in K]: infer S } ? S : never;

type PartInput<V, K extends string> = [SchemaOf<V, K>] extends [never]
  ? unknown
  : InputOf<SchemaOf<V, K>>;

type JsonBodyInput<V> =
  JsonBodySchema<SchemaOf<V, "body">> extends infer S
    ? [S] extends [never]
      ? never
      : ClientInput<InputOf<S>, "json">
    : never;

type MediaBody<M, S> = M extends "multipart/form-data"
  ? TypedFormData<ClientInput<InputOf<S>, "form-data">>
  : M extends "application/x-www-form-urlencoded"
    ? TypedSearchParams<ClientInput<InputOf<S>, "urlencoded">>
    : BodyInit;

type SchemaBodyInput<V> = [SchemaOf<V, "body">] extends [never]
  ? {}
  : BodySchemas<SchemaOf<V, "body">> extends infer B
    ? {
        [M in keyof B]: M extends JSONMediaType
          ? ClientInput<InputOf<B[M]>, "json">
          : MediaBody<M, B[M]>;
      }
    : never;

type StreamBodyInput<St> = St extends { readonly body: infer B }
  ? { [M in keyof B]: BodyInit }
  : {};

type BodyInput<V, St> =
  SchemaBodyInput<V> extends infer Schemas
    ? StreamBodyInput<St> extends infer Streams
      ? [keyof Schemas | keyof Streams] extends [never]
        ? unknown
        : {
            [M in keyof Schemas | keyof Streams]: M extends keyof Schemas
              ? Schemas[M]
              : Streams[M & keyof Streams];
          }
      : never
    : never;

type StatusKey<K> = K extends `${infer N extends number}` ? N : K;

type SchemaResponses<V, R> = V extends { readonly response: infer Rs }
  ? Rs extends Schema
    ? { 200: OutputOf<Rs> }
    : { [K in keyof Rs as StatusKey<K>]: OutputOf<Rs[K]> }
  : { default: Writable<Awaited<R>> };

type StreamResponses<St> = St extends { readonly response: infer R }
  ? { [K in keyof R as StatusKey<K>]: ReadableStream<Uint8Array> }
  : {};

/** The media types ofetch's `detectResponseType` reads as text, besides `text/*`. */
type TextMediaType = "image/svg" | "application/xml" | "application/xhtml" | "application/html";

/**
 * A streamed media type as ofetch's `detectResponseType` resolves it by default: a JSON one (or
 * a range taking JSON) is parsed as JSON, `text/event-stream` stays a byte stream, other text is
 * read as a string and any other media type as a `Blob`.
 */
type DetectedBody<M> = M extends JSONMediaType | "*/*"
  ? unknown
  : M extends "text/event-stream"
    ? ReadableStream<Uint8Array>
    : M extends "text/*"
      ? string | ReadableStream<Uint8Array>
      : M extends `text/${string}` | TextMediaType
        ? string
        : Blob;

/** A streamed status as the client receives it by default, per media type it is sent as. */
type StreamWire<Media> = { [M in keyof Media]: DetectedBody<M> }[keyof Media];

type StreamWires<St> = St extends { readonly response: infer R }
  ? { [K in keyof R as StatusKey<K>]: StreamWire<R[K]> }
  : {};

type SchemaWires<V, R> = {
  [S in keyof SchemaResponses<V, R>]: ResponseWire<SchemaResponses<V, R>[S]>;
};

type ResponseWires<V, St, R> = MergeStatuses<SchemaWires<V, R>, StreamWires<St>>;

type MergeStatuses<A, B> = {
  [K in keyof A | keyof B]: (K extends keyof A ? A[K] : never) | (K extends keyof B ? B[K] : never);
};

type Responses<Op> =
  Op extends OperationTypes<infer V, infer St, infer R>
    ? MergeStatuses<SchemaResponses<V, R>, StreamResponses<St>>
    : never;

type Validates<V> = [
  SchemaOf<V, "params"> | SchemaOf<V, "query"> | SchemaOf<V, "headers"> | SchemaOf<V, "body">,
] extends [never]
  ? false
  : true;

type ImplicitErrors<V, St> = (Validates<V> extends true
  ? V extends { readonly onError: ValidationErrorHook }
    ? {}
    : { 400: ErrorWire }
  : {}) &
  ([SchemaOf<V, "body"> | SchemaOf<St, "body">] extends [never] ? {} : { 415: ErrorWire });

/**
 * The wire contract of one operation, as our own client sends and receives it: `params`,
 * `query`, `headers` and `body` are client inputs (`unknown` when undeclared), `body` keyed by
 * its media type, `response` maps each status (`default` without a response schema) to the
 * body the client receives, and `errors` the errors the endpoint answers on its own: a `400` for a
 * request failing its schemas (unless `onError` answers it), a `415` for a body of an undeclared
 * media type.
 *
 * @example
 * type Get = OperationWire<Operations["GET"]>;
 * const query: Get["query"] = { limit: 10 };
 */
export type OperationWire<Op> =
  Op extends OperationTypes<infer V, infer St, infer R>
    ? {
        params: ClientInput<PartInput<V, "params">, "path">;
        query: ClientInput<PartInput<V, "query">, "query">;
        headers: ClientInput<PartInput<V, "headers">, "headers">;
        body: BodyInput<V, St>;
        response: ResponseWires<V, St, R>;
        errors: ImplicitErrors<V, St>;
      }
    : never;

/**
 * The wire contract of every operation of an endpoint, keyed like its operations.
 *
 * @example
 * type Wire = EndpointWire<Operations>; // { GET: OperationWire<...>; POST: ... }
 */
export type EndpointWire<Ops extends OperationMap> = {
  [M in keyof Ops]: OperationWire<NonNullable<Ops[M]>>;
};

type ClientRequest<Op> =
  Op extends OperationTypes<infer V>
    ? {
        body: OrUnknown<JsonBodyInput<V>>;
        query: StringQuery<PartInput<V, "query">, OutputOf<SchemaOf<V, "query">>>;
        headers: OperationWire<Op>["headers"];
      }
    : never;

type ClientRequests<Ops> = ClientRequest<NonNullable<ValuesOf<Ops>>>;

/**
 * The request stock clients (Nuxt `$fetch`, fetchdts) read from an endpoint's call signature:
 * the JSON body input, a string-only query and the headers input, each a union over methods.
 *
 * @example
 * type Req = EndpointClientRequest<Operations>;
 */
export type EndpointClientRequest<Ops extends OperationMap> = {
  body: ClientRequests<Ops>["body"];
  query: ClientRequests<Ops>["query"];
  headers: ClientRequests<Ops>["headers"];
};

/**
 * The response body of an endpoint before serialization: the response schema OUTPUT of every
 * status, a byte stream for streamed statuses, or the handler return without a response schema.
 *
 * @example
 * type Res = EndpointResponse<Operations>;
 */
export type EndpointResponse<Ops extends OperationMap> = {
  [M in keyof Ops]-?: ValuesOf<Responses<NonNullable<Ops[M]>>>;
}[keyof Ops];

/**
 * An endpoint: an h3 handler that carries its operation types.
 *
 * @example
 * const app = new H3().get("/issues", endpoint satisfies Endpoint<OperationMap>);
 */
export type Endpoint<
  Ops extends OperationMap,
  Form extends EndpointForm = EndpointForm,
> = EventHandlerWithFetch<EndpointClientRequest<Ops>, EndpointResponse<Ops>> & {
  readonly "~endpoint": EndpointDefinition<Ops, Form>;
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

type EmbeddedEndpoint<M extends HTTPMethod, V, St, R, P> = EventHandlerWithFetch<any, any> & {
  readonly "~endpoint": {
    readonly "~types"?: {
      readonly form: "single";
      readonly operations: {
        readonly [K in M | "*"]?: {
          readonly validate: [P] extends [Schema] ? V & { readonly params?: never } : V;
          readonly stream: St;
          readonly return: R;
        };
      };
    };
  };
};

type MethodSlot<
  M extends HTTPMethod,
  V extends EndpointValidate,
  St extends EndpointStream,
  R,
  P extends Schema | undefined,
> =
  | (MethodEndpointDef<V, St, R, P> & { readonly "~endpoint"?: undefined })
  | (EmbeddedEndpoint<M, V, St, R, P> & { readonly [K in keyof MethodEndpointDef]?: undefined });

/** The type argument of a method slot that is not declared. */
interface Absent {
  readonly "~absent": true;
}

/**
 * A multi-form endpoint definition: shared `params`, then one slot per method, each an inline
 * definition or an existing method-less or same-method endpoint.
 *
 * @example
 * const def = { validate: { params: IssueParams }, get: { handler: () => issue }, delete: removeIssue };
 */
export interface MultiEndpointDef<
  P extends Schema | undefined = Schema | undefined,
  VGet extends EndpointValidate = MethodValidate,
  SGet extends EndpointStream = EndpointStream,
  RGet = unknown,
  VHead extends EndpointValidate = MethodValidate,
  SHead extends EndpointStream = EndpointStream,
  RHead = unknown,
  VPatch extends EndpointValidate = MethodValidate,
  SPatch extends EndpointStream = EndpointStream,
  RPatch = unknown,
  VPost extends EndpointValidate = MethodValidate,
  SPost extends EndpointStream = EndpointStream,
  RPost = unknown,
  VPut extends EndpointValidate = MethodValidate,
  SPut extends EndpointStream = EndpointStream,
  RPut = unknown,
  VDelete extends EndpointValidate = MethodValidate,
  SDelete extends EndpointStream = EndpointStream,
  RDelete = unknown,
  VConnect extends EndpointValidate = MethodValidate,
  SConnect extends EndpointStream = EndpointStream,
  RConnect = unknown,
  VOptions extends EndpointValidate = MethodValidate,
  SOptions extends EndpointStream = EndpointStream,
  ROptions = unknown,
  VTrace extends EndpointValidate = MethodValidate,
  STrace extends EndpointStream = EndpointStream,
  RTrace = unknown,
  VQuery extends EndpointValidate = MethodValidate,
  SQuery extends EndpointStream = EndpointStream,
  RQuery = unknown,
> {
  /**
   * Whether the params schema of every method receives the route params decoded once, as h3's
   * `getRouterParams(event, { decode: true })` reads them (an encoded `/` or `\` stays encoded).
   * An embedded endpoint that sets its own `decodeParams` keeps it. Defaults to the
   * `decodeParams` of the registering `defineEndpoints` record, else `true`.
   */
  decodeParams?: boolean;
  validate?: { params?: P } & {
    readonly [K in Exclude<keyof EndpointValidate, "params">]?: undefined;
  };
  /**
   * Runs before the handler, outermost first. A middleware that returns a value answers instead
   * of the handler, as h3 middleware does, and that value skips `validate.response`.
   */
  middleware?: Middleware[];
  openapi?: OpenAPIOperationOverride;
  get?: MethodSlot<"GET", VGet, SGet, RGet, P>;
  head?: MethodSlot<"HEAD", VHead, SHead, RHead, P>;
  patch?: MethodSlot<"PATCH", VPatch, SPatch, RPatch, P>;
  post?: MethodSlot<"POST", VPost, SPost, RPost, P>;
  put?: MethodSlot<"PUT", VPut, SPut, RPut, P>;
  delete?: MethodSlot<"DELETE", VDelete, SDelete, RDelete, P>;
  connect?: MethodSlot<"CONNECT", VConnect, SConnect, RConnect, P>;
  options?: MethodSlot<"OPTIONS", VOptions, SOptions, ROptions, P>;
  trace?: MethodSlot<"TRACE", VTrace, STrace, RTrace, P>;
  query?: MethodSlot<"QUERY", VQuery, SQuery, RQuery, P>;
}

type NotMulti = { readonly [M in Lowercase<HTTPMethod>]?: undefined };

type NotSingle = {
  readonly handler?: undefined;
  readonly method?: undefined;
  readonly stream?: undefined;
};

type OperationKey<M> = M extends MethodName
  ? Uppercase<M>
  : M extends readonly MethodName[]
    ? Uppercase<M[number]>
    : "*";

type SingleOperations<V extends EndpointValidate, M, St extends EndpointStream, R> = {
  readonly [K in OperationKey<M>]: OperationTypes<V, St, R>;
};

type SlotKey<M extends HTTPMethod, R> = [R] extends [Absent] ? never : M;

type Slot<M extends HTTPMethod, V, St, R, P> = [R] extends [Absent]
  ? {}
  : { readonly [K in SlotKey<M, R>]: OperationTypes<WithParams<V, P>, St, R> };

type MultiOperations<
  P,
  VGet,
  SGet,
  RGet,
  VHead,
  SHead,
  RHead,
  VPatch,
  SPatch,
  RPatch,
  VPost,
  SPost,
  RPost,
  VPut,
  SPut,
  RPut,
  VDelete,
  SDelete,
  RDelete,
  VConnect,
  SConnect,
  RConnect,
  VOptions,
  SOptions,
  ROptions,
  VTrace,
  STrace,
  RTrace,
  VQuery,
  SQuery,
  RQuery,
> = Slot<"GET", VGet, SGet, RGet, P> &
  Slot<"HEAD", VHead, SHead, RHead, P> &
  Slot<"PATCH", VPatch, SPatch, RPatch, P> &
  Slot<"POST", VPost, SPost, RPost, P> &
  Slot<"PUT", VPut, SPut, RPut, P> &
  Slot<"DELETE", VDelete, SDelete, RDelete, P> &
  Slot<"CONNECT", VConnect, SConnect, RConnect, P> &
  Slot<"OPTIONS", VOptions, SOptions, ROptions, P> &
  Slot<"TRACE", VTrace, STrace, RTrace, P> &
  Slot<"QUERY", VQuery, SQuery, RQuery, P>;

/**
 * Defines an endpoint, either for one contract (`handler`, optionally bound to `method`) or for
 * several methods (`get`, `post`, ...) sharing route `params`. The result is a plain h3 handler.
 *
 * @example
 * const getIssue = defineEndpoint({
 *   method: "GET",
 *   validate: { params: z.object({ id: z.coerce.number() }), response: Issue },
 *   handler: (event) => findIssue(event.context.validated.params.id),
 * });
 *
 * const issue = defineEndpoint({
 *   validate: { params: z.object({ id: z.coerce.number() }) },
 *   get: { handler: (event) => findIssue(event.context.validated.params.id) },
 *   delete: { handler: (event) => removeIssue(event.context.validated.params.id) },
 * });
 */
export function defineEndpoint<
  const V extends EndpointValidate = {},
  const M extends EndpointMethod | undefined = undefined,
  const St extends EndpointStream = {},
  const R extends HandlerReturn<V, St> | Absent = Absent,
  P extends Schema | undefined = undefined,
  const VGet extends EndpointValidate = {},
  const SGet extends EndpointStream = {},
  const RGet extends HandlerReturn<VGet, SGet> | Absent = Absent,
  const VHead extends EndpointValidate = {},
  const SHead extends EndpointStream = {},
  const RHead extends HandlerReturn<VHead, SHead> | Absent = Absent,
  const VPatch extends EndpointValidate = {},
  const SPatch extends EndpointStream = {},
  const RPatch extends HandlerReturn<VPatch, SPatch> | Absent = Absent,
  const VPost extends EndpointValidate = {},
  const SPost extends EndpointStream = {},
  const RPost extends HandlerReturn<VPost, SPost> | Absent = Absent,
  const VPut extends EndpointValidate = {},
  const SPut extends EndpointStream = {},
  const RPut extends HandlerReturn<VPut, SPut> | Absent = Absent,
  const VDelete extends EndpointValidate = {},
  const SDelete extends EndpointStream = {},
  const RDelete extends HandlerReturn<VDelete, SDelete> | Absent = Absent,
  const VConnect extends EndpointValidate = {},
  const SConnect extends EndpointStream = {},
  const RConnect extends HandlerReturn<VConnect, SConnect> | Absent = Absent,
  const VOptions extends EndpointValidate = {},
  const SOptions extends EndpointStream = {},
  const ROptions extends HandlerReturn<VOptions, SOptions> | Absent = Absent,
  const VTrace extends EndpointValidate = {},
  const STrace extends EndpointStream = {},
  const RTrace extends HandlerReturn<VTrace, STrace> | Absent = Absent,
  const VQuery extends EndpointValidate = {},
  const SQuery extends EndpointStream = {},
  const RQuery extends HandlerReturn<VQuery, SQuery> | Absent = Absent,
>(
  def:
    | (SingleEndpointDef<V, M, St, R> & NotMulti)
    | (MultiEndpointDef<
        P,
        VGet,
        SGet,
        RGet,
        VHead,
        SHead,
        RHead,
        VPatch,
        SPatch,
        RPatch,
        VPost,
        SPost,
        RPost,
        VPut,
        SPut,
        RPut,
        VDelete,
        SDelete,
        RDelete,
        VConnect,
        SConnect,
        RConnect,
        VOptions,
        SOptions,
        ROptions,
        VTrace,
        STrace,
        RTrace,
        VQuery,
        SQuery,
        RQuery
      > &
        NotSingle),
): [R] extends [Absent]
  ? Endpoint<
      MultiOperations<
        P,
        VGet,
        SGet,
        RGet,
        VHead,
        SHead,
        RHead,
        VPatch,
        SPatch,
        RPatch,
        VPost,
        SPost,
        RPost,
        VPut,
        SPut,
        RPut,
        VDelete,
        SDelete,
        RDelete,
        VConnect,
        SConnect,
        RConnect,
        VOptions,
        SOptions,
        ROptions,
        VTrace,
        STrace,
        RTrace,
        VQuery,
        SQuery,
        RQuery
      >,
      "multi"
    >
  : Endpoint<SingleOperations<V, M, St, R>, "single">;
export function defineEndpoint(def: object): AnyEndpoint {
  const definition = buildEndpointDefinition(def);
  const handler = endpointHandler(definition, def as Pick<MultiEndpointDef, "middleware">);
  return Object.defineProperty(handler, ENDPOINT_KEY, {
    value: definition,
    enumerable: true,
  }) as unknown as AnyEndpoint;
}

type RawParams = NonNullable<H3EventContext["params"]>;
type RawQuery = NonNullable<EventHandlerRequest["query"]>;
type RawHeaders = ReturnType<typeof getRequestHeaders>;

type ValidatedOf<E extends H3Event> = E["context"] extends { readonly validated: infer Parts }
  ? Parts
  : {};

type PartOr<Parts, K extends string, Raw> = Parts extends { readonly [P in K]: infer Out }
  ? Out
  : Raw;

/**
 * The input of an endpoint's handler event: the validated `params`, `query` and `headers` (h3's
 * raw values for parts without a schema) and the request.
 *
 * @example
 * type Input = EndpointInput<EndpointEvent<{ params: typeof IssueParams }>>;
 */
export interface EndpointInput<E extends H3Event = H3Event> {
  params: PartOr<ValidatedOf<E>, "params", RawParams>;
  query: PartOr<ValidatedOf<E>, "query", RawQuery>;
  headers: PartOr<ValidatedOf<E>, "headers", RawHeaders>;
  req: E["req"];
}

/**
 * Reads the input of an endpoint's handler event in one call: the validated `params`, `query` and
 * `headers`, h3's values for parts without a schema, and the request. Params without a schema are
 * decoded once, as `getRouterParams(event, { decode: true })` reads them, by the same rule as a
 * params schema receives them: the endpoint's `decodeParams`, else the `decodeParams` of its
 * registering `defineEndpoints` record, else `true`. Endpoint `middleware` runs before validation,
 * so there every part is read this way, unvalidated. For one raw read, call
 * `getRouterParams(event)` in a middleware or the handler.
 *
 * @example
 * defineEndpoint({
 *   validate: { params: IssueParams },
 *   handler: (event) => {
 *     const { params, query, req } = getEndpointInput(event);
 *     return findIssue(params.id);
 *   },
 * });
 */
export function getEndpointInput<E extends H3Event>(event: E): EndpointInput<E> {
  const validated: Partial<Record<keyof ValidatedInput<EndpointValidate>, unknown>> =
    (event.context as { validated?: object }).validated ?? {};
  return {
    params: Object.hasOwn(validated, "params")
      ? validated.params
      : getRouterParams(event, { decode: endpointParamsDecoding(event) }),
    query: Object.hasOwn(validated, "query") ? validated.query : getQuery(event),
    headers: Object.hasOwn(validated, "headers")
      ? validated.headers
      : Object.fromEntries(event.req.headers),
    req: event.req,
  } as EndpointInput<E>;
}
