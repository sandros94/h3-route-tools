import { HTTPError } from "nitro/h3";
import { z } from "zod";

import { products } from "../../catalog";
import type { Product } from "../../catalog";

function requireProduct(sku: string): Product {
  const product = products.find((candidate) => candidate.sku === sku);
  if (!product) throw HTTPError.status(404, "Not Found", { message: "Product not found" });
  return product;
}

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
