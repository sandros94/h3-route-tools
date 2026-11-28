import { toStandardJsonSchema } from "@valibot/to-json-schema";
import type { GenericSchema } from "valibot";
import { defineOpenAPIConfig } from "h3-route-tools/nitro";

export default defineOpenAPIConfig({
  document: { info: { description: "The nitro module fixture" } },
  jsonSchema: (schema) =>
    schema["~standard"].vendor === "valibot"
      ? toStandardJsonSchema(schema as GenericSchema)
      : undefined,
});
