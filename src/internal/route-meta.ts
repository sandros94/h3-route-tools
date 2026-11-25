import type { H3Event, H3RouteMeta } from "h3";

const DECODE_PARAMS = Symbol.for("h3-route-tools.decodeParams");
const OPERATION_DECODE_PARAMS = Symbol.for("h3-route-tools.operationDecodeParams");

type RouteMeta = H3RouteMeta & { readonly [DECODE_PARAMS]?: boolean };

type DecodeContext = { [OPERATION_DECODE_PARAMS]?: boolean | undefined };

/**
 * The route meta carrying the `decodeParams` default of a `defineEndpoints` record.
 *
 * @example
 * app.all(path, endpoint, { meta: decodeParamsMeta(false) });
 */
export function decodeParamsMeta(decodeParams: boolean): H3RouteMeta {
  return { [DECODE_PARAMS]: decodeParams } satisfies RouteMeta;
}

/**
 * Whether the route params of `event` are read decoded: `decodeParams` when set, else the
 * `decodeParams` default of the record that registered the matched route, else `true`.
 *
 * @example
 * const params = getRouterParams(event, { decode: paramsDecoding(event, operation) });
 */
export function paramsDecoding(
  event: H3Event,
  { decodeParams }: { readonly decodeParams?: boolean | undefined },
): boolean {
  return (
    decodeParams ??
    (event.context.matchedRoute?.meta as RouteMeta | undefined)?.[DECODE_PARAMS] ??
    true
  );
}

/**
 * Marks `event` as answered by an operation with this own `decodeParams`, for readers that only
 * hold the event.
 *
 * @example
 * bindDecodeParams(event, operation);
 * const decode = paramsDecoding(event, { decodeParams: boundDecodeParams(event) });
 */
export function bindDecodeParams(
  event: H3Event,
  { decodeParams }: { readonly decodeParams?: boolean | undefined },
): void {
  (event.context as DecodeContext)[OPERATION_DECODE_PARAMS] = decodeParams;
}

/**
 * The own `decodeParams` of the operation bound to `event`, `undefined` when it sets none or no
 * operation answers the event.
 *
 * @example
 * const decode = paramsDecoding(event, { decodeParams: boundDecodeParams(event) });
 */
export function boundDecodeParams(event: H3Event): boolean | undefined {
  return (event.context as DecodeContext)[OPERATION_DECODE_PARAMS];
}
