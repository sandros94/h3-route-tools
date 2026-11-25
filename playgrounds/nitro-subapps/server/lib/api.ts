import { HTTPError, getRequestHeader } from "nitro/h3";
import type { Middleware } from "nitro/h3";
import { defineEndpoint, defineEndpoints } from "h3-route-tools";
import { createIssue, getProject, listIssues, listProjects } from "tracker-store";
import type { Project } from "tracker-store";
import * as v from "valibot";

const ProjectParams = v.object({ projectId: v.pipe(v.string(), v.minLength(1)) });

function requireProject(projectId: string): Project {
  const project = getProject(projectId);
  if (!project) throw HTTPError.status(404, "Not Found", { message: "Project not found" });
  return project;
}

const requireAdmin: Middleware = (event) => {
  if (getRequestHeader(event, "authorization") !== "Bearer admin") {
    throw HTTPError.status(401, "Unauthorized", { message: "Admin token required" });
  }
};

const projects = defineEndpoint({
  method: "GET",
  handler: () => listProjects().map(({ id, name }) => ({ id, name })),
});

const issues = defineEndpoint({
  validate: { params: ProjectParams },
  get: {
    handler: (event) => listIssues(requireProject(event.context.validated.params.projectId).id),
  },
  post: {
    validate: { body: v.object({ title: v.pipe(v.string(), v.minLength(1)) }) },
    handler: async (event) => {
      const found = requireProject(event.context.validated.params.projectId);
      event.res.status = 201;
      return createIssue(found.id, await event.req.json());
    },
  },
});

const stats = defineEndpoint({
  method: "GET",
  handler: () => listProjects().map((p) => ({ project: p.id, issues: listIssues(p.id).length })),
});

export const routes = defineEndpoints({
  "/api": defineEndpoints({
    "/projects": projects,
    "/projects/:projectId/issues": issues,
    "/admin": defineEndpoints({ "/stats": stats }, { middleware: [requireAdmin] }),
  }),
});
