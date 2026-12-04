import type { StandardJSONSchemaV1, StandardTypedV1 } from "@standard-schema/spec";
import { toStandardJsonSchema } from "@valibot/to-json-schema";
import type { GenericSchema } from "valibot";

/**
 * Converts a valibot schema, which has no native Standard JSON Schema support, through
 * `@valibot/to-json-schema`.
 *
 * @example
 * await generate(entries, { jsonSchema: { valibot: toValibotJsonSchema } });
 */
export function toValibotJsonSchema(schema: StandardTypedV1): StandardJSONSchemaV1 {
  return toStandardJsonSchema(schema as GenericSchema);
}
