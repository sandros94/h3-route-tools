import { fileURLToPath } from "node:url";

import type { NitroEventHandler } from "nitro/types";

/**
 * A plain GET route taking the `/api/projects` path of the nitro fixture's `/api` record, a
 * `record-shadowed` diagnostic. Registered with the nitro `handlers` option.
 *
 * @example
 * const nitro = await createNitro({ rootDir, handlers: shadowingHandlers });
 */
export const shadowingHandlers: NitroEventHandler[] = [
  { route: "/api/:id", method: "GET", handler: resolveHandlerPath("./by-id.ts") },
];

/**
 * A plain route for every method on the base root's catch-all, answering the paths under `/legacy`
 * and a `404` for the others. Registered with the nitro `handlers` option.
 *
 * @example
 * const nitro = await createNitro({ rootDir, handlers: legacyHandlers });
 */
export const legacyHandlers: NitroEventHandler[] = [
  { route: "/**", handler: resolveHandlerPath("./legacy.ts") },
];

/**
 * A `defineEndpoints` record to register at the root, whose `/api/hidden` path the nitro fixture's
 * `/api` record takes, a `record-shadowed` diagnostic.
 *
 * @example
 * const nitro = await createNitro({ rootDir, routeTools: { register: [{ route: "/", handler: rootRecord }] } });
 */
export const rootRecord = resolveHandlerPath("./root-record.ts");

function resolveHandlerPath(path: string): string {
  return fileURLToPath(new URL(path, import.meta.url));
}
