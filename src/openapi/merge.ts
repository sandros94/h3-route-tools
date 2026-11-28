import { isPlainObject } from "../_internal/object.ts";
import type { OperationObject, ParameterObject, ReferenceObject } from "./types.ts";

/**
 * How {@link mergeOperation} combines a value of the patch with the generated one:
 *
 * - `replace`: the patch value wins as a whole
 * - `deep-merge`: objects merge key by key, recursively, so `responses` merge by status and
 *   `content` by media type
 * - `concat-unique`: generated values first, then the patch ones, duplicates dropped
 * - `merge-by-location`: parameters with the same `in` and `name` deep-merge, others are appended.
 *   A `parameters` map, as Link Objects hold, deep-merges instead
 * - `remove`: an explicit `undefined` deletes the field
 *
 * @example
 * const rule: MergeStrategy = OPERATION_MERGE_RULES.fields.tags; // "concat-unique"
 */
export type MergeStrategy =
  | "replace"
  | "deep-merge"
  | "concat-unique"
  | "merge-by-location"
  | "remove";

/**
 * The merge table of operation layers. A field listed in `fields` follows its own strategy at any
 * depth, every other value follows the strategy of its kind.
 *
 * @example
 * OPERATION_MERGE_RULES.fields.schema; // "replace": a patch schema is never merged into the generated one
 */
export const OPERATION_MERGE_RULES = {
  fields: {
    tags: "concat-unique",
    parameters: "merge-by-location",
    schema: "replace",
    itemSchema: "replace",
    example: "replace",
    value: "replace",
    dataValue: "replace",
  },
  object: "deep-merge",
  array: "replace",
  scalar: "replace",
  undefined: "remove",
} as const satisfies {
  fields: Record<string, MergeStrategy>;
  object: MergeStrategy;
  array: MergeStrategy;
  scalar: MergeStrategy;
  undefined: MergeStrategy;
};

/**
 * A deep partial of an OpenAPI object, where `undefined` removes a field. Arrays stay whole.
 *
 * @example
 * const patch: OpenAPIPatch<ResponseObject> = { description: undefined };
 */
export type OpenAPIPatch<T> = T extends readonly unknown[]
  ? T
  : T extends object
    ? { [K in keyof T]?: OpenAPIPatch<T[K]> | undefined }
    : T;

/**
 * A partial operation merged by {@link mergeOperation}: every field is optional at any depth, and
 * `undefined` removes it.
 *
 * @example
 * const patch: OperationPatch = { summary: "List issues", responses: { "415": undefined } };
 */
export type OperationPatch = OpenAPIPatch<OperationObject>;

type Value = unknown;
type Strategy = (base: Value, options: { patch: Value }) => Value;

const FIELD_STRATEGIES: Record<MergeStrategy, Strategy> = {
  "replace": (_base, { patch }) => patch,
  "deep-merge": (base, { patch }) => mergeValue(base, { patch }),
  "concat-unique": (base, { patch }) =>
    Array.isArray(base) && Array.isArray(patch) ? [...new Set([...base, ...patch])] : patch,
  "merge-by-location": (base, { patch }) =>
    Array.isArray(base) && Array.isArray(patch) ? mergeParameters(base, { patch }) : patch,
  "remove": () => undefined,
};

/**
 * Merges a patch into an operation following {@link OPERATION_MERGE_RULES}, without mutating
 * either.
 *
 * @example
 * const op = mergeOperation(generated, { tags: ["issues"], responses: { "404": { description: "Missing" } } });
 */
export function mergeOperation(base: OperationObject, patch: OperationPatch): OperationObject {
  return mergeObject(base, patch);
}

/**
 * Merges a patch into any OpenAPI object following {@link OPERATION_MERGE_RULES}, without
 * mutating either.
 *
 * @example
 * const item = mergeObject(generatedPathItem, { summary: "Issues", get: { deprecated: true } });
 */
export function mergeObject<T extends object>(base: T, patch: NoInfer<OpenAPIPatch<T>>): T {
  return mergeValue(base, { patch }) as T;
}

function mergeValue(base: Value, { patch }: { patch: Value }): Value {
  if (!isPlainObject(patch) || !isPlainObject(base)) return clone(patch);
  const merged: Record<string, Value> = {};
  for (const [key, value] of Object.entries(base)) define(merged, { key, value });
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined) {
      delete merged[key];
      continue;
    }
    const next = Object.hasOwn(merged, key)
      ? FIELD_STRATEGIES[strategyOf(key, { value })](merged[key], { patch: value })
      : value;
    define(merged, { key, value: clone(next) });
  }
  return merged;
}

function strategyOf(key: string, { value }: { value: Value }): MergeStrategy {
  const kind = isPlainObject(value)
    ? OPERATION_MERGE_RULES.object
    : Array.isArray(value)
      ? OPERATION_MERGE_RULES.array
      : OPERATION_MERGE_RULES.scalar;
  if (!Object.hasOwn(OPERATION_MERGE_RULES.fields, key)) return kind;
  const field: MergeStrategy =
    OPERATION_MERGE_RULES.fields[key as keyof typeof OPERATION_MERGE_RULES.fields];
  return field === "merge-by-location" && !Array.isArray(value) ? kind : field;
}

type Parameter = ParameterObject | ReferenceObject;

function mergeParameters(
  base: readonly Parameter[],
  { patch }: { patch: readonly Parameter[] },
): Parameter[] {
  const merged = [...base];
  for (const parameter of patch) {
    const at = "in" in parameter ? merged.findIndex((p) => sameLocation(p, { to: parameter })) : -1;
    if (at === -1) merged.push(clone(parameter));
    else merged[at] = mergeValue(merged[at], { patch: parameter }) as Parameter;
  }
  return merged;
}

function sameLocation(a: Parameter, { to }: { to: ParameterObject }): boolean {
  return "in" in a && a.in === to.in && a.name === to.name;
}

function clone<T>(value: T): T {
  if (Array.isArray(value)) return value.map(clone) as T;
  if (!isPlainObject(value)) return value;
  const copy: Record<string, Value> = {};
  for (const [key, entry] of Object.entries(value)) {
    if (entry !== undefined) define(copy, { key, value: clone(entry) });
  }
  return copy as T;
}

/**
 * Sets an own enumerable property, so that a key read from data, such as `__proto__`, never
 * reaches the prototype setter.
 *
 * @example
 * define(target, { key: "__proto__", value });
 */
export function define(target: object, { key, value }: { key: string; value: Value }): void {
  Object.defineProperty(target, key, {
    value,
    enumerable: true,
    writable: true,
    configurable: true,
  });
}

/**
 * Whether two JSON values are structurally equal.
 *
 * @example
 * equal({ type: "string" }, { to: { type: "string" } }); // true
 */
export function equal(a: Value, { to: b }: { to: Value }): boolean {
  if (a === b) return true;
  if (Array.isArray(a)) {
    return (
      Array.isArray(b) && a.length === b.length && a.every((item, i) => equal(item, { to: b[i] }))
    );
  }
  if (!isPlainObject(a) || !isPlainObject(b)) return false;
  const keys = Object.keys(a);
  return (
    keys.length === Object.keys(b).length &&
    keys.every((key) => Object.hasOwn(b, key) && equal(a[key], { to: b[key] }))
  );
}
