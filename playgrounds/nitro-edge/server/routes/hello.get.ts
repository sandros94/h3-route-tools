import { defineEndpoint } from "h3-route-tools";
import { z } from "zod";

export default defineEndpoint({
  method: "GET",
  validate: {
    query: z.object({ name: z.string().default("edge") }),
    response: z.object({ message: z.string(), runtime: z.string() }),
  },
  handler: (event) => ({
    message: `Hello, ${event.context.validated.query.name}`,
    runtime: globalThis.navigator?.userAgent ?? "unknown",
  }),
});
