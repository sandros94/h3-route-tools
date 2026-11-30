import { defineEndpoint, defineEndpoints } from "h3-route-tools";
import { z } from "zod";

const Issue = z.object({ id: z.number(), title: z.string(), createdAt: z.date() });

export const issues = defineEndpoints({
  "/issues/:id": defineEndpoint({
    validate: { params: z.object({ id: z.coerce.number() }) },

    get: {
      validate: { response: { 200: Issue, 404: z.object({ message: z.string() }) } },
      handler: () => ({ id: 1, title: "", createdAt: new Date() }),
    },
    patch: {
      validate: { body: z.object({ title: z.string() }), response: Issue },
      handler: () => ({ id: 1, title: "", createdAt: new Date() }),
    },
  }),
});

export const health = defineEndpoint({ method: "GET", handler: () => ({ ok: true as const }) });
