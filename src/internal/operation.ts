import { assertMethod, defineHandler, getQuery, getRouterParams, requireContentType } from "h3";
import type { EventHandlerWithFetch, H3Event, HTTPMethod, Middleware } from "h3";

import type { MediaType, OperationDefinition } from "../endpoint.ts";
import { bodyKind, bodylessMediaType, matchMediaType } from "./media-type.ts";
import { validatedRequest } from "./request.ts";
import type { BodyGate } from "./request.ts";
import { validatedResponse } from "./response.ts";
import { bindDecodeParams, paramsDecoding } from "./route-meta.ts";
import { missingContentType, unsupportedMediaType, validate } from "./validate.ts";

/**
 * Builds the h3 handler of one operation. Per request it binds the event to the operation's
 * `decodeParams` (see `getEndpointInput`) and runs `middleware`, then gates `method` (`405`, HEAD
 * served by GET, every method when `undefined`) and the body media type (`415`), validates
 * `params` (decoded unless `decodeParams` or the registering record says otherwise), `query` and
 * `headers` onto `event.context.validated`, wraps `event.req` to validate the body when read,
 * calls the operation's `handler` and validates its return against `validate.response`.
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
    ...Object.keys(operation.stream?.body ?? {}),
  ];
  return defineHandler({
    middleware: [(event) => bindDecodeParams(event, operation), ...middleware],
    handler: async (event) => {
      if (method) assertMethod(event, [...method], allowHead);
      const gate = declared.length > 0 ? bodyGate(event, { operation, declared }) : undefined;
      event.context.validated = await validatedParts(event, operation);
      if (gate) (event as { req: H3Event["req"] }).req = validatedRequest(event.req, gate);
      return validatedResponse(await operation.handler(event), { event, operation });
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
  const key = matchMediaType(declared, { against: type });
  if (key === undefined) throw unsupportedMediaType(type, { declared });
  const schema = body && Object.hasOwn(body, key) ? body[key as MediaType] : undefined;
  return schema && { schema, kind: bodyKind(type), declared, onError };
}

function announcesBody(headers: Headers): boolean {
  const length = headers.get("content-length");
  return headers.has("transfer-encoding") || (length !== null && length !== "0");
}

async function validatedParts(
  event: H3Event,
  operation: OperationDefinition,
): Promise<Record<string, unknown>> {
  const { params, query, headers, onError } = operation;
  const parts: Record<string, unknown> = {};
  if (params) {
    const data = { ...getRouterParams(event, { decode: paramsDecoding(event, operation) }) };
    parts.params = await validate(params, { data, source: "params", onError });
  }
  if (query) {
    parts.query = await validate(query, { data: getQuery(event), source: "query", onError });
  }
  if (headers) {
    const raw = Object.fromEntries(event.req.headers);
    parts.headers = await validate(headers, { data: raw, source: "headers", onError });
  }
  return parts;
}
