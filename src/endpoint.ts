import type { StandardSchemaV1 } from "@standard-schema/spec";
import { getQuery, getRouterParams, readBody } from "h3";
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
} from "h3";

import { createEndpointHandler } from "./_internal/dispatch.ts";
import { createRecord } from "./_internal/object.ts";
import type { REFUSALS } from "./_internal/refusals.ts";
import { isBodyValidated, shouldDecodeParams } from "./_internal/route-meta.ts";
import type {
  ConstCompatible,
  InputOf,
  MaybePromise,
  OutputOf,
  UnknownKeys,
  ValuesOf,
  Writable,
} from "./_internal/types.ts";
import { ENDPOINT_KEY, buildEndpointDefinition } from "./definition.ts";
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
 * const found: ResponseDescriptor = { headers: z.object({ location: z.string().min(1) }), body: z.null() };
 */
export interface ResponseDescriptor {
  headers?: Schema;
  body?: Schema;
}

/**
 * Responses keyed by status code: a body schema or a {@link ResponseDescriptor}.
 *
 * @example
 * const response: StatusResponses = { 200: Issue, 302: { headers: Redirect, body: z.null() } };
 */
export type StatusResponses = { readonly [status: number]: Schema | ResponseDescriptor };

/**
 * Maps a failed validation to the error to throw instead of the default `400`.
 *
 * @example
 * const onError: ValidationErrorHook = (result) => ({ status: 422, message: result.issues[0]?.message });
 */
export type ValidationErrorHook = NonNullable<
  NonNullable<Parameters<typeof defineValidatedHandler>[0]["validate"]>["onError"]
>;

/**
 * The schemas of one method in a multi-method endpoint. A bare `body` schema means `application/json`, and a bare `response` schema means status `200`.
 *
 * @example
 * const validate: MethodValidate = { query: ListQuery, response: { 200: IssueList, 400: Problem } };
 */
