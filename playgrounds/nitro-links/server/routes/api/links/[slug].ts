import { defineEndpoint, getEndpointInput } from "h3-route-tools";
import { useDatabase } from "nitro/database";
import { HTTPError, noContent, onRequest } from "nitro/h3";
import { z } from "zod";

import { APIError } from "../../../utils/errors.ts";
import { Link, Target, requireOwnLink } from "../../../utils/links.ts";
import { requireUserSession, signedIn } from "../../../utils/session.ts";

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
      response: { 200: Link, 401: APIError, 403: APIError, 404: APIError, 409: APIError },
    },
    handler: async (event) => {
      const { user } = await requireUserSession(event);
      const { params, body } = getEndpointInput(event);
      const { target } = await body();

      const link = await tryRetargetLink(user.id, params.slug, target);
      if (link) return link;

      await requireOwnLink(event, params.slug); // failure path only: throws the 404 or the 403
      throw createChangedError(params.slug);
    },
  },
  delete: {
    openapi: { summary: "Delete a link of the signed-in user and its clicks" },
    validate: {
      response: { 204: z.null(), 401: APIError, 403: APIError, 404: APIError, 409: APIError },
    },
    handler: async (event) => {
      const { user } = await requireUserSession(event);
      const { slug } = getEndpointInput(event).params;

      if (await tryDeleteLink(user.id, slug)) return noContent();

      await requireOwnLink(event, slug); // failure path only: throws the 404 or the 403
      throw createChangedError(slug);
    },
  },
});

/** Points a link of its owner to another target, or returns `undefined` when they own no such link. */
async function tryRetargetLink(ownerId: number, slug: string, target: string) {
  const { rows } = await useDatabase().sql<{ rows: Link[] }> /* sql */ `
    UPDATE links SET target = ${target}, updatedAt = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
    WHERE slug = ${slug} AND ownerId = ${ownerId}
    RETURNING slug, target, (SELECT count(*) FROM clicks WHERE linkId = links.id) AS clicks,
      createdAt, updatedAt
  `;
  return rows[0];
}

/** Deletes a link of its owner, resolving to whether they owned such a link. */
async function tryDeleteLink(ownerId: number, slug: string): Promise<boolean> {
  const { rows } = await useDatabase().sql<{ rows: { id: number }[] }> /* sql */ `
    DELETE FROM links WHERE slug = ${slug} AND ownerId = ${ownerId} RETURNING id
  `;
  return rows.length > 0;
}

/** The `409` of a link that became the user's own between the write and the lookup. */
function createChangedError(slug: string): HTTPError {
  return HTTPError.status(409, "Conflict", { message: `/${slug} changed meanwhile` });
}
