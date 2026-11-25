import { BASIC } from "@hyperjump/json-schema/experimental";
import { registerSchema, validate } from "@hyperjump/json-schema/openapi-3-2";
import type { OutputUnit } from "@hyperjump/json-schema/openapi-3-2";

import dialect from "./fixtures/oas-3.2/dialect.json" with { type: "json" };
import meta from "./fixtures/oas-3.2/meta.json" with { type: "json" };
import schemaBase from "./fixtures/oas-3.2/schema-base.json" with { type: "json" };
import schema from "./fixtures/oas-3.2/schema.json" with { type: "json" };

for (const fixture of [meta, dialect, schema, schemaBase]) {
  registerSchema(fixture as Parameters<typeof registerSchema>[0]);
}

const validator = await validate(schemaBase.$id);

/**
 * The errors of an OpenAPI 3.2 document against the published `schema-base` (Schema Objects
 * included), empty for a valid document.
 *
 * @example
 * expect(openAPIErrors(document)).toEqual([]);
 */
export function openAPIErrors(document: unknown): string[] {
  const result = validator(document as Parameters<typeof validator>[0], BASIC);
  if (result.valid) return [];
  const errors = (result.errors ?? []).map(
    (error: OutputUnit) => `${error.instanceLocation} ${error.keyword}`,
  );
  return errors.length > 0 ? errors : ["invalid"];
}
