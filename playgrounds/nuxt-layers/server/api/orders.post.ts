import { z } from "zod";

export default defineEndpoint({
  method: "POST",
  validate: {
    body: z.object({
      sku: z.string().min(1),
      quantity: z.number().int().positive(),
    }),
    response: { 201: z.object({ id: z.string(), sku: z.string(), quantity: z.number() }) },
  },
  openapi: { tags: ["orders"] },
  handler: async (event) => {
    const { sku, quantity } = await event.req.json();
    event.res.status = 201;
    return { id: crypto.randomUUID(), sku, quantity };
  },
});
