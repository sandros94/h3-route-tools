/**
 * The type a value becomes after a JSON round-trip (`JSON.stringify`, then `JSON.parse`).
 *
 * Follows `JSON.stringify` semantics: `toJSON()` (e.g. `Date`) yields its return type, `undefined`, function and symbol properties are dropped, `Map`/`Set` become `{}`, and tuples keep their arity with non-JSON members turned into `null`. Applying it twice yields the same type.
 *
 * @example
 * type Wire = Serialize<{ at: Date; run: () => void }>; // { at: string }
 * @see https://github.com/remix-run/remix
 */
export type Serialize<T> =
  IsAny<T> extends true
    ? any
    : IsUnknown<T> extends true
      ? unknown
      : T extends JSONPrimitive | undefined
        ? T
        : T extends Map<unknown, unknown> | Set<unknown>
          ? Record<string, never>
          : T extends NonJSONPrimitive
            ? never
            : T extends { toJSON(): infer U }
              ? U
              : T extends []
                ? []
                : T extends [unknown, ...unknown[]]
                  ? SerializeTuple<T>
                  : T extends ReadonlyArray<infer U>
                    ? (U extends NonJSONPrimitive ? null : Serialize<U>)[]
                    : T extends object
                      ? SerializeObject<T>
                      : never;

type JSONPrimitive = string | number | boolean | null;
type NonJSONPrimitive = undefined | ((...args: never[]) => unknown) | symbol;

type IsAny<T> = [0] extends [1 & T] ? true : false;
type IsUnknown<T> = IsAny<T> extends true ? false : unknown extends T ? true : false;

/** Keys of `T` whose value is a non-JSON primitive (dropped by `JSON.stringify`). */
type FilterKeys<T extends object, TFilter> = {
  [K in keyof T]: T[K] extends TFilter ? K : never;
}[keyof T];

type SerializeTuple<T extends [unknown, ...unknown[]]> = {
  [K in keyof T]: T[K] extends NonJSONPrimitive ? null : Serialize<T[K]>;
};

type SerializeObject<T extends object> = {
  [K in keyof Omit<T, FilterKeys<T, NonJSONPrimitive>>]: Serialize<T[K]>;
};
