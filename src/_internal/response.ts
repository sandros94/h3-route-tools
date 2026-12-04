import type { StandardSchemaV1 } from "@standard-schema/spec";
import { HTTPError, HTTPResponse } from "h3";
import type { H3Event } from "h3";

import type { OperationDefinition } from "../endpoint.ts";
import { createRecord } from "./object.ts";
import type { MaybePromise } from "./types.ts";
import { chain } from "./validate.ts";

const HTTP_RESPONSE = Symbol.for("h3.HTTPResponse");

/**
 * Validates a handler return against the `validate.response` schema of the status it responds with (a `Response`'s own status, else `event.res.status`, else 200), returning the schema OUTPUT, synchronously when the schemas validate synchronously. Errors pass through, as does anything for a `raw.response` status and a `Response` or a stream for an undeclared status. A plain value for an undeclared status is refused. A `Response` without body (h3's `noContent()` included) is validated as `null` and sent as is, as is a redirect (a `301`, `302`, `303`, `307` or `308` `Response` with a `Location`, h3's `redirect()` included), whose body is the hypertext note RFC 9110 describes, not data. A stream or a `Response` with a body for a validated status is refused. The headers h3 sends with the return are validated against the `responseHeaders` schema of the status (see {@link sentHeaders}), whose OUTPUT is discarded: the headers are sent as they are. An invalid value throws an opaque 500 that keeps the issues in its `data`.
 *
 * @example
 * return chain(handler(event), (value) => validatedResponse(value, { event, operation }));
 */
export function validatedResponse(
  value: unknown,
  { event, operation }: { event: H3Event; operation: OperationDefinition },
): MaybePromise<unknown> {
  const { response, responseHeaders } = operation;
  if (value instanceof Error || typeof value === "symbol") return value;
  if (!response && !responseHeaders) return value;
  const status = String(statusOf(value, { event }));
  const body = response ? validatedBody(value, { event, operation, status }) : value;
  if (!responseHeaders || !Object.hasOwn(responseHeaders, status)) return body;
  const schema = responseHeaders[Number(status)]!;
  return chain(body, (output) => {
    const headers = headerRecord(sentHeaders(value, { event, status }));
    return chain(validated(schema, { value: headers, status, part: "headers" }), () => output);
  });
}

function validatedBody(
  value: unknown,
  { event, operation, status }: { event: H3Event; operation: OperationDefinition; status: string },
): MaybePromise<unknown> {
  const { response, raw } = operation;
  if (!response) return value;
  const opaque = isResponse(value) ? "a Response" : isStream(value) ? "a stream" : undefined;
  const rawStatus = raw?.response !== undefined && Object.hasOwn(raw.response, status);
  if (!Object.hasOwn(response, status)) {
    if (opaque || rawStatus) return value;
    const headersOnly =
      operation.responseHeaders && Object.hasOwn(operation.responseHeaders, status);
    throw new TypeError(
      headersOnly
        ? `defineEndpoint: the handler returned a plain value for status ${status}, which validate.response declares without a body schema: declare its body, or return a Response`
        : `defineEndpoint: the handler returned a plain value for status ${status}, which validate.response does not declare: declare the status, or return a Response`,
    );
  }
  const schema = response[Number(status)]!;
  if (opaque) {
    if (rawStatus) return value;
    if (isBodyless(value) || isRedirectNote(value, { event, status })) {
      return chain(validated(schema, { value: null, status }), () => value);
    }
    throw new TypeError(
      `defineEndpoint: the handler returned ${opaque} for status ${status}, which validate.response declares: return a plain value, or declare the status under raw.response`,
    );
  }
  return validated(schema, { value, status });
}

function validated(
  schema: StandardSchemaV1,
  { value, status, part = "body" }: { value: unknown; status: string; part?: "body" | "headers" },
): MaybePromise<unknown> {
  return chain(schema["~standard"].validate(value), (result) => {
    if (!result.issues) return result.value;
    throw new HTTPError({
      status: 500,
      unhandled: true,
      message: "Response validation failed",
      data: { status: Number(status), part, issues: result.issues },
    });
  });
}

/**
 * The headers h3 sends with a handler return, as `prepareResponse` merges them: a `Response`'s own headers under `event.res.headers` (`event.res.errHeaders` from status 400), an `HTTPResponse`'s own headers under `event.res.headers` at any status, and `event.res.headers` for any other value. A later `set-cookie` is appended, any other header replaced. The `content-type` and `content-length` h3 derives from a plain value's body are not among them.
 */
function sentHeaders(
  value: unknown,
  { event, status }: { event: H3Event; status: string },
): Headers {
  const own = isResponse(value) ? value.headers : undefined;
  const merged =
    value instanceof Response && Number(status) >= 400 ? event.res.errHeaders : event.res.headers;
  const headers = new Headers(own);
  for (const [name, entry] of merged) {
    if (name === "set-cookie") headers.append(name, entry);
    else headers.set(name, entry);
  }
  return headers;
}

/**
 * Headers as a record of lowercase names, as `Headers` iterates them: each value combined as the Fetch standard combines it, but `set-cookie`, which Fetch never combines, a list of every value.
 */
function headerRecord(headers: Headers): Record<string, string | string[]> {
  const record = createRecord<string | string[]>();
  for (const [name, entry] of headers) if (name !== "set-cookie") record[name] = entry;
  const cookies = headers.getSetCookie();
  if (cookies.length > 0) record["set-cookie"] = cookies;
  return record;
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

/** The redirect statuses of the Fetch standard, the ones fetch follows. */
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

/** A redirect `Response`, whose `Location` is its own or one h3 merges from `event.res.headers`. */
function isRedirectNote(
  value: unknown,
  { event, status }: { event: H3Event; status: string },
): boolean {
  return (
    isResponse(value) &&
    REDIRECT_STATUSES.has(Number(status)) &&
    (value.headers.has("location") || event.res.headers.has("location"))
  );
}

function isStream(value: unknown): boolean {
  if (value instanceof Blob) return true;
  if (typeof value !== "object" || value === null) return false;
  const { pipe, pipeTo } = value as { pipe?: unknown; pipeTo?: unknown };
  return (
    Symbol.asyncIterator in value || typeof pipe === "function" || typeof pipeTo === "function"
  );
}
