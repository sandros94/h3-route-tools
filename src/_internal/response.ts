import type { StandardSchemaV1 } from "@standard-schema/spec";
import { HTTPError, HTTPResponse } from "h3";
import type { H3Event } from "h3";

import type { OperationDefinition } from "../endpoint.ts";
import { createRecord } from "./object.ts";
import type { MaybePromise } from "./types.ts";
import { chain } from "./validation.ts";

const HTTP_RESPONSE = Symbol.for("h3.HTTPResponse");

/** The redirect statuses of the Fetch standard, the ones fetch follows. */
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

/**
 * Validates a handler return against the `validate.response` schema of the status it responds with (a `Response`'s own status, else `event.res.status`, else 200), returning the schema OUTPUT, synchronously when the schemas validate synchronously. Errors pass through, as does anything for a `raw.response` status and a `Response` or a stream for an undeclared status. A plain value for an undeclared status is refused. A `Response` without body (h3's `noContent()` included) is validated as `null` and sent as is, as is a redirect (a `301`, `302`, `303`, `307` or `308` `Response` with a `Location`, h3's `redirect()` included), whose body is the hypertext note RFC 9110 describes, not data. A stream or a `Response` with a body for a validated status is refused. The headers h3 sends with the return are validated against the `responseHeaders` schema of the status (the ones h3 merges into the response, without the `content-type` and `content-length` it derives from a plain value's body), whose OUTPUT is discarded: the headers are sent as they are. An invalid value throws an opaque 500 that keeps the issues in its `data`.
 *
 * @example
 * return chain(handler(event), (value) => validateResponse(value, { event, operation }));
 */
export function validateResponse(
  value: unknown,
  { event, operation }: { event: H3Event; operation: OperationDefinition },
): MaybePromise<unknown> {
  const { response, responseHeaders, raw } = operation;
  if (value instanceof Error || typeof value === "symbol") return value;
  if (!response && !responseHeaders) return value;

  const ownStatus = isHTTPResponse(value) ? value.status : undefined;
  const status = String(
    value instanceof Response ? value.status : ownStatus || event.res.status || 200,
  );

  let body: MaybePromise<unknown> = value;
  if (response) {
    const isStream =
      value instanceof Blob ||
      (typeof value === "object" &&
        value !== null &&
        (Symbol.asyncIterator in value ||
          typeof (value as { pipe?: unknown }).pipe === "function" ||
          typeof (value as { pipeTo?: unknown }).pipeTo === "function"));
    const opaque = isResponse(value) ? "a Response" : isStream ? "a stream" : undefined;
    const isRawStatus = raw?.response !== undefined && Object.hasOwn(raw.response, status);
    const schema = Object.hasOwn(response, status) ? response[Number(status)]! : undefined;

    if (!schema && !opaque && !isRawStatus) {
      const refusal =
        responseHeaders && Object.hasOwn(responseHeaders, status)
          ? "which validate.response declares without a body schema: declare its body"
          : "which validate.response does not declare: declare the status";

      throw new TypeError(
        `defineEndpoint: the handler returned a plain value for status ${status}, ${refusal}, or return a Response`,
      );
    }

    if (schema && !opaque) {
      body = validateAgainst(schema, { value, status });
    } else if (schema && !isRawStatus) {
      // A `Response` without body, or a redirect whose `Location` is its own or one h3 merges from `event.res.headers`
      const isBodyless =
        isResponse(value) &&
        (value.body == null ||
          (REDIRECT_STATUSES.has(Number(status)) &&
            (value.headers.has("location") || event.res.headers.has("location"))));

      if (!isBodyless) {
        throw new TypeError(
          `defineEndpoint: the handler returned ${opaque} for status ${status}, which validate.response declares: return a plain value, or declare the status under raw.response`,
        );
      }

      body = chain(validateAgainst(schema, { value: null, status }), () => value);
    }
  }

  if (!responseHeaders || !Object.hasOwn(responseHeaders, status)) return body;

  const schema = responseHeaders[Number(status)]!;

  return chain(body, (output) => {
    // The headers h3 sends, merged as its `prepareResponse` does: a `Response`'s own under `event.res.headers` (`event.res.errHeaders` from status 400), an `HTTPResponse`'s own under `event.res.headers`, a later `set-cookie` appended, any other header replaced
    const merged =
      value instanceof Response && Number(status) >= 400 ? event.res.errHeaders : event.res.headers;

    const sent = new Headers(isResponse(value) ? value.headers : undefined);
    for (const [name, entry] of merged) {
      if (name === "set-cookie") sent.append(name, entry);
      else sent.set(name, entry);
    }

    // Each value combined as the Fetch standard combines it, but `set-cookie`, which Fetch never combines, a list of every value.
    const headers = createRecord<string | string[]>();
    for (const [name, entry] of sent) if (name !== "set-cookie") headers[name] = entry;
    const cookies = sent.getSetCookie();
    if (cookies.length > 0) headers["set-cookie"] = cookies;

    return chain(
      validateAgainst(schema, { value: headers, status, part: "headers" }),
      () => output,
    );
  });
}

function validateAgainst(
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
