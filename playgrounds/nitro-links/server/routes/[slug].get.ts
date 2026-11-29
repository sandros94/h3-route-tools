import { defineEndpoint, getEndpointInput } from "h3-route-tools";
import { useDatabase } from "nitro/database";
import { z } from "zod";

import { ApiError } from "../utils/errors.ts";
import { requireLink } from "../utils/links.ts";

export default defineEndpoint({
  openapi: {
    tags: ["links"],
    summary: "Follow a short link, recording the click",
    responses: {
      302: {
        description: "Redirects to the target of the link",
        headers: { Location: { schema: { type: "string", format: "uri" } } },
      },
    },
  },
  validate: {
    params: z.object({ slug: z.string() }),
    response: { 302: z.null(), 404: ApiError },
  },

  handler: async (event) => {
    const link = await requireLink(getEndpointInput(event).params.slug);
    const { headers } = event.req;
    await useDatabase().sql`
      INSERT INTO clicks (linkId, referrer, userAgent)
      VALUES (${link.id}, ${headers.get("referer")}, ${headers.get("user-agent")})
    `;
    event.res.status = 302;
    event.res.headers.set("location", link.target);
    return null;
  },
});
