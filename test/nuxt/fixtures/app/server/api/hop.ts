import { redirect } from "nitro/h3";
import { z } from "zod";

export default defineEndpoint({
  method: "GET",
  validate: { response: { 302: { headers: z.object({ location: z.string() }) } } },

  handler: () => redirect("/api/me"),
});
