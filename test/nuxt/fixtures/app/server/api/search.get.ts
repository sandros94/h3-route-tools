import { z } from "zod";

export default defineEndpoint({
  method: "GET",
  validate: {
    query: z.object({
      q: z.string().min(1),
      limit: z.coerce.number().int().positive().default(10),
    }),
  },

  handler: (event) => {
    const { q, limit } = event.context.validated.query;

    return [{ sku: q, score: 1 }].slice(0, limit);
  },
});
