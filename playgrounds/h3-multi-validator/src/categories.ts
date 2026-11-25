import { HTTPError } from "h3";
import { defineEndpoint } from "h3-route-tools";
import * as v from "valibot";

import { requireProduct } from "./products.ts";
import { categories } from "./store.ts";

const Sku = v.pipe(v.string(), v.regex(/^[A-Z0-9-]{3,32}$/), v.metadata({ openapiRef: "Sku" }));

const Money = v.pipe(
  v.strictObject({
    amount: v.pipe(v.number(), v.integer(), v.minValue(0)),
    currency: v.pipe(v.string(), v.regex(/^[A-Z]{3}$/)),
  }),
  v.metadata({ openapiRef: "Money" }),
);

const Category = v.pipe(
  v.object({ id: v.string(), name: v.string(), parentId: v.nullable(v.string()) }),
  v.metadata({ openapiRef: "Category" }),
);

export const categoryList = defineEndpoint({
  openapi: { tags: ["categories"] },
  get: {
    validate: { response: v.array(Category) },
    handler: () => [...categories.values()],
  },
  post: {
    validate: {
      body: v.object({
        id: v.pipe(v.string(), v.regex(/^[a-z-]+$/)),
        name: v.pipe(v.string(), v.minLength(1)),
        parentId: v.optional(v.nullable(v.string()), null),
      }),
      response: { 201: Category },
    },
    handler: async (event) => {
      const category = await event.req.json();
      if (categories.has(category.id)) {
        throw HTTPError.status(409, "Conflict", { message: `Category ${category.id} exists` });
      }
      const created = { ...category, parentId: category.parentId ?? null };
      categories.set(created.id, created);
      event.res.status = 201;
      return created;
    },
  },
});

export const setPrice = defineEndpoint({
  method: "PUT",
  openapi: { operationId: "setPrice", tags: ["products"] },
  validate: {
    params: v.object({ sku: Sku }),
    body: Money,
    response: v.object({ sku: Sku, price: Money }),
  },
  handler: async (event) => {
    const product = requireProduct(event.context.validated.params.sku);
    product.price = await event.req.json();
    return { sku: product.sku, price: product.price };
  },
});
