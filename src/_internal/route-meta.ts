import type { H3Event } from "h3";

import type { ValidatedInput } from "../endpoint.ts";

const DECODE_PARAMS = Symbol.for("h3-route-tools.decodeParams");

/** Exposes application data only to endpoint callbacks. h3 and the body parser keep the original event. */
export function withValidated(
  event: H3Event,
  { validated, decodeParams }: { validated: ValidatedInput; decodeParams?: boolean },
): H3Event {
  return new Proxy(event, {
    get(target, key) {
      if (key === "validated") return validated;
      if (key === DECODE_PARAMS) return decodeParams;
      return Reflect.get(target, key, target);
    },
    has(target, key) {
      return key === "validated" || Reflect.has(target, key);
    },
  });
}

/** Whether the current endpoint requested decoded params, including when it has no params schema. */
export function shouldDecodeParams(event: H3Event): boolean {
  return (event as { [DECODE_PARAMS]?: boolean })[DECODE_PARAMS] ?? false;
}

/** The method itself, GET for a HEAD without its own operation, or the catch-all operation. */
export function resolveOperationKey<K extends string>(
  operations: { readonly [P in K]?: unknown },
  method: string,
): K | undefined {
  const upper = method.toUpperCase();
  const candidates = upper === "HEAD" ? [upper, "GET", "*"] : [upper, "*"];
  return candidates.find((key) => Object.hasOwn(operations, key)) as K | undefined;
}

/** Whether GET also answers HEAD for h3's `assertMethod`. */
export function shouldAllowHead(methods: readonly string[] | undefined): boolean {
  return methods?.includes("GET") === true && !methods.includes("HEAD");
}
