import type { StandardSchemaV1 } from "@standard-schema/spec";
import { HTTPError } from "h3";
import type { ErrorDetails } from "h3";

import type { ValidationErrorHook } from "../endpoint.ts";
import type { MaybePromise } from "./types.ts";

/**
 * The request part a value was read from, passed to `validate.onError` as `_source`.
 *
 * @example
 * const source: ValidationSource = "query";
 */
export type ValidationSource = "params" | "query" | "headers" | "body";

const VALIDATION_FAILED = "Validation failed";

/**
 * Passes a value to `next`, right away when it is not a promise, after it resolves when it is. A promise is anything with a `then` method, as h3 recognizes a handler's async return.
 *
 * @example
 * return chain(handler(event), (value) => validatedResponse(value, { event, operation }));
 */
export function chain<T, R>(
  value: MaybePromise<T>,
  next: (value: T) => MaybePromise<R>,
): MaybePromise<R> {
  return typeof (value as Partial<Promise<T>> | undefined)?.then === "function"
    ? (value as Promise<T>).then(next)
    : next(value as T);
}

/**
 * Validates a request part, returning the schema OUTPUT, synchronously when the schema validates synchronously. A failure throws the error h3's validated handlers throw: a 400 `HTTPError`, or the one built from `onError`'s details.
 *
 * @example
 * const query = await validate(Query, { data: getQuery(event), source: "query", onError });
 */
export function validate(
  schema: StandardSchemaV1,
  {
    data,
    source,
    onError,
  }: { data: unknown; source: ValidationSource; onError: ValidationErrorHook | undefined },
): MaybePromise<unknown> {
  return chain(schema["~standard"].validate(data), (result) => {
    if (!result.issues) return result.value;
    throw validationError(
      onError?.({ _source: source, ...result }) || {
        message: VALIDATION_FAILED,
        issues: result.issues,
      },
    );
  });
}

function validationError(details: ErrorDetails & { issues?: unknown }): HTTPError {
  if (HTTPError.isError(details)) return details;
  const { status, statusText, message } = details as Partial<HTTPError>;
  return new HTTPError({
    cause: details,
    status: status || 400,
    statusText: statusText || VALIDATION_FAILED,
    message: message || VALIDATION_FAILED,
    data: {
      issues: details.issues,
      message: details instanceof Error ? VALIDATION_FAILED : message || VALIDATION_FAILED,
    },
  });
}

/**
 * The 400 h3 throws for a body its parser cannot read.
 *
 * @example
 * throw invalidBody("Invalid JSON body");
 */
export function invalidBody(message: "Invalid JSON body" | "Invalid form data body"): HTTPError {
  return new HTTPError({ status: 400, statusText: "Bad Request", message });
}

/**
 * The 415 for a request body sent without a `Content-Type`.
 *
 * @example
 * throw missingContentType(["application/json"]);
 */
export function missingContentType(declared: readonly string[]): HTTPError {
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
 * throw unsupportedMediaType("text/plain", { declared: ["application/json"] });
 */
export function unsupportedMediaType(
  type: string,
  { declared }: { declared: readonly string[] },
): HTTPError {
  return new HTTPError({
    status: 415,
    statusText: "Unsupported Media Type",
    message: `Unsupported Content-Type: ${type}. Expected one of: ${declared.join(", ")}`,
  });
}
