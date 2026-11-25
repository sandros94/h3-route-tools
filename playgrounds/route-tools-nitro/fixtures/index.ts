import { fileURLToPath } from "node:url";

import type { NitroEventHandler } from "nitro/types";

/**
 * Two endpoints documented on one path template under different param names, a
 * `path-template-conflict` error diagnostic. Registered with the nitro `handlers` option.
 *
 * @example
 * export default defineConfig({ handlers: process.env.ROUTE_TOOLS_BROKEN ? conflictingHandlers : [] });
 */
export const conflictingHandlers: NitroEventHandler[] = [
  { route: "/_conflict/:id", method: "GET", handler: fixture("./conflict-get.ts") },
  { route: "/_conflict/:key", method: "POST", handler: fixture("./conflict-post.ts") },
];

function fixture(path: string): string {
  return fileURLToPath(new URL(path, import.meta.url));
}
