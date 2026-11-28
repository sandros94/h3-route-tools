import { z } from "zod";

import { requireProduct } from "../../catalog";

export default defineEndpoint({
  validate: { params: z.object({ sku: z.string().min(1) }) },
  openapi: { tags: ["catalog"] },
  get: { handler: (event) => requireProduct(event.context.validated.params.sku) },
  put: {
    validate: { body: z.object({ price: z.number().positive(), stock: z.number().int().min(0) }) },
    handler: async (event) =>
      Object.assign(requireProduct(event.context.validated.params.sku), await event.req.json()),
  },
});
