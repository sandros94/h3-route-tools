import { HTTPError } from "h3";
import type { H3Event, WebSocketPeer } from "h3";

import type { JSONRPCCall, JSONRPCValidate } from "../json-rpc.ts";
import { createRecord, isPlainObject } from "./object.ts";
import type { ProtocolError } from "./rpc-errors.ts";
import type { ProtocolChannel, Reply } from "./rpc-http.ts";
import { checkSchema } from "./schema.ts";
import type { SchemaCheck } from "./schema.ts";
import type { MaybePromise } from "./types.ts";

const standard = {
  parseError: { code: -32700, message: "Parse error" },
  invalidRequest: { code: -32600, message: "Invalid Request" },
  methodNotFound: { code: -32601, message: "Method not found" },
  invalidParams: { code: -32602, message: "Invalid params" },
  internalError: { code: -32603, message: "Internal error" },
};
const noFailure = Symbol("noFailure");

/** Private diagnostics for one occurrence. A message can fail before there is a method or ID. */
export type JSONRPCFailure = Location &
  (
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

/** Failures seen by a single-request protocol, including private inspection diagnostics. */
export type ProtocolFailure =
  | Exclude<JSONRPCFailure, { kind: "application" }>
  | (Location &
      (
        | { readonly source: "inspect"; readonly kind: "exception"; readonly cause: unknown }
        | {
            readonly source: "inspect" | "middleware" | "handler";
            readonly kind: "declared";
            readonly cause: ProtocolError;
          }
      ));

/** A decoded, identified request before method selection and schema transforms. */
export interface ProtocolRequest {
  readonly method: string;
  readonly id: string | number;
  readonly params?: unknown;
}

/** HTTP status overrides for the dispatcher's own errors. */
export type ProtocolStatus = Partial<Record<keyof typeof standard, number>>;

export interface ProtocolDispatch {
  readonly channel: ProtocolChannel;
  readonly signal: AbortSignal;
  readonly status?: ProtocolStatus;
  readonly validID: (value: string | number) => boolean;
  readonly isError: (value: unknown) => value is ProtocolError;
  readonly inspect: (
    request: ProtocolRequest,
  ) => MaybePromise<{ protocol: unknown } | ProtocolError>;
}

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
  definition: { readonly methods: object },
  maxBatchSize: number,
): Dispatch {
  if (maxBatchSize !== Infinity && (!Number.isSafeInteger(maxBatchSize) || maxBatchSize < 0)) {
    throw new TypeError("maxBatchSize must be a non-negative integer or Infinity");
  }

  // Each factory checks the context and schema directions before erasing the method keys.
  const { methods, middleware = [], onError } = definition as RuntimeDefinition;
  const table = createRecord<RuntimeMethod>();
  for (const [name, method] of Object.entries(methods)) {
    table[name] = {
      validate: method.validate,
      middleware: [...middleware, ...(method.middleware ?? [])],
      handler: method.handler,
    };
  }

  return async function dispatch(read, context, protocol) {
    async function report(failure: Failure) {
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
      return encodeError(
        protocol ? undefined : null,
        standard.parseError,
        protocol?.status?.parseError,
      );
    }

    const run = (item: unknown) => dispatchCall(item, table, context, report, protocol);
    if (protocol || !Array.isArray(body)) return run(body);
    if (body.length === 0) {
      await report({ source: "batch", kind: "protocol", code: standard.invalidRequest.code });
      return encodeError(null, standard.invalidRequest);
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
    const messages = replies.flatMap((reply) => (reply ? [reply.text] : []));
    if (messages.length) return { text: `[${messages.join(",")}]` };
  };
}

// #region internal

type ID = string | number | null;
type Location = { readonly method?: string; readonly id?: ID };
type Context = H3Event | WebSocketPeer;
type ErrorDetails = { code: number; message: string; data?: unknown };
type Failure = JSONRPCFailure | ProtocolFailure;
type Report = (failure: Failure) => Promise<void>;
type Dispatch = (
  read: () => unknown,
  context: Context,
  protocol?: ProtocolDispatch,
) => Promise<Reply | undefined>;
/** The dispatcher handles both public methods and protocols with their own result and error types. */
export type InvocationMiddleware<TCall = JSONRPCCall, TContext = Context> = (
  call: TCall,
  context: TContext,
  next: () => Promise<unknown>,
) => unknown;
type RuntimeMethod = {
  validate?: JSONRPCValidate;
  middleware?: readonly InvocationMiddleware[];
  handler: (call: JSONRPCCall, context: Context) => unknown;
};
type RuntimeDefinition = {
  methods: Record<string, RuntimeMethod>;
  middleware?: readonly InvocationMiddleware[];
  onError?: (failure: Failure, context: Context) => MaybePromise<void>;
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
  protocol?: ProtocolDispatch,
): Promise<Reply | undefined> {
  const rawID = isPlainObject(item) && Object.hasOwn(item, "id") ? item.id : undefined;
  const valid = isID(rawID) && (!protocol || (rawID !== null && protocol.validID(rawID)));
  if (!isRequest(item) || (rawID !== undefined && !valid)) {
    const id = valid ? rawID : protocol ? undefined : null;
    await report({ source: "request", kind: "protocol", code: standard.invalidRequest.code, id });
    return encodeError(id, standard.invalidRequest, protocol?.status?.invalidRequest);
  }

  const { method, id } = item;
  async function fail(failure: Failure, key: keyof typeof standard = "internalError") {
    await report({ ...failure, method, id });
    if (id !== undefined) return encodeError(id, standard[key], protocol?.status?.[key]);
  }

  async function reject(source: "inspect" | "middleware" | "handler", cause: unknown) {
    let failure: Failure;
    let status: number | undefined;
    if (protocol?.isError(cause)) {
      failure = { source, kind: "declared", cause };
      status = cause.status;
    } else if (!protocol && source !== "inspect" && JSONRPCError.isJSONRPCError(cause)) {
      failure = { source, kind: "application", cause };
    } else {
      return fail({ source, kind: "exception", cause });
    }

    let reply: Reply | undefined;
    try {
      if (id !== undefined) reply = encodeError(id, failure.cause, status);
    } catch (error) {
      return fail({ source: "serialization", kind: "exception", cause: error });
    }
    await report({ ...failure, id, method });
    return reply;
  }

  let checkedProtocol: unknown;
  if (protocol) {
    if (id === undefined || id === null || protocol.signal.aborted) return;
    try {
      const checked = await protocol.inspect({ method, id, params: item.params });
      if (protocol.signal.aborted) return;
      if (protocol.isError(checked) || !("protocol" in checked)) return reject("inspect", checked);
      checkedProtocol = checked.protocol;
    } catch (cause) {
      return reject("inspect", cause);
    }
  }

  let params = item.params;
  if (params !== undefined && (typeof params !== "object" || params === null)) {
    return fail(
      { source: "params", kind: "protocol", code: standard.invalidParams.code },
      "invalidParams",
    );
  }
  const selected = table[method];
  if (!selected || method.startsWith("rpc.")) {
    return fail(
      { source: "method", kind: "protocol", code: standard.methodNotFound.code },
      "methodNotFound",
    );
  }

  const { validate } = selected;
  if (validate?.params) {
    const checked = await checkSchema(validate.params, params);
    if (checked.kind !== "success")
      return fail(
        { source: "params", ...checked },
        checked.kind === "issues" ? "invalidParams" : "internalError",
      );
    params = checked.value;
  }

  if (protocol?.signal.aborted) return;
  const call = protocol
    ? {
        method,
        id,
        params,
        protocol: checkedProtocol,
        channel: protocol.channel,
        signal: protocol.signal,
      }
    : id === undefined
      ? { method, params }
      : { method, id, params };
  const outcome = await invoke(selected, call, context, protocol);
  if (protocol?.signal.aborted) return;
  if (outcome.kind === "failure") return reject(outcome.source, outcome.cause);

  let result = outcome.value;
  if (validate?.result) {
    const checked = await checkSchema(validate.result, result);
    if (checked.kind !== "success") return fail({ source: "result", ...checked });
    result = checked.value;
  }
  if (id === undefined) return;

  try {
    // Keep the native toJSON('result') key and detect omission without traversing the value twice.
    const text = JSON.stringify({ result: result ?? null, jsonrpc: "2.0", id });
    if (!text.startsWith('{"result":'))
      throw new TypeError("JSON serialization omitted the result");
    return { text };
  } catch (cause) {
    return fail({ source: "serialization", kind: "exception", cause });
  }
}

async function invoke(
  { handler, middleware = [] }: RuntimeMethod,
  call: JSONRPCCall,
  context: Context,
  protocol?: ProtocolDispatch,
) {
  const isError = protocol?.isError ?? JSONRPCError.isJSONRPCError;
  // Let middleware catch the original throw or inspect a returned error, without wrapping either.
  let handlerFailure: unknown = noFailure;
  async function run(index: number): Promise<unknown> {
    protocol?.signal.throwIfAborted();
    const layer = middleware[index];
    if (!layer) {
      try {
        const value = await handler(call, context);
        if (isError(value)) handlerFailure = value;
        return value;
      } catch (cause) {
        handlerFailure = cause;
        throw cause;
      }
    }
    let downstream: Promise<unknown> | undefined;
    function next() {
      if (!downstream) {
        downstream = run(index + 1);
        // Middleware may wait before adopting or replacing this promise. Keep its rejection intact.
        void downstream.catch(() => {});
      }
      return downstream;
    }
    const value = await layer(call, context, next);
    return value === undefined ? next() : value;
  }

  function failure(cause: unknown) {
    const source = Object.is(cause, handlerFailure) ? "handler" : "middleware";
    return { source, kind: "failure", cause } as const;
  }
  try {
    const value = await run(0);
    return isError(value) ? failure(value) : ({ kind: "success", value } as const);
  } catch (cause) {
    return failure(cause);
  }
}

function encodeError(
  id: ID | undefined,
  { code, message, data }: ErrorDetails,
  status?: number,
): Reply {
  return { text: JSON.stringify({ jsonrpc: "2.0", id, error: { code, message, data } }), status };
}

// #endregion
