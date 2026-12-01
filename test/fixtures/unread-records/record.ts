import { defineEndpoint, defineEndpoints } from "h3-route-tools";
import { z } from "zod";

import { admin, definition, validate } from "./endpoints.ts";

/** A record whose endpoints the client schemas cannot read in full, defined in other files or using a server-only name, next to one it reads. */
export default defineEndpoints({
  "/item": defineEndpoint(definition),
  "/admin": admin,
  "/note": defineEndpoint({ method: "POST", validate, handler: () => null }),
  "/stock": defineEndpoint({
    method: "POST",
    validate: {
      body: z.object({
        // @ts-expect-error `products` is a server auto-import of the fixture app's catalog layer
        sku: z.string().refine((sku) => products.some((item) => item.sku === sku)),
      }),
    },

    handler: () => null,
  }),
  "/tag": defineEndpoint({
    method: "POST",
    validate: { body: z.object({ tag: z.string() }) },

    handler: () => null,
  }),
});
