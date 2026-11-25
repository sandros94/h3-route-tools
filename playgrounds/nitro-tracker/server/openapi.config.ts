import { toStandardJsonSchema } from "@valibot/to-json-schema";
import type { GenericSchema } from "valibot";
import { defineOpenAPIConfig } from "route-tools-nitro/config";

export default defineOpenAPIConfig({
  jsonSchema: (schema) =>
    schema["~standard"].vendor === "valibot"
      ? toStandardJsonSchema(schema as GenericSchema)
      : undefined,
  libraryOptions: { valibot: { errorMode: "ignore" } },
});
