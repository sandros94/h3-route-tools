import { z } from "zod";

export default defineEndpoint({
  method: "POST",
  validate: { body: z.object({ title: z.string() }) },
  handler: async (event) => {
    const { title } = await event.req.json();
    return { id: 1, title };
  },
});
