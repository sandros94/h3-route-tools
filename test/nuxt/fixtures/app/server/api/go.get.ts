import { redirect } from "nitro/h3";
import { z } from "zod";

export default defineEndpoint({
  method: "GET",
  validate: {
    query: z.object({ kind: z.enum(["stay", "html", "bare", "fail", "gone"]).optional() }),
    response: {
      200: z.object({ stayed: z.boolean() }),
      302: { headers: z.object({ location: z.string() }) },
      404: z.object({ gone: z.literal(true) }),
    },
  },

  handler: (event) => {
    const { kind } = event.context.validated.query;

    if (kind === "html") return redirect("/api/me");
    if (kind === "fail") return redirect("/api/missing");
    if (kind === "bare")
      return new Response(null, { status: 302, headers: { location: "/api/me" } });

    if (kind === "gone") {
      event.res.status = 404;

      return { gone: true as const };
    }

    return { stayed: true };
  },
});
