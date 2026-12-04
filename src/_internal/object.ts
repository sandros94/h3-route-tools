/**
 * A record without a prototype, filled with `entries`: a key read from data, such as `constructor` or `__proto__`, never reaches an inherited member or the prototype setter. A repeated key keeps its last value.
 *
 * @example
 * const headers = createRecord(request.headers);
 * headers.constructor; // undefined unless the request sent it
 */
export function createRecord<V>(entries: Iterable<readonly [string, V]> = []): Record<string, V> {
  const record: Record<string, V> = Object.create(null);
  for (const [key, value] of entries) record[key] = value;

  return record;
}

/**
 * A copy of an object without its `undefined` properties.
 *
 * @example
 * withoutUndefined({ a: 1, b: undefined }); // { a: 1 }
 */
export function withoutUndefined<T extends object>(object: T): T {
  return Object.fromEntries(Object.entries(object).filter(([, entry]) => entry !== undefined)) as T;
}

/**
 * Whether a value is a plain object, as JSON objects are.
 *
 * @example
 * isPlainObject({ type: "string" }); // true
 * isPlainObject(new Date()); // false
 */
export function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const prototype: unknown = Object.getPrototypeOf(value);

  return prototype === Object.prototype || prototype === null;
}
