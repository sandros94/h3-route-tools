import { defineEndpoint, getEndpointInput } from "h3-route-tools";
import { useDatabase } from "nitro/database";
import { redirect } from "nitro/h3";
import { z } from "zod";

import { APIError } from "../utils/errors.ts";
import { createLinkNotFoundError } from "../utils/links.ts";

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

    const target = await tryAddClick(slug, {
      referrer: headers.get("referer"),
      userAgent: headers.get("user-agent"),
    });
    if (target === undefined) throw createLinkNotFoundError(slug);

    return redirect(target);
  },
});

/** Records a click on the link of a slug, resolving to the link's target, or `undefined` when there is no such link. */
async function tryAddClick(
  slug: string,
  { referrer, userAgent }: { referrer: string | null; userAgent: string | null },
): Promise<string | undefined> {
  const { rows } = await useDatabase().sql<{ rows: { target: string }[] }> /* sql */ `
    INSERT INTO clicks (linkId, at, referrer, userAgent)
    SELECT id, ${new Date().toISOString()}, ${referrer}, ${userAgent} FROM links WHERE slug = ${slug}
    RETURNING (SELECT target FROM links WHERE links.id = clicks.linkId) AS target
  `;
  return rows[0]?.target;
}
