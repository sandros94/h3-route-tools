import { HTTPError } from "h3";
import type { H3Event, WebSocketPeer } from "h3";

import type {
  JSONRPCCall,
  JSONRPCEndpointDefinition,
  JSONRPCMiddleware,
  JSONRPCValidate,
} from "../json-rpc.ts";
import { createRecord, isPlainObject } from "./object.ts";
import { checkSchema } from "./schema.ts";
import type { SchemaCheck } from "./schema.ts";
import type { MaybePromise } from "./types.ts";

const parseError = { code: -32700, message: "Parse error" };
const invalidRequest = { code: -32600, message: "Invalid Request" };
const methodNotFound = { code: -32601, message: "Method not found" };
const invalidParams = { code: -32602, message: "Invalid params" };
const internalError = { code: -32603, message: "Internal error" };
const noFailure = Symbol("noFailure");

/** Private diagnostics for one occurrence. A message can fail before there is a method or ID. */
export type JSONRPCFailure = {
  readonly method?: string;
  readonly id?: ID;
} & (
  | ({ readonly source: "params" | "result" } & Exclude<SchemaCheck<never>, { kind: "success" }>)
  | {
      readonly source: "parse" | "middleware" | "handler" | "serialization";
      readonly kind: "exception";
      readonly cause: unknown;
    }
  | {
      readonly source: "middleware" | "handler";
      readonly kind: "application";
      readonly cause: JSONRPCError;
    }
  | {
      readonly source: "batch" | "request" | "method" | "params";
      readonly kind: "protocol";
      readonly code: number;
    }
);

/**
 * A deliberate public failure. Return it for middleware to observe via `next()`, or throw it for middleware to catch.
 * Only code, message and optional data are sent. Never put secrets in these fields.
 * @example
 * throw new JSONRPCError({code:1001,message:'Room full',data:{capacity:8}});
 */
export class JSONRPCError extends Error {
  readonly #code: number;
  readonly data?: unknown;

  get code(): number {
    return this.#code;
  }

  /** Recognize deliberate failures without inspecting an unknown exception's prototype. */
  static isJSONRPCError(value: unknown): value is JSONRPCError {
    return typeof value === "object" && value !== null && #code in value;
  }

  constructor({ code, message, data }: ErrorDetails) {
    super(message);
    if (!Number.isInteger(code) || (code >= -32768 && code <= -32000)) {
      throw new TypeError(
        "Use an integer JSON-RPC application code outside the reserved range -32768 to -32000",
      );
    }
    this.name = "JSONRPCError";
    this.#code = code;
    this.data = data;
  }
}

/** Bind a method table once. Only the transport context is shared across calls in a batch. */
export function createDispatcher(
  definition: JSONRPCEndpointDefinition<
    string,
    Record<string, unknown>,
    Record<string, unknown>,
    never
  >,
  maxBatchSize: number,
): (read: () => unknown, context: Context) => Promise<string | undefined> {
  if (maxBatchSize !== Infinity && (!Number.isSafeInteger(maxBatchSize) || maxBatchSize < 0)) {
    throw new TypeError("maxBatchSize must be a non-negative integer or Infinity");
  }

  // Registration checks the context and schema directions. Dispatch checks the method name and params.
  const { methods, middleware = [], onError } = definition as RuntimeDefinition;
  const table = createRecord<RuntimeMethod>();
  for (const [name, method] of Object.entries(methods)) {
    table[name] = {
      validate: method.validate,
      middleware: [...middleware, ...(method.middleware ?? [])],
      handler: method.handler,
    };
  }

  return async function dispatch(
    read: () => unknown,
    context: Context,
  ): Promise<string | undefined> {
    async function report(failure: JSONRPCFailure) {
      try {
        await onError?.(failure, context);
      } catch {
        // Diagnostics never replace a reply.
      }
    }

    let body: unknown;
    try {
      body = await read();
    } catch (cause) {
      if (HTTPError.isError(cause)) throw cause;
      await report({ source: "parse", kind: "exception", cause });
      return encodeError(null, parseError);
    }

    const run = (item: unknown) => dispatchCall(item, table, context, report);
    if (!Array.isArray(body)) return run(body);
    if (body.length === 0) {
      await report({ source: "batch", kind: "protocol", code: invalidRequest.code });
      return encodeError(null, invalidRequest);
    }
    if (body.length > maxBatchSize) {
      const error =
        maxBatchSize === 0
          ? { code: -32005, message: "Batch requests are not supported" }
          : { code: -32010, message: "Batch request too large", data: { limit: maxBatchSize } };
      await report({ source: "batch", kind: "protocol", code: error.code });
      if (body.every((item) => isRequest(item) && !Object.hasOwn(item, "id"))) return;
      return encodeError(null, error);
    }

    const replies = await Promise.all(body.map(run));
    const messages = replies.filter((reply) => reply !== undefined);
    if (messages.length) return `[${messages.join(",")}]`;
  };
}

// #region internal

