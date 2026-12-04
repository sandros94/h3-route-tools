import { useDatabase } from "nitro/database";
import { HTTPError, noContent } from "nitro/h3";
import { z } from "zod";

/** The route params of a comment of an issue. */
const CommentParams = z.object({
  key: z.string().regex(PROJECT_KEY),
  number: z.coerce.number().int().positive(),
  id: z.coerce.number().int().positive(),
});
type CommentParams = z.output<typeof CommentParams>;

/** The text of a comment, in plain text. */
const CommentText = z.string().trim().min(1, "Write a comment").max(10_000);

export default defineEndpoint({
  openapi: { tags: ["comments"] },
  validate: { params: CommentParams },

  middleware: [signedIn],

  patch: {
    openapi: { summary: "Edit a comment, as its author" },
    validate: {
      body: { "text/plain": CommentText },
      response: { 200: IssueComment, 401: APIError, 403: APIError, 404: APIError, 409: APIError },
    },
    handler: async (event) => {
      const { user } = await requireUserSession(event);
      const { params, body } = getEndpointInput(event);
      const text = await body();

      const comment = await tryEditComment(user.id, params, text);
      if (comment) return comment;

      const { authorId } = await requireCommentRoles(params); // failure path only: throws the 404
      if (authorId !== user.id) {
        throw HTTPError.status(403, "Forbidden", { message: "Only its author can edit a comment" });
      }

      throw createChangedError(`Comment ${params.id}`);
    },
  },
  delete: {
    openapi: { summary: "Delete a comment, as its author or the owner of the project" },
    validate: {
      response: { 204: z.null(), 401: APIError, 403: APIError, 404: APIError, 409: APIError },
    },
    handler: async (event) => {
      const { user } = await requireUserSession(event);
      const { params } = getEndpointInput(event);

      if (await tryDeleteComment(user.id, params)) return noContent();

      const { authorId, ownerId } = await requireCommentRoles(params); // failure path only: throws the 404
      if (authorId !== user.id && ownerId !== user.id) {
        throw HTTPError.status(403, "Forbidden", {
          message: `Only its author and the owner of ${params.key} can delete a comment`,
        });
      }

      throw createChangedError(`Comment ${params.id}`);
    },
  },
});

/** Writes the text of a comment of its author, or returns `undefined` when they wrote no such comment. */
async function tryEditComment(authorId: number, { key, number, id }: CommentParams, text: string) {
  const { rows } = await useDatabase().sql<{ rows: z.input<typeof IssueComment>[] }>`
    UPDATE comments SET body = ${text}
    WHERE id = ${id} AND authorId = ${authorId}
      AND issueId = (
        SELECT issues.id FROM issues JOIN projects ON projects.id = issues.projectId
        WHERE projects.key = ${key} AND issues.number = ${number}
      )
    RETURNING id, (SELECT username FROM users WHERE id = comments.authorId) AS author, body, createdAt
  `;
  return rows[0];
}

/** Deletes a comment as its author or the owner of the project, resolving to whether there was such a comment. */
async function tryDeleteComment(userId: number, { key, number, id }: CommentParams) {
  const { rows } = await useDatabase().sql<{ rows: { id: number }[] }>`
    DELETE FROM comments
    WHERE id = ${id}
      AND issueId = (
        SELECT issues.id FROM issues JOIN projects ON projects.id = issues.projectId
        WHERE projects.key = ${key} AND issues.number = ${number}
          AND (comments.authorId = ${userId} OR projects.ownerId = ${userId})
      )
    RETURNING id
  `;
  return rows.length > 0;
}

/** The author of a comment and the owner of its project, answering `404` when there is no such comment. */
async function requireCommentRoles({ key, number, id }: CommentParams) {
  const { rows } = await useDatabase().sql<{
    rows: { authorId: number; ownerId: number }[];
  }>`
    SELECT comments.authorId, projects.ownerId
    FROM comments
    JOIN issues ON issues.id = comments.issueId
    JOIN projects ON projects.id = issues.projectId
    WHERE projects.key = ${key} AND issues.number = ${number} AND comments.id = ${id}
  `;
  const roles = rows[0];
  if (!roles) {
    throw HTTPError.status(404, "Not Found", { message: `No comment ${id} on ${key}-${number}` });
  }

  return roles;
}
