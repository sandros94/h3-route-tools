import type { H3Event, H3RouteMeta } from "h3";

import type { EndpointDefinition } from "../endpoint.ts";

const DECODE_PARAMS = Symbol.for("h3-route-tools.decodeParams");
const OPERATION_DECODE_PARAMS = Symbol.for("h3-route-tools.operationDecodeParams");

interface DecodeSetting {
  readonly decodeParams?: boolean | undefined;
}

interface RegisteredDecodeParams {
  readonly default: boolean | undefined;
  readonly operations: { readonly [key: string]: boolean | undefined };
}

type RouteMeta = H3RouteMeta & { readonly [DECODE_PARAMS]?: RegisteredDecodeParams };

type DecodeContext = { [OPERATION_DECODE_PARAMS]?: DecodeSetting };

/**
 * The route meta carrying the `decodeParams` of an endpoint registered by a `defineEndpoints`
 * record: the record's default, and the effective value of each operation (its own, else the
 * record's).
 *
 * @example
 * app.all(path, endpoint, { meta: decodeParamsMeta(getEndpointDefinition(endpoint), { decodeParams: false }) });
 */
export function decodeParamsMeta(
  definition: EndpointDefinition | undefined,
  { decodeParams }: DecodeSetting,
): H3RouteMeta {
  const operations = Object.entries(definition?.operations ?? {}).map(
    ([key, operation]) => [key, operation.decodeParams ?? decodeParams] as const,
  );
  const registered: RegisteredDecodeParams = Object.freeze({
    default: decodeParams,
    operations: Object.freeze(Object.fromEntries(operations)),
  });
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
 * Whether the route params of `event` are read decoded: `decodeParams` when set, else the
 * `decodeParams` default of the record that registered the matched route, else `true`.
 *
 * @example
 * const params = getRouterParams(event, { decode: paramsDecoding(event, operation) });
 */
export function paramsDecoding(event: H3Event, { decodeParams }: DecodeSetting): boolean {
  return decodeParams ?? registered(event)?.default ?? true;
}

/**
 * Whether the route params of `event` are read decoded by the operation answering it: the one
 * bound to the event, else the one of the registered endpoint for the request method, by the
 * rule of {@link paramsDecoding}.
 *
 * @example
 * const params = getRouterParams(event, { decode: endpointParamsDecoding(event) });
 */
export function endpointParamsDecoding(event: H3Event): boolean {
  const bound = (event.context as DecodeContext)[OPERATION_DECODE_PARAMS];
  if (bound) return paramsDecoding(event, bound);
  const operations = registered(event)?.operations ?? {};
  const key = operationKey(operations, event.req.method);
  return paramsDecoding(event, { decodeParams: key === undefined ? undefined : operations[key] });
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