type ID = string | number | null;
type Context = H3Event | WebSocketPeer;
type ErrorDetails = { code: number; message: string; data?: unknown };
type Report = (failure: JSONRPCFailure) => Promise<void>;
type RuntimeMethod = {
  validate?: JSONRPCValidate;
  middleware?: readonly JSONRPCMiddleware[];
  handler: (call: JSONRPCCall, context: Context) => unknown;
};
type RuntimeDefinition = {
  methods: Record<string, RuntimeMethod>;
  middleware?: readonly JSONRPCMiddleware[];
  onError?: (failure: JSONRPCFailure, context: Context) => MaybePromise<void>;
};

function isID(value: unknown): value is ID {
  return (
    value === null ||
    typeof value === "string" ||
    (typeof value === "number" && Number.isFinite(value))
  );
}

function isRequest(
  item: unknown,
): item is { jsonrpc: "2.0"; method: string; id?: ID; params?: unknown } {
  return (
    isPlainObject(item) &&
    item.jsonrpc === "2.0" &&
    typeof item.method === "string" &&
    (!Object.hasOwn(item, "id") || isID(item.id))
  );
}

async function dispatchCall(
  item: unknown,
  table: Record<string, RuntimeMethod>,
  context: Context,
  report: Report,
): Promise<string | undefined> {
  if (!isRequest(item)) {
    const id = isPlainObject(item) && isID(item.id) ? item.id : null;
    await report({ source: "request", kind: "protocol", code: invalidRequest.code, id });
    return encodeError(id, invalidRequest);
  }

  const { method, id } = item;
  const fail = async (failure: JSONRPCFailure, error: ErrorDetails = internalError) => {
    await report({ ...failure, method, id });
    return id === undefined ? undefined : encodeError(id, error);
  };

  let params = item.params;
  if (params !== undefined && (typeof params !== "object" || params === null)) {
    return fail({ source: "params", kind: "protocol", code: invalidParams.code }, invalidParams);
  }
  const selected = table[method];
  if (!selected || method.startsWith("rpc.")) {
    return fail({ source: "method", kind: "protocol", code: methodNotFound.code }, methodNotFound);
  }

  const { validate } = selected;
  if (validate?.params) {
    const checked = await checkSchema(validate.params, params);
    if (checked.kind !== "success") {
      return fail(
        { source: "params", ...checked },
        checked.kind === "issues" ? invalidParams : internalError,
      );
    }
    params = checked.value;
  }

  const call = id === undefined ? { method, params } : { method, id, params };
  const outcome = await invoke(selected, call, context);
  if (outcome.kind === "exception") return fail(outcome);
  if (outcome.kind === "application") {
    let reply: string | undefined;
    try {
      if (id !== undefined) reply = encodeError(id, outcome.cause);
    } catch (cause) {
      return fail({ source: "serialization", kind: "exception", cause });
    }
    await report({ ...outcome, method, id });
    return reply;
  }

  let result = outcome.value;
  if (validate?.result) {
    const checked = await checkSchema(validate.result, result);
    if (checked.kind !== "success") return fail({ source: "result", ...checked });
    result = checked.value;
  }
  if (id === undefined) return;

  try {
    // Keep the native toJSON('result') key and detect omission without traversing the value twice.
    const reply = JSON.stringify({ result: result ?? null, jsonrpc: "2.0", id });
    if (!reply.startsWith('{"result":')) {
      throw new TypeError("JSON serialization omitted the result");
    }
    return reply;
  } catch (cause) {
    return fail({ source: "serialization", kind: "exception", cause });
  }
}

async function invoke(
  { handler, middleware = [] }: RuntimeMethod,
  call: JSONRPCCall,
  context: Context,
) {
  // Let middleware catch the original throw or inspect a returned error, without wrapping either.
  let handlerFailure: unknown = noFailure;

  async function run(index: number): Promise<unknown> {
    const layer = middleware[index];
    if (!layer) {
      try {
        const value = await handler(call, context);
        if (JSONRPCError.isJSONRPCError(value)) handlerFailure = value;
        return value;
      } catch (cause) {
        handlerFailure = cause;
        throw cause;
      }
    }

    let downstream: Promise<unknown> | undefined;
    const next = () => (downstream ??= run(index + 1));
    const value = await layer(call, context, next);
    return value === undefined ? next() : value;
  }

  function failure(cause: unknown) {
    const source: "handler" | "middleware" = Object.is(cause, handlerFailure)
      ? "handler"
      : "middleware";
    return JSONRPCError.isJSONRPCError(cause)
      ? ({ source, kind: "application", cause } as const)
      : ({ source, kind: "exception", cause } as const);
  }

  try {
    const value = await run(0);
    return JSONRPCError.isJSONRPCError(value)
      ? failure(value)
      : ({ kind: "success", value } as const);
  } catch (cause) {
    return failure(cause);
  }
}

function encodeError(id: ID, { code, message, data }: ErrorDetails): string {
  return JSON.stringify({ jsonrpc: "2.0", id, error: { code, message, data } });
}

// #endregion
