/**
 * The type a value becomes after a JSON round-trip (`JSON.stringify`, then `JSON.parse`).
 *
 * Follows `JSON.stringify` semantics: `toJSON()` (e.g. `Date`) yields its return type, `undefined`,
 * function and symbol properties are dropped, `Map`/`Set` become `{}`, and tuples keep their arity
 * with non-JSON members turned into `null`. Applying it twice yields the same type.
 *
 * @see https://github.com/remix-run/remix
 */
export type Serialize<T> =
  IsAny<T> extends true
    ? any
    : IsUnknown<T> extends true
      ? unknown
      : T extends JsonPrimitive | undefined
        ? T
        : T extends Map<unknown, unknown> | Set<unknown>
          ? Record<string, never>
          : T extends NonJsonPrimitive
            ? never
            : T extends { toJSON(): infer U }
              ? U
              : T extends []
                ? []
                : T extends [unknown, ...unknown[]]
                  ? SerializeTuple<T>
                  : T extends ReadonlyArray<infer U>
                    ? (U extends NonJsonPrimitive ? null : Serialize<U>)[]
                    : T extends object
                      ? SerializeObject<T>
                      : never;

type JsonPrimitive = string | number | boolean | null;
type NonJsonPrimitive = undefined | ((...args: never[]) => unknown) | symbol;

type IsAny<T> = 0 extends 1 & T ? true : false;
type IsUnknown<T> = IsAny<T> extends true ? false : unknown extends T ? true : false;

/** Keys of `T` whose value is a non-JSON primitive (dropped by `JSON.stringify`). */
type FilterKeys<T extends object, Filter> = {
  [K in keyof T]: T[K] extends Filter ? K : never;
}[keyof T];

type SerializeTuple<T extends [unknown, ...unknown[]]> = {
  [K in keyof T]: T[K] extends NonJsonPrimitive ? null : Serialize<T[K]>;
};

type SerializeObject<T extends object> = {
  [K in keyof Omit<T, FilterKeys<T, NonJsonPrimitive>>]: Serialize<T[K]>;
};

/**
 * Deeply resolve a type to its concrete shape for display, without changing assignability.
 * Wrap a {@link Serialize} result with it so hovers show `{ created: string }` instead of
 * `Serialize<{ created: Date }>`. Arrays, `Date` and non-object types pass through unchanged.
 *
 * @see https://github.com/ianstormtaylor/superstruct
 */
export type Simplify<T> = T extends unknown[] | Date
  ? T
  : T extends object
    ? { [K in keyof T]: Simplify<T[K]> }
    : T;