export interface MethodValidate {
  query?: Schema;
  headers?: Schema;
  body?: Schema | MediaTypeSchemas;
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
 * The request of an endpoint's handler event. Each reader validates the body once:
 *
 * - `json()` resolves to the OUTPUT of a JSON body schema.
 * - `text()` resolves to the OUTPUT of a text body schema, such as `text/plain` or `text/csv`, and to the text as sent for a body of another kind. An OUTPUT that is not a string rejects with a `500`.
 * - `formData()` resolves to a new `FormData` of the OUTPUT of a `multipart/form-data` or `application/x-www-form-urlencoded` body schema: a list becomes a repeated field, and an `undefined` field is left out. An OUTPUT whose fields are not strings, files or lists of them, as a coerced number, rejects with a `500`.
 * - `clone()` is a copy validating the same way.
 * - `arrayBuffer()`, `bytes()`, `blob()` and `body` read the raw body, never validated.
 *
 * `getEndpointInput(event).body()` resolves to the OUTPUT of any body schema, whatever its shape. For a media type declared under `raw.body`, `json()`, `text()` and `formData()` reject with a `415`. h3's `readBody(event)` reads through `text()` or `formData()`, so it shares their rules. A request assigned to `event.req`, as h3's `assertBodySize` does, is validated the same way.
 *
 * It stays assignable to h3's request. Like h3's own request proxies, `new Request(req)` and `fetch(req)` refuse it: build a new request from its `url`, `method`, `headers` and `body` instead.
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
 * The validated OUTPUT of the `params`, `query` and `headers` schemas, and a `body` reader resolving to the OUTPUT of the body schema the request matched.
 *
 * @example
 * type Parts = ValidatedInput<{ params: typeof IssueParams }>; // { params: { id: number } }
 * type Body = ValidatedInput<{ body: typeof NewIssue }>; // { body: () => Promise<{ title: string }> }
 */
export type ValidatedInput<V> = {
  -readonly [
    K in keyof V as K extends "params" | "query" | "headers" | "body" ? K : never
  ]-?: K extends "body"
    ? () => Promise<OutputOf<ValuesOf<BodySchemas<Exclude<V[K], undefined>>>>>
    : OutputOf<Exclude<V[K], undefined>>;
};

/**
 * The event a handler receives: an h3 `H3Event` with the validated parts and the body reader on `context.validated`, and the JSON body OUTPUT behind `req.json()`.
 *
 * @example
 * const handler = (event: EndpointEvent<{ params: typeof IssueParams }>) => event.context.validated.params.id;
 */
export type EndpointEvent<V extends EndpointValidate = {}> = WithJSONBody<V> & {
  readonly context: { readonly validated: ValidatedInput<V> };
};

/**
 * What a handler may return. For a declared status, it is the INPUT of the status's response schema, a bare schema declaring status `200`. For a status without a schema or without a body, it is a `Response`, an h3 `HTTPResponse`, a `ReadableStream` or a `Blob`. Without a response schema, or for a raw status, it is anything.
 *
 * The INPUT is validated at runtime, and its OUTPUT is sent. A plain value for an undeclared status is refused, and a `Response` without body is validated as `null`.
 *
 * @example
 * type Return = HandlerReturn<{ response: typeof Issue }, {}>;
 */
export type HandlerReturn<V, St> =
  HasRawResponse<St> extends true
    ? unknown
    : V extends { response: infer Rs }
      ? MaybePromise<ResponseInput<Rs>>
      : unknown;

/**
 * A single-form endpoint definition.
 *
 * @example
 * const def: SingleEndpointDef = { method: "GET", handler: () => "ok" };
 */
export interface SingleEndpointDef<
  V extends EndpointValidate = EndpointValidate,
  M extends EndpointMethod | undefined = EndpointMethod | undefined,
  St extends EndpointRaw = EndpointRaw,
  R = unknown,
> {
  method?: M;
  /**
   * Passes `validate.params` the route params decoded once, as h3's `getRouterParams(event, { decode: true })` reads them. An encoded `/` or `\` stays encoded. Defaults to `false`: the raw params, as `getRouterParams(event)` reads them.
   */
  decodeParams?: boolean;
  validate?: V &
    CheckValidate<V, EndpointValidate> &
    CheckBodyless<V, M> &
    Pick<EndpointValidate, "onError">;
  raw?: St & CheckRaw<St> & CheckBodyless<St, M>;
  /**
   * Runs before the endpoint checks the method and validates the request, outermost first. A middleware that returns a value answers instead of the handler, as h3 middleware does, and its value skips `validate.response`.
   */
  middleware?: Middleware[];
  openapi?: OpenAPIOperationOverride;
  handler: (event: EndpointEvent<V>) => R;
}

/**
 * The schemas of one method of a multi-method endpoint: its own over the shared ones, as {@link SharedValidate} describes.
 *
 * @example
 * type Get = MergedValidate<{ params: typeof IssueParams }, { query: typeof ListQuery }>;
 */
export type MergedValidate<Shared, Own> = Omit<Shared, keyof Own | "response"> &
  Omit<Own, "response"> &
  MergedResponse<Shared, Own>;

/**
 * One method of a multi-form endpoint. Its schemas apply over the endpoint's shared ones.
 *
 * @example
 * const get: MethodEndpointDef = { validate: { query: ListQuery }, handler: () => [] };
 */
export interface MethodEndpointDef<
  V extends MethodValidate = MethodValidate,
  St extends EndpointRaw = EndpointRaw,
  R = unknown,
  Shared extends SharedValidate = SharedValidate,
> {
  validate?: V & CheckValidate<V, MethodValidate> & Pick<MethodValidate, "onError">;
  raw?: St & CheckRaw<St>;
  /**
   * Runs once the request method matches, before the request is validated, outermost first. A middleware that returns a value answers instead of the handler, as h3 middleware does, and its value skips `validate.response`.
   */
  middleware?: Middleware[];
  openapi?: OpenAPIOperationOverride;
  handler: (event: EndpointEvent<MergedValidate<Shared, V>>) => R;
}

/**
 * The declared types of one operation: its schemas, route `params` included, its raw bodies and statuses, and its handler return.
 *
 * @example
 * type Get = OperationTypes<{ query: typeof ListQuery }, {}, Issue[]>;
 */
export interface OperationTypes<V = EndpointValidate, St = EndpointRaw, R = unknown> {
  readonly validate: V;
  readonly raw: St;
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
 * The type-only payload of an endpoint: its form, its operations and their wire contracts. It is never set at runtime.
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
    Pick<SingleEndpointDef, "decodeParams">
> {
  readonly body?: MediaTypeSchemas;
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

/**
 * The wire contract of one operation, as this library's client sends and receives it:
 *
 * - `params`, `query`, `headers` and `body`: the client inputs, `unknown` when undeclared. `body` is keyed by media type.
 * - `response`: the body the client receives for each status, or `default` without a response schema.
 * - `errors`: the errors the endpoint answers on its own. That is a `400` for a request failing its schemas or with an unreadable body, or the status `onError` returns instead. A body of an undeclared media type gets a `415`.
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
        response: MergedStatuses<SchemaWires<V, R>, RawWires<St>>;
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

/**
 * The request stock clients, such as Nuxt's `$fetch` and fetchdts, read from an endpoint. That is the JSON body input, a string-only query and the headers input, each a union over methods.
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
 * The response body of an endpoint before serialization. That is the OUTPUT of each status's response schema, each raw status's body by media type, or the handler return without a response schema.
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

/**
 * A multi-form endpoint definition: the schemas its methods share, then one definition per method.
 *
 * @example
 * const def = { validate: { params: IssueParams }, get: { handler: () => issue }, delete: { handler: remove } };
 */
export interface MultiEndpointDef<
  VS extends SharedValidate = SharedValidate,
  VGet extends MethodValidate = MethodValidate,
  SGet extends EndpointRaw = EndpointRaw,
  RGet = unknown,
  VHead extends MethodValidate = MethodValidate,
  SHead extends EndpointRaw = EndpointRaw,
  RHead = unknown,
  VPatch extends MethodValidate = MethodValidate,
  SPatch extends EndpointRaw = EndpointRaw,
  RPatch = unknown,
  VPost extends MethodValidate = MethodValidate,
  SPost extends EndpointRaw = EndpointRaw,
  RPost = unknown,
  VPut extends MethodValidate = MethodValidate,
  SPut extends EndpointRaw = EndpointRaw,
  RPut = unknown,
  VDelete extends MethodValidate = MethodValidate,
  SDelete extends EndpointRaw = EndpointRaw,
  RDelete = unknown,
  VConnect extends MethodValidate = MethodValidate,
  SConnect extends EndpointRaw = EndpointRaw,
  RConnect = unknown,
  VOptions extends MethodValidate = MethodValidate,
  SOptions extends EndpointRaw = EndpointRaw,
  ROptions = unknown,
  VTrace extends MethodValidate = MethodValidate,
  STrace extends EndpointRaw = EndpointRaw,
  RTrace = unknown,
  VQuery extends MethodValidate = MethodValidate,
  SQuery extends EndpointRaw = EndpointRaw,
  RQuery = unknown,
> {
  /**
   * Passes every method's params schema the route params decoded once, as h3's `getRouterParams(event, { decode: true })` reads them. An encoded `/` or `\` stays encoded. Defaults to `false`: the raw params, as `getRouterParams(event)` reads them.
   */
  decodeParams?: boolean;
  validate?: VS &
    CheckValidate<VS, SharedValidate, Refusal<"sharedValidateKey">> &
    Pick<SharedValidate, "onError">;
  /**
   * Runs before the endpoint checks the method and validates the request, outermost first. A middleware that returns a value answers instead of the handler, as h3 middleware does, and its value skips `validate.response`.
   */
  middleware?: Middleware[];
  openapi?: OpenAPIOperationOverride;
  get?: MethodEndpointDef<VGet, SGet, RGet, VS> & BodylessDef<VGet, SGet>;
  head?: MethodEndpointDef<VHead, SHead, RHead, VS> & BodylessDef<VHead, SHead>;
  patch?: MethodEndpointDef<VPatch, SPatch, RPatch, VS>;
  post?: MethodEndpointDef<VPost, SPost, RPost, VS>;
  put?: MethodEndpointDef<VPut, SPut, RPut, VS>;
  delete?: MethodEndpointDef<VDelete, SDelete, RDelete, VS>;
  connect?: MethodEndpointDef<VConnect, SConnect, RConnect, VS>;
  options?: MethodEndpointDef<VOptions, SOptions, ROptions, VS>;
  trace?: MethodEndpointDef<VTrace, STrace, RTrace, VS>;
  query?: MethodEndpointDef<VQuery, SQuery, RQuery, VS>;
}

/**
 * The input of an endpoint's handler event: the validated `params`, `query` and `headers`, a `body` reader resolving to the body OUTPUT, and the request. Parts without a schema hold h3's raw values.
 *
 * @example
 * type Input = EndpointInput<EndpointEvent<{ params: typeof IssueParams }>>;
 */
export interface EndpointInput<E extends H3Event = H3Event> {
  params: PartOr<ValidatedOf<E>, "params", NonNullable<H3EventContext["params"]>>;
  query: PartOr<ValidatedOf<E>, "query", NonNullable<EventHandlerRequest["query"]>>;
  headers: PartOr<ValidatedOf<E>, "headers", Record<string, string>>;
  body: PartOr<ValidatedOf<E>, "body", () => Promise<unknown>>;
  req: E["req"];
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
  const V extends EndpointValidate = {},
  const M extends EndpointMethod | undefined = undefined,
  const St extends EndpointRaw = {},
  const R extends HandlerReturn<V, St> | Absent = Absent,
  const VS extends SharedValidate = {},
  const VGet extends MethodValidate = {},
  const SGet extends EndpointRaw = {},
  const RGet extends HandlerReturn<MergedValidate<VS, VGet>, SGet> | Absent = Absent,
  const VHead extends MethodValidate = {},
  const SHead extends EndpointRaw = {},
  const RHead extends HandlerReturn<MergedValidate<VS, VHead>, SHead> | Absent = Absent,
  const VPatch extends MethodValidate = {},
  const SPatch extends EndpointRaw = {},
  const RPatch extends HandlerReturn<MergedValidate<VS, VPatch>, SPatch> | Absent = Absent,
  const VPost extends MethodValidate = {},
  const SPost extends EndpointRaw = {},
  const RPost extends HandlerReturn<MergedValidate<VS, VPost>, SPost> | Absent = Absent,
  const VPut extends MethodValidate = {},
  const SPut extends EndpointRaw = {},
  const RPut extends HandlerReturn<MergedValidate<VS, VPut>, SPut> | Absent = Absent,
  const VDelete extends MethodValidate = {},
  const SDelete extends EndpointRaw = {},
  const RDelete extends HandlerReturn<MergedValidate<VS, VDelete>, SDelete> | Absent = Absent,
  const VConnect extends MethodValidate = {},
  const SConnect extends EndpointRaw = {},
  const RConnect extends HandlerReturn<MergedValidate<VS, VConnect>, SConnect> | Absent = Absent,
  const VOptions extends MethodValidate = {},
  const SOptions extends EndpointRaw = {},
  const ROptions extends HandlerReturn<MergedValidate<VS, VOptions>, SOptions> | Absent = Absent,
  const VTrace extends MethodValidate = {},
  const STrace extends EndpointRaw = {},
  const RTrace extends HandlerReturn<MergedValidate<VS, VTrace>, STrace> | Absent = Absent,
  const VQuery extends MethodValidate = {},
  const SQuery extends EndpointRaw = {},
  const RQuery extends HandlerReturn<MergedValidate<VS, VQuery>, SQuery> | Absent = Absent,
  const H = unknown,
>(
  def:
    | (SingleEndpointDef<V, M, St, R> & { readonly handler: H } & NotMulti)
    | (MultiEndpointDef<
        VS,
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
): IsAbsent<R> extends true
  ? // A handler typed `any`, such as Nuxt's auto-imported `defineEventHandler`, returns `unknown`
    [0] extends [1 & H]
    ? Endpoint<SingleOperations<V, M, St, unknown>, "single">
    : Endpoint<
        MultiOperations<
          VS,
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
  const handler = createEndpointHandler(definition, def as Pick<MultiEndpointDef, "middleware">);

  return Object.defineProperty(handler, ENDPOINT_KEY, {
    value: definition,
    enumerable: true,
  }) as unknown as AnyEndpoint;
}

/**
 * Reads the input of an endpoint's handler event in one call: the validated `params`, `query` and `headers`, a `body()` reader, and the request. Parts without a schema hold h3's values. Params without a schema are read as a params schema receives them: decoded once with `decodeParams: true`, raw otherwise.
 *
 * `body()` resolves to the OUTPUT of the body schema the request matched, whatever its media type and its shape, typed as the union of every body schema's OUTPUT. It validates once, sharing the result with `req.json()`. A body sent as a media type declared under `raw.body` rejects with a `415`: read it with `req.arrayBuffer()`, `req.bytes()`, `req.blob()` or `req.body`. Without a body schema, `body()` reads as h3's `readBody(event)`.
 *
 * Endpoint and record `middleware` run before validation, so there every part is read this way, unvalidated. On an operation with a body schema, `body()` there rejects instead, since reading the body would leave none to validate.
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
export function getEndpointInput<E extends H3Event>(event: E): EndpointInput<E> {
  const validated: Partial<Record<"params" | "query" | "headers" | "body", unknown>> =
    (event.context as { validated?: object }).validated ?? {};

  return {
    params: Object.hasOwn(validated, "params")
      ? validated.params
      : getRouterParams(event, { decode: shouldDecodeParams(event) }),
    query: Object.hasOwn(validated, "query") ? validated.query : getQuery(event),
    headers: Object.hasOwn(validated, "headers")
      ? validated.headers
      : createRecord(event.req.headers),
    body: Object.hasOwn(validated, "body")
      ? validated.body
      : async () => {
          if (isBodyValidated(event)) {
            throw new TypeError(
              "getEndpointInput: body() is read in the handler, once its schema validated it: a middleware reading it would leave no body to validate",
            );
          }

          return readBody(event);
        },
    req: event.req,
  } as EndpointInput<E>;
}

// #region internal

type Schema = StandardSchemaV1;

type JSONMediaType = "application/json" | `${string}+json` | "application/*";

type BodySchemas<B> = B extends Schema ? { readonly "application/json": B } : B;

type JSONBodySchema<B> = ValuesOf<
  Pick<BodySchemas<B>, Extract<keyof BodySchemas<B>, JSONMediaType>>
>;

type OrUnknown<T> = [T] extends [never] ? unknown : T;

type JSONBodyOutput<V> = V extends { body: infer B } ? OutputOf<JSONBodySchema<B>> : never;

type WithJSONBody<V> = [JSONBodyOutput<V>] extends [never]
  ? H3Event
  : Omit<H3Event, "req"> & { readonly req: EndpointRequest<JSONBodyOutput<V>> };

type HasRawResponse<St> = St extends { response: infer R }
  ? [keyof R] extends [never]
    ? false
    : true
  : false;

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
  >;

type CanTake<V, Item> = unknown extends V
  ? true
  : [Extract<V, Item>] extends [never]
    ? false
    : true;

type LowercaseKeys<I> = {
  [K in keyof I]: string extends K ? K : K extends Lowercase<K & string> ? K : never;
}[keyof I];

type HeaderValueKeys<I> = {
  [K in keyof I]-?: CanTake<I[K], K extends "set-cookie" ? readonly unknown[] : string> extends true
    ? K
    : never;
}[keyof I];

type CheckHeaders<H> = H extends Schema
  ? InputOf<H> extends infer I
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

type CheckDescriptor<D> = D extends Schema
  ? {}
  : [keyof D] extends [never]
    ? { [M in Refusal<"emptyDescriptor">]: never }
    : UnknownKeys<D, keyof ResponseDescriptor, Refusal<"responseKey">> &
        (D extends { headers: infer H } ? { headers: CheckHeaders<H> } : {});

type CheckValidate<V, Known, Message extends string = Refusal<"validateKey">> = UnknownKeys<
  V,
  keyof Known,
  Message
> &
  (V extends { body: infer B } ? { body: B extends Schema ? {} : CheckMediaTypes<B> } : {}) &
  (V extends { response: infer Rs }
    ? {
        response: Rs extends Schema
          ? {}
          : UnknownKeys<Rs, number | `${number}`, Refusal<"statusCode">> & {
              [S in keyof Rs]: CheckDescriptor<Rs[S]>;
            };
      }
    : {});

type CheckRaw<St> = UnknownKeys<St, keyof EndpointRaw, Refusal<"rawKey">> &
  (St extends { body: infer B } ? { body: CheckMediaTypes<B> } : {}) &
  (St extends { response: infer R }
    ? {
        response: UnknownKeys<R, number | `${number}`, Refusal<"statusCode">> & {
          [S in keyof R]: CheckMediaTypes<R[S]>;
        };
      }
    : {});

type IsBodylessOnly<M> = [M] extends [undefined]
  ? false
  : [M extends readonly MethodName[] ? M[number] : M] extends ["GET" | "HEAD" | "get" | "head"]
    ? true
    : false;

type RefusedBody<T> = UnknownKeys<T, Exclude<keyof T, "body">, Refusal<"bodyless">>;

type CheckBodyless<T, M> = IsBodylessOnly<M> extends true ? RefusedBody<T> : {};

type StatusMap<Rs> = Rs extends Schema ? { 200: Rs } : { [K in keyof Rs as StatusKey<K>]: Rs[K] };

type BodyOf<D> = D extends Schema
  ? D
  : D extends { readonly body: infer B extends Schema }
    ? B
    : never;

/** The body schema of each status, without the statuses that declare none. */
type BodyMap<Rs> = {
  [K in keyof StatusMap<Rs> as [BodyOf<StatusMap<Rs>[K]>] extends [never] ? never : K]: BodyOf<
    StatusMap<Rs>[K]
  >;
};

type MergedResponse<Shared, Own> = Shared extends { readonly response: infer SharedRs }
  ? Own extends { readonly response: infer OwnRs }
    ? { readonly response: Omit<StatusMap<SharedRs>, keyof StatusMap<OwnRs>> & StatusMap<OwnRs> }
    : { readonly response: SharedRs }
  : Pick<Own, Extract<keyof Own, "response">>;

type DefinitionMethod<Ops> = "*" extends keyof Ops
  ? keyof Ops extends "*"
    ? undefined
    : readonly HTTPMethod[] | undefined
  : readonly Extract<keyof Ops, HTTPMethod>[];

type SchemaOf<V, K extends string> = V extends { readonly [P in K]: infer S } ? S : never;

type PartInput<V, K extends string> = [SchemaOf<V, K>] extends [never]
  ? unknown
  : InputOf<SchemaOf<V, K>>;

type JSONBodyInput<V> =
  JSONBodySchema<SchemaOf<V, "body">> extends infer S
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

type RawBodyInput<St> = St extends { readonly body: infer B } ? { [M in keyof B]: BodyInit } : {};

type BodyInput<V, St> =
  SchemaBodyInput<V> extends infer Schemas
    ? RawBodyInput<St> extends infer Raws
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
type WireBody<D> = [BodyOf<D>] extends [never] ? unknown : OutputOf<BodyOf<D>>;

type SchemaResponses<V, R> = V extends { readonly response: infer Rs }
  ? { [K in keyof StatusMap<Rs>]: WireBody<StatusMap<Rs>[K]> }
  : { default: Writable<Awaited<R>> };

type RawResponses<St> = St extends { readonly response: infer R }
  ? { [K in keyof R as StatusKey<K>]: ReadableStream<Uint8Array> }
  : {};

/**
 * A raw media type as ofetch's `detectResponseType` resolves it by default: a JSON one (or a range taking JSON) is parsed as JSON, `text/event-stream` stays a byte stream, other text is read as a string and any other media type as a `Blob`.
 */
type DetectedBody<M> = M extends JSONMediaType | "*/*"
  ? unknown
  : M extends "text/event-stream"
    ? ReadableStream<Uint8Array>
    : M extends "text/*"
      ? string | ReadableStream<Uint8Array>
      : M extends
            | `text/${string}`
            | "image/svg"
            | "application/xml"
            | "application/xhtml"
            | "application/html"
        ? string
        : Blob;

/** A raw status as the client receives it by default, per media type it is sent as. */
type RawWire<Media> = { [M in keyof Media]: DetectedBody<M> }[keyof Media];

type RawWires<St> = St extends { readonly response: infer R }
  ? { [K in keyof R as StatusKey<K>]: RawWire<R[K]> }
  : {};

type SchemaWires<V, R> = {
  [S in keyof SchemaResponses<V, R>]: ResponseWire<SchemaResponses<V, R>[S]>;
};

type MergedStatuses<A, B> = {
  [K in keyof A | keyof B]: (K extends keyof A ? A[K] : never) | (K extends keyof B ? B[K] : never);
};

type Responses<Op> =
  Op extends OperationTypes<infer V, infer St, infer R>
    ? MergedStatuses<SchemaResponses<V, R>, RawResponses<St>>
    : never;

type HasRequestSchema<V> = [
  SchemaOf<V, "params"> | SchemaOf<V, "query"> | SchemaOf<V, "headers"> | SchemaOf<V, "body">,
] extends [never]
  ? false
  : true;

type ImplicitErrors<V, St> = ([BadRequests<V>] extends [never] ? {} : { 400: BadRequests<V> }) &
  ([SchemaOf<V, "body"> | SchemaOf<St, "body">] extends [never] ? {} : { 415: ErrorWire });

// A failed validation answers with the error of `validate.onError` when declared, which the endpoint declares itself
type BadRequests<V> =
  | (HasRequestSchema<V> extends true
      ? V extends { onError: ValidationErrorHook }
        ? never
        : ValidationErrorWire
      : never)
  | ([SchemaOf<V, "body">] extends [never] ? never : InvalidBodyErrorWire);

type ClientRequest<Op> =
  Op extends OperationTypes<infer V>
    ? {
        body: OrUnknown<JSONBodyInput<V>>;
        query: StringQuery<PartInput<V, "query">, OutputOf<SchemaOf<V, "query">>>;
        headers: OperationWire<Op>["headers"];
      }
    : never;

type ClientRequests<Ops> = ClientRequest<NonNullable<ValuesOf<Ops>>>;

/** The type argument of a handler return that is not declared. */
interface Absent {
  readonly "~absent": true;
}

/**
 * Whether a handler return is not declared. A handler returning `any`, or `never` (one that only throws), still declares one.
 */
type IsAbsent<R> = [0] extends [1 & R]
  ? false
  : [R] extends [never]
    ? false
    : [R] extends [Absent]
      ? true
      : false;

type BodylessDef<V, St> = { validate?: RefusedBody<V>; raw?: RefusedBody<St> };

type NotMulti = { readonly [M in Lowercase<HTTPMethod>]?: undefined };

type NotSingle = {
  readonly handler?: undefined;
  readonly method?: undefined;
  readonly raw?: undefined;
};

type SingleOperationKeys<M> = M extends MethodName
  ? Uppercase<M>
  : M extends readonly MethodName[]
    ? Uppercase<M[number]>
    : "*";

type SingleOperations<V extends EndpointValidate, M, St extends EndpointRaw, R> = {
  readonly [K in SingleOperationKeys<M>]: OperationTypes<V, St, R>;
};

type MethodOperationKey<M extends HTTPMethod, R> = IsAbsent<R> extends true ? never : M;

type ResponseInput<Rs> =
  | ConstCompatible<InputOf<ValuesOf<BodyMap<Rs>>>>
  | Response
  | HTTPResponse
  | ReadableStream
  | Blob;

type MultiOperations<
  VS,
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
> = MethodOperation<"GET", VS, VGet, SGet, RGet> &
  MethodOperation<"HEAD", VS, VHead, SHead, RHead> &
  MethodOperation<"PATCH", VS, VPatch, SPatch, RPatch> &
  MethodOperation<"POST", VS, VPost, SPost, RPost> &
  MethodOperation<"PUT", VS, VPut, SPut, RPut> &
  MethodOperation<"DELETE", VS, VDelete, SDelete, RDelete> &
  MethodOperation<"CONNECT", VS, VConnect, SConnect, RConnect> &
  MethodOperation<"OPTIONS", VS, VOptions, SOptions, ROptions> &
  MethodOperation<"TRACE", VS, VTrace, STrace, RTrace> &
  MethodOperation<"QUERY", VS, VQuery, SQuery, RQuery>;

type MethodOperation<M extends HTTPMethod, VS, V, St, R> =
  IsAbsent<R> extends true
    ? {}
    : { readonly [K in MethodOperationKey<M, R>]: OperationTypes<MergedValidate<VS, V>, St, R> };

type ValidatedOf<E extends H3Event> = E["context"] extends { readonly validated: infer Parts }
  ? Parts
  : {};

type PartOr<Parts, K extends string, Unvalidated> = Parts extends {
  readonly [P in K]: infer Out;
}
  ? Out
  : Unvalidated;

// #endregion
