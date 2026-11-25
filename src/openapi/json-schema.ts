import type { StandardJSONSchemaV1, StandardTypedV1 } from "@standard-schema/spec";

/**
 * A JSON Schema document body, as produced by `StandardJSONSchemaV1.Converter`.
 *
 * @example
 * const schema: JSONSchemaDocument = { type: "object", properties: { id: { type: "string" } } };
 */
export type JSONSchemaDocument = Record<string, unknown>;

/**
 * Turns a schema without native JSON Schema support into a Standard JSON Schema, or `undefined`
 * when it cannot.
 *
 * @example
 * const converter: JSONSchemaConverter = (schema) =>
 *   schema["~standard"].vendor === "valibot" ? toStandardJsonSchema(schema) : undefined;
 */
export type JSONSchemaConverter = (schema: StandardTypedV1) => StandardJSONSchemaV1 | undefined;

/**
 * Library options passed to the JSON Schema converter of each vendor, keyed by
 * `~standard.vendor`.
 *
 * @example
 * const options: VendorLibraryOptions = { zod: { unrepresentable: "any" }, valibot: { errorMode: "ignore" } };
 */
export type VendorLibraryOptions = Readonly<Record<string, Readonly<Record<string, unknown>>>>;

/**
 * Options of {@link convertSchema}.
 *
 * @example
 * const options: ConvertSchemaOptions = { direction: "input", libraryOptions: { zod: { unrepresentable: "any" } } };
 */
export interface ConvertSchemaOptions {
  direction: "input" | "output";
  converter?: JSONSchemaConverter;
  libraryOptions?: VendorLibraryOptions;
}

/**
 * The outcome of {@link convertSchema}: the JSON Schema, or why there is none. `unsupported`
 * means neither the schema nor the converter provides JSON Schema, `failed` that the conversion
 * threw `cause`.
 *
 * @example
 * const result = convertSchema(Issue, { direction: "output" });
 * if ("schema" in result) use(result.schema);
 */
export type SchemaConversion =
  | { readonly schema: JSONSchemaDocument }
  | { readonly error: "unsupported" }
  | { readonly error: "failed"; readonly cause: unknown };

const DRAFT_2020_12 = "https://json-schema.org/draft/2020-12/schema";

/**
 * Whether a schema implements `StandardJSONSchemaV1` natively.
 *
 * @example
 * if (hasJSONSchema(schema)) schema["~standard"].jsonSchema.output({ target: "draft-2020-12" });
 */
export function hasJSONSchema<T extends StandardTypedV1>(
  schema: T,
): schema is T & StandardJSONSchemaV1<unknown, unknown> {
  return "jsonSchema" in schema["~standard"];
}

/**
 * Converts a schema to a JSON Schema 2020-12 of the given direction, through its native Standard
 * JSON Schema support or else through `converter`. The `$schema` of the 2020-12 dialect is
 * dropped, since it is the default of OpenAPI 3.2.
 *
 * @example
 * const result = convertSchema(Issue, { direction: "output", libraryOptions: { zod: { unrepresentable: "any" } } });
 */
export function convertSchema(
  schema: StandardTypedV1,
  { direction, converter, libraryOptions }: ConvertSchemaOptions,
): SchemaConversion {
  const standard = hasJSONSchema(schema) ? schema : converter?.(schema);
  if (!standard) return { error: "unsupported" };
  const options = libraryOptions?.[schema["~standard"].vendor];
  try {
    const { $schema, ...converted } = standard["~standard"].jsonSchema[direction]({
      target: "draft-2020-12",
      ...(options && { libraryOptions: options }),
    });
    return {
      schema:
        $schema === undefined || $schema === DRAFT_2020_12 ? converted : { $schema, ...converted },
    };
  } catch (cause) {
    return { error: "failed", cause };
  }
}
