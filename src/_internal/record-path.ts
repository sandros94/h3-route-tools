import { normalizeRoute } from "h3";

/**
 * The path a key of a `defineEndpoints` record mounts at under `base`: `"/"` mounts at the base itself.
 *
 * @example
 * recordPath("/api", "/items"); // "/api/items"
 */
export function recordPath(base: string, key: string): string {
  return key === "/" ? base || "/" : base + key;
}

/**
 * The base the keys of a record nested at `path` mount under.
 *
 * @example
 * recordBase("/api/v1/"); // "/api/v1"
 */
export function recordBase(path: string): string {
  return path === "/" ? "" : normalizeRoute(path).replace(/\/$/, "");
}
