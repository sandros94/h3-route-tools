import { useDatabase } from "nitro/database";
import { z } from "zod";

export default defineEndpoint({
  openapi: { tags: ["issues"] },
  validate: { params: ProjectParams },

  get: {
    openapi: { summary: "The issues of a project, newest first, filtered by the query" },
    validate: {
      query: z.object({
        status: z.enum(ISSUE_STATUSES).optional(),
        priority: z.enum(ISSUE_PRIORITIES).optional(),
        label: z.string().optional(),
        assignee: z.string().optional(),
        q: z.string().trim().optional(),
      }),
      response: { 200: z.array(Issue), 401: ApiError, 404: ApiError },
    },
    handler: async (event) => {
      await requireUserSession(event);
      const { params, query } = getEndpointInput(event);
      const project = await requireProject(params.key);
      const { status = null, priority = null, label = null, assignee = null } = query;
      const search = query.q ? `%${query.q}%` : null;
      const { rows } = await useDatabase().sql<{ rows: IssueRow[] }> /* sql */ `
        SELECT * FROM issueDetails
        WHERE projectId = ${project.id}
          AND (${status} IS NULL OR status = ${status})
          AND (${priority} IS NULL OR priority = ${priority})
          AND (${label} IS NULL OR EXISTS (SELECT 1 FROM json_each(labels) WHERE value = ${label}))
          AND (${assignee} IS NULL OR assignee = ${assignee})
          AND (${search} IS NULL OR title LIKE ${search} OR body LIKE ${search})
        ORDER BY number DESC
      `;
      return rows.map(issueOf);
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
      const input = await event.req.json();
      const assignee = await assigneeId(input.assignee ?? null);
      const { rows } = await useDatabase().sql<{ rows: { number: number }[] }> /* sql */ `
        INSERT INTO issues (projectId, number, title, body, priority, labels, assigneeId, authorId)
        VALUES (
          ${project.id},
          (SELECT coalesce(max(number), 0) + 1 FROM issues WHERE projectId = ${project.id}),
          ${input.title},
          ${input.body ?? ""},
          ${input.priority ?? "medium"},
          ${JSON.stringify(input.labels ?? [])},
          ${assignee},
          ${user.id}
        )
        RETURNING number
      `;
      event.res.status = 201;
      return requireIssue(project.key, rows[0]!.number);
    },
  },
});
