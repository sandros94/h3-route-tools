import type { H3Event, H3RouteMeta } from "h3";

const DECODE_PARAMS = Symbol.for("h3-route-tools.decodeParams");

type RouteMeta = H3RouteMeta & { readonly [DECODE_PARAMS]?: boolean };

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
 * The `decodeParams` default of the record that registered the matched route, `undefined` when
 * no record sets one.
 *
 * @example
 * const decode = operation.decodeParams ?? recordDecodeParams(event) ?? true;
 */
export function recordDecodeParams(event: H3Event): boolean | undefined {
  return (event.context.matchedRoute?.meta as RouteMeta | undefined)?.[DECODE_PARAMS];
}
