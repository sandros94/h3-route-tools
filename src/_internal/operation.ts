import type { StandardSchemaV1 } from "@standard-schema/spec";
import { assertMethod, defineHandler, getQuery, getRouterParams, requireContentType } from "h3";
import type { EventHandlerWithFetch, H3Event, HTTPMethod, Middleware } from "h3";

import type { MediaType, OperationDefinition } from "../endpoint.ts";
import { bodyKind, bodylessMediaType, matchMediaType } from "./media-type.ts";
import { createRecord } from "./object.ts";
import { bodyOutput, gateRequest } from "./request.ts";
import type { BodyGate } from "./request.ts";
import { validatedResponse } from "./response.ts";
import { bindOperation } from "./route-meta.ts";
import type { MaybePromise } from "./types.ts";
import { chain, missingContentType, validate } from "./validate.ts";
import type { ValidationSource } from "./validate.ts";

/**
 * Builds the h3 handler of one operation. Per request it binds the event to the operation (see `getEndpointInput`) and runs `middleware`, then gates `method` (`405`, HEAD served by GET, every method when `undefined`) and the body media type (`415`), validates `params` (decoded with `decodeParams: true`, raw otherwise as h3 reads them), `query` and `headers` onto `event.context.validated`, next to a `body` reader of the body OUTPUT, makes `event.req` validate the body when read (a request assigned to `event.req` later included), calls the operation's `handler` and validates its return against `validate.response`.
 *
 * @example
 * const handler = operationHandler(operation, { method: ["GET"], middleware: operation.middleware });
 */
export function operationHandler(
  operation: OperationDefinition,
  {
    method,
    middleware,
  }: { method: readonly HTTPMethod[] | undefined; middleware: readonly Middleware[] },
): EventHandlerWithFetch {
  const allowHead = method?.includes("GET") === true && !method.includes("HEAD");
  const declared = [
    ...Object.keys(operation.body ?? {}),
    ...Object.keys(operation.raw?.body ?? {}),
  ];
  return defineHandler({
    middleware: [(event) => bindOperation(event, operation), ...middleware],
    handler: (event) => {
      if (method) assertMethod(event, [...method], allowHead);
      const gate = declared.length > 0 ? bodyGate(event, { operation, declared }) : undefined;
      return chain(validatedParts(event, operation), (parts) => {
        if (operation.body) parts.body = () => bodyOutput(event.req);
        event.context.validated = parts;
        if (gate) gateRequest(event, gate);
        return chain(operation.handler(event), (value) =>
          validatedResponse(value, { event, operation }),
        );
      });
    },
  });
}

function bodyGate(
  event: H3Event,
  { operation, declared }: { operation: OperationDefinition; declared: readonly string[] },
): BodyGate | undefined {
  const { body, onError } = operation;
  if (!event.req.headers.get("content-type")) {
    if (announcesBody(event.req.headers)) throw missingContentType(declared);
    const key = bodylessMediaType(body);
    const schema = key && body?.[key];
    return schema && { schema, kind: undefined, declared, onError };
  }
  const type = requireContentType(event, [...declared]);
  if (!body) return undefined;
  const key = matchMediaType(declared, { against: type })! as MediaType;
  return Object.hasOwn(body, key)
    ? { schema: body[key]!, kind: bodyKind(type), declared, onError }
    : { kind: "raw", type, declared: Object.keys(body) };
}

function announcesBody(headers: Headers): boolean {
  const length = headers.get("content-length");
  return headers.has("transfer-encoding") || (length !== null && length !== "0");
}

type PartCheck = [source: ValidationSource, schema: StandardSchemaV1, read: () => unknown];

/** Validates `params`, `query` and `headers` in this order, each read once the previous one passed. */
function validatedParts(
  event: H3Event,
  operation: OperationDefinition,
): MaybePromise<Record<string, unknown>> {
  const { params, query, headers, onError } = operation;
  const checks: PartCheck[] = [];
  if (params) {
    const decode = operation.decodeParams ?? false;
    checks.push([
      "params",
      params,
      () => createRecord(Object.entries(getRouterParams(event, { decode }))),
    ]);
  }
  if (query) checks.push(["query", query, () => getQuery(event)]);
  if (headers) checks.push(["headers", headers, () => createRecord(event.req.headers)]);
  const parts: Record<string, unknown> = {};
  const from = (index: number): MaybePromise<Record<string, unknown>> => {
    const check = checks[index];
    if (!check) return parts;
    const [source, schema, read] = check;
    return chain(validate(schema, { data: read(), source, onError }), (value) => {
      parts[source] = value;
      return from(index + 1);
    });
  };
  return from(0);
}
