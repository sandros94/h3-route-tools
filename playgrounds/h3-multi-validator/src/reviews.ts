import { type } from "arktype";
import { defineEndpoint } from "h3-route-tools";

import { requireProduct } from "./products.ts";
import { priceHistory, reviews } from "./store.ts";

declare global {
  interface ArkEnv {
    meta(): { openapiRef?: string };
  }
}

const Sku = type(/^[A-Z0-9-]{3,32}$/).configure({ openapiRef: "Sku" });

const Review = type({
  id: "string",
  sku: Sku,
  rating: "1 <= number.integer <= 5",
  title: "string",
  body: "string",
  createdAt: "string",
}).configure({ openapiRef: "Review" });

// Claims `Money` with decimal amounts, which the document reports as a component conflict.
const LegacyMoney = type({ amount: "number", currency: "string" }).configure({
  openapiRef: "Money",
});

export const productReviews = defineEndpoint({
  validate: { params: type({ sku: Sku }) },
  openapi: { tags: ["reviews"] },
  get: {
    validate: { response: Review.array() },
    handler: (event) => {
      const { sku } = requireProduct(event.context.validated.params.sku);
      return reviews.filter((review) => review.sku === sku);
    },
  },
  post: {
    validate: {
      body: type({
        rating: "1 <= number.integer <= 5",
        title: "0 < string <= 120",
        body: "string",
      }),
      response: { 201: Review },
    },
    handler: async (event) => {
      const { sku } = requireProduct(event.context.validated.params.sku);
      const review = {
        id: `rev_${reviews.length + 1}`,
        sku,
        ...(await event.req.json()),
        createdAt: new Date().toISOString(),
      };
      reviews.push(review);
      event.res.status = 201;
      return review;
    },
  },
});

export const productPriceHistory = defineEndpoint({
  method: "GET",
  openapi: { tags: ["products"], deprecated: true },
  validate: {
    params: type({ sku: Sku }),
    response: type({ at: "string", price: LegacyMoney }).array(),
  },
  handler: (event) => {
    const { sku, price } = requireProduct(event.context.validated.params.sku);
    return (priceHistory.get(sku) ?? []).map(({ at, amount }) => ({
      at,
      price: { amount, currency: price.currency },
    }));
  },
});
