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
 * The errors of an OpenAPI 3.2 document: against the published `schema-base` (Schema Objects
 * included), then the rules it leaves out, the `path-template` ABNF of each path and the
 * uniqueness of each `operationId`. Empty for a valid document.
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
