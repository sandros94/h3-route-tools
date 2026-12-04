import type { StandardJSONSchemaV1, StandardTypedV1 } from "@standard-schema/spec";

const DRAFT_2020_12 = "https://json-schema.org/draft/2020-12/schema";

/**
 * A JSON Schema document body, as produced by `StandardJSONSchemaV1.Converter`.
 *
 * @example
 * const schema: JSONSchemaDocument = { type: "object", properties: { id: { type: "string" } } };
 */
export type JSONSchemaDocument = Record<string, unknown>;

/**
 * Turns a schema into a Standard JSON Schema, or `undefined` to leave it to the native support of the schema.
 *
 * @example
 * const converter: JSONSchemaConverter = (schema) => toStandardJsonSchema(schema as GenericSchema);
 */
export type JSONSchemaConverter = (schema: StandardTypedV1) => StandardJSONSchemaV1 | undefined;

/**
 * The JSON Schema converter of each vendor, keyed by `~standard.vendor`. A listed vendor's converter receives every schema of that vendor, natively convertible ones included.
 *
 * @example
 * const converters: VendorJSONSchemaConverters = { valibot: (schema) => toStandardJsonSchema(schema as GenericSchema) };
 */
export type VendorJSONSchemaConverters = { readonly [vendor: string]: JSONSchemaConverter };

/**
 * Library options passed to the JSON Schema converter of each vendor, keyed by `~standard.vendor`.
 *
 * @example
 * const options: VendorLibraryOptions = { zod: { unrepresentable: "any" }, valibot: { errorMode: "ignore" } };
 */
export type VendorLibraryOptions = Readonly<Record<string, Readonly<Record<string, unknown>>>>;

/**
 * Which side of the validation a schema documents.
 *
 * @example
 * const direction: SchemaDirection = "output";
 */
export type SchemaDirection = "input" | "output";

/**
 * Options of {@link convertSchema}.
 *
 * @example
 * const options: ConvertSchemaOptions = { direction: "input", libraryOptions: { zod: { unrepresentable: "any" } } };
 */
export interface ConvertSchemaOptions {
  direction: SchemaDirection;
  converters?: VendorJSONSchemaConverters;
  libraryOptions?: VendorLibraryOptions;
}

/**
 * The outcome of {@link convertSchema}: the JSON Schema, or why there is none. `unsupported` means neither the converter nor the schema provides JSON Schema, `failed` that the converter or the conversion threw `cause`.
 *
 * @example
 * const result = convertSchema(Issue, { direction: "output" });
 * if ("schema" in result) use(result.schema);
 */
export type SchemaConversion =
  | { readonly schema: JSONSchemaDocument }
  | { readonly error: "unsupported" }
  | { readonly error: "failed"; readonly cause: unknown };

/**
 * Converts a schema to a JSON Schema 2020-12 of the given direction, through the converter of its vendor in `converters`, else through its native Standard JSON Schema support, without the `$schema` of the 2020-12 dialect (see {@link withoutDefaultDialect}).
 *
 * @example
 * const result = convertSchema(Issue, { direction: "output", libraryOptions: { zod: { unrepresentable: "any" } } });
 */
export function convertSchema(
  schema: StandardTypedV1,
  { direction, converters, libraryOptions }: ConvertSchemaOptions,
): SchemaConversion {
  const { vendor } = schema["~standard"];
  const converter =
    converters && Object.hasOwn(converters, vendor) ? converters[vendor] : undefined;
  const options = libraryOptions?.[vendor];

  try {
    const standard = converter?.(schema) ?? (hasJSONSchema(schema) ? schema : undefined);
    if (!standard) return { error: "unsupported" };
    const converted = standard["~standard"].jsonSchema[direction]({
      target: "draft-2020-12",
      ...(options && { libraryOptions: options }),
    });

    return { schema: withoutDefaultDialect(converted) };
  } catch (cause) {
    return { error: "failed", cause };
  }
}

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
 * A JSON Schema without the top-level `$schema` of the 2020-12 dialect, the default of OpenAPI 3.2. A `$schema` of another dialect is kept.
 *
 * @example
 * withoutDefaultDialect({ $schema: "https://json-schema.org/draft/2020-12/schema", type: "string" }); // { type: "string" }
 */
export function withoutDefaultDialect(schema: JSONSchemaDocument): JSONSchemaDocument {
  const { $schema, ...rest } = schema;

  return $schema === undefined || $schema === DRAFT_2020_12 ? rest : { $schema, ...rest };
}
