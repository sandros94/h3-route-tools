import { z } from "zod";

export default defineEndpoint({
  method: "DELETE",
  openapi: { tags: ["catalog"] },
  validate: { params: z.object({ sku: z.string().min(1) }) },

  handler: (event) => ({ removed: event.context.validated.params.sku }),
});
