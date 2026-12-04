import { useDatabase } from "nitro/database";
import { noContent } from "nitro/h3";
import { z } from "zod";

/** The fields of an issue a client changes, its status included, the ones left out kept. */
const IssuePatch = IssueFields.extend({ status: z.enum(ISSUE_STATUSES) }).partial();

export default defineEndpoint({
  openapi: { tags: ["issues"] },
  validate: { params: IssueParams },

  middleware: [signedIn],

  get: {
    openapi: { summary: "An issue" },
    validate: { response: { 200: Issue, 401: APIError, 404: APIError } },
    handler: (event) => {
      const { key, number } = getEndpointInput(event).params;

      return requireIssue(key, number);
    },
  },
  patch: {
    openapi: { summary: "Edit an issue: its fields, its status to close or reopen it" },
    validate: {
      body: IssuePatch,
      response: { 200: Issue, 401: APIError, 404: APIError, 422: APIError },
    },
    handler: async (event) => {
      const { key, number } = getEndpointInput(event).params;
      const issue = await requireIssue(key, number);

      await editIssue(issue, await event.req.json());

      return requireIssue(key, number);
    },
  },
  delete: {
    openapi: { summary: "Delete an issue, as the owner of its project" },
    validate: { response: { 204: z.null(), 401: APIError, 403: APIError, 404: APIError } },
    handler: async (event) => {
      const { key, number } = getEndpointInput(event).params;
      const project = await requireOwnProject(event, key);
      const issue = await requireIssue(project.key, number);
      await useDatabase().sql`DELETE FROM issues WHERE id = ${issue.id}`;

      return noContent();
    },
  },
});

/** Writes the fields of a patch over an issue, answering `422` for an unknown assignee. */
async function editIssue(
  issue: Awaited<ReturnType<typeof requireIssue>>,
  patch: z.output<typeof IssuePatch>,
) {
  const assigneeId =
    patch.assignee === undefined ? issue.assigneeId : await resolveAssigneeId(patch.assignee);
  await useDatabase().sql`
    UPDATE issues SET
      title = ${patch.title ?? issue.title},
      body = ${patch.body ?? issue.body},
      status = ${patch.status ?? issue.status},
      priority = ${patch.priority ?? issue.priority},
      labels = ${JSON.stringify(patch.labels ?? issue.labels)},
      assigneeId = ${assigneeId},
      updatedAt = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
    WHERE id = ${issue.id}
  `;
}
