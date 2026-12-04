import { z } from "zod";

import { products } from "../../layers/catalog/server/utils/catalog";

const Note = z.object({ note: NoteText });
type Note = z.infer<typeof Note>;

const Stocked = z.object({
  sku: z.string().refine((sku) => products.some((item) => item.sku === sku)),
});

export default defineEndpoint({
  method: "POST",
  validate: {
    body: { "application/json": Note, "application/x-stocked+json": Stocked },
    response: { 201: z.object({ saved: z.boolean() }) },
  },

  handler: async (event) => {
    const body = await event.req.json();

    const notes: Note[] = "note" in body ? [body] : [];
    event.res.status = 201;

    return { saved: notes.length > 0 };
  },
});
