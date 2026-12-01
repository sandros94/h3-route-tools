import { defineEndpoint, defineEndpoints } from "h3-route-tools";
import { z } from "zod";

import health from "../../nuxt/fixtures/app/server/api/health.ts";

/** A record whose schema imports a server handler of the Nuxt fixture app. */
export default defineEndpoints({
  "/": defineEndpoint({
    method: "POST",
    validate: { body: z.object({ note: z.string() }).refine(() => typeof health === "function") },

    handler: () => null,
  }),
});
