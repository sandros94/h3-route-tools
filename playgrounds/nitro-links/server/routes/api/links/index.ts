import { randomBytes } from "node:crypto";

import { defineEndpoint } from "h3-route-tools";
import { useDatabase } from "nitro/database";
import { HTTPError } from "nitro/h3";
import { z } from "zod";

import { ApiError } from "../../../utils/errors.ts";
import { Link, Slug, Target, requireLink } from "../../../utils/links.ts";
import type { LinkRow } from "../../../utils/links.ts";
import { requireUserSession, signedIn } from "../../../utils/session.ts";

interface NewLink {
  slug?: string;
  target: string;
  ownerId: number;
}

export default defineEndpoint({
  openapi: { tags: ["links"] },

  middleware: [signedIn],

  get: {
    openapi: { summary: "The links of the signed-in user, newest first" },
    validate: { response: { 200: z.array(Link), 401: ApiError } },
    handler: async (event) => {
      const { user } = await requireUserSession(event);
      const { rows } = await useDatabase().sql<{ rows: LinkRow[] }> /* sql */ `
        SELECT * FROM linkDetails WHERE ownerId = ${user.id} ORDER BY id DESC
      `;
      return rows;
    },
  },
  post: {
    openapi: { summary: "Shorten a URL, under a custom slug or a generated one" },
    validate: {
      body: z.object({ target: Target, slug: Slug.optional() }),
      response: { 201: Link, 401: ApiError, 409: ApiError },
    },
    handler: async (event) => {
      const { user } = await requireUserSession(event);
      const { target, slug } = await event.req.json();
      const stored = await storeLink({ slug, target, ownerId: user.id });
      if (!stored) throw HTTPError.status(409, "Conflict", { message: `/${slug} is taken` });
      event.res.status = 201;
      return requireLink(stored);
    },
  },
});

/**
 * Stores a link under its slug, or under a generated one when it has none, resolving to the slug
 * it was stored under, or `undefined` when its own slug is taken.
 */
async function storeLink({ slug, target, ownerId }: NewLink): Promise<string | undefined> {
  const stored = slug ?? randomBytes(6).toString("base64url");
  const { changes } = await useDatabase().sql`
    INSERT INTO links (slug, target, ownerId) VALUES (${stored}, ${target}, ${ownerId})
    ON CONFLICT (slug) DO NOTHING
  `;
  if (changes) return stored;
  return slug === undefined ? storeLink({ target, ownerId }) : undefined;
}
