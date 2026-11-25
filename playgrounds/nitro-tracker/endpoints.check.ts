import { HTTPError, defineHandler, getRouterParam, setResponseHeader } from "nitro/h3";
import { defineEndpoint, getEndpointDefinition, getEndpointInput } from "h3-route-tools";
import type { EndpointDefinition } from "h3-route-tools";
import { createIssue, getProject, listIssues, listLabels, listProjects } from "tracker-store";
import type { Project } from "tracker-store";
import * as v from "valibot";

const ProjectParams = v.object({ id: v.pipe(v.string(), v.minLength(1)) });
const IssueStatus = v.picklist(["open", "in_progress", "closed"]);
const IssuePriority = v.picklist(["low", "medium", "high", "urgent"]);

const IssueSchema = v.object({
  id: v.number(),
  projectId: v.string(),
  number: v.number(),
  title: v.string(),
  body: v.string(),
  status: IssueStatus,
  priority: IssuePriority,
  labelIds: v.array(v.string()),
  assignee: v.nullable(v.string()),
  createdAt: v.date(),
  updatedAt: v.date(),
});

function requireProject(id: string): Project {
  const project = getProject(id);
  if (!project) throw HTTPError.status(404, "Not Found", { message: "Project not found" });
  return project;
}

/** `server/routes/projects/index.get.ts` */
export const listProjectsRoute = defineEndpoint({
  method: "GET",
  handler: () => listProjects(),
});

/** `server/routes/projects/[id].ts` */
export const projectRoute = defineEndpoint({
  validate: { params: ProjectParams },
  get: {
    handler: (event) => {
      const project = requireProject(event.context.validated.params.id);
      setResponseHeader(event, "cache-control", "max-age=60");
      return { ...project, labels: listLabels(project.id) };
    },
  },
  delete: {
    validate: { response: { 204: v.undefined(), 404: v.object({ message: v.string() }) } },
    handler: (event) => {
      requireProject(event.context.validated.params.id);
      event.res.status = 204;
      return undefined;
    },
  },
});

/** `server/routes/projects/[id]/issues.get.ts` */
export const listIssuesRoute = defineEndpoint({
  method: "GET",
  validate: {
    params: ProjectParams,
    query: v.object({ status: v.optional(IssueStatus), label: v.optional(v.string()) }),
    response: v.array(IssueSchema),
  },
  openapi: { operationId: "listIssues", tags: ["issues"] },
  handler: (event) => {
    const { params, query } = getEndpointInput(event);
    return listIssues(requireProject(params.id).id, { status: query.status, labelId: query.label });
  },
});

/** `server/routes/projects/[id]/issues.post.ts` */
export const createIssueRoute = defineEndpoint({
  method: "POST",
  validate: {
    params: ProjectParams,
    body: v.object({
      title: v.pipe(v.string(), v.minLength(1)),
      body: v.optional(v.string()),
      priority: v.optional(IssuePriority),
      labelIds: v.optional(v.array(v.string())),
      assignee: v.optional(v.nullable(v.string())),
    }),
    response: { 201: IssueSchema },
  },
  handler: async (event) => {
    const project = requireProject(getRouterParam(event, "id") ?? "");
    event.res.status = 201;
    return createIssue(project.id, await event.req.json());
  },
});

export function checkEndpoints() {
  defineEndpoint({
    method: "GET",
    validate: { query: v.object({ status: v.optional(IssueStatus) }) },
    handler: (event) => {
      // @ts-expect-error validated query OUTPUT is a status, not a number
      const status: number | undefined = event.context.validated.query.status;
      return status;
    },
  });

  defineEndpoint({
    method: "POST",
    validate: { response: { 201: IssueSchema } },
    // @ts-expect-error the response map declares no plain string
    handler: () => "created",
  });

  defineEndpoint({
    validate: { params: ProjectParams },
    // @ts-expect-error `createIssueRoute` declares its own params and answers POST only
    get: createIssueRoute,
  });
}

export function checkDefinitions() {
  const create = getEndpointDefinition(createIssueRoute);
  const method: readonly "POST"[] = create.method;
  const status201 = create.operations.POST.response?.[201];
  // @ts-expect-error `createIssueRoute` answers POST only
  void create.operations.GET;

  const project = getEndpointDefinition(projectRoute);
  const methods: readonly ("GET" | "DELETE")[] = project.method;
  // @ts-expect-error a multi-form endpoint lists its methods
  const everyMethod: undefined = project.method;

  const loaded: unknown = createIssueRoute;
  const general: EndpointDefinition | undefined = getEndpointDefinition(loaded);
  // @ts-expect-error a plain nitro handler carries no definition
  void getEndpointDefinition(defineHandler(() => "ok")).form;

  return { method, status201, methods, everyMethod, general };
}
