import { toStandardJsonSchema } from "@valibot/to-json-schema";
import { Schema } from "effect";
import { OPENAPI_REF_KEY } from "h3-route-tools/openapi";
import type {
  JSONSchemaConverter,
  JSONSchemaDocument,
  OpenAPIHandlerConfig,
  SchemaObject,
} from "h3-route-tools/openapi";
import type { GenericSchema } from "valibot";

const jsonSchema: JSONSchemaConverter = (schema) => {
  if (Schema.isSchema(schema)) {
    return {
      "~standard": {
        version: 1,
        vendor: "effect",
        jsonSchema: {
          input: () => effectDocument(schema),
          output: () => effectDocument(Schema.toType(schema)),
        },
      },
    };
  }
  if (schema["~standard"].vendor === "valibot") {
    return toStandardJsonSchema(schema as GenericSchema);
  }
  return undefined;
};

function effectDocument(schema: Schema.Top): JSONSchemaDocument {
  const document = Schema.toJsonSchemaDocument(schema, {
    includeAnnotationKey: (key) => key === OPENAPI_REF_KEY,
  });
  return Object.keys(document.definitions).length > 0
    ? { ...document.schema, $defs: document.definitions }
    : { ...document.schema };
}

function dropSafeIntegerBounds(node: unknown): void {
  if (Array.isArray(node)) node.forEach(dropSafeIntegerBounds);
  if (typeof node !== "object" || node === null) return;
  const schema = node as Record<string, unknown>;
  if (schema.maximum === Number.MAX_SAFE_INTEGER) delete schema.maximum;
  if (schema.minimum === Number.MIN_SAFE_INTEGER) delete schema.minimum;
  Object.values(schema).forEach(dropSafeIntegerBounds);
}

function asQueryString(property: SchemaObject): SchemaObject {
  if (typeof property !== "object" || (property.type !== "integer" && property.type !== "number")) {
    return property;
  }
  const { type, minimum, maximum: _maximum, default: fallback, ...rest } = property;
  const sign = typeof minimum === "number" && minimum >= 0 ? "" : "-?";
  return {
    ...rest,
    type: "string",
    pattern: type === "integer" ? `^${sign}\\d+$` : `^${sign}\\d+(\\.\\d+)?$`,
    ...(typeof fallback === "number" && { default: String(fallback) }),
  };
}

export const openapi: OpenAPIHandlerConfig = {
  document: {
    info: { title: "Catalog", version: "1.0.0" },
    tags: [
      { name: "products" },
      { name: "categories" },
      { name: "reviews" },
      { name: "inventory" },
      { name: "quotes" },
    ],
  },
  jsonSchema,
  hooks: {
    schema: (schema, { part, vendor }) => {
      dropSafeIntegerBounds(schema);
      // A zod query number is always a coerced one, since query values are strings.
      if (part !== "query" || vendor !== "zod" || typeof schema.properties !== "object") return;
      const properties = schema.properties as Record<string, SchemaObject>;
      for (const [name, property] of Object.entries(properties)) {
        properties[name] = asQueryString(property);
      }
    },
  },
};
