import { normalizeRoute } from "h3";

/**
 * The path a key of a `defineEndpoints` record mounts at under `base`: `"/"` mounts at the base itself.
 *
 * @example
 * resolveRecordPath("/api", "/items"); // "/api/items"
 */
export function resolveRecordPath(base: string, key: string): string {
  return key === "/" ? base || "/" : base + key;
}

/**
 * The base the keys of a record nested at `path` mount under.
 *
 * @example
 * toRecordBase("/api/v1/"); // "/api/v1"
 */
export function toRecordBase(path: string): string {
  return path === "/" ? "" : normalizeRoute(path).replace(/\/$/, "");
}
