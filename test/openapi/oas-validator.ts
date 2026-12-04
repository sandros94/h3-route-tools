/*
 * Validates OpenAPI 3.2 documents against the published OAS 3.2 schemas of `fixtures/oas-3.2/`,
 * through `@hyperjump/json-schema`, for the OpenAPI generator tests in `test/openapi/` and the nitro
 * build and workerd e2e tests. Import `findOpenAPIErrors` and assert its result is empty,
 * `getOperationIds` to read the operation ids of a document, or `isValidAt` to check a value
 * against a Schema Object of a document. The schemas register on import.
 */
import { BASIC } from "@hyperjump/json-schema/experimental";
import { registerSchema, unregisterSchema, validate } from "@hyperjump/json-schema/openapi-3-2";
import type { OutputUnit } from "@hyperjump/json-schema/openapi-3-2";

import dialect from "./fixtures/oas-3.2/dialect.json" with { type: "json" };
import meta from "./fixtures/oas-3.2/meta.json" with { type: "json" };
import schemaBase from "./fixtures/oas-3.2/schema-base.json" with { type: "json" };
import schema from "./fixtures/oas-3.2/schema.json" with { type: "json" };

/**
 * `schema-base` with its Schema Objects checked as OpenAPI 3.2 reads them: in the document's
 * dialect, the OpenAPI one, unless a Schema Object declares another with `$schema`. Such a
 * Schema Object is left unchecked, as `schema-base` only checks the OpenAPI dialect.
 */
const DIALECT_AWARE_BASE = {
  $id: "https://h3-route-tools.test/oas-3.2/schema-base",
  $schema: schemaBase.$schema,
  $ref: schemaBase.$ref,
  properties: schemaBase.properties,
  $defs: {
    dialect: schemaBase.$defs.dialect,
    schema: {
      $dynamicAnchor: "meta",
      if: {
        type: "object",
        required: ["$schema"],
        not: { properties: { $schema: { $ref: "#/$defs/dialect" } } },
      },
      else: { $ref: schemaBase.$defs.schema.$ref, properties: schemaBase.$defs.schema.properties },
    },
  },
};

for (const fixture of [meta, dialect, schema, schemaBase, DIALECT_AWARE_BASE]) {
  registerSchema(fixture as Parameters<typeof registerSchema>[0]);
}

const validator = await validate(DIALECT_AWARE_BASE.$id);

const METHOD_FIELDS = [
  "get",
  "put",
  "post",
  "delete",
  "options",
  "head",
  "patch",
  "trace",
  "query",
];

const PCHAR = String.raw`[A-Za-z0-9\-._~!$&'()*+,;=:@]|%[0-9A-Fa-f]{2}`;
const SEGMENT = String.raw`(?:${PCHAR}|\{[^{}]+\})+`;
/** The `path-template` ABNF of OpenAPI 3.2. */
const PATH_TEMPLATE = new RegExp(String.raw`^/(?:${SEGMENT}/)*(?:${SEGMENT})?$`, "u");

/**
 * The errors of an OpenAPI 3.2 document: against the published `schema-base`, its Schema Objects
 * included unless one declares a dialect of its own with `$schema`, then the rules it leaves out,
 * the `path-template` ABNF of each path and the uniqueness of each `operationId`. Empty for a
 * valid document.
 *
 * @example
 * expect(findOpenAPIErrors(document)).toEqual([]);
 */
export function findOpenAPIErrors(document: unknown): string[] {
  const output = validator(document as Parameters<typeof validator>[0], BASIC);

  if (!output.valid) {
    const schemaErrors = (output.errors ?? []).map(
      (error: OutputUnit) => `${error.instanceLocation} ${error.keyword}`,
    );
    return schemaErrors.length > 0 ? schemaErrors : ["invalid"];
  }

  const errors: string[] = [];
  for (const path of Object.keys(getPaths(document))) {
    if (!PATH_TEMPLATE.test(path)) errors.push(`${toPathPointer(path)} path-template`);
  }

  const seenIds = new Set<string>();
  for (const { at, operationId } of getOperations(document)) {
    if (seenIds.has(operationId)) errors.push(`${at}/operationId unique`);
    seenIds.add(operationId);
  }

  return errors;
}

/**
 * The `operationId` of every operation under the `paths` of a document, in document order.
 *
 * @example
 * expect(getOperationIds(document)).toEqual(["getNote", "updateNote"]);
 */
export function getOperationIds(document: unknown): string[] {
  return getOperations(document).map(({ operationId }) => operationId);
}

const OPENAPI_DIALECT = "https://spec.openapis.org/oas/3.2/dialect";

let documentCount = 0;

/**
 * Whether `value` is valid against the Schema Object at the JSON Pointer `at` of an OpenAPI 3.2
 * document, read in the OpenAPI dialect, with its references resolved within the document.
 *
 * @example
 * const at = "/paths/~1issues/get/responses/200/content/application~1json/schema";
 * expect(await isValidAt(document, { at, value: [{ id: 1 }] })).toBe(true);
 */
export async function isValidAt(
  document: unknown,
  { at, value }: { at: string; value: unknown },
): Promise<boolean> {
  const uri = `https://h3-route-tools.test/documents/${++documentCount}`;
  registerSchema(document as Parameters<typeof registerSchema>[0], uri, OPENAPI_DIALECT);

  try {
    const output = await validate(`${uri}#${at}`, value as Parameters<typeof validator>[0]);
    return output.valid;
  } finally {
    unregisterSchema(uri);
  }
}

type PathItem = Record<string, unknown> & { additionalOperations?: Record<string, unknown> };

function getPaths(document: unknown): Record<string, PathItem> {
  return (document as { paths?: Record<string, PathItem> }).paths ?? {};
}

function toPathPointer(path: string): string {
  return `#/paths/${path.replaceAll("~", "~0").replaceAll("/", "~1")}`;
}

function getOperations(document: unknown): { at: string; operationId: string }[] {
  return Object.entries(getPaths(document)).flatMap(([path, pathItem]) => {
    const operations = [
      ...METHOD_FIELDS.map((field) => [field, pathItem[field]] as const),
      ...Object.entries(pathItem.additionalOperations ?? {}).map(
        ([method, operation]) => [`additionalOperations/${method}`, operation] as const,
      ),
    ];
    return operations.flatMap(([field, operation]) => {
      const id = (operation as { operationId?: unknown } | undefined)?.operationId;
      return typeof id === "string"
        ? [{ at: `${toPathPointer(path)}/${field}`, operationId: id }]
        : [];
    });
  });
}
