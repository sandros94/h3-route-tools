import { defineEndpoint, getEndpointInput } from "h3-route-tools";
import { useDatabase } from "nitro/database";
import { z } from "zod";

import { ApiError } from "../../utils/errors.ts";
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
const PAGE = 100;

export default defineEndpoint({
  openapi: {
    tags: ["links"],
    summary: "Stream the clicks of a link of the signed-in user, or of all their links",
  },
  validate: {
    query: z.object({ slug: z.string().optional() }),
    response: { 401: ApiError, 403: ApiError, 404: ApiError },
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
    let after = 0;
    const report = new ReadableStream<Uint8Array>({
      async pull(controller) {
        const { rows } = await useDatabase().sql<{ rows: ClickRow[] }> /* sql */ `
          SELECT clicks.id, links.slug, clicks.at, clicks.referrer, clicks.userAgent
          FROM clicks JOIN links ON links.id = clicks.linkId
          WHERE links.ownerId = ${user.id} AND clicks.id > ${after}
            AND (${slug ?? null} IS NULL OR links.slug = ${slug ?? null})
          ORDER BY clicks.id LIMIT ${PAGE}
        `;
        const lines = rows.map((row) => JSON.stringify(Click.parse(row)) + "\n");
        if (lines.length > 0) controller.enqueue(encoder.encode(lines.join("")));
        if (rows.length < PAGE) controller.close();
        after = rows.at(-1)?.id ?? after;
      },
    });
    return new Response(report, { headers: { "content-type": "application/x-ndjson" } });
  },
});
