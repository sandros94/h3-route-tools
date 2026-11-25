import { HTTPError } from "h3";
import { defineEndpoint } from "h3-route-tools";
import { z } from "zod";

import { products } from "./store.ts";

export const Sku = z
  .string()
  .regex(/^[A-Z0-9-]{3,32}$/)
  .meta({ openapiRef: "Sku" });

export const Money = z
  .strictObject({ amount: z.number().int().min(0), currency: z.string().regex(/^[A-Z]{3}$/) })
  .meta({ openapiRef: "Money" });

export const Product = z
  .object({
    sku: Sku,
    name: z.string(),
    categoryId: z.string(),
    price: Money,
    tags: z.array(z.string()),
  })
  .meta({ openapiRef: "Product" });

export function requireProduct(sku: string) {
  const product = products.get(sku);
  if (!product) throw HTTPError.status(404, "Not Found", { message: `No product ${sku}` });
  return product;
}

export const listProducts = defineEndpoint({
  method: "GET",
  openapi: { operationId: "listProducts", tags: ["products"] },
  validate: {
    query: z.object({
      page: z.coerce.number().int().min(1).default(1),
      limit: z.coerce.number().int().min(1).max(50).default(20),
      category: z.string().optional(),
    }),
    response: z.object({
      items: z.array(Product),
      page: z.number().int(),
      total: z.number().int(),
    }),
  },
  handler: (event) => {
    const { page, limit, category } = event.context.validated.query;
    const matching = [...products.values()].filter(
      (product) => category === undefined || product.categoryId === category,
    );
    const items = matching.slice((page - 1) * limit, page * limit);
    return { items, page, total: matching.length };
  },
});

export const getProduct = defineEndpoint({
  method: "GET",
  openapi: { operationId: "getProduct", tags: ["products"] },
  validate: { params: z.object({ sku: Sku }), response: Product },
  handler: (event) => requireProduct(event.context.validated.params.sku),
});
