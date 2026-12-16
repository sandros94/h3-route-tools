import type { StandardSchemaV1 } from "@standard-schema/spec";
import { HTTPError } from "h3";
import type { ErrorDetails } from "h3";

import type { ValidationErrorHook } from "../endpoint.ts";
import type { MaybePromise } from "./types.ts";

const VALIDATION_FAILED = "Validation failed";

/**
 * The request part a value was read from, passed to `validate.onError` as `source`.
 *
 * @example
 * const source: ValidationSource = "query";
 */
export type ValidationSource = "params" | "query" | "headers" | "body";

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
  return runValidation(() =>
    chain(schema["~standard"].validate(data), (result) => {
      if (!result.issues) return result.value;

      const details = onError?.({ ...result, source, _source: source }) || {
        message: VALIDATION_FAILED,
        issues: result.issues,
      };
      if (HTTPError.isError(details)) throw details;
      const input = details as Exclude<ErrorDetails, Error> & { issues?: unknown };
      const message = input.message || VALIDATION_FAILED;
      throw new HTTPError({
        cause: details,
        status: input.status || input.statusCode || 400,
        statusText: input.statusText || input.statusMessage || VALIDATION_FAILED,
        message,
        headers: input.headers,
        body: input.body,
        data:
          input.data === undefined
            ? {
                issues: input.issues,
                message: details instanceof Error ? VALIDATION_FAILED : message,
              }
            : input.data,
      });
    }),
  );
}

/** Keeps unexpected validator, hook and parser failures private without making synchronous validation async. */
export function runValidation<T>(run: () => MaybePromise<T>): MaybePromise<T> {
  try {
    const result = normalize(run());
    return result instanceof Promise ? result.catch(rethrow) : result;
  } catch (cause) {
    rethrow(cause);
  }
}

function rethrow(cause: unknown): never {
  if (HTTPError.isError(cause)) throw cause;
  // h3 inherits HTTP status and headers from a cause passed to the constructor.
  const error = new HTTPError({
    unhandled: true,
    message: cause instanceof Error ? cause.message : undefined,
  });
  if (cause instanceof Error && cause.stack) error.stack = cause.stack;
  Object.defineProperty(error, "cause", { value: cause });
  throw error;
}

function normalize<T>(value: MaybePromise<T>): MaybePromise<T> {
  if (value instanceof Promise) return value;
  const then = (value as PromiseLike<T> | undefined)?.then;
  if (typeof then !== "function") return value;
  // Capture the method once. A foreign thenable need not return a promise.
  // oxlint-disable-next-line unicorn/no-thenable -- Promise.resolve schedules the captured method with both callbacks.
  return Promise.resolve<T>({ then: then.bind(value) });
}

/**
 * Passes a value to `next`, right away when it is not a promise, after it resolves when it is. A promise is anything with a `then` method, as h3 recognizes a handler's async return.
 *
 * @example
 * return chain(handler(event), (value) => validateResponse(value, { event, operation }));
 */
export function chain<T, TResult>(
  value: MaybePromise<T>,
  next: (value: T) => MaybePromise<TResult>,
): MaybePromise<TResult> {
  const result = normalize(value);
  return result instanceof Promise ? result.then(next) : next(result);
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
