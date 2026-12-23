import type { StandardSchemaV1 } from "@standard-schema/spec";
import { defineHandler, defineWebSocketHandler } from "h3";
import type { EventHandlerWithFetch, H3Event, Middleware, WebSocketHooks, WebSocketPeer } from "h3";

import { createDispatcher } from "./_internal/json-rpc.ts";
import type { JSONRPCError, JSONRPCFailure } from "./_internal/json-rpc.ts";
import { checkJSONRequest, checkOrigin, jsonResponse } from "./_internal/rpc-http.ts";
import type { Serialize } from "./_internal/serialize.ts";
import type { InputOf, MaybePromise, OutputOf } from "./_internal/types.ts";

export { JSONRPCError } from "./_internal/json-rpc.ts";
export type { JSONRPCFailure } from "./_internal/json-rpc.ts";

declare const contracts: unique symbol;

/** A value on the JSON wire, not necessarily the value a handler returned. */
export type JSONValue =
  | string
  | number
  | boolean
  | null
  | readonly JSONValue[]
  | { readonly [key: string]: JSONValue };

/** A public JSON-RPC error. Narrow application-specific data by code in the client. */
export interface JSONRPCErrorObject {
  code: number;
  message: string;
  data?: JSONValue;
}

/** One invocation. Only notifications omit the ID. A params schema supplies the effective value. */
export interface JSONRPCCall<TParams = unknown, TMethod extends string = string> {
  readonly method: TMethod;
  readonly id?: string | number | null;
  readonly params: TParams;
}

/**
 * Runs after params validation. Return nothing to continue, forward `next()` or return a JSONRPCError.
 * A replacement must fit the result schema's input or, without one, the handler's resolved return.
 * For standalone middleware, specify `TResult` only if it can replace a success.
 */
export type JSONRPCMiddleware<
  TCall extends JSONRPCCall = JSONRPCCall,
  TContext = H3Event | WebSocketPeer,
  TResult = never,
> = <TNext>(
  call: TCall,
  context: TContext,
  next: () => Promise<TNext>,
) => MaybePromise<TNext | TResult | JSONRPCError | void>;

/** Optional Standard Schemas. The handler reads params output and returns result input. */
export interface JSONRPCValidate {
  params?: StandardSchemaV1;
  result?: StandardSchemaV1;
}

/** A method acquires its name when registered. Omit the context argument to share it across transports. */
export interface JSONRPCMethodDefinition<
  TValidate extends JSONRPCValidate = {},
  TReturn = unknown,
  TContext = H3Event | WebSocketPeer,
  TName extends string = string,
> {
  readonly validate?: TValidate;
  readonly middleware?: readonly JSONRPCMiddleware<
    Call<NoInfer<TValidate>, TName>,
    TContext,
    Replacement<NoInfer<TValidate>, NoInfer<TReturn>>
  >[];
  readonly handler: (
    call: Call<NoInfer<TValidate>, TName>,
    context: TContext,
  ) => TReturn & ResultInput<TValidate>;
}

/** Transport options for {@link defineJSONRPCEndpoint}. Route middleware runs before RPC dispatch. */
export type JSONRPCOptions = {
  middleware?: Middleware[];
  /** Replaces the same-origin default. Requests without Origin are allowed. */
  allowedOrigins?: string | (string | RegExp)[] | ((origin: string) => boolean);
  /** Maximum entries per array, including notifications. Defaults to Infinity. Zero disables batches. */
  maxBatchSize?: number;
} & (
  | { transport?: "http"; hooks?: never }
  | { transport: "websocket"; hooks?: Partial<Omit<WebSocketHooks, "message">> }
);

/** An h3 handler carrying the client contracts at the type level only. */
export type JSONRPCEndpoint<TMethods> = EventHandlerWithFetch & { readonly [contracts]?: TMethods };

/**
 * Infer the params sent and successful results received by the client from an endpoint or its method map.
 * Application errors use {@link JSONRPCErrorObject} rather than the result type.
 * @example
 * type Methods = InferJSONRPCMethods<typeof endpoint>;
 * type Lookup = Methods['issues.lookup'];
 */
export type InferJSONRPCMethods<T> =
  T extends JSONRPCEndpoint<infer Methods>
    ? Methods
    : {
        [K in keyof T & string as K extends `rpc.${string}` ? never : K]: T[K] extends {
          validate?: infer V;
          handler: (...args: never[]) => infer R;
        }
          ? Contract<V, R>
          : never;
      };

/**
 * Serve JSON-RPC over HTTP (POST) or one WebSocket connection per upgrade.
 * Shared invocation middleware sees a discriminated union of validated calls.
 * `onError` observes failures privately, including failed notifications. Its return value is ignored.
 * @example
 * const endpoint = defineJSONRPCEndpoint({ methods: { ping: { handler: () => 'pong' } } });
 */
export function defineJSONRPCEndpoint<
  TName extends string,
  TValidate extends Record<TName, unknown>,
  TReturn extends Record<string, unknown>,
  TTransport extends "http" | "websocket" = "http",
