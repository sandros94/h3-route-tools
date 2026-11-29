import { useDatabase } from "nitro/database";
import { noContent } from "nitro/h3";
import { z } from "zod";

export default defineEndpoint({
  openapi: { tags: ["issues"] },
  validate: { params: IssueParams },

  get: {
    openapi: { summary: "An issue" },
    validate: { response: { 200: Issue, 401: ApiError, 404: ApiError } },
    handler: async (event) => {
      await requireUserSession(event);
      const { key, number } = getEndpointInput(event).params;
      return requireIssue(key, number);
    },
  },
  patch: {
    openapi: { summary: "Edit an issue: its fields, its status to close or reopen it" },
    validate: {
      body: IssueFields.extend({ status: z.enum(ISSUE_STATUSES) }).partial(),
      response: { 200: Issue, 401: ApiError, 404: ApiError, 422: ApiError },
    },
    handler: async (event) => {
      await requireUserSession(event);
      const { key, number } = getEndpointInput(event).params;
      const issue = await requireIssue(key, number);
      const patch = await event.req.json();
      const assignee =
        patch.assignee === undefined ? issue.assigneeId : await assigneeId(patch.assignee);
      await useDatabase().sql`
        UPDATE issues SET
          title = ${patch.title ?? issue.title},
          body = ${patch.body ?? issue.body},
          status = ${patch.status ?? issue.status},
          priority = ${patch.priority ?? issue.priority},
          labels = ${JSON.stringify(patch.labels ?? issue.labels)},
          assigneeId = ${assignee},
          updatedAt = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
        WHERE id = ${issue.id}
      `;
      return requireIssue(key, number);
    },
  },
  delete: {
    openapi: { summary: "Delete an issue, as the owner of its project" },
    validate: { response: { 204: z.undefined(), 401: ApiError, 403: ApiError, 404: ApiError } },
    handler: async (event) => {
      const { key, number } = getEndpointInput(event).params;
      const project = await requireOwnProject(event, key);
      const issue = await requireIssue(project.key, number);
      await useDatabase().sql`DELETE FROM issues WHERE id = ${issue.id}`;
      return noContent();
    },
  },
});
