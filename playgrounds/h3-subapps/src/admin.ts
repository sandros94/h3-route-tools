import { HTTPError, getRequestHeader } from "h3";
import type { Middleware } from "h3";
import { defineEndpoint, defineEndpoints } from "h3-route-tools";
import { getIssue, getProject, listIssues, listProjects, updateIssue } from "tracker-store";
import { z } from "zod";

const requireAdmin: Middleware = (event) => {
  if (getRequestHeader(event, "authorization") !== `Bearer ${process.env.ADMIN_TOKEN ?? "admin"}`) {
    throw HTTPError.status(401, "Unauthorized", { message: "Admin token required" });
  }
};

const stats = defineEndpoint({
  method: "GET",
  handler: () =>
    listProjects().map((project) => {
      const issues = listIssues(project.id);
      return {
        project: project.id,
        open: issues.filter((issue) => issue.status !== "closed").length,
        closed: issues.filter((issue) => issue.status === "closed").length,
      };
    }),
});

const issueStatus = defineEndpoint({
  method: "PUT",
  validate: {
    params: z.object({ projectId: z.string(), number: z.coerce.number().int().positive() }),
    body: z.object({ status: z.enum(["open", "in_progress", "closed"]) }),
  },
  handler: async (event) => {
    const { projectId, number } = event.context.validated.params;
    const issue = getProject(projectId) && getIssue(projectId, number);
    if (!issue) throw HTTPError.status(404, "Not Found", { message: "Issue not found" });
    return updateIssue(issue, await event.req.json());
  },
});

export const admin = defineEndpoints(
  {
    "/stats": stats,
    "/projects/:projectId/issues/:number/status": issueStatus,
  },
  { middleware: [requireAdmin] },
);
