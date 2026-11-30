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
export const ordered = {
  default: defineEndpoint({
    method: "POST",
    validate: {
      response: { 201: z.object({ id: z.string() }), 409: z.object({ conflict: z.string() }) },
    },

    handler: () => ({ id: "1" }),
  }),
};
export const found = {
  default: defineEndpoint({
    method: "GET",
    validate: {
      response: { 200: z.object({ id: z.string() }), 404: z.object({ missing: z.string() }) },
    },

    handler: () => ({ id: "1" }),
  }),
};
export const headed = {
  default: defineEndpoint({
    get: { handler: () => ({ got: true as const }) },
    head: { handler: () => ({ headed: true as const }) },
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
    "/all/:id": defineEndpoint({ handler: () => ({ all: true as const }) }),
  }),
};
