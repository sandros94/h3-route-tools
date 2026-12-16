import { defineEndpoint, defineEndpoints } from "h3-route-tools";
import { z } from "zod";

import { products } from "../../nuxt/fixtures/app/layers/catalog/server/utils/catalog.ts";

/** A record whose input schema imports a server utility from a layer of the Nuxt fixture app. */
export default defineEndpoints({
  "/": defineEndpoint({
    method: "POST",
    validate: {
      body: z.object({
        sku: z.string().refine((sku) => products.some((item) => item.sku === sku)),
      }),
    },

    handler: () => null,
  }),
});
