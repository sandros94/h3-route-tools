import { isPlainObject } from "../_internal/object.ts";
import type { OperationObject, ParameterObject, ReferenceObject } from "./types.ts";

const FIELD_STRATEGIES: Record<
  MergeStrategy,
  (base: unknown, options: { patch: unknown }) => unknown
> = {
  "replace": (_base, { patch }) => patch,
  "deep-merge": (base, { patch }) => mergeValue(base, { patch }),
  "concat-unique": (base, { patch }) =>
    Array.isArray(base) && Array.isArray(patch) ? [...new Set([...base, ...patch])] : patch,
  "merge-by-location": (base, { patch }) => {
    if (!Array.isArray(base) || !Array.isArray(patch)) return patch;

    const merged: Parameter[] = [...base];
    for (const parameter of patch as Parameter[]) {
      const index =
        "in" in parameter
          ? merged.findIndex(
              (other) =>
                "in" in other && other.in === parameter.in && other.name === parameter.name,
            )
          : -1;
      if (index === -1) merged.push(clone(parameter));
      else merged[index] = mergeValue(merged[index], { patch: parameter }) as Parameter;
    }

    return merged;
  },
  "remove": () => undefined,
};

/**
 * How {@link mergeOperation} combines a value of the patch with the generated one:
 *
 * - `replace`: the patch value wins as a whole
 * - `deep-merge`: objects merge key by key, recursively, so `responses` merge by status and `content` by media type
 * - `concat-unique`: generated values first, then the patch ones, duplicates dropped
 * - `merge-by-location`: parameters with the same `in` and `name` deep-merge, others are appended. A `parameters` map, as Link Objects hold, deep-merges instead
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
 * A partial operation merged by {@link mergeOperation}: every field is optional at any depth, and `undefined` removes it.
 *
 * @example
 * const patch: OperationPatch = { summary: "List issues", responses: { "415": undefined } };
 */
export type OperationPatch = OpenAPIPatch<OperationObject>;

/**
 * The merge table of operation layers. A field listed in `fields` follows its own strategy at any depth, every other value follows the strategy of its kind.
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
 * Merges a patch into an operation following {@link OPERATION_MERGE_RULES}, without mutating either.
 *
 * @example
 * const op = mergeOperation(generated, { tags: ["issues"], responses: { "404": { description: "Missing" } } });
 */
export function mergeOperation(base: OperationObject, patch: OperationPatch): OperationObject {
  return mergeObject(base, patch);
}

/**
 * Merges a patch into any OpenAPI object following {@link OPERATION_MERGE_RULES}, without mutating either.
 *
 * @example
 * const item = mergeObject(generatedPathItem, { summary: "Issues", get: { deprecated: true } });
 */
export function mergeObject<T extends object>(base: T, patch: NoInfer<OpenAPIPatch<T>>): T {
  return mergeValue(base, { patch }) as T;
}

/**
 * Sets an own enumerable property, so that a key read from data, such as `__proto__`, never reaches the prototype setter.
 *
 * @example
 * setOwnProperty(target, { key: "__proto__", value });
 */
export function setOwnProperty(
  target: object,
  { key, value }: { key: string; value: unknown },
): void {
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
 * isEqual({ type: "string" }, { to: { type: "string" } }); // true
 */
export function isEqual(a: unknown, { to: b }: { to: unknown }): boolean {
  if (a === b) return true;

  if (Array.isArray(a)) {
    return (
      Array.isArray(b) &&
      a.length === b.length &&
      a.every((entry, i) => isEqual(entry, { to: b[i] }))
    );
  }

  if (!isPlainObject(a) || !isPlainObject(b)) return false;
  const keys = Object.keys(a);

  return (
    keys.length === Object.keys(b).length &&
    keys.every((key) => Object.hasOwn(b, key) && isEqual(a[key], { to: b[key] }))
  );
}

// #region internal

type Parameter = ParameterObject | ReferenceObject;

function mergeValue(base: unknown, { patch }: { patch: unknown }): unknown {
  if (!isPlainObject(patch) || !isPlainObject(base)) return clone(patch);

  const merged: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(base)) setOwnProperty(merged, { key, value });

  for (const [key, patched] of Object.entries(patch)) {
    if (patched === undefined) {
      delete merged[key];
      continue;
    }

    if (!Object.hasOwn(merged, key)) {
      setOwnProperty(merged, { key, value: clone(patched) });
      continue;
    }

    const kind = isPlainObject(patched)
      ? OPERATION_MERGE_RULES.object
      : Array.isArray(patched)
        ? OPERATION_MERGE_RULES.array
        : OPERATION_MERGE_RULES.scalar;
    const field: MergeStrategy | undefined = Object.hasOwn(OPERATION_MERGE_RULES.fields, key)
      ? OPERATION_MERGE_RULES.fields[key as keyof typeof OPERATION_MERGE_RULES.fields]
      : undefined;
    const strategy =
      field === undefined || (field === "merge-by-location" && !Array.isArray(patched))
        ? kind
        : field;
    const combined = FIELD_STRATEGIES[strategy](merged[key], { patch: patched });
    setOwnProperty(merged, { key, value: clone(combined) });
  }

  return merged;
}

function clone<T>(source: T): T {
  if (Array.isArray(source)) return source.map(clone) as T;
  if (!isPlainObject(source)) return source;

  const copy: Record<string, unknown> = {};

  for (const [key, entry] of Object.entries(source)) {
    if (entry !== undefined) setOwnProperty(copy, { key, value: clone(entry) });
  }

  return copy as T;
}

// #endregion
