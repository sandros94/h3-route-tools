import { renderHeader } from "h3-route-tools/nitro/internal";

import { matchMediaType } from "../../core/_internal/media-type.ts";
import type { SchemaExtraction, SchemaImport, SchemaSlot } from "./extract.ts";

const IDENTIFIER = /^[\p{ID_Start}$_][\p{ID_Continue}$\u200C\u200D]*$/u;

/** The body shortcuts, each with the media type its body is sent as: JSON, a `FormData`, and a string as fetch sends one, `text/plain`. */
const BODY_SHORTCUTS = [
  ["json", "application/json"],
  ["formData", "multipart/form-data"],
  ["text", "text/plain"],
] as const;

/** A schema left out of the client schemas: where it is, why, and `at`, its offset in the endpoint file. */
export interface RefusedSchema {
  readonly path?: string;
  readonly method?: string;
  readonly part?: string;
  readonly mediaType?: string;
  readonly reason: string;
  readonly at: number;
}

/**
 * Renders the client module of a route path of an endpoint or record file: the imports and top-level declarations the schemas of its operations need, then a default export of `{ [method]: { params, query, headers, body, json, formData, text } }`, `body` keyed by media type. `json`, `formData` and `text` are the schemas of `body` the server validates a JSON, `FormData` or `text/plain` body with, left out when it answers that body with `415`. Returns the names those schemas use without the file importing them in `globals`, with the offset of their first use.
 * `resolve` gives the specifier to import each dependency from, and `code` is the file's source, which the names the module adds do not clash with.
 * For each name the file uses without importing it, the module logs a dev-only console warning naming `file` when the name is undefined where it runs.
 *
 * @example
 * const { code, globals } = renderSchemaModule(extraction, { path: "/api/issues", code: source, file: "server/api/issues.post.ts", resolve });
 */
export function renderSchemaModule(
  extraction: SchemaExtraction,
  {
    path,
    code: source,
    file,
    resolve,
  }: {
    path: string;
    code: string;
    file: string;
    resolve: (dependency: SchemaImport) => string;
  },
): { code: string; globals: ReadonlyMap<string, number> } {
  const freeName = createFreeNamer(source);
  const imports = new Map<string, ImportLine>();
  const units = new Set<number>();
  const globals = new Map<string, number>();
  const schemaIds = new Map<string, string>();
  let usesBodyOf = false;
  let usesSchemaOf = false;

  // Returns the id of the slot's schema, `undefined` for a refused slot
  const addSlot = (slot: SchemaSlot): string | undefined => {
    if (slot.refused !== undefined) return undefined;

    for (const dependency of slot.imports) {
      const known = imports.get(dependency.local);
      imports.set(dependency.local, {
        specifier: resolve(dependency),
        imported: dependency.imported,
        type: dependency.type && (known?.type ?? true),
      });
    }

    for (const start of slot.units) units.add(start);
    for (const { name, at } of slot.globals) if (!globals.has(name)) globals.set(name, at);

    let expression = slot.expression;
    if (slot.part === "body") {
      usesSchemaOf = true;
      if (slot.mediaType === undefined) usesBodyOf = true;
      expression = `${freeName(slot.mediaType === undefined ? "bodyOf" : "schemaOf")}(${expression})`;
    }

    const knownId = schemaIds.get(expression);
    if (knownId) return knownId;

    const id = freeName(`schema${schemaIds.size}`);
    schemaIds.set(expression, id);

    return id;
  };

  const operations: string[] = [];
  for (const { method, slots } of extraction.operations.filter((item) => item.path === path)) {
    const parts: string[] = [];
    const mediaEntries: string[] = [];

    // Every declared media type, with the id of its schema when kept
    const declared = new Map<string, string | undefined>();
    let body: string | undefined;
    let hasUnreadBody = false;
    for (const slot of slots) {
      const id = addSlot(slot);

      if (slot.part === "body") {
        if (slot.mediaType !== undefined) declared.set(slot.mediaType, id);
        else if (id === undefined) hasUnreadBody = true;
      }

      if (id === undefined) continue;
      if (slot.part !== "body") parts.push(`${slot.part}: ${id}`);
      else if (slot.mediaType === undefined) body = id;
      else mediaEntries.push(`${JSON.stringify(slot.mediaType)}: ${id}`);
    }

    if (body !== undefined) parts.push(`...${body}`);
    else if (mediaEntries.length > 0) {
      parts.push(`body: { ${mediaEntries.join(", ")} }`);

      // A body key the extraction could not read may be the one the server picks, so no shortcut is sure
      if (!hasUnreadBody) {
        // A shortcut such as `json` for the declared media type matching the one it names
        for (const [name, sent] of BODY_SHORTCUTS) {
          const key = matchMediaType([...declared.keys()], { against: sent });
          const id = key === undefined ? undefined : declared.get(key);
          if (id !== undefined) parts.push(`${name}: ${id}`);
        }
      }
    }

    operations.push(`  ${JSON.stringify(method)}: { ${parts.join(", ")} },`);
  }

  const importLines: string[] = [];
  const namedImports = new Map<string, string[]>();
  for (const [local, { specifier, imported, type }] of imports) {
    const from = JSON.stringify(specifier);

    if (imported === "default" || imported === "*") {
      const clause = imported === "default" ? local : `* as ${local}`;
      importLines.push(`import ${type ? "type " : ""}${clause} from ${from};`);
      continue;
    }

    const key = `${type ? "type " : ""}\0${from}`;
    namedImports.set(key, [
      ...(namedImports.get(key) ?? []),
      imported === local
        ? local
        : `${IDENTIFIER.test(imported) ? imported : JSON.stringify(imported)} as ${local}`,
    ]);
  }

  for (const [key, names] of namedImports) {
    const [type, from] = key.split("\0") as [string, string];
    importLines.push(`import ${type}{ ${names.join(", ")} } from ${from};`);
  }

  // A dev-only warning for each name the file does not import, when it is undefined where the module runs
  const globalChecks = [...globals.keys()].map((name) => {
    const message = `getEndpointSchemas: \`${name}\`, used in ${file}, is not available in the app. If you need it in both the app and the server, move it to \`shared/utils/\`.`;
    return `if (import.meta.dev && typeof ${name} === "undefined") console.warn(${JSON.stringify(message)});`;
  });

  const declarations = [...units]
    .sort((a, b) => a - b)
    .map((start) => extraction.units.get(start)!);

  // An import or a factory can supply a descriptor even when the file only names the entry.
  const schemaType = freeName("SchemaOf");
  const schemaOf = freeName("schemaOf");
  if (usesSchemaOf) {
    declarations.push(
      `type ${schemaType}<T> = T extends { readonly "~standard": unknown } ? T : T extends { readonly schema: infer S } ? S : T;`,
      `function ${schemaOf}<T>(entry: T): ${schemaType}<T> {`,
      `  return (entry && typeof entry === "object" && !("~standard" in entry) && "schema" in entry ? entry.schema : entry) as ${schemaType}<T>;`,
      `}`,
    );
  }

  if (usesBodyOf) {
    declarations.push(
      `function ${freeName("bodyOf")}<T>(value: T): T extends { readonly "~standard": unknown } ? { readonly body: { readonly "application/json": T }; readonly json: T } : { readonly body: { [K in keyof T]: ${schemaType}<T[K]> } } {`,
      `  if ((typeof value !== "object" || value === null) && typeof value !== "function") return { body: value } as never;`,
      `  if ("~standard" in value) return { body: { "application/json": value }, json: value } as never;`,
      `  const body = { ...value } as { [key: string]: unknown };`,
      `  for (const key in body) body[key] = ${schemaOf}(body[key]);`,
      `  return { body } as never;`,
      `}`,
    );
  }

  for (const [expression, id] of schemaIds) declarations.push(`const ${id} = ${expression};`);

  const code = [
    renderHeader("h3-route-tools/nuxt"),
    ...importLines,
    ...globalChecks,
    ...declarations,
    "export default {",
    ...operations,
    "};",
    "",
  ].join("\n");

  return { code, globals };
}

