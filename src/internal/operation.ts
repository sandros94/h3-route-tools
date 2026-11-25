import { assertMethod, defineHandler, getQuery, getRouterParams, requireContentType } from "h3";
import type { EventHandler, EventHandlerWithFetch, H3Event, HTTPMethod } from "h3";

import type { MediaType, OperationDefinition } from "../endpoint.ts";
import { bodyKind, matchMediaType } from "./media-type.ts";
import { validatedRequest } from "./request.ts";
import type { BodyGate } from "./request.ts";
import { missingContentType, validate } from "./validate.ts";

/**
 * Builds the h3 handler of one operation. Per request it runs the operation middleware, then
 * gates the method (`405`, HEAD served by GET) and the body media type (`415`), validates
 * `params`, `query` and `headers` onto `event.context.validated`, wraps `event.req` to validate
 * the body when read, and calls `handler`.
 *
 * @example
 * const handler = operationHandler(definition.operations.GET, { method: ["GET"], handler: list });
 */
export function operationHandler(
  operation: OperationDefinition,
  { method, handler }: { method: readonly HTTPMethod[] | undefined; handler: EventHandler },
): EventHandlerWithFetch {
  const allowHead = method?.includes("GET") === true && !method.includes("HEAD");
  const declared = [
    ...Object.keys(operation.body ?? {}),
    ...Object.keys(operation.stream?.body ?? {}),
  ];
  return defineHandler({
    middleware: [...operation.middleware],
    handler: async (event) => {
      if (method) assertMethod(event, [...method], allowHead);
      const gate = declared.length > 0 ? bodyGate(event, { operation, declared }) : undefined;
      event.context.validated = await validatedParts(event, operation);
      if (gate) (event as { req: H3Event["req"] }).req = validatedRequest(event.req, gate);
      return handler(event);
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
    const fallback = body && matchMediaType(Object.keys(body), { against: "application/json" });
    const schema = body && (fallback ? body[fallback as MediaType] : Object.values(body)[0]);
    return schema && { schema, kind: undefined, declared, onError };
  }
  const type = requireContentType(event, [...declared]);
  const key = matchMediaType(declared, { against: type });
  const schema = body && key && Object.hasOwn(body, key) ? body[key as MediaType] : undefined;
  return schema && { schema, kind: bodyKind(type), declared, onError };
}

function announcesBody(headers: Headers): boolean {
  const length = headers.get("content-length");
  return headers.has("transfer-encoding") || (length !== null && length !== "0");
}

async function validatedParts(
  event: H3Event,
  { params, query, headers, onError }: OperationDefinition,
): Promise<Record<string, unknown>> {
  const parts: Record<string, unknown> = {};
  if (params) {
    const raw = { ...getRouterParams(event) };
    parts.params = await validate(params, raw, { source: "params", onError });
  }
  if (query) {
    parts.query = await validate(query, getQuery(event), { source: "query", onError });
  }
  if (headers) {
    const raw = Object.fromEntries(event.req.headers);
    parts.headers = await validate(headers, raw, { source: "headers", onError });
  }
  return parts;
}
