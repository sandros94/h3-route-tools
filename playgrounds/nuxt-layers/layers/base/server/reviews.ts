import { HTTPError } from "nitro/h3";
import { defineEndpoint, defineEndpoints } from "h3-route-tools";
import { z } from "zod";

import { products } from "./catalog";

interface Review {
  sku: string;
  rating: number;
  text: string;
}

const reviews: Review[] = [{ sku: "mug", rating: 5, text: "Keeps coffee warm" }];

const productReviews = defineEndpoint({
  validate: { params: z.object({ sku: z.string().min(1) }) },
  openapi: { tags: ["catalog"] },
  get: {
    handler: (event) => {
      const { sku } = event.context.validated.params;
      if (!products.some((product) => product.sku === sku)) {
        throw HTTPError.status(404, "Not Found", { message: "Product not found" });
      }
      return reviews.filter((review) => review.sku === sku);
    },
  },
  post: {
    validate: { body: z.object({ rating: z.number().int().min(1).max(5), text: z.string() }) },
    handler: async (event) => {
      const review = { sku: event.context.validated.params.sku, ...(await event.req.json()) };
      reviews.push(review);
      event.res.status = 201;
      return review;
    },
  },
});

export default defineEndpoints({ "/:sku/reviews": productReviews });
