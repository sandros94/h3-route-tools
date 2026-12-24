import { defineHandler } from "h3";
import type { H3Event } from "h3";

import type {
  InferJSONRPCMethods,
  JSONRPCEndpoint,
  JSONRPCMethodDefinition,
  JSONRPCOptions,
  JSONRPCValidate,
} from "../json-rpc.ts";
import { createDispatcher } from "./json-rpc.ts";
import type {
  InvocationMiddleware,
  ProtocolFailure,
  ProtocolRequest,
  ProtocolStatus,
} from "./json-rpc.ts";
import { checkErrorStatus } from "./rpc-errors.ts";
import type { ProtocolError, ProtocolErrors } from "./rpc-errors.ts";
import { checkJSONRequest, checkOrigin, streamResponse } from "./rpc-http.ts";
import type { ProtocolChannel } from "./rpc-http.ts";
import type { InputOf, MaybePromise } from "./types.ts";

/** A single, identified HTTP request with protocol metadata independent of params validation. */
export type ProtocolCall<P, V extends JSONRPCValidate = {}, K extends string = string> = Parameters<
  JSONRPCMethodDefinition<V, unknown, H3Event, K>["handler"]
>[0] & {
  readonly id: string | number;
  readonly protocol: P;
  readonly signal: AbortSignal;
  readonly channel: ProtocolChannel;
};

/** Registration and invocation policy for a family of single-request endpoints. */
export interface ProtocolOptions<A extends unknown[], P> {
  readonly errors: ProtocolErrors<A>;
  readonly status?: ProtocolStatus;
  readonly validID: (value: string | number) => boolean;
  readonly inspect: (
    request: ProtocolRequest,
    event: H3Event,
  ) => MaybePromise<{ protocol: P } | ProtocolError>;
}

/** The method and endpoint factories share the output type of inspect(). */
export interface Protocol<P> {
  method<V extends JSONRPCValidate = {}, R = unknown>(
    definition: Method<P, V, string, R>,
  ): Method<P, V, string, R>;
  endpoint<N extends string, V extends Record<N, unknown>, R extends Record<string, unknown>>(
    definition: {
      readonly methods: Record<N, unknown> & {
        [K in keyof V]: Method<P, V[K] & JSONRPCValidate, K & string, unknown>;
      } & { [K in keyof R]: { handler: (...args: never[]) => R[K] } };
      readonly middleware?: readonly InvocationMiddleware<Shared<P, NoInfer<V>>, H3Event>[];
      readonly onError?: (failure: ProtocolFailure, event: H3Event) => MaybePromise<void>;
    },
    options?: Pick<JSONRPCOptions, "allowedOrigins" | "middleware">,
  ): JSONRPCEndpoint<Contracts<V, R>>;
}

/**
 * Bind single-request HTTP methods to a protocol. Reject notifications and arrays before invocation.
 * Return checked protocol data from inspect(), or return or throw a catalog error to stop dispatch.
 */
export function defineJSONRPCProtocol<A extends unknown[], P>(
  options: ProtocolOptions<A, P>,
): Protocol<P> {
  const { errors, inspect, validID } = options;
  const status = { ...options.status };
  for (const [name, value] of Object.entries(status)) {
    if (value !== undefined) checkErrorStatus(name, value);
  }

  return {
    method: (definition) => definition,
    endpoint(definition, { middleware, allowedOrigins } = {}) {
      const dispatch = createDispatcher(definition, 0);
      return defineHandler({
        middleware,
        handler(event) {
          checkOrigin(event, allowedOrigins);
          checkJSONRequest(event);
          return streamResponse(event, (channel, signal) =>
            dispatch(() => event.req.json(), event, {
              channel,
              signal,
              status,
              validID,
              isError: errors.isProtocolError,
              inspect: (request) => inspect(request, event),
            }),
          );
        },
      });
    },
  };
}

// #region internal

type Method<P, V extends JSONRPCValidate, K extends string, R> = {
  readonly validate?: V;
  readonly middleware?: readonly InvocationMiddleware<ProtocolCall<P, NoInfer<V>, K>, H3Event>[];
  readonly handler: (
    call: ProtocolCall<P, NoInfer<V>, K>,
    event: H3Event,
  ) => R & (V extends { result: infer S } ? MaybePromise<InputOf<S> | ProtocolError> : unknown);
};
type Shared<P, V> = {
  [K in keyof V & string]: ProtocolCall<P, V[K] & JSONRPCValidate, K>;
}[keyof V & string];
type Contracts<V, R> = InferJSONRPCMethods<{
  [K in keyof V & keyof R]: {
    validate: V[K];
    handler: () => Exclude<Awaited<R[K]>, ProtocolError>;
  };
}>;

// #endregion
