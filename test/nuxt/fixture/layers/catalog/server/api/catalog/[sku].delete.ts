import { z } from "zod";

export default defineEndpoint({
  method: "DELETE",
  validate: { params: z.object({ sku: z.string().min(1) }) },
  openapi: { tags: ["catalog"] },
  handler: (event) => ({ removed: event.context.validated.params.sku }),
});
