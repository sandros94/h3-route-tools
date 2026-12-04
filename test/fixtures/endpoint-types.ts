import type { H3Event } from "h3";

import type { AnyEndpoint } from "../../src/index.ts";

/** The type-only record of an endpoint: its `operations` and their `wire`. */
export type TypesOf<E extends AnyEndpoint> = NonNullable<E["~endpoint"]["~types"]>;

export type OperationsOf<E extends AnyEndpoint> = TypesOf<E>["operations"];

export type WireOf<E extends AnyEndpoint> = TypesOf<E>["wire"];

/** The request type of a handler, as h3 and the stock Nuxt extractors read it. */
export type RequestOf<E> = E extends (event: H3Event<infer R>) => unknown ? R : never;

/** The return type of a handler. */
export type ResponseOf<E> = E extends (event: never) => infer R ? R : never;
