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
  {
    route: "/api/:id",
    method: "GET",
    handler: fileURLToPath(new URL("./by-id.ts", import.meta.url)),
  },
];
