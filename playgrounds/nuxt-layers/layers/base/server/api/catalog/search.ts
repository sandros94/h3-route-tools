import { HTTPError } from "nitro/h3";
import { z } from "zod";

import { products } from "../../catalog";

const Product = z.object({
  sku: z.string(),
  name: z.string(),
  price: z.number(),
  stock: z.number(),
});

export default defineEndpoint({
  method: "QUERY",
  validate: {
    body: z.object({ text: z.string().min(1), maxPrice: z.number().positive().optional() }),
    response: { 200: z.array(Product), 404: z.object({ message: z.string() }) },
  },
  openapi: { tags: ["catalog"] },
  handler: async (event) => {
    const { text, maxPrice = Infinity } = await event.req.json();
    const found = products.filter(
      ({ name, price }) => name.toLowerCase().includes(text.toLowerCase()) && price <= maxPrice,
    );
    if (found.length === 0) {
      throw HTTPError.status(404, "Not Found", { message: "No product matches" });
    }
    return found;
  },
});
