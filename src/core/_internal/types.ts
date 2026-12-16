import type { StandardSchemaV1 } from "@standard-schema/spec";
import type { HTTPResponse } from "h3";

/**
 * A value or a promise of it.
 *
 * @example
 * const load = (): MaybePromise<number> => 1;
 */
export type MaybePromise<T> = T | Promise<T>;

// A conditional that resolves before display, so editors list the properties instead of naming this alias
/**
 * An object type with its intersections merged into one object, as editors show it.
 *
 * @example
 * type Item = Flat<{ id: number } & { title: string }>; // { id: number; title: string }
 */
export type Flat<T> = [T] extends [infer U] ? { [K in keyof U]: U[K] } : never;

/**
 * The union of the characters of a string literal.
 *
 * @example
 * type Digit = Characters<"0123456789">; // "0" | "1" | … | "9"
 */
export type Characters<S extends string, TFound = never> = S extends `${infer C}${infer Rest}`
  ? Characters<Rest, TFound | C>
  : TFound;

/**
 * The union of an object type's property values.
 *
 * @example
 * type Status = ValuesOf<{ a: "open"; b: "closed" }>; // "open" | "closed"
 */
export type ValuesOf<T> = T[keyof T];

/**
 * The INPUT type of a Standard Schema, distributed over unions of schemas.
 *
 * @example
 * type In = InputOf<typeof schema>;
 */
export type InputOf<TSchema> = TSchema extends StandardSchemaV1
  ? StandardSchemaV1.InferInput<TSchema>
  : never;

/**
 * The OUTPUT type of a Standard Schema, distributed over unions of schemas.
 *
 * @example
 * type Out = OutputOf<typeof schema>;
 */
export type OutputOf<TSchema> = TSchema extends StandardSchemaV1
  ? StandardSchemaV1.InferOutput<TSchema>
  : never;

/**
 * The intersection of every member of a union.
 *
 * @example
 * type Both = UnionToIntersection<{ a: 1 } | { b: 2 }>; // { a: 1 } & { b: 2 }
 */
export type UnionToIntersection<T> = (T extends unknown ? (member: T) => void : never) extends (
  member: infer I,
) => void
  ? I
  : never;

/**
 * Deeply removes `readonly` from objects, arrays and tuples, keeping literal types.
 *
 * @example
 * type T = Writable<{ readonly items: readonly [{ readonly id: 1 }] }>; // { items: [{ id: 1 }] }
 */
export type Writable<T> = T extends Opaque
  ? T
  : T extends object
    ? { -readonly [K in keyof T]: Writable<T[K]> }
    : T;

/**
 * Widens a type so that a `const`-captured literal of it (with `readonly` arrays) still matches.
 *
 * @example
 * type T = ConstCompatible<{ tags: string[] }>; // { tags: readonly string[] }
 */
export type ConstCompatible<T> = T extends Opaque
  ? T
  : T extends readonly unknown[]
    ? { readonly [K in keyof T]: ConstCompatible<T[K]> }
    : T extends object
      ? { [K in keyof T]: ConstCompatible<T[K]> }
      : T;

/**
 * Flags the keys of `T` outside `TKnown`: each one must then carry a property named after `TMessage`, which no value has, so the error points at the offending key. Without such a key it is `unknown`, so an intersection with it still refuses a value that shares no property with an all-optional type, such as a string.
 *
 * @example
 * type Check = UnknownKeys<{ qeury: 1 }, "query", `is not a validate key`>;
 */
export type UnknownKeys<T, TKnown, TMessage extends string> = [Exclude<keyof T, TKnown>] extends [
  never,
]
  ? unknown
  : {
      [K in Exclude<keyof T, TKnown>]: { [M in `'${K & (string | number)}' ${TMessage}`]: never };
    };

/**
 * The h3 methods Fetch forbids: `fetch()` and `new Request()` refuse to send them.
 *
 * @example
 * type Sendable = Exclude<HTTPMethod, ForbiddenMethod>;
 */
export type ForbiddenMethod = "CONNECT" | "TRACE";

// #region internal

/** Values whose type is never rewritten by {@link Writable} or {@link ConstCompatible}. */
type Opaque =
  | Date
  | RegExp
  | URL
  | URLSearchParams
  | Error
  | Map<unknown, unknown>
  | Set<unknown>
  | Promise<unknown>
  | Blob
  | FormData
  | Response
  | HTTPResponse
  | ReadableStream
  | ArrayBuffer
  | ArrayBufferView
  | ((...args: never[]) => unknown);

// #endregion
