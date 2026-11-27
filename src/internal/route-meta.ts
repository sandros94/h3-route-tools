import type { H3Event, H3RouteMeta } from "h3";

import type { EndpointDefinition } from "../endpoint.ts";

const DECODE_PARAMS = Symbol.for("h3-route-tools.decodeParams");
const OPERATION_DECODE_PARAMS = Symbol.for("h3-route-tools.operationDecodeParams");

interface DecodeSetting {
  readonly decodeParams?: boolean | undefined;
}

type RegisteredDecodeParams = { readonly [key: string]: boolean | undefined };

type RouteMeta = H3RouteMeta & { readonly [DECODE_PARAMS]?: RegisteredDecodeParams };

type DecodeContext = { [OPERATION_DECODE_PARAMS]?: DecodeSetting };

/**
 * The route meta carrying the `decodeParams` of each operation of an endpoint registered by a
 * `defineEndpoints` record, for the record middleware running before the endpoint.
 *
 * @example
 * app.all(path, endpoint, { meta: decodeParamsMeta(getEndpointDefinition(endpoint)) });
 */
export function decodeParamsMeta(definition: EndpointDefinition | undefined): H3RouteMeta {
  const operations = Object.entries(definition?.operations ?? {}).map(
    ([key, operation]) => [key, operation.decodeParams] as const,
  );
  const registered: RegisteredDecodeParams = Object.freeze(Object.fromEntries(operations));
  return { [DECODE_PARAMS]: registered } satisfies RouteMeta;
}

/**
 * The key of the operation that answers `method` among `operations`: the method's own, GET for a
 * HEAD without its own, else `"*"`, `undefined` when none answers.
 *
 * @example
 * const operation = definition.operations[operationKey(definition.operations, event.req.method)];
 */
export function operationKey<K extends string>(
  operations: { readonly [P in K]?: unknown },
  method: string,
): K | undefined {
  const upper = method.toUpperCase();
  const candidates = upper === "HEAD" ? [upper, "GET", "*"] : [upper, "*"];
  return candidates.find((key) => Object.hasOwn(operations, key)) as K | undefined;
}

/**
 * Whether the route params of `event` are read decoded by the operation answering it: the
 * `decodeParams` of the one bound to the event, else of the registered endpoint's operation for
 * the request method, else `false`, as h3's `getRouterParams` reads them.
 *
 * @example
 * const params = getRouterParams(event, { decode: endpointParamsDecoding(event) });
 */
export function endpointParamsDecoding(event: H3Event): boolean {
  const bound = (event.context as DecodeContext)[OPERATION_DECODE_PARAMS];
  if (bound) return bound.decodeParams ?? false;
  const operations = registered(event) ?? {};
  const key = operationKey(operations, event.req.method);
  return (key === undefined ? undefined : operations[key]) ?? false;
}

/**
 * Marks `event` as answered by an operation with this own `decodeParams`, for readers that only
 * hold the event.
 *
 * @example
 * bindDecodeParams(event, operation);
 * const decode = endpointParamsDecoding(event);
 */
export function bindDecodeParams(event: H3Event, { decodeParams }: DecodeSetting): void {
  (event.context as DecodeContext)[OPERATION_DECODE_PARAMS] = { decodeParams };
}

function registered(event: H3Event): RegisteredDecodeParams | undefined {
  return (event.context.matchedRoute?.meta as RouteMeta | undefined)?.[DECODE_PARAMS];
}
