import { toStandardJsonSchema } from "@valibot/to-json-schema";
import { defineOpenAPIConfig } from "h3-route-tools/nitro";
import type { GenericSchema } from "valibot";

export default defineOpenAPIConfig({
  document: { info: { description: "The nitro module fixture" } },
  jsonSchema: { valibot: (schema) => toStandardJsonSchema(schema as GenericSchema) },
});
