import { defineEndpoint } from "h3-route-tools";
import * as v from "valibot";

export default defineEndpoint({
  validate: { params: v.object({ id: v.string() }) },

  get: { handler: () => "multi get" as const },
  delete: { handler: () => "multi delete" as const },
});
