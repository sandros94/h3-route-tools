import { HTTPError } from "h3";
import { defineEndpoint, defineEndpoints } from "h3-route-tools";
import { createIssue, getProject, listIssues, listProjects } from "tracker-store";
import type { Project } from "tracker-store";
import { z } from "zod";

const ProjectParams = z.object({ projectId: z.string().min(1) });
const IssueStatus = z.enum(["open", "in_progress", "closed"]);

function requireProject(projectId: string): Project {
  const project = getProject(projectId);
  if (!project) throw HTTPError.status(404, "Not Found", { message: "Project not found" });
  return project;
}

const projects = defineEndpoint({
  method: "GET",
  handler: () => listProjects().map(({ id, name }) => ({ id, name })),
});

const project = defineEndpoint({
  method: "GET",
  validate: { params: ProjectParams },
  handler: (event) => requireProject(event.context.validated.params.projectId),
});

const issues = defineEndpoint({
  validate: { params: ProjectParams },
  get: {
    validate: { query: z.object({ status: IssueStatus.optional() }) },
    handler: (event) => {
      const { params, query } = event.context.validated;
      return listIssues(requireProject(params.projectId).id, { status: query.status });
    },
  },
  post: {
    validate: { body: z.object({ title: z.string().min(1), body: z.string().optional() }) },
    handler: async (event) => {
      const found = requireProject(event.context.validated.params.projectId);
      event.res.status = 201;
      return createIssue(found.id, await event.req.json());
    },
  },
});

const legacyProjects = defineEndpoint({
  method: "GET",
  handler: () => ({ projects: listProjects().map((p) => p.id), version: 1 as const }),
});

export const v1 = defineEndpoints({ "/projects": legacyProjects });

export const api = defineEndpoints({
  "/projects": projects,
  "/projects/:projectId": project,
  "/projects/:projectId/issues": issues,
  "/v1": v1,
});
