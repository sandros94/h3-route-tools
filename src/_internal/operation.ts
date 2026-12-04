import type { StandardSchemaV1 } from "@standard-schema/spec";
import { assertMethod, defineHandler, getQuery, getRouterParams, requireContentType } from "h3";
import type { EventHandlerWithFetch, HTTPMethod, Middleware } from "h3";

import type { MediaType, OperationDefinition } from "../endpoint.ts";
import { matchMediaType, resolveBodylessMediaType, toBodyKind } from "./media-type.ts";
import { createRecord } from "./object.ts";
import { gateRequest, readBodyOutput } from "./request.ts";
import type { BodyGate } from "./request.ts";
import { validateResponse } from "./response.ts";
import { bindOperation, shouldAllowHead } from "./route-meta.ts";
import type { MaybePromise } from "./types.ts";
import { chain, createMissingContentTypeError, validate } from "./validation.ts";
import type { ValidationSource } from "./validation.ts";

/**
 * Builds the h3 handler of one operation. Per request it binds the event to the operation (see `getEndpointInput`) and runs `middleware`, then gates `method` (`405`, HEAD served by GET, every method when `undefined`) and the body media type (`415`), validates `params` (decoded with `decodeParams: true`, raw otherwise as h3 reads them), `query` and `headers` onto `event.context.validated`, next to a `body` reader of the body OUTPUT, makes `event.req` validate the body when read (a request assigned to `event.req` later included), calls the operation's `handler` and validates its return against `validate.response`.
 *
 * @example
 * const handler = createOperationHandler(operation, { method: ["GET"], middleware: operation.middleware });
 */
export function createOperationHandler(
  operation: OperationDefinition,
  {
    method,
    middleware,
  }: { method: readonly HTTPMethod[] | undefined; middleware: readonly Middleware[] },
): EventHandlerWithFetch {
  const allowHead = shouldAllowHead(method);
  const declared = [
    ...Object.keys(operation.body ?? {}),
    ...Object.keys(operation.raw?.body ?? {}),
  ];
  return defineHandler({
    middleware: [(event) => bindOperation(event, operation), ...middleware],
    handler: (event) => {
      if (method) assertMethod(event, [...method], allowHead);

      const { body, params, query, headers, onError } = operation;
      const requestHeaders = event.req.headers;

      let gate: BodyGate | undefined;
      if (declared.length > 0 && !requestHeaders.get("content-type")) {
        // A request announces a body with `Transfer-Encoding` or a non-zero `Content-Length`.
        const length = requestHeaders.get("content-length");

        if (requestHeaders.has("transfer-encoding") || (length !== null && length !== "0")) {
          throw createMissingContentTypeError(declared);
        }

        const key = resolveBodylessMediaType(body);
        const schema = key && body?.[key];
        if (schema) gate = { schema, kind: undefined, declared, onError };
      } else if (declared.length > 0) {
        const type = requireContentType(event, [...declared]);
        const key = body && (matchMediaType(declared, { against: type })! as MediaType);

        if (body && key) {
          gate = Object.hasOwn(body, key)
            ? { schema: body[key]!, kind: toBodyKind(type), declared, onError }
            : { kind: "raw", type, declared: Object.keys(body) };
        }
      }

      // `params`, `query` and `headers` validate in this order, each read once the previous one passed
      const checks: [source: ValidationSource, schema: StandardSchemaV1, read: () => unknown][] =
        [];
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
      const validateFrom = (index: number): MaybePromise<Record<string, unknown>> => {
        const check = checks[index];
        if (!check) return parts;
        const [source, schema, read] = check;
        return chain(validate(schema, { data: read(), source, onError }), (output) => {
          parts[source] = output;
          return validateFrom(index + 1);
        });
      };

      return chain(validateFrom(0), (validated) => {
        if (body) validated.body = () => readBodyOutput(event.req);
        event.context.validated = validated;
        if (gate) gateRequest(event, gate);
        return chain(operation.handler(event), (value) =>
          validateResponse(value, { event, operation }),
        );
      });
    },
  });
}
