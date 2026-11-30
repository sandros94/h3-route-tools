import { z } from "zod";

import { defineEndpoint } from "../../../../../../src/index.ts";

export default defineEndpoint({
  validate: { params: z.object({ id: z.string().min(1) }), response: { 204: z.null() } },

  handler: () => null,
});
