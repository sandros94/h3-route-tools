import { defineHandler } from "h3";
import { defineEndpoint, defineEndpoints } from "h3-route-tools";
import { z } from "zod";

/** Module shapes of handler files, as `typeof import("<file>")` types them. */
export const anyMethod = { default: defineEndpoint({ handler: () => ({ any: true as const }) }) };
export const deleteOnly = {
  default: defineEndpoint({ method: "DELETE", handler: () => ({ deleted: true as const }) }),
};
export const search = {
  default: defineEndpoint({
    method: "GET",
    validate: { query: z.object({ limit: z.coerce.number() }) },

    handler: () => ["hit"],
  }),
};
export const plain = { default: defineHandler(() => ({ plain: true as const })) };
export const record = {
  default: defineEndpoints({
    "/:sku/reviews": defineEndpoint({
      method: "GET",

      handler: (): { rating: number }[] => [{ rating: 5 }],
    }),
    "/items/:id": defineEndpoint({ method: "GET", handler: () => ({ shadowed: true as const }) }),
  }),
};
