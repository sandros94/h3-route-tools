import { H3, HTTPError } from "h3";
import { defineEndpoint } from "h3-route-tools";
import {
  createComment,
  createIssue,
  getIssue,
  getProject,
  listComments,
  listIssues,
  listLabels,
  listProjects,
  updateIssue,
} from "tracker-store";
import type { Issue, Project } from "tracker-store";
import { z } from "zod";

const ProjectParams = z.object({ projectId: z.string().min(1) });
const IssueParams = ProjectParams.extend({ number: z.coerce.number().int().positive() });

const IssueStatus = z.enum(["open", "in_progress", "closed"]);
const IssuePriority = z.enum(["low", "medium", "high", "urgent"]);

function requireProject(projectId: string): Project {
  const project = getProject(projectId);
  if (!project) throw HTTPError.status(404, "Not Found", { message: "Project not found" });
  return project;
}

function requireIssue(params: { projectId: string; number: number }): Issue {
  const issue = getIssue(requireProject(params.projectId).id, params.number);
  if (!issue) throw HTTPError.status(404, "Not Found", { message: "Issue not found" });
  return issue;
}

const projects = defineEndpoint({
  method: "GET",
  handler: () => listProjects(),
});

const project = defineEndpoint({
  method: "GET",
  validate: { params: ProjectParams },
  handler: (event) => {
    const found = requireProject(event.context.validated.params.projectId);
    return { ...found, labels: listLabels(found.id) };
  },
});

const issues = defineEndpoint({
  method: "GET",
  validate: {
    params: ProjectParams,
    query: z.object({ status: IssueStatus.optional(), label: z.string().optional() }),
  },
  handler: (event) => {
    const { params, query } = event.context.validated;
    return listIssues(requireProject(params.projectId).id, {
      status: query.status,
      labelId: query.label,
    });
  },
});

const newIssue = defineEndpoint({
  method: "POST",
  validate: {
    params: ProjectParams,
    body: z.object({
      title: z.string().min(1),
      body: z.string().optional(),
      priority: IssuePriority.optional(),
      labelIds: z.array(z.string()).optional(),
      assignee: z.string().nullable().optional(),
    }),
  },
  handler: async (event) => {
    const project = requireProject(event.context.validated.params.projectId);
    const input = await event.req.json();
    event.res.status = 201;
    return createIssue(project.id, input);
  },
});

const issue = defineEndpoint({
  method: "GET",
  validate: { params: IssueParams },
  handler: (event) => requireIssue(event.context.validated.params),
});

const editIssue = defineEndpoint({
  method: "PATCH",
  validate: {
    params: IssueParams,
    body: {
      "application/json": z.object({
        title: z.string().min(1).optional(),
        body: z.string().optional(),
        status: IssueStatus.optional(),
        priority: IssuePriority.optional(),
        assignee: z.string().nullable().optional(),
      }),
      "application/merge-patch+json": z.object({ status: IssueStatus }),
    },
  },
  handler: async (event) => {
    const found = requireIssue(event.context.validated.params);
    return updateIssue(found, await event.req.json());
  },
});

const comments = defineEndpoint({
  method: "GET",
  validate: { params: IssueParams },
  handler: (event) => listComments(requireIssue(event.context.validated.params).id),
});

const newComment = defineEndpoint({
  method: "POST",
  validate: {
    params: IssueParams,
    body: z.object({ author: z.string().min(1), body: z.string().min(1) }),
  },
  handler: async (event) => {
    const found = requireIssue(event.context.validated.params);
    event.res.status = 201;
    return createComment(found.id, await event.req.json());
  },
});

export const app = new H3()
  .all("/projects", projects)
  .get("/projects/:projectId", project)
  .get("/projects/:projectId/issues", issues)
  .post("/projects/:projectId/issues", newIssue)
  .get("/projects/:projectId/issues/:number", issue)
  .patch("/projects/:projectId/issues/:number", editIssue)
  .get("/projects/:projectId/issues/:number/comments", comments)
  .post("/projects/:projectId/issues/:number/comments", newComment);
