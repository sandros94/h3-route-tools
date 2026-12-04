import { fileURLToPath } from "node:url";

import type { NitroEventHandler } from "nitro/types";

/**
 * Two endpoints documented on one path template under different param names, a
 * `path-template-conflict` error diagnostic. Registered with the nitro `handlers` option.
 *
 * @example
 * const nitro = await createNitro({ rootDir, handlers: conflictingHandlers });
 */
export const conflictingHandlers: NitroEventHandler[] = [
  { route: "/_conflict/:id", method: "GET", handler: resolveHandlerPath("./conflict-get.ts") },
  { route: "/_conflict/:key", method: "POST", handler: resolveHandlerPath("./conflict-post.ts") },
];

function resolveHandlerPath(path: string): string {
  return fileURLToPath(new URL(path, import.meta.url));
}
