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
 * expect(openAPIErrors(document)).toEqual([]);
 */
export function openAPIErrors(document: unknown): string[] {
  const result = validator(document as Parameters<typeof validator>[0], BASIC);
  if (!result.valid) {
    const errors = (result.errors ?? []).map(
      (error: OutputUnit) => `${error.instanceLocation} ${error.keyword}`,
    );
    return errors.length > 0 ? errors : ["invalid"];
  }
  const errors: string[] = [];
  for (const path of Object.keys(pathsOf(document))) {
    if (!PATH_TEMPLATE.test(path)) errors.push(`${pathPointer(path)} path-template`);
  }
  const ids = new Set<string>();
  for (const { at, operationId } of operationsOf(document)) {
    if (ids.has(operationId)) errors.push(`${at}/operationId unique`);
    ids.add(operationId);
  }
  return errors;
}

/**
 * The `operationId` of every operation under the `paths` of a document, in document order.
 *
 * @example
 * expect(operationIds(document)).toEqual(["getNote", "updateNote"]);
 */
export function operationIds(document: unknown): string[] {
  return operationsOf(document).map(({ operationId }) => operationId);
}

type PathItem = Record<string, unknown> & { additionalOperations?: Record<string, unknown> };

function pathsOf(document: unknown): Record<string, PathItem> {
  return (document as { paths?: Record<string, PathItem> }).paths ?? {};
}

function pathPointer(path: string): string {
  return `#/paths/${path.replaceAll("~", "~0").replaceAll("/", "~1")}`;
}

function operationsOf(document: unknown): { at: string; operationId: string }[] {
  return Object.entries(pathsOf(document)).flatMap(([path, item]) => {
    const operations = [
      ...METHOD_FIELDS.map((field) => [field, item[field]] as const),
      ...Object.entries(item.additionalOperations ?? {}).map(
        ([method, operation]) => [`additionalOperations/${method}`, operation] as const,
      ),
    ];
    return operations.flatMap(([field, operation]) => {
      const id = (operation as { operationId?: unknown } | undefined)?.operationId;
      return typeof id === "string"
        ? [{ at: `${pathPointer(path)}/${field}`, operationId: id }]
        : [];
    });
  });
}
