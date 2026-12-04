import { useDatabase } from "nitro/database";
import { HTTPError } from "nitro/h3";
import type { H3Event } from "nitro/h3";
import { z } from "zod";

import { requireUserSession } from "./session.ts";

/** Paths the app serves itself, which a slug would shadow. */
const RESERVED_SLUGS = new Set(["admin", "api"]);

/** A custom slug: 3 to 32 letters, digits, `-` or `_`, none of the paths the app serves. */
export const Slug = z
  .string()
  .regex(/^[\w-]{3,32}$/, "3 to 32 letters, digits, - or _")
  .refine((slug) => !RESERVED_SLUGS.has(slug.toLowerCase()), "This slug is reserved");

/** A target the short link redirects to: an absolute `http` or `https` URL. */
export const Target = z.url({ protocol: /^https?$/, normalize: true });

/** A link as the API answers it, its owner left out. */
export const Link = z.object({
  slug: z.string(),
  target: z.string(),
  clicks: z.number(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
export type Link = z.infer<typeof Link>;

/** The `404` of a slug no link has. */
export function createLinkNotFoundError(slug: string): HTTPError {
  return HTTPError.status(404, "Not Found", { message: `No link /${slug}` });
}

/** The link of a slug, answering `401` without a signed-in session, `404` when there is none and `403` unless the user owns it. */
export async function requireOwnLink(event: H3Event, slug: string): Promise<Link> {
  const { user } = await requireUserSession(event);

  const { rows } = await useDatabase().sql<{ rows: (Link & { ownerId: number })[] }> /* sql */ `
    SELECT slug, target, clicks, createdAt, updatedAt, ownerId FROM linkDetails WHERE slug = ${slug}
  `;
  const row = rows[0];
  if (!row) throw createLinkNotFoundError(slug);

  const { ownerId, ...link } = row;
  if (ownerId !== user.id) {
    throw HTTPError.status(403, "Forbidden", { message: `/${slug} is not your link` });
  }

  return link;
}
