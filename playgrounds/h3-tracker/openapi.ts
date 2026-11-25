import type { OpenAPIGeneratorConfig } from "h3-route-tools/openapi";
import type { z } from "zod";

const zod: z.core.ToJSONSchemaParams = {
  unrepresentable: "any",
  override: ({ zodSchema, jsonSchema }) => {
    if (zodSchema._zod.def.type !== "date") return;
    jsonSchema.type = "string";
    jsonSchema.format = "date-time";
  },
};

export const openapi: OpenAPIGeneratorConfig = {
  document: {
    info: { title: "Tracker", version: "1.0.0" },
    tags: [{ name: "projects" }, { name: "issues" }],
  },
  libraryOptions: { zod },
};
