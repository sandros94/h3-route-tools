import type { H3Event, H3RouteMeta } from "h3";

import type { EndpointDefinition, OperationDefinition } from "../endpoint.ts";

const REGISTERED_OPERATIONS = Symbol.for("h3-route-tools.operations");
const BOUND_OPERATION = Symbol.for("h3-route-tools.operation");

/** What readers holding only the event need from the operation answering it. */
interface OperationTraits {
  readonly decodeParams: boolean | undefined;
  readonly validatesBody: boolean;
}

type RegisteredOperations = { readonly [key: string]: OperationTraits };

type RouteMeta = H3RouteMeta & { readonly [REGISTERED_OPERATIONS]?: RegisteredOperations };

type BoundContext = { [BOUND_OPERATION]?: OperationTraits };

type TraitSource = Pick<OperationDefinition, "decodeParams" | "body">;

/**
 * The route meta carrying the traits of each operation of an endpoint registered by a `defineEndpoints` record (its `decodeParams` and whether it validates a body), for the record middleware running before the endpoint.
 *
 * @example
 * app.all(path, endpoint, { meta: toOperationsMeta(getEndpointDefinition(endpoint)) });
 */
export function toOperationsMeta(definition: EndpointDefinition | undefined): H3RouteMeta {
  const operations = Object.entries(definition?.operations ?? {}).map(
    ([key, operation]) => [key, toOperationTraits(operation)] as const,
  );
  const registered: RegisteredOperations = Object.freeze(Object.fromEntries(operations));

  return { [REGISTERED_OPERATIONS]: registered } satisfies RouteMeta;
}

/**
 * Marks `event` as answered by `operation`, `undefined` for a method no operation answers, for readers that only hold the event.
 *
 * @example
 * bindOperation(event, operation);
 * const decode = shouldDecodeParams(event);
 */
export function bindOperation(event: H3Event, operation: TraitSource | undefined): void {
  (event.context as BoundContext)[BOUND_OPERATION] = toOperationTraits(operation);
}

/**
 * Whether the route params of `event` are read decoded by the operation answering it, `false` as h3's `getRouterParams` reads them when no operation is known (see {@link getOperationTraits}).
 *
 * @example
 * const params = getRouterParams(event, { decode: shouldDecodeParams(event) });
 */
export function shouldDecodeParams(event: H3Event): boolean {
  return getOperationTraits(event)?.decodeParams ?? false;
}

/**
 * Whether the operation answering `event` validates its body, `false` when no operation is known (see {@link getOperationTraits}).
 *
 * @example
 * if (isBodyValidated(event)) throw new Error("read the body in the handler");
 */
export function isBodyValidated(event: H3Event): boolean {
  return getOperationTraits(event)?.validatesBody ?? false;
}

/**
 * The key of the operation that answers `method` among `operations`: the method's own, GET for a HEAD without its own, else `"*"`, `undefined` when none answers.
 *
 * @example
 * const operation = definition.operations[resolveOperationKey(definition.operations, event.req.method)];
 */
export function resolveOperationKey<K extends string>(
  operations: { readonly [P in K]?: unknown },
  method: string,
): K | undefined {
  const upper = method.toUpperCase();
  const candidates = upper === "HEAD" ? [upper, "GET", "*"] : [upper, "*"];

  return candidates.find((key) => Object.hasOwn(operations, key)) as K | undefined;
}

/**
 * Whether h3's `assertMethod` lets a HEAD request through for `methods`: they declare GET without HEAD, and GET serves HEAD.
 *
 * @example
 * assertMethod(event, [...methods], shouldAllowHead(methods));
 */
export function shouldAllowHead(methods: readonly string[] | undefined): boolean {
  return methods?.includes("GET") === true && !methods.includes("HEAD");
}

// #region internal

/** The traits of the operation bound to the event, else of the registered endpoint's operation for the request method. */
function getOperationTraits(event: H3Event): OperationTraits | undefined {
  const bound = (event.context as BoundContext)[BOUND_OPERATION];
  if (bound) return bound;

  const meta = event.context.matchedRoute?.meta as RouteMeta | undefined;
  const operations = meta?.[REGISTERED_OPERATIONS] ?? {};
  const key = resolveOperationKey(operations, event.req.method);

  return key === undefined ? undefined : operations[key];
}

function toOperationTraits(operation: TraitSource | undefined): OperationTraits {
  return { decodeParams: operation?.decodeParams, validatesBody: operation?.body !== undefined };
}

// #endregion
