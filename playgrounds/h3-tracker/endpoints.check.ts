import { H3, HTTPError, defineHandler, getRouterParam, setCookie } from "h3";
import { defineEndpoint, getEndpointDefinition, getEndpointInput } from "h3-route-tools";
import type { EndpointDefinition, OperationDefinition } from "h3-route-tools";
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
import type { Comment, Issue, Project } from "tracker-store";
import { z } from "zod";

const ProjectParams = z.object({ projectId: z.string().min(1) });
const IssueParams = ProjectParams.extend({ number: z.coerce.number().int().positive() });

const IssueStatus = z.enum(["open", "in_progress", "closed"]);
const IssuePriority = z.enum(["low", "medium", "high", "urgent"]);

const IssueSchema = z.object({
  id: z.number(),
  projectId: z.string(),
  number: z.number(),
  title: z.string(),
  body: z.string(),
  status: IssueStatus,
  priority: IssuePriority,
  labelIds: z.array(z.string()),
  assignee: z.string().nullable(),
  createdAt: z.date(),
  updatedAt: z.date(),
});

const Problem = z.object({ message: z.string() });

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

export const projects = defineEndpoint({
  method: "GET",
  openapi: { operationId: "listProjects", tags: ["projects"] },
  handler: () => listProjects(),
});

export const project = defineEndpoint({
  method: "GET",
  validate: { params: ProjectParams },
  handler: (event) => {
    const found = requireProject(event.context.validated.params.projectId);
    return { ...found, labels: listLabels(found.id) };
  },
});

export const issues = defineEndpoint({
  validate: { params: ProjectParams },
  openapi: { tags: ["issues"] },
  get: {
    validate: {
      query: z.object({ status: IssueStatus.optional(), label: z.string().optional() }),
      response: z.array(IssueSchema),
    },
    handler: (event) => {
      const { params, query } = event.context.validated;
      return listIssues(requireProject(params.projectId).id, {
        status: query.status,
        labelId: query.label,
      });
    },
  },
  post: {
    validate: {
      body: z.object({
        title: z.string().min(1),
        body: z.string().optional(),
        priority: IssuePriority.optional(),
        labelIds: z.array(z.string()).optional(),
        assignee: z.string().nullable().optional(),
      }),
      response: { 201: IssueSchema, 404: Problem },
    },
    openapi: (generated) => ({ ...generated, operationId: "createIssue" }),
    handler: async (event) => {
      const input = await event.req.json();
      event.res.status = 201;
      return createIssue(requireProject(event.context.validated.params.projectId).id, input);
    },
  },
});

export const issue = defineEndpoint({
  validate: { params: IssueParams },
  get: {
    validate: { response: IssueSchema },
    handler: (event) => requireIssue(event.context.validated.params),
  },
  patch: {
    validate: {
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
      response: IssueSchema,
    },
    handler: async (event) => {
      const { params, req } = getEndpointInput(event);
      return updateIssue(requireIssue(params), await req.json());
    },
  },
});

const listIssueComments = defineEndpoint({
  validate: { params: IssueParams },
  handler: (event): Comment[] => listComments(requireIssue(event.context.validated.params).id),
});

export const comments = defineEndpoint({
  get: listIssueComments,
  post: {
    validate: { body: z.object({ author: z.string(), body: z.string().min(1) }) },
    handler: async (event) => {
      setCookie(event, "last-author", (await event.req.json()).author);
      const number = Number(getRouterParam(event, "number"));
      const projectId = getRouterParam(event, "projectId") ?? "";
      event.res.status = 201;
      return createComment(requireIssue({ projectId, number }).id, await event.req.json());
    },
  },
});

export const app = new H3()
  .get("/projects", projects)
  .get("/projects/:projectId", project)
  .all("/projects/:projectId/issues", issues)
  .all("/projects/:projectId/issues/:number", issue)
  .all("/projects/:projectId/issues/:number/comments", comments);

export function checkEndpoints() {
  defineEndpoint({
    validate: { params: IssueParams },
    get: {
      validate: { response: IssueSchema },
      // @ts-expect-error "blocked" is not an issue status
      handler: (event) => ({ ...requireIssue(event.context.validated.params), status: "blocked" }),
    },
  });

  defineEndpoint({
    validate: { params: IssueParams },
    // @ts-expect-error the embedded endpoint validates its own params
    get: listIssueComments,
  });

  defineEndpoint({
    // @ts-expect-error `projects` answers GET only
    post: projects,
  });

  defineEndpoint({
    method: "POST",
    // @ts-expect-error qeury
    validate: { params: ProjectParams, qeury: z.object({}) },
    handler: () => null,
  });
}

export function checkDefinitions() {
  const single = getEndpointDefinition(projects);
  const singleForm: "single" = single.form;
  const singleMethod: readonly "GET"[] = single.method;
  const list: OperationDefinition = single.operations.GET;
  // @ts-expect-error `projects` answers GET only, so it has no "*" operation
  void single.operations["*"];

  const multi = getEndpointDefinition(issues);
  const multiForm: "multi" = multi.form;
  const multiMethod: readonly ("GET" | "POST")[] = multi.method;
  const create: OperationDefinition = multi.operations.POST;
  // @ts-expect-error `issues` answers GET and POST only
  void multi.operations.DELETE;

  const embedded: EndpointDefinition | undefined =
    getEndpointDefinition(comments).operations.GET.embedded;
  const methodLess: undefined = getEndpointDefinition(listIssueComments).method;

  const plain = getEndpointDefinition(defineHandler(() => "ok"));
  // @ts-expect-error a plain h3 handler carries no definition
  void plain.form;

  return { singleForm, singleMethod, list, multiForm, multiMethod, create, embedded, methodLess };
}
