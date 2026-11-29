import { z } from "zod";

import { defineEndpoint } from "../../../../../../src/index.ts";

export default defineEndpoint({
  validate: {
    params: z.object({ id: z.string().min(1) }),
    response: {
      200: z.object({ id: z.string(), name: z.string() }),
      404: z.object({ message: z.string() }),
    },
  },

  handler: () => ({ id: "web", name: "Web" }),
});
