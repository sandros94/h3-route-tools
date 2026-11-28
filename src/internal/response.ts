import type { StandardSchemaV1 } from "@standard-schema/spec";
import { HTTPError, HTTPResponse } from "h3";
import type { H3Event } from "h3";

import type { OperationDefinition } from "../endpoint.ts";

const HTTP_RESPONSE = Symbol.for("h3.HTTPResponse");

/**
 * Validates a handler return against the `validate.response` schema of the status it responds
 * with (a `Response`'s own status, else `event.res.status`, else 200), resolving to the schema
 * OUTPUT. Errors, undeclared statuses and streams or responses of a `stream.response` status pass
 * through. A `Response` without body (h3's `noContent()` included) is validated as `undefined`
 * and sent as is, while a stream or a `Response` with a body for a validated status is refused.
 * An invalid value throws an opaque 500 that keeps the issues in its `data`.
 *
 * @example
 * return validatedResponse(await handler(event), { event, operation });
 */
export async function validatedResponse(
  value: unknown,
  { event, operation }: { event: H3Event; operation: OperationDefinition },
): Promise<unknown> {
  const { response, stream } = operation;
  if (!response || value instanceof Error || typeof value === "symbol") return value;
  const status = String(statusOf(value, { event }));
  if (!Object.hasOwn(response, status)) return value;
  const schema = response[Number(status)]!;
  const opaque = isResponse(value) ? "a Response" : isStream(value) ? "a stream" : undefined;
  if (opaque) {
    if (stream?.response && Object.hasOwn(stream.response, status)) return value;
    if (isBodyless(value)) return validated(schema, { value: undefined, status }).then(() => value);
    throw new TypeError(
      `defineEndpoint: the handler returned ${opaque} for status ${status}, which validate.response declares: return a plain value, or declare the status under stream.response`,
    );
  }
  return validated(schema, { value, status });
}

async function validated(
  schema: StandardSchemaV1,
  { value, status }: { value: unknown; status: string },
): Promise<unknown> {
  const result = await schema["~standard"].validate(value);
  if (!result.issues) return result.value;
  throw new HTTPError({
    status: 500,
    unhandled: true,
    message: "Response validation failed",
    data: { status: Number(status), issues: result.issues },
  });
}

function statusOf(value: unknown, { event }: { event: H3Event }): number {
  if (value instanceof Response) return value.status;
  const own = isHTTPResponse(value) ? value.status : undefined;
  return own || event.res.status || 200;
}

function isResponse(value: unknown): value is Response | HTTPResponse {
  return value instanceof Response || isHTTPResponse(value);
}

/** An `HTTPResponse` of any h3 copy, recognized by the global marker h3 itself checks. */
function isHTTPResponse(value: unknown): value is HTTPResponse {
  return (
    value instanceof HTTPResponse ||
    (typeof value === "object" &&
      value !== null &&
      (value as { [HTTP_RESPONSE]?: unknown })[HTTP_RESPONSE] === true)
  );
}

function isBodyless(value: unknown): boolean {
  return isResponse(value) && value.body == null;
}

function isStream(value: unknown): boolean {
  if (value instanceof Blob) return true;
  if (typeof value !== "object" || value === null) return false;
  const { pipe, pipeTo } = value as { pipe?: unknown; pipeTo?: unknown };
  return (
    Symbol.asyncIterator in value || typeof pipe === "function" || typeof pipeTo === "function"
  );
}
