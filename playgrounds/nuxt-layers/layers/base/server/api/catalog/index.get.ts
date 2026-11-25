import { z } from "zod";

import { products } from "../../catalog";

export default defineEndpoint({
  method: "GET",
  validate: { query: z.object({ inStock: z.enum(["true", "false"]).optional() }) },
  openapi: { tags: ["catalog"] },
  handler: (event) =>
    event.context.validated.query.inStock === "true"
      ? products.filter(({ stock }) => stock > 0)
      : products,
});
