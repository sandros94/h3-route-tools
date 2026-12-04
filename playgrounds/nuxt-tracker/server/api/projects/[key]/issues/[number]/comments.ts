import { useDatabase } from "nitro/database";
import { z } from "zod";

/** The text of a comment, in plain text. */
const CommentText = z.string().trim().min(1, "Write a comment").max(10_000);

export default defineEndpoint({
  openapi: { tags: ["comments"] },
  validate: {
    params: z.object({
      key: z.string().regex(PROJECT_KEY),
      number: z.coerce.number().int().positive(),
    }),
  },

  middleware: [signedIn],

  get: {
    openapi: { summary: "The comments of an issue, oldest first" },
    validate: { response: { 200: z.array(IssueComment), 401: APIError, 404: APIError } },
    handler: async (event) => {
      const { key, number } = getEndpointInput(event).params;

      const comments = await listComments(key, number);
      // No comment yet, or there is no such issue
      if (comments.length === 0) await requireIssue(key, number);

      return comments;
    },
  },
  post: {
    openapi: { summary: "Comment on an issue, in plain text" },
    validate: {
      body: { "text/plain": CommentText },
      response: { 201: IssueComment, 401: APIError, 404: APIError, 409: APIError },
    },
    handler: async (event) => {
      const { user } = await requireUserSession(event);
      const { params, body } = getEndpointInput(event);
      const text = await body();

      const comment = await tryAddComment(params.key, params.number, user.id, text);
      if (!comment) {
        await requireIssue(params.key, params.number); // failure path only: throws the 404
        throw createChangedError(`${params.key}-${params.number}`);
      }

      event.res.status = 201;

      return { ...comment, author: user.username, body: text };
    },
  },
});

/** The comments of an issue, oldest first. */
async function listComments(key: string, number: number) {
  const { rows } = await useDatabase().sql<{ rows: z.input<typeof IssueComment>[] }>`
    SELECT comments.id, users.username AS author, comments.body, comments.createdAt
    FROM comments
    JOIN users ON users.id = comments.authorId
    JOIN issues ON issues.id = comments.issueId
    WHERE issues.projectId = (SELECT id FROM projects WHERE key = ${key}) AND issues.number = ${number}
    ORDER BY comments.id
  `;
  return rows;
}

/** Adds a comment to an issue, returning its id and creation time, or `undefined` when there is no such issue. */
async function tryAddComment(key: string, number: number, authorId: number, text: string) {
  const { rows } = await useDatabase().sql<{
    rows: { id: number; createdAt: string }[];
  }>`
    INSERT INTO comments (issueId, authorId, body)
    SELECT id, ${authorId}, ${text} FROM issues
    WHERE projectId = (SELECT id FROM projects WHERE key = ${key}) AND number = ${number}
    RETURNING id, createdAt
  `;
  return rows[0];
}
