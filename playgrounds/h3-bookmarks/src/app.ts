import { env } from "cloudflare:workers";
import { H3, HTTPError, noContent } from "h3";
import { defineEndpoint, defineEndpoints, getEndpointInput } from "h3-route-tools";
import type { InferRoutes } from "h3-route-tools";
import { z } from "zod";

const Bookmark = z.object({
  id: z.number(),
  url: z.string(),
  title: z.string(),
  tags: z.array(z.string()),
  createdAt: z.iso.datetime(),
});
export type Bookmark = z.infer<typeof Bookmark>;

const Tags = z.array(z.string().trim().toLowerCase().min(1).max(32)).max(10);

const BookmarkFilter = z.object({
  tag: z.string().optional(),
  q: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});
export type BookmarkFilter = z.infer<typeof BookmarkFilter>;

const NewBookmark = z.object({
  url: z.url({ protocol: /^https?$/ }),
  title: z.string().max(200).default(""),
  tags: Tags.default([]),
});
export type NewBookmark = z.infer<typeof NewBookmark>;

const BookmarkPatch = z.object({ title: z.string().max(200), tags: Tags }).partial();
export type BookmarkPatch = z.infer<typeof BookmarkPatch>;

const bookmarks = () => env.BOOKMARKS.getByName("default");

function found(bookmark: Bookmark | undefined, id: number): Bookmark {
  if (!bookmark) throw HTTPError.status(404, "Not Found", { message: `No bookmark ${id}` });
  return bookmark;
}

const collection = defineEndpoint({
  get: {
    validate: { query: BookmarkFilter, response: z.array(Bookmark) },
    handler: (event) => bookmarks().list(getEndpointInput(event).query),
  },
  post: {
    validate: { body: NewBookmark, response: { 201: Bookmark } },
    handler: async (event) => {
      const input = await event.req.json();
      const bookmark = await bookmarks().add(input);
      if (!bookmark) {
        throw HTTPError.status(409, "Conflict", { message: `${input.url} is already bookmarked` });
      }
      event.res.status = 201;
      return bookmark;
    },
  },
});

const item = defineEndpoint({
  validate: { params: z.object({ id: z.coerce.number().int().positive() }) },

  get: {
    validate: { response: Bookmark },
    handler: async (event) => {
      const { id } = getEndpointInput(event).params;
      return found(await bookmarks().get(id), id);
    },
  },
  patch: {
    validate: { body: BookmarkPatch, response: Bookmark },
    handler: async (event) => {
      const { id } = getEndpointInput(event).params;
      return found(await bookmarks().update(id, await event.req.json()), id);
    },
  },
  delete: {
    handler: async (event) => {
      const { id } = getEndpointInput(event).params;
      if (!(await bookmarks().remove(id))) found(undefined, id);
      return noContent();
    },
  },
});

const routes = defineEndpoints({ "/bookmarks": collection, "/bookmarks/:id": item });

export const app = new H3().register(routes);

/** The routes of the app, for a typed client: `createEndpointFetch<AppRoutes>()`. */
export type AppRoutes = InferRoutes<typeof routes>;
