import { define, isPlainObject } from "./merge.ts";
import type { SchemaObject } from "./types.ts";

/** Keywords holding instance data rather than subschemas. */
const DATA_KEYWORDS = new Set(["const", "enum", "default", "examples", "example"]);
/** Keywords holding subschemas keyed by names, which may collide with keywords. */
const MAP_KEYWORDS = new Set([
  "properties",
  "patternProperties",
  "$defs",
  "definitions",
  "dependentSchemas",
]);

type SchemaVisitor = (node: Record<string, unknown>) => unknown;

/**
 * Copies a schema, letting `visit` take over at each subschema object: `visit` returns the
 * replacement, or `undefined` to copy the subschema and continue below it.
 */
function mapSchema(schema: unknown, visit: SchemaVisitor): unknown {
  const subschema = (node: unknown): unknown => {
    if (!isPlainObject(node)) return Array.isArray(node) ? node.map(subschema) : node;
    const replaced = visit(node);
    if (replaced !== undefined) return replaced;
    const copy: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(node)) {
      define(
        copy,
        key,
        DATA_KEYWORDS.has(key)
          ? value
          : MAP_KEYWORDS.has(key) && isPlainObject(value)
            ? Object.fromEntries(Object.entries(value).map(([name, s]) => [name, subschema(s)]))
            : subschema(value),
      );
    }
    return copy;
  };
  return subschema(schema);
}

/**
 * Encodes path segments as an RFC 6901 JSON Pointer.
 *
 * @example
 * toPointer(["paths", "/issues", "get"]); // "/paths/~1issues/get"
 */
export function toPointer(segments: readonly string[]): string {
  return segments.map((segment) => `/${segment.replace(/~/g, "~0").replace(/\//g, "~1")}`).join("");
}

/**
 * Rewrites the local references of a schema (`#`, `#/$defs/...`) to resolve from the document
 * root, given the JSON Pointer the schema is placed at. Subschemas declaring an `$id` keep theirs.
 *
 * @example
 * rebaseReferences({ items: { $ref: "#" } }, { at: "/components/schemas/Tree" }); // { items: { $ref: "#/components/schemas/Tree" } }
 */
export function rebaseReferences(schema: SchemaObject, { at }: { at: string }): SchemaObject {
  const base = `#${encodeURI(at)}`;
  return mapSchema(schema, (node) => {
    if (typeof node.$id === "string") return node;
    if (typeof node.$ref !== "string" || !node.$ref.startsWith("#")) return undefined;
    const { $ref, ...siblings } = node;
    return { $ref: `${base}${$ref.slice(1)}`, ...(rebaseReferences(siblings, { at }) as object) };
  }) as SchemaObject;
}

/**
 * Replaces the local references of a subschema with what they point to in `root`, for a schema
 * placed where its root cannot be referenced, and drops its `$defs`. `unresolved` reports a
 * reference that is recursive or points nowhere, replaced with `{}`.
 *
 * @example
 * inlineReferences({ $ref: "#/$defs/Status" }, { root }); // { schema: { enum: ["open"] }, unresolved: false }
 */
export function inlineReferences(
  schema: SchemaObject,
  { root }: { root: SchemaObject },
): { schema: SchemaObject; unresolved: boolean } {
  let unresolved = false;
  const inline = (node: unknown, resolving: readonly string[]): unknown =>
    mapSchema(node, ({ $ref, $defs: _defs, ...siblings }) => {
      if (typeof $ref !== "string" || !$ref.startsWith("#")) {
        return _defs === undefined ? undefined : inline(siblings, resolving);
      }
      const target = resolvePointer(root, decodeURI($ref.slice(1)));
      if (target === undefined || resolving.includes($ref)) {
        unresolved = true;
        return {};
      }
      const resolved = inline(target, [...resolving, $ref]);
      const rest = inline(siblings, resolving) as Record<string, unknown>;
      return isPlainObject(resolved) ? { ...resolved, ...rest } : resolved;
    });
  return { schema: inline(schema, []) as SchemaObject, unresolved };
}

/**
 * Reads the value at an RFC 6901 JSON Pointer, `undefined` when there is none.
 *
 * @example
 * resolvePointer({ $defs: { a: true } }, "/$defs/a"); // true
 */
export function resolvePointer(value: unknown, pointer: string): unknown {
  if (pointer === "") return value;
  if (!pointer.startsWith("/")) return undefined;
  let node = value;
  for (const raw of pointer.slice(1).split("/")) {
    const segment = raw.replace(/~1/g, "/").replace(/~0/g, "~");
    if (Array.isArray(node)) node = node[Number(segment)];
    else if (isPlainObject(node) && Object.hasOwn(node, segment)) node = node[segment];
    else return undefined;
  }
  return node;
}
