import { z } from "zod";

import { requireProduct } from "../../utils/catalog";

export default defineEndpoint({
  openapi: { tags: ["catalog"] },
  validate: { params: z.object({ sku: z.string().min(1) }) },

  get: { handler: (event) => requireProduct(event.context.validated.params.sku) },
  put: {
    validate: { body: z.object({ price: z.number().positive(), stock: z.number().int().min(0) }) },
    handler: async (event) =>
      Object.assign(requireProduct(event.context.validated.params.sku), await event.req.json()),
  },
});