/**
 * Renders the client module of a route: each operation taken from the module of the file serving it, `{}` for one without readable schemas.
 *
 * @example
 * renderRouteModule([{ method: "GET", module: "../files/a1b2", operation: "GET" }]);
 */
export function renderRouteModule(
  operations: readonly {
    readonly method: string;
    readonly module?: string;
    readonly operation?: string;
  }[],
): string {
  const moduleIds = new Map<string, string>();
  const entries = operations.map(({ method, module, operation }) => {
    if (module === undefined || operation === undefined) {
      return `  ${JSON.stringify(method)}: {},`;
    }

    let id = moduleIds.get(module);
    if (id === undefined) {
      id = `file${moduleIds.size}`;
      moduleIds.set(module, id);
    }

    return `  ${JSON.stringify(method)}: ${id}[${JSON.stringify(operation)}]!,`;
  });
  const importLines = [...moduleIds].map(
    ([module, id]) => `import ${id} from ${JSON.stringify(module)};`,
  );
  return [
    renderHeader("h3-route-tools/nuxt"),
    ...importLines,
    "export default {",
    ...entries,
    "};",
    "",
  ].join("\n");
}

/**
 * Lists the schemas and endpoints of a file's extraction left out of the client schemas, each with why and where.
 *
 * @example
 * for (const { path, method, reason } of getRefusedSchemas(extraction)) logger.warn(`${path} ${method}: ${reason}`);
 */
export function getRefusedSchemas(extraction: SchemaExtraction): RefusedSchema[] {
  const refused: RefusedSchema[] = extraction.unread.map(({ path, reason, at }) => ({
    path,
    reason,
    at,
  }));
  for (const { path, method, slots } of extraction.operations) {
    for (const slot of slots) {
      if (slot.refused === undefined) continue;
      refused.push({
        path,
        method,
        part: slot.part,
        ...(slot.mediaType && { mediaType: slot.mediaType }),
        reason: slot.refused,
        at: slot.at,
      });
    }
  }

  return refused;
}

/**
 * Returns a namer of identifiers that cannot clash with `source`, prefixed with underscores it never uses.
 *
 * @example
 * const free = createFreeNamer(code);
 * free("schema0"); // "__schema0"
 */
export function createFreeNamer(source: string): (base: string) => string {
  let prefix = "__";
  while (source.includes(prefix)) prefix = `${prefix}_`;
  return (base) => `${prefix}${base}`;
}

// #region internal

interface ImportLine {
  readonly specifier: string;
  readonly imported: string;
  readonly type: boolean;
}

// #endregion
