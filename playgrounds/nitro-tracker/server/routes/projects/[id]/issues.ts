import { defineEndpoint } from "h3-route-tools";
import { createIssue, listIssues } from "tracker-store";
import * as v from "valibot";

import { IssuePriority, IssueStatus, ProjectParams, requireProject } from "../../../schemas.ts";

export default defineEndpoint({
  validate: { params: ProjectParams },
  get: {
    validate: {
      query: v.object({ status: v.optional(IssueStatus), label: v.optional(v.string()) }),
    },
    handler: (event) => {
      const { params, query } = event.context.validated;
      return listIssues(requireProject(params.id).id, {
        status: query.status,
        labelId: query.label,
      });
    },
  },
  post: {
    validate: {
      body: v.object({
        title: v.pipe(v.string(), v.minLength(1)),
        body: v.optional(v.string()),
        priority: v.optional(IssuePriority),
        labelIds: v.optional(v.array(v.string())),
        assignee: v.optional(v.nullable(v.string())),
      }),
    },
    handler: async (event) => {
      const project = requireProject(event.context.validated.params.id);
      event.res.status = 201;
      return createIssue(project.id, await event.req.json());
    },
  },
});
