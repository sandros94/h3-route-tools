import type { StandardJSONSchemaV1, StandardTypedV1 } from "@standard-schema/spec";

/** A JSON Schema document body, as produced by `StandardJSONSchemaV1.Converter`. */
export type JSONSchemaDocument = Record<string, unknown>;

/** Options for {@link getStandardJSONSchema}. */
export interface GetJSONSchemaOptions {
  direction?: "input" | "output";
  target?: StandardJSONSchemaV1.Target;
}

/**
 * Type guard: does this schema additionally implement `StandardJSONSchemaV1`?
 *
 * Accepts any `StandardTypedV1` (the shared base of `StandardSchemaV1` and `StandardJSONSchemaV1`),
 * so both validation-capable schemas and doc-only schemas can be introspected.
 */
export function hasJSONSchema<T extends StandardTypedV1>(
  schema: T,
): schema is T & StandardJSONSchemaV1<unknown, unknown> {
  return "jsonSchema" in schema["~standard"];
}

/**
 * Extract the JSON Schema representation for the given direction.
 * Returns `undefined` if the schema does not implement `StandardJSONSchemaV1`, or if it cannot be
 * represented as JSON Schema at all (some libraries throw on e.g. `Date`). Types a library can't
 * represent (a `Date` field) degrade to a permissive schema rather than failing the whole document.
 * Default target is `draft-2020-12` (aligned with OpenAPI 3.1+).
 */
export function getStandardJSONSchema(
  schema: StandardTypedV1,
  options: GetJSONSchemaOptions = {},
): JSONSchemaDocument | undefined {
  if (!hasJSONSchema(schema)) return undefined;
  const direction = options.direction ?? "output";
  const target = options.target ?? "draft-2020-12";
  try {
    return schema["~standard"].jsonSchema[direction]({
      target,
      libraryOptions: { unrepresentable: "any" },
    });
  } catch {
    return undefined;
  }
}

/**
 * Read the string `$id` of an emitted JSON Schema, if present.
 */
export function readSchemaId(jsonSchema: JSONSchemaDocument | undefined): string | undefined {
  if (!jsonSchema) return undefined;
  const id = jsonSchema["$id"];
  return typeof id === "string" ? id : undefined;
}
