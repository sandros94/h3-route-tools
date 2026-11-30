import { redirect } from "nitro/h3";
import { z } from "zod";

export default defineEndpoint({
  method: "GET",
  validate: { response: { 302: z.null() } },

  handler: () => redirect("/api/me"),
});
