import type { H3Event } from "h3";

import type { AnyEndpoint } from "../../../src/core/index.ts";

/** The type-only record of an endpoint: its `operations` and their `wire`. */
export type TypesOf<TEndpoint extends AnyEndpoint> = NonNullable<TEndpoint["~endpoint"]["~types"]>;

export type OperationsOf<TEndpoint extends AnyEndpoint> = TypesOf<TEndpoint>["operations"];

export type WireOf<TEndpoint extends AnyEndpoint> = TypesOf<TEndpoint>["wire"];

/** The request type of a handler, as h3 and the stock Nuxt extractors read it. */
export type RequestOf<TEndpoint> = TEndpoint extends (event: H3Event<infer R>) => unknown
  ? R
  : never;

/** The return type of a handler. */
export type ResponseOf<TEndpoint> = TEndpoint extends (event: never) => infer R ? R : never;
