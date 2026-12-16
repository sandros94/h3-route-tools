import { HTTPError } from "nitro/h3";
import { z } from "zod";

import { products } from "../../layers/catalog/server/utils/catalog";

export default defineEndpoint({
  method: "POST",
  openapi: { tags: ["orders"] },
  validate: {
    body: z.object({ sku: z.string().min(1), quantity: z.number().int().positive() }),
    response: {
      201: z.object({ id: z.string(), sku: z.string(), quantity: z.number() }),
      409: z.object({ message: z.string() }),
    },
  },

  handler: async (event) => {
    const { sku, quantity } = await event.validated.body();

    const stock = products.find((product) => product.sku === sku)?.stock ?? 0;

    if (stock < quantity) {
      throw HTTPError.status(409, "Conflict", { message: "Not enough stock" });
    }

    event.res.status = 201;

    return { id: crypto.randomUUID(), sku, quantity };
  },
});
