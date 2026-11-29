import { useDatabase } from "nitro/database";
import { HTTPError } from "nitro/h3";
import type { H3Event } from "nitro/h3";
import { z } from "zod";

import { requireUserSession } from "./session.ts";

/** Paths the app serves itself, which a slug would shadow. */
const RESERVED = new Set(["admin", "api"]);

/** A custom slug: 3 to 32 letters, digits, `-` or `_`, none of the paths the app serves. */
export const Slug = z
  .string()
  .regex(/^[\w-]{3,32}$/, "3 to 32 letters, digits, - or _")
  .refine((slug) => !RESERVED.has(slug.toLowerCase()), "This slug is reserved");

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

/** A row of the `linkDetails` view: a link with its click count. */
export interface LinkRow extends z.infer<typeof Link> {
  id: number;
  ownerId: number;
}

/** The link of a slug, or `undefined`. */
export async function findLink(slug: string): Promise<LinkRow | undefined> {
  const { rows } = await useDatabase().sql<{ rows: LinkRow[] }> /* sql */ `
    SELECT * FROM linkDetails WHERE slug = ${slug}
  `;
  return rows[0];
}

/** The link of a slug, answering `404` when there is none. */
export async function requireLink(slug: string): Promise<LinkRow> {
  const link = await findLink(slug);
  if (!link) throw HTTPError.status(404, "Not Found", { message: `No link /${slug}` });
  return link;
}

/** The link of a slug, answering `401` without a signed-in session, `404` when there is none and `403` unless the user owns it. */
export async function requireOwnLink(event: H3Event, slug: string): Promise<LinkRow> {
  const { user } = await requireUserSession(event);
  const link = await requireLink(slug);
  if (link.ownerId !== user.id) {
    throw HTTPError.status(403, "Forbidden", { message: `/${slug} is not your link` });
  }
  return link;
}
