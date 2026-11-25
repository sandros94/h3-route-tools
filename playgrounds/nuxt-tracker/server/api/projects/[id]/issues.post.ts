import { type } from "arktype";
import { defineEndpoint } from "h3-route-tools";
import { HTTPError } from "nitro/h3";
import { createIssue, getProject } from "tracker-store";

const Priority = type("'low' | 'medium' | 'high' | 'urgent'");

const Issue = type({
  id: "number",
  projectId: "string",
  number: "number",
  title: "string",
  body: "string",
  status: "'open' | 'in_progress' | 'closed'",
  priority: Priority,
  labelIds: "string[]",
  assignee: "string | null",
  createdAt: "Date",
  updatedAt: "Date",
});

export default defineEndpoint({
  method: "POST",
  validate: {
    params: type({ id: "string > 0" }),
    body: type({
      "title": "string > 0",
      "body?": "string",
      "priority?": Priority,
      "labelIds?": "string[]",
      "assignee?": "string | null",
    }),
    response: { 201: Issue },
  },
  handler: async (event) => {
    const project = getProject(event.context.validated.params.id);
    if (!project) throw HTTPError.status(404, "Not Found", { message: "Project not found" });
    event.res.status = 201;
    return createIssue(project.id, await event.req.json());
  },
});
