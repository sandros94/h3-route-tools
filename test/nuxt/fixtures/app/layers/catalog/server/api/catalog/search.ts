import { HTTPError } from "nitro/h3";
import { z } from "zod";

import { products } from "../../utils/catalog";

export default defineEndpoint({
  method: "QUERY",
  openapi: { tags: ["catalog"] },
  validate: {
    body: z.object({ text: z.string().min(1) }),
    response: {
      200: z.array(z.object({ sku: z.string(), name: z.string() })),
      404: z.object({ message: z.string() }),
    },
  },

  handler: async (event) => {
    const { text } = await event.validated.body();

    const matches = products.filter(({ name }) => name.toLowerCase().includes(text.toLowerCase()));

    if (matches.length === 0) {
      throw HTTPError.status(404, "Not Found", { message: "No product matches" });
    }

    return matches.map(({ sku, name }) => ({ sku, name }));
  },
});
