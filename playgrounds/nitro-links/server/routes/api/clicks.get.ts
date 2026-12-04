import { defineEndpoint, getEndpointInput } from "h3-route-tools";
import { useDatabase } from "nitro/database";
import { z } from "zod";

import { APIError } from "../../utils/errors.ts";
import { requireOwnLink } from "../../utils/links.ts";
import { requireUserSession, signedIn } from "../../utils/session.ts";

/** One click of the report. */
const Click = z.object({
  slug: z.string(),
  at: z.iso.datetime(),
  referrer: z.string().nullable(),
  userAgent: z.string().nullable(),
});
type ClickRow = z.infer<typeof Click> & { id: number };

/** The clicks read from the database per chunk of the report. */
const CLICKS_PER_PAGE = 100;

export default defineEndpoint({
  openapi: {
    tags: ["links"],
    summary: "Stream the clicks of a link of the signed-in user, or of all their links",
  },
  validate: {
    query: z.object({ slug: z.string().optional() }),
    response: { 401: APIError, 403: APIError, 404: APIError },
  },
  raw: {
    response: { 200: { "application/x-ndjson": z.toJSONSchema(Click, { io: "output" }) } },
  },

  middleware: [signedIn],

  handler: async (event) => {
    const { user } = await requireUserSession(event);
    const { slug } = getEndpointInput(event).query;

    if (slug !== undefined) await requireOwnLink(event, slug);

    const encoder = new TextEncoder();
    let lastClickId = 0;
    const report = new ReadableStream<Uint8Array>({
      async pull(controller) {
        const clicks = await loadClicks(user.id, { slug, afterId: lastClickId });

        const lines = clicks.map((click) => JSON.stringify(Click.parse(click)) + "\n");
        if (lines.length > 0) controller.enqueue(encoder.encode(lines.join("")));

        if (clicks.length < CLICKS_PER_PAGE) controller.close();
        lastClickId = clicks.at(-1)?.id ?? lastClickId;
      },
    });

    return new Response(report, { headers: { "content-type": "application/x-ndjson" } });
  },
});

/** A page of the clicks on the links of an owner, or on one of them, after a click id. */
async function loadClicks(
  ownerId: number,
  { slug, afterId }: { slug?: string | undefined; afterId: number },
) {
  const { rows } = await useDatabase().sql<{ rows: ClickRow[] }> /* sql */ `
    SELECT clicks.id, links.slug, clicks.at, clicks.referrer, clicks.userAgent
    FROM clicks JOIN links ON links.id = clicks.linkId
    WHERE links.ownerId = ${ownerId} AND clicks.id > ${afterId}
      AND (${slug ?? null} IS NULL OR links.slug = ${slug ?? null})
    ORDER BY clicks.id LIMIT ${CLICKS_PER_PAGE}
  `;

  return rows;
}
