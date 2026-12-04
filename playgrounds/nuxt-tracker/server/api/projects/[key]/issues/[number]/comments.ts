import { useDatabase } from "nitro/database";
import { z } from "zod";

const Comment = z.object({
  id: z.number(),
  author: z.string(),
  body: z.string(),
  createdAt: z.iso.datetime(),
});

export default defineEndpoint({
  openapi: { tags: ["comments"] },
  validate: { params: IssueParams },

  middleware: [signedIn],

  get: {
    openapi: { summary: "The comments of an issue, oldest first" },
    validate: { response: { 200: z.array(Comment), 401: APIError, 404: APIError } },
    handler: async (event) => {
      const { key, number } = getEndpointInput(event).params;
      const issue = await requireIssue(key, number);

      return listComments(issue.id);
    },
  },
  post: {
    openapi: { summary: "Comment on an issue, in plain text" },
    validate: {
      body: { "text/plain": z.string().trim().min(1, "Write a comment").max(10_000) },
      response: { 201: Comment, 401: APIError, 404: APIError },
    },
    handler: async (event) => {
      const { user } = await requireUserSession(event);
      const { params, body } = getEndpointInput(event);
      const issue = await requireIssue(params.key, params.number);
      const text = await body();

      const comment = await addComment(issue.id, user.id, text);
      event.res.status = 201;

      return { ...comment, author: user.username, body: text };
    },
  },
});

/** The comments of an issue, oldest first. */
async function listComments(issueId: number) {
  const { rows } = await useDatabase().sql<{ rows: z.input<typeof Comment>[] }> /* sql */ `
    SELECT comments.id, users.username AS author, comments.body, comments.createdAt
    FROM comments JOIN users ON users.id = comments.authorId
    WHERE comments.issueId = ${issueId}
    ORDER BY comments.id
  `;

  return rows;
}

/** Adds a comment to an issue, and returns its id and creation time. */
async function addComment(issueId: number, authorId: number, text: string) {
  const { rows } = await useDatabase().sql<{
    rows: { id: number; createdAt: string }[];
  }> /* sql */ `
    INSERT INTO comments (issueId, authorId, body) VALUES (${issueId}, ${authorId}, ${text})
    RETURNING id, createdAt
  `;

  return rows[0]!;
}
