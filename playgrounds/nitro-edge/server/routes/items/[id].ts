import { defineEndpoint } from "h3-route-tools";
import { z } from "zod";

const Item = z.object({ id: z.string(), name: z.string() });
const items = new Map<string, z.infer<typeof Item>>([["1", { id: "1", name: "first" }]]);

export default defineEndpoint({
  validate: { params: z.object({ id: z.string() }) },
  get: {
    validate: { response: { 200: Item, 404: z.object({ message: z.string() }) } },
    handler: (event) => {
      const item = items.get(event.context.validated.params.id);
      if (item) return item;
      event.res.status = 404;
      return { message: "Item not found" };
    },
  },
  put: {
    validate: { body: z.object({ name: z.string().min(1) }), response: Item },
    handler: async (event) => {
      const item = { id: event.context.validated.params.id, ...(await event.req.json()) };
      items.set(item.id, item);
      return item;
    },
  },
});
