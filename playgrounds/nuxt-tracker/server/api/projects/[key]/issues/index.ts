import { useDatabase } from "nitro/database";
import { z } from "zod";

/** The filters of the issue list, each one optional. */
const IssueFilter = z.object({
  status: z.enum(ISSUE_STATUSES).optional(),
  priority: z.enum(ISSUE_PRIORITIES).optional(),
  label: z.string().optional(),
  assignee: z.string().optional(),
  q: z.string().trim().optional(),
});

export default defineEndpoint({
  openapi: { tags: ["issues"] },
  validate: { params: ProjectParams },

  middleware: [signedIn],

  get: {
    openapi: { summary: "The issues of a project, newest first, filtered by the query" },
    validate: {
      query: IssueFilter,
      response: { 200: z.array(Issue), 401: APIError, 404: APIError },
    },
    handler: async (event) => {
      const { params, query } = getEndpointInput(event);

      const issues = await listIssues(params.key, query);
      // No issue matches, or there is no such project
      if (issues.length === 0) await requireProject(params.key);

      return issues;
    },
  },
  post: {
    openapi: { summary: "Open an issue" },
    validate: {
      body: NewIssue,
      response: { 201: Issue, 401: APIError, 404: APIError, 409: APIError, 422: APIError },
    },
    handler: async (event) => {
      const { user } = await requireUserSession(event);
      const { params, body } = getEndpointInput(event);
      const fields = await body();

      const issue = await tryOpenIssue(params.key, user.id, fields);
      if (!issue) {
        await requireProject(params.key); // failure path only: throws the 404
        throw fields.assignee === null
          ? createChangedError(params.key)
          : createUnknownAssigneeError(fields.assignee);
      }

      event.res.status = 201;

      return issue;
    },
  },
});

/** The issues of a project, newest first, that match a filter. */
async function listIssues(key: string, filter: z.output<typeof IssueFilter>) {
  const { status = null, priority = null, label = null, assignee = null } = filter;
  const search = filter.q ? `%${filter.q}%` : null;
  const { rows } = await useDatabase().sql<{ rows: IssueRow[] }> /* sql */ `
    SELECT number, title, body, status, priority, labels, assignee, author, createdAt, updatedAt
    FROM issueDetails
    WHERE projectId = (SELECT id FROM projects WHERE key = ${key})
      AND (${status} IS NULL OR status = ${status})
      AND (${priority} IS NULL OR priority = ${priority})
      AND (${label} IS NULL OR EXISTS (SELECT 1 FROM json_each(labels) WHERE value = ${label}))
      AND (${assignee} IS NULL OR assignee = ${assignee})
      AND (${search} IS NULL OR title LIKE ${search} OR body LIKE ${search})
    ORDER BY number DESC
  `;
  return rows.map(toIssue);
}

/**
 * Opens an issue in the project of a key, numbered after its last one, or returns `undefined` when
 * there is no such project or no user is its assignee.
 */
async function tryOpenIssue(
  key: string,
  authorId: number,
  { title, body, priority, labels, assignee }: z.output<typeof NewIssue>,
) {
  const now = new Date().toISOString();
  const { rows } = await useDatabase().sql<{ rows: IssueRow[] }> /* sql */ `
    INSERT INTO issues (
      projectId, number, title, body, status, priority, labels, assigneeId, authorId, createdAt, updatedAt
    )
    SELECT
      projects.id,
      (SELECT coalesce(max(number), 0) + 1 FROM issues WHERE projectId = projects.id),
      ${title}, ${body}, 'open', ${priority}, ${JSON.stringify(labels)}, assignee.id, ${authorId},
      ${now}, ${now}
    FROM projects LEFT JOIN users AS assignee ON assignee.username = ${assignee}
    WHERE projects.key = ${key} AND (${assignee} IS NULL OR assignee.id IS NOT NULL)
    RETURNING number, title, body, status, priority, labels, createdAt, updatedAt,
      (SELECT username FROM users WHERE id = issues.assigneeId) AS assignee,
      (SELECT username FROM users WHERE id = issues.authorId) AS author
  `;
  return rows[0] && toIssue(rows[0]);
}
