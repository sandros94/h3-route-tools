import type { StandardSchemaV1 } from "@standard-schema/spec";
import { HTTPError, HTTPResponse } from "h3";
import type { H3Event } from "h3";

import type { OperationDefinition } from "../endpoint.ts";

const HTTP_RESPONSE = Symbol.for("h3.HTTPResponse");

/**
 * Validates a handler return against the `validate.response` schema of the status it responds with
 * (a `Response`'s own status, else `event.res.status`, else 200), resolving to the schema OUTPUT.
 * Errors pass through, as does anything for a `stream.response` status and a `Response` or a stream
 * for an undeclared status. A plain value for an undeclared status is refused. A `Response` without
 * body (h3's `noContent()` included) is validated as `null` and sent as is, as is a redirect (a
 * `301`, `302`, `303`, `307` or `308` `Response` with a `Location`, h3's `redirect()` included),
 * whose body is the hypertext note RFC 9110 describes, not data. A stream or a `Response` with a
 * body for a validated status is refused. The headers h3 sends with the return are validated
 * against the `responseHeaders` schema of the status (see {@link sentHeaders}), whose OUTPUT is
 * discarded: the headers are sent as they are. An invalid value throws an opaque 500 that keeps
 * the issues in its `data`.
 *
 * @example
 * return validatedResponse(await handler(event), { event, operation });
 */
export async function validatedResponse(
  value: unknown,
  { event, operation }: { event: H3Event; operation: OperationDefinition },
): Promise<unknown> {
  const { response, responseHeaders } = operation;
  if (value instanceof Error || typeof value === "symbol") return value;
  if (!response && !responseHeaders) return value;
  const status = String(statusOf(value, { event }));
  const body = response ? await validatedBody(value, { event, operation, status }) : value;
  if (responseHeaders && Object.hasOwn(responseHeaders, status)) {
    const headers = headerRecord(sentHeaders(value, { event, status }));
    await validated(responseHeaders[Number(status)]!, { value: headers, status, part: "headers" });
  }
  return body;
}

async function validatedBody(
  value: unknown,
  { event, operation, status }: { event: H3Event; operation: OperationDefinition; status: string },
): Promise<unknown> {
  const { response, stream } = operation;
  if (!response) return value;
  const opaque = isResponse(value) ? "a Response" : isStream(value) ? "a stream" : undefined;
  const streamed = stream?.response !== undefined && Object.hasOwn(stream.response, status);
  if (!Object.hasOwn(response, status)) {
    if (opaque || streamed) return value;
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
    if (streamed) return value;
    if (isBodyless(value) || isRedirectNote(value, { event, status })) {
      return validated(schema, { value: null, status }).then(() => value);
    }
    throw new TypeError(
      `defineEndpoint: the handler returned ${opaque} for status ${status}, which validate.response declares: return a plain value, or declare the status under stream.response`,
    );
  }
  return validated(schema, { value, status });
}

async function validated(
  schema: StandardSchemaV1,
  { value, status, part = "body" }: { value: unknown; status: string; part?: "body" | "headers" },
): Promise<unknown> {
  const result = await schema["~standard"].validate(value);
  if (!result.issues) return result.value;
  throw new HTTPError({
    status: 500,
    unhandled: true,
    message: "Response validation failed",
    data: { status: Number(status), part, issues: result.issues },
  });
}

/**
 * The headers h3 sends with a handler return, as `prepareResponse` merges them: a `Response`'s own
 * headers under `event.res.headers` (`event.res.errHeaders` from status 400), an `HTTPResponse`'s
 * own headers under `event.res.headers` at any status, and `event.res.headers` for any other value.
 * A later `set-cookie` is appended, any other header replaced. The `content-type` and
 * `content-length` h3 derives from a plain value's body are not among them.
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
 * Headers as a record of lowercase names, as `Headers` iterates them: each value combined as the
 * Fetch standard combines it, but `set-cookie`, which Fetch never combines, a list of every value.
 */
function headerRecord(headers: Headers): Record<string, string | string[]> {
  const record: Record<string, string | string[]> = {};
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
