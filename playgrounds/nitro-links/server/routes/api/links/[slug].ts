import { defineEndpoint, getEndpointInput } from "h3-route-tools";
import { useDatabase } from "nitro/database";
import { noContent, onRequest } from "nitro/h3";
import { z } from "zod";

import { APIError } from "../../../utils/errors.ts";
import { Link, Target, requireLink, requireOwnLink } from "../../../utils/links.ts";
import { signedIn } from "../../../utils/session.ts";

export default defineEndpoint({
  openapi: { tags: ["links"] },
  validate: { params: z.object({ slug: z.string() }) },

  middleware: [
    onRequest((event) => {
      event.res.headers.set("cache-control", "private, no-store");
      event.res.errHeaders.set("cache-control", "private, no-store");
    }),
    signedIn,
  ],

  get: {
    openapi: { summary: "A link of the signed-in user" },
    validate: { response: { 200: Link, 401: APIError, 403: APIError, 404: APIError } },
    handler: (event) => requireOwnLink(event, getEndpointInput(event).params.slug),
  },
  patch: {
    openapi: { summary: "Point a link of the signed-in user to another URL" },
    validate: {
      body: z.object({ target: Target }),
      response: { 200: Link, 401: APIError, 403: APIError, 404: APIError },
    },
    handler: async (event) => {
      const link = await requireOwnLink(event, getEndpointInput(event).params.slug);
      const { target } = await event.req.json();

      await retargetLink(link.id, target);

      return requireLink(link.slug);
    },
  },
  delete: {
    openapi: { summary: "Delete a link of the signed-in user and its clicks" },
    validate: { response: { 204: z.null(), 401: APIError, 403: APIError, 404: APIError } },
    handler: async (event) => {
      const link = await requireOwnLink(event, getEndpointInput(event).params.slug);
      await deleteLink(link.id);

      return noContent();
    },
  },
});

async function retargetLink(id: number, target: string) {
  await useDatabase().sql`
    UPDATE links SET target = ${target}, updatedAt = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
    WHERE id = ${id}
  `;
}

async function deleteLink(id: number) {
  await useDatabase().sql`DELETE FROM links WHERE id = ${id}`;
}
