import { randomBytes } from "node:crypto";

import { defineEndpoint, getEndpointInput } from "h3-route-tools";
import { useDatabase } from "nitro/database";
import { HTTPError, redirect } from "nitro/h3";
import { z } from "zod";

import { APIError } from "../../../utils/errors.ts";
import { Link, Slug, Target } from "../../../utils/links.ts";
import { requireUserSession, signedIn } from "../../../utils/session.ts";

/** A new link: its target, and a custom slug, or none for a generated one. */
const NewLink = z.object({ target: Target, slug: Slug.optional() });
type NewLink = z.infer<typeof NewLink>;

/** A new link from an HTML form, which sends an empty field as `""`: an empty slug asks for a generated one. */
const NewLinkForm = z
  .object({ target: z.string(), slug: z.string().optional() })
  .transform(({ target, slug }) => (slug ? { target, slug } : { target }))
  .pipe(NewLink);

/** A new link from its target alone, as `curl -H "content-type: text/plain" -d https://example.com` sends it. */
const NewLinkText = z
  .string()
  .trim()
  .transform((target) => ({ target }))
  .pipe(NewLink);

export default defineEndpoint({
  openapi: { tags: ["links"] },

  middleware: [signedIn],

  get: {
    openapi: { summary: "The links of the signed-in user, newest first" },
    validate: { response: { 200: z.array(Link), 401: APIError } },
    handler: async (event) => {
      const { user } = await requireUserSession(event);
      return loadLinks(user.id);
    },
  },
  post: {
    openapi: {
      summary: "Shorten a URL, under a custom slug or a generated one",
      description:
        "Takes the link as JSON, as an HTML form posts it, or its target alone as plain text. A form posted without JavaScript is answered by a redirect back to the admin page.",
    },
    validate: {
      body: {
        "application/json": NewLink,
        "application/x-www-form-urlencoded": NewLinkForm,
        "text/plain": NewLinkText,
      },
      response: {
        201: Link,
        303: { headers: z.object({ location: z.string() }), body: z.null() },
        401: APIError,
        409: APIError,
      },
    },
    handler: async (event) => {
      const { user } = await requireUserSession(event);
      const link = await getEndpointInput(event).body();

      const added = await tryAddLink(user.id, link);
      if (!added) throw HTTPError.status(409, "Conflict", { message: `/${link.slug} is taken` });

      // A browser navigating asks for a page, where fetch() takes any answer
      if (event.req.headers.get("accept")?.includes("text/html")) return redirect("/admin", 303);

      event.res.status = 201;

      return added;
    },
  },
});

/** The links of an owner, newest first. */
async function loadLinks(ownerId: number) {
  const { rows } = await useDatabase().sql<{ rows: Link[] }> /* sql */ `
    SELECT slug, target, clicks, createdAt, updatedAt FROM linkDetails
    WHERE ownerId = ${ownerId} ORDER BY id DESC
  `;
  return rows;
}

/**
 * Adds a link of an owner under its slug, or under a generated one when it has none, resolving to
 * the added link, or `undefined` when its own slug is taken.
 */
async function tryAddLink(ownerId: number, { target, slug }: NewLink): Promise<Link | undefined> {
  const now = new Date().toISOString();
  const { rows } = await useDatabase().sql<{ rows: Link[] }> /* sql */ `
    INSERT INTO links (slug, target, ownerId, createdAt, updatedAt)
    VALUES (${slug ?? randomBytes(6).toString("base64url")}, ${target}, ${ownerId}, ${now}, ${now})
    ON CONFLICT (slug) DO NOTHING
    RETURNING slug, target, 0 AS clicks, createdAt, updatedAt
  `;
  const [added] = rows;
  if (added || slug !== undefined) return added;

  return tryAddLink(ownerId, { target });
}
