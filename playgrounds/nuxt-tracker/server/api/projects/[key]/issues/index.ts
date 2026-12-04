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
      response: { 200: z.array(Issue), 401: ApiError, 404: ApiError },
    },
    handler: async (event) => {
      const { params, query } = getEndpointInput(event);
      const project = await requireProject(params.key);

      return listIssues(project.id, query);
    },
  },
  post: {
    openapi: { summary: "Open an issue" },
    validate: {
      body: IssueFields.partial({ body: true, priority: true, labels: true, assignee: true }),
      response: { 201: Issue, 401: ApiError, 404: ApiError, 422: ApiError },
    },
    handler: async (event) => {
      const { user } = await requireUserSession(event);
      const project = await requireProject(getEndpointInput(event).params.key);
      const { assignee = null, ...fields } = await event.req.json();

      const assigneeId = await resolveAssigneeId(assignee);
      const number = await openIssue(project.id, user.id, { ...fields, assigneeId });
      event.res.status = 201;

      return requireIssue(project.key, number);
    },
  },
});

/** The issues of a project, newest first, that match a filter. */
async function listIssues(projectId: number, filter: z.output<typeof IssueFilter>) {
  const { status = null, priority = null, label = null, assignee = null } = filter;
  const search = filter.q ? `%${filter.q}%` : null;
  const { rows } = await useDatabase().sql<{ rows: IssueRow[] }> /* sql */ `
    SELECT * FROM issueDetails
    WHERE projectId = ${projectId}
      AND (${status} IS NULL OR status = ${status})
      AND (${priority} IS NULL OR priority = ${priority})
      AND (${label} IS NULL OR EXISTS (SELECT 1 FROM json_each(labels) WHERE value = ${label}))
      AND (${assignee} IS NULL OR assignee = ${assignee})
      AND (${search} IS NULL OR title LIKE ${search} OR body LIKE ${search})
    ORDER BY number DESC
  `;

  return rows.map(toIssue);
}
