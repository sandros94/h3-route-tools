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

const Tag = z.string().trim().toLowerCase().min(1).max(32);
const Tags = z.array(Tag).max(10);

/** The filters of the list: the tags a bookmark holds every one of, a single one arriving as a string, a text and a page size. */
const BookmarkFilter = z.object({
  tag: z
    .union([Tag, z.array(Tag)])
    .transform((tag) => (typeof tag === "string" ? [tag] : tag))
    .optional(),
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

/** The body of an error the API answers with. */
const APIError = z.object({ status: z.number(), message: z.string() });
export type APIError = z.infer<typeof APIError>;

const routes = defineEndpoints({
  "/bookmarks": defineEndpoint({
    get: {
      validate: { query: BookmarkFilter, response: z.array(Bookmark) },
      handler: (event) => getBookmarkStore().list(getEndpointInput(event).query),
    },
    post: {
      validate: { body: NewBookmark, response: { 201: Bookmark, 409: APIError } },
      handler: async (event) => {
        const newBookmark = await event.validated.body();

        const bookmark = await getBookmarkStore().add(newBookmark);

        if (!bookmark) {
          const { url } = newBookmark;
          throw HTTPError.status(409, "Conflict", { message: `${url} is already bookmarked` });
        }

        event.res.status = 201;

        return bookmark;
      },
    },
  }),
  "/bookmarks/:id": defineEndpoint({
    validate: {
      params: z.object({ id: z.coerce.number().int().positive() }),
      response: { 404: APIError },
    },

    get: {
      validate: { response: Bookmark },
      handler: async (event) => {
        const { id } = getEndpointInput(event).params;

        const bookmark = await getBookmarkStore().get(id);
        if (!bookmark) throw createNotFoundError(id);

        return bookmark;
      },
    },
    patch: {
      validate: { body: BookmarkPatch, response: Bookmark },
      handler: async (event) => {
        const { params, body } = getEndpointInput(event);

        const bookmark = await getBookmarkStore().update(params.id, await body());
        if (!bookmark) throw createNotFoundError(params.id);

        return bookmark;
      },
    },
    delete: {
      validate: { response: { 204: z.null() } },
      handler: async (event) => {
        const { id } = getEndpointInput(event).params;

        if (!(await getBookmarkStore().remove(id))) throw createNotFoundError(id);

        return noContent();
      },
    },
  }),
});
/** The routes of the app, for a typed client: `createEndpointFetch<AppRoutes>()`. */
export type AppRoutes = InferRoutes<typeof routes>;

export const app = new H3().register(routes);

// #region internal

function getBookmarkStore() {
  return env.BOOKMARKS.getByName("default");
}

function createNotFoundError(id: number): HTTPError {
  return HTTPError.status(404, "Not Found", { message: `No bookmark ${id}` });
}

// #endregion
