import type { MaybePromise } from "./types.ts";

/** Runs the next step inline unless the current one returned a promise or thenable. */
export function chain<T, TResult>(
  value: MaybePromise<T>,
  next: (value: T) => MaybePromise<TResult>,
): MaybePromise<TResult> {
  const result = normalize(value);
  return result instanceof Promise ? result.then(next) : next(result);
}

/** Assimilates foreign thenables without deferring synchronous values. */
export function normalize<T>(value: MaybePromise<T>): MaybePromise<T> {
  if (value instanceof Promise) return value;
  const then = (value as PromiseLike<T> | undefined)?.then;
  if (typeof then !== "function") return value;
  // Capture the method once. A foreign thenable need not return a promise.
  // oxlint-disable-next-line unicorn/no-thenable -- Promise.resolve schedules the captured method with both callbacks.
  return Promise.resolve<T>({ then: then.bind(value) });
}
