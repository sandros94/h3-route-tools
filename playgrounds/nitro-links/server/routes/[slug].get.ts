import { defineEndpoint, getEndpointInput } from "h3-route-tools";
import { useDatabase } from "nitro/database";
import { redirect } from "nitro/h3";
import { z } from "zod";

import { APIError } from "../utils/errors.ts";
import { requireLink } from "../utils/links.ts";

export default defineEndpoint({
  openapi: {
    tags: ["links"],
    summary: "Follow a short link, recording the click",
    responses: { 302: { description: "Redirects to the target of the link" } },
  },
  validate: {
    params: z.object({ slug: z.string() }),
    response: {
      302: { headers: z.object({ location: z.url() }), body: z.null() },
      404: APIError,
    },
  },

  handler: async (event) => {
    const { slug } = getEndpointInput(event).params;
    const { headers } = event.req;

    const link = await requireLink(slug);
    await addClick(link.id, {
      referrer: headers.get("referer"),
      userAgent: headers.get("user-agent"),
    });

    return redirect(link.target);
  },
});

async function addClick(
  linkId: number,
  { referrer, userAgent }: { referrer: string | null; userAgent: string | null },
) {
  await useDatabase().sql`
    INSERT INTO clicks (linkId, referrer, userAgent)
    VALUES (${linkId}, ${referrer}, ${userAgent})
  `;
}
