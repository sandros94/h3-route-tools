import { defineEndpoint, defineEndpoints } from "h3-route-tools";
import { z } from "zod";

import { requireProduct } from "./utils/catalog";

interface Review {
  sku: string;
  rating: number;
  text: string;
}

const reviews: Review[] = [{ sku: "mug", rating: 5, text: "Keeps coffee warm" }];

const productReviews = defineEndpoint({
  openapi: { tags: ["catalog"] },
  validate: { params: z.object({ sku: z.string().min(1) }) },

  get: {
    handler: (event) => {
      const { sku } = requireProduct(event.context.validated.params.sku);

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

/**
 * Optional product reviews. The layer does not serve them: an app opts in with
 * `routeTools.register: [{ route: "/api/catalog", handler: "#layers/catalog/server/reviews" }]`.
 */
export default defineEndpoints({ "/:sku/reviews": productReviews });
