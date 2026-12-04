import { isPlainObject } from "../_internal/object.ts";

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
 * Decodes an RFC 6901 JSON Pointer into path segments, `undefined` when it is not one.
 *
 * @example
 * toPointerSegments("/paths/~1issues/get"); // ["paths", "/issues", "get"]
 */
export function toPointerSegments(pointer: string): string[] | undefined {
  if (pointer === "") return [];
  if (!pointer.startsWith("/")) return undefined;

  return pointer
    .slice(1)
    .split("/")
    .map((segment) => segment.replace(/~1/g, "/").replace(/~0/g, "~"));
}

/**
 * Reads the value at an RFC 6901 JSON Pointer, `undefined` when there is none.
 *
 * @example
 * resolvePointer({ $defs: { a: true } }, { pointer: "/$defs/a" }); // true
 */
export function resolvePointer(root: unknown, { pointer }: { pointer: string }): unknown {
  const segments = toPointerSegments(pointer);
  if (!segments) return undefined;

  let node = root;
  for (const segment of segments) {
    node = getChild(node, { segment });
    if (node === undefined) return undefined;
  }

  return node;
}

/**
 * The value under one path segment of an array or a plain object, `undefined` when there is none.
 *
 * @example
 * getChild({ items: [true] }, { segment: "items" }); // [true]
 */
export function getChild(node: unknown, { segment }: { segment: string }): unknown {
  if (Array.isArray(node)) {
    return /^(0|[1-9]\d*)$/.test(segment) ? node[Number(segment)] : undefined;
  }

  return isPlainObject(node) && Object.hasOwn(node, segment) ? node[segment] : undefined;
}
