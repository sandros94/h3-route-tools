import { type } from "arktype";
import { HTTPError } from "nitro/h3";
import { getIssue, listComments, updateIssue } from "tracker-store";
import type { Issue } from "tracker-store";

const Params = type({ id: "string > 0", number: "string.integer.parse" });

function requireIssue({ id, number }: typeof Params.infer): Issue {
  const issue = getIssue(id, number);
  if (!issue) throw HTTPError.status(404, "Not Found", { message: "Issue not found" });
  return issue;
}

export default defineEndpoint({
  validate: { params: Params },
  get: {
    validate: { query: type({ "expand?": "'comments'" }) },
    handler: (event) => {
      const issue = requireIssue(event.context.validated.params);
      const expanded = event.context.validated.query.expand === "comments";
      return { ...issue, comments: expanded ? listComments(issue.id) : [] };
    },
  },
  patch: {
    validate: {
      body: type({
        "title?": "string > 0",
        "status?": "'open' | 'in_progress' | 'closed'",
        "priority?": "'low' | 'medium' | 'high' | 'urgent'",
      }),
    },
    handler: async (event) =>
      updateIssue(requireIssue(event.context.validated.params), await event.req.json()),
  },
});
