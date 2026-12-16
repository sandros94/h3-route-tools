import type { StandardSchemaV1 } from "@standard-schema/spec";
import { HTTPError } from "h3";
import type { ErrorInput } from "h3";

import type { ValidationErrorHook } from "../endpoint.ts";
import { chain, runValidation } from "./execution.ts";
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
 * Validates a request part inline for synchronous schemas. Reported issues produce a 400 `HTTPError` unless `onError` chooses another error. Exceptions bypass `onError`.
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

      const details: ErrorInput & Partial<StandardSchemaV1.FailureResult> = onError?.({
        ...result,
        source,
        _source: source,
      }) || {
        message: VALIDATION_FAILED,
        issues: result.issues,
      };
      if (HTTPError.isError(details)) throw details;

      const message = details.message || VALIDATION_FAILED;
      throw new HTTPError({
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
    }),
  );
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
