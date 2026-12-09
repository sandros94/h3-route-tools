import { defineEndpoint, getEndpointInput } from "h3-route-tools";
import { useDatabase } from "nitro/database";
import { redirect } from "nitro/h3";
import { z } from "zod";

import { APIError } from "../utils/errors.ts";
import { createLinkNotFoundError } from "../utils/links.ts";

export default defineEndpoint({
  validate: {
    params: z.object({ slug: z.string() }),
    response: {
      302: { headers: z.object({ location: z.url() }) },
      404: APIError,
    },
  },

  get: {
    openapi: {
      tags: ["links"],
      summary: "Follow a short link, recording the click",
      responses: { 302: { description: "Redirects to the target of the link" } },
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
  },
  head: {
    openapi: {
      tags: ["links"],
      summary: "Check a short link without recording a click",
      responses: { 302: { description: "Redirects to the target of the link" } },
    },
    handler: async (event) => {
      const { slug } = getEndpointInput(event).params;

      const target = await tryFindTarget(slug);
      if (target === undefined) throw createLinkNotFoundError(slug);

      return redirect(target);
    },
  },
});

/** The target of the link of a slug, or `undefined` when there is no such link. */
async function tryFindTarget(slug: string): Promise<string | undefined> {
  const { rows } = await useDatabase().sql<{ rows: { target: string }[] }>`
    SELECT target FROM links WHERE slug = ${slug}
  `;
  return rows[0]?.target;
}

/** Records a click on the link of a slug, resolving to the link's target, or `undefined` when there is no such link. */
async function tryAddClick(
  slug: string,
  { referrer, userAgent }: { referrer: string | null; userAgent: string | null },
): Promise<string | undefined> {
  const { rows } = await useDatabase().sql<{ rows: { target: string }[] }>`
    INSERT INTO clicks (linkId, referrer, userAgent)
    SELECT id, ${referrer}, ${userAgent} FROM links WHERE slug = ${slug}
    RETURNING (SELECT target FROM links WHERE links.id = clicks.linkId) AS target
  `;
  return rows[0]?.target;
}
