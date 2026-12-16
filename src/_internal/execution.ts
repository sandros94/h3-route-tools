import { HTTPError } from "h3";
import type { ErrorInput, EventHandlerResponse } from "h3";

import type { MaybePromise } from "./types.ts";

/** Runs the next step inline unless the current one returned a promise or thenable. */
export function chain<T, TResult>(
  value: MaybePromise<T>,
  next: (value: T) => MaybePromise<TResult>,
): MaybePromise<TResult> {
  const result = normalize(value);
  return result instanceof Promise ? result.then(next) : next(result);
}

/** A parser or validator throwing a number has failed, not chosen an HTTP status. */
export function runValidation<T>(run: () => MaybePromise<T>): MaybePromise<T> {
  try {
    const result = normalize(run());
    return result instanceof Promise ? result.catch(rethrowValidationError) : result;
  } catch (cause) {
    rethrowValidationError(cause);
  }
}

/** Normalize each callback's failures before an outer h3 error middleware can inherit their HTTP metadata. */
export function runHandler(run: () => EventHandlerResponse): EventHandlerResponse {
  try {
    const result = normalize(run());
    return result instanceof Promise
      ? result.then(handlerResult, rethrowHandlerError)
      : handlerResult(result);
  } catch (cause) {
    rethrowHandlerError(cause);
  }
}

function normalize<T>(value: MaybePromise<T>): MaybePromise<T> {
  if (value instanceof Promise) return value;
  const then = (value as PromiseLike<T> | undefined)?.then;
  if (typeof then !== "function") return value;
  // Capture the method once. A foreign thenable need not return a promise.
  // oxlint-disable-next-line unicorn/no-thenable -- Promise.resolve schedules the captured method with both callbacks.
  return Promise.resolve<T>({ then: then.bind(value) });
}

function handlerResult(value: EventHandlerResponse): EventHandlerResponse {
  // A returned Error goes to h3's response renderer, not to middleware catching throws.
  return value instanceof Error ? toHTTPError(value) : value;
}

function rethrowHandlerError(cause: unknown): never {
  // h3 uses these signals to skip rendering or continue routing.
  if (cause === Symbol.for("h3.handled") || cause === Symbol.for("h3.notFound")) throw cause;
  if (typeof cause === "number") throw new HTTPError({ status: cause });
  throw toHTTPError(cause);
}

function rethrowValidationError(cause: unknown): never {
  throw toHTTPError(cause);
}

function toHTTPError(cause: unknown): HTTPError {
  if (HTTPError.isError(cause)) return cause;

  // As in h3#1731, attach the cause after construction. The constructor would inherit its status and headers.
  const original = cause instanceof Error ? (cause as Error & ErrorInput) : undefined;
  const error = new HTTPError({
    unhandled: true,
    message: original?.message,
    data: original?.data,
    body: original?.body,
  });
  if (original?.stack) error.stack = original.stack;
  Object.defineProperty(error, "cause", { value: cause });

  return error;
}
