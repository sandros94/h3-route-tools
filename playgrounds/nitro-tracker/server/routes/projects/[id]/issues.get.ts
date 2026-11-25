import { defineEndpoint } from "h3-route-tools";
import { listIssues } from "tracker-store";
import * as v from "valibot";

import { IssueStatus, ProjectParams, requireProject } from "../../../schemas.ts";

export default defineEndpoint({
  method: "GET",
  validate: {
    params: ProjectParams,
    query: v.object({ status: v.optional(IssueStatus), label: v.optional(v.string()) }),
  },
  handler: (event) => {
    const { params, query } = event.context.validated;
    return listIssues(requireProject(params.id).id, { status: query.status, labelId: query.label });
  },
});
