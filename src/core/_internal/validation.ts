import type { StandardSchemaV1 } from "@standard-schema/spec";
import { HTTPError } from "h3";
import type { ErrorInput, HTTPEvent } from "h3";

import type { ValidationErrorHook } from "../endpoint.ts";
import { runValidation } from "./execution.ts";
import { chain } from "./promise.ts";
import type { MaybePromise } from "./types.ts";

const VALIDATION_FAILED = "Validation failed";
const FAILURES = Symbol.for("h3-route-tools.validationFailures");

/**
 * The request part a value was read from, passed to `validate.onError` as `source`.
 *
 * @example
 * const source: ValidationSource = "query";
 */
export type ValidationSource = "params" | "query" | "headers" | "body";

/**
 * The original issues a request or response schema reported. For a response, `status` is the status being validated, not the `500` sent to the client.
 */
export type ValidationFailure = StandardSchemaV1.FailureResult &
  (
    | { readonly source: ValidationSource }
    | { readonly source: "response"; readonly status: number; readonly part: "body" | "headers" }
  );

type EventWithFailures = HTTPEvent & { [FAILURES]?: Map<unknown, ValidationFailure> };

/**
 * Reads the schema failure for this event and error, even when `validate.onError` replaced the public details.
 * Returns `undefined` for other errors, including exceptions thrown by a schema. Issues can contain input values.
 *
 * @example
 * onError((error, event) => {
 *   const failure = getValidationFailure(event, error);
 *   if (failure) console.log(failure.source, failure.issues.length);
 * });
 */
export function getValidationFailure(
  event: HTTPEvent,
  error: unknown,
): ValidationFailure | undefined {
  return (event as EventWithFailures)[FAILURES]?.get(error);
}

/** A hook can reuse a frozen error across requests, and a handler can catch a body error before its response fails. */
export function throwValidationError(
  error: HTTPError,
  { event, failure }: { event: EventWithFailures; failure: ValidationFailure },
): never {
  let failures = event[FAILURES];
  if (!failures) {
    failures = new Map();
    Object.defineProperty(event, FAILURES, { value: failures });
  }
  failures.set(error, failure);
  throw error;
}

/**
 * Validates a request part inline for synchronous schemas. Reported issues produce a 400 `HTTPError` unless `onError` chooses another error. Exceptions bypass `onError`.
 *
 * @example
 * const query = await validate(Query, { event, data: getQuery(event), source: "query", onError });
 */
export function validate(
  schema: StandardSchemaV1,
  {
    event,
    data,
    source,
    onError,
  }: {
    event: HTTPEvent;
    data: unknown;
    source: ValidationSource;
    onError: ValidationErrorHook | undefined;
  },
): MaybePromise<unknown> {
  return runValidation(() =>
    chain(schema["~standard"].validate(data), (result) => {
      if (!result.issues) return result.value;

      const failure = { source, issues: result.issues };
      const details = onError?.({ ...result, source, _source: source }) || {
        message: VALIDATION_FAILED,
        issues: failure.issues,
      };
      throwValidationError(createValidationError(details), { event, failure });
    }),
  );
}

function createValidationError(
  details: ErrorInput & Partial<StandardSchemaV1.FailureResult>,
): HTTPError {
  if (HTTPError.isError(details)) return details;

  const message = details.message || VALIDATION_FAILED;
  return new HTTPError({
    cause: details,
    status: details.status || details.statusCode || 400,
    statusText: details.statusText || details.statusMessage || VALIDATION_FAILED,
    message,
    headers: details.headers,
    body: details.body,
    data:
      details.data === undefined
        ? {
            issues: details.issues,
            message: details instanceof Error ? VALIDATION_FAILED : message,
          }
        : details.data,
  });
}

/**
 * The 400 h3 throws for a body its parser cannot read.
 *
 * @example
 * throw createInvalidBodyError("Invalid JSON body");
 */
export function createInvalidBodyError(
  message: "Invalid JSON body" | "Invalid form data body",
): HTTPError {
  return new HTTPError({ status: 400, statusText: "Bad Request", message });
}

/**
 * The 415 for a request body sent without a `Content-Type`.
 *
 * @example
 * throw createMissingContentTypeError(["application/json"]);
 */
export function createMissingContentTypeError(declared: readonly string[]): HTTPError {
  return new HTTPError({
    status: 415,
    statusText: "Unsupported Media Type",
    message: `Missing Content-Type. Expected one of: ${declared.join(", ")}`,
  });
}

/**
 * The 415 h3's `requireContentType` throws for a media type outside `declared`, for a raw body read by a parsing reader.
 *
 * @example
 * throw createUnsupportedMediaTypeError("text/plain", { declared: ["application/json"] });
 */
export function createUnsupportedMediaTypeError(
  type: string,
  { declared }: { declared: readonly string[] },
): HTTPError {
  return new HTTPError({
    status: 415,
    statusText: "Unsupported Media Type",
    message: `Unsupported Content-Type: ${type}. Expected one of: ${declared.join(", ")}`,
  });
}