>(
  definition: JSONRPCEndpointDefinition<
    TName,
    TValidate,
    TReturn,
    NoInfer<TTransport extends "websocket" ? WebSocketPeer : H3Event>
  >,
  options?: JSONRPCOptions & { transport?: TTransport },
): JSONRPCEndpoint<{
  [K in Exclude<TName, `rpc.${string}`>]: Contract<TValidate[K], TReturn[K]>;
}>;
export function defineJSONRPCEndpoint(
  definition: JSONRPCEndpointDefinition<
    string,
    Record<string, unknown>,
    Record<string, unknown>,
    never
  >,
  options: JSONRPCOptions = {},
): EventHandlerWithFetch {
  const { middleware, allowedOrigins, maxBatchSize = Infinity } = options;
  const dispatch = createDispatcher(definition, maxBatchSize);

  if (options.transport === "websocket") {
    const socket = defineWebSocketHandler({
      ...options.hooks,
      async message(peer, message) {
        const reply = await dispatch(() => message.json(), peer);
        if (reply) peer.send(reply.text);
      },
    });
    return defineHandler({
      middleware,
      handler(event) {
        checkOrigin(event, allowedOrigins);
        return socket(event);
      },
    });
  }

  return defineHandler({
    middleware,
    async handler(event) {
      checkJSONRequest(event);
      checkOrigin(event, allowedOrigins);

      const reply = await dispatch(() => event.req.json(), event);
      return reply ? jsonResponse(reply) : new Response(null, { status: 204 });
    },
  });
}

/**
 * Define a reusable method. Annotate the second argument as H3Event or WebSocketPeer to require that transport.
 * @example
 * const lookup = defineJSONRPCMethod({ validate: { params: Lookup }, handler: ({ params }) => findIssue(params) });
 */
export function defineJSONRPCMethod<
  TValidate extends JSONRPCValidate = {},
  TReturn = unknown,
  TContext extends H3Event | WebSocketPeer = H3Event | WebSocketPeer,
>(
  definition: JSONRPCMethodDefinition<TValidate, TReturn, TContext>,
): JSONRPCMethodDefinition<TValidate, TReturn, TContext> {
  return definition;
}

/** An endpoint's RPC configuration. Method schemas drive contextual typing independently of handler returns. */
export interface JSONRPCEndpointDefinition<
  TName extends string,
  TValidate extends Record<TName, unknown>,
  TReturn extends Record<string, unknown>,
  TContext,
> {
  // Infer keys even when no method supplies a schema. Infer returns separately so callbacks get contextual types.
  readonly methods: Record<TName, unknown> & {
    [K in keyof TValidate]: JSONRPCMethodDefinition<
      TValidate[K] & JSONRPCValidate,
      NoInfer<TReturn[K & string]>,
      TContext,
      K & string
    >;
  } & { [K in keyof TReturn]: { handler: (...args: never[]) => TReturn[K] } };
  readonly middleware?: readonly JSONRPCMiddleware<
    SharedCall<NoInfer<TValidate>>,
    TContext,
    SharedReplacement<NoInfer<TValidate>, NoInfer<TReturn>>
  >[];
  readonly onError?: (failure: JSONRPCFailure, context: TContext) => MaybePromise<void>;
}

// #region internal

type Params = Extract<JSONValue, object> | undefined;
type Call<V, K extends string> = JSONRPCCall<
  V extends { params: infer P } ? OutputOf<P> : Params,
  K
>;
type SharedCall<V> = { [K in keyof V & string]: Call<V[K], K> }[keyof V & string];
type Replacement<V, R> = V extends { result: infer S }
  ? InputOf<S>
  : Exclude<Awaited<R>, JSONRPCError>;

// Intersect across methods, not across the alternatives within one method's result.
// A method returning `any` must not erase the other methods' constraints.
type Known<T> = unknown extends T ? unknown : T;
type SharedReplacement<V, R> = {
  [K in keyof R]: (value: Known<Replacement<K extends keyof V ? V[K] : {}, R[K]>>) => void;
}[keyof R] extends (value: infer T) => void
  ? T
  : never;

type ResultInput<V> = V extends { result: infer S }
  ? MaybePromise<InputOf<S> | JSONRPCError>
  : unknown;
type Contract<V, R> = ClientContract<
  V extends { params: infer P } ? WireParams<InputOf<P>> : Params,
  WireResult<V extends { result: infer S } ? OutputOf<S> : Exclude<Awaited<R>, JSONRPCError>>
>;
type ClientContract<P, R> = undefined extends P
  ? { params?: P; result: R }
  : { params: P; result: R };
type WireParams<T> = unknown extends T ? Params : T extends object | undefined ? T : never;
type WireResult<T> = unknown extends T
  ? JSONValue
  : T extends void
    ? null
    : T extends { toJSON(key: string): infer U }
      ? Exclude<Serialize<U>, undefined>
      : T extends JSONValue
        ? T
        : Serialize<T>;

// #endregion
