import { H3, HTTPError, defineHandler, getQuery, getRouterParam, readBody } from "h3";
import type { H3Event } from "h3";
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
import type { IssuePatch, IssueStatus, NewComment, NewIssue } from "tracker-store";

const STATUSES: readonly IssueStatus[] = ["open", "in_progress", "closed"];

function requireProject(event: H3Event) {
  const project = getProject(getRouterParam(event, "projectId") ?? "");
  if (!project) throw HTTPError.status(404, "Not Found", { message: "Project not found" });
  return project;
}

function requireIssue(event: H3Event) {
  const project = requireProject(event);
  const issue = getIssue(project.id, Number(getRouterParam(event, "number")));
  if (!issue) throw HTTPError.status(404, "Not Found", { message: "Issue not found" });
  return issue;
}

async function requireBody<T>(event: H3Event, required: readonly (keyof T & string)[]): Promise<T> {
  const body = await readBody<Record<string, unknown>>(event);
  const missing = required.filter((key) => typeof body?.[key] !== "string");
  if (!body || missing.length > 0) {
    throw HTTPError.status(400, "Bad Request", { message: `Missing ${missing.join(", ")}` });
  }
  return body as T;
}

export const app = new H3()
  .get(
    "/projects",
    defineHandler(() => listProjects()),
  )
  .get(
    "/projects/:projectId",
    defineHandler((event) => {
      const project = requireProject(event);
      return { ...project, labels: listLabels(project.id) };
    }),
  )
  .get(
    "/projects/:projectId/issues",
    defineHandler((event) => {
      const project = requireProject(event);
      const { status, label } = getQuery<{ status?: string; label?: string }>(event);
      return listIssues(project.id, {
        status: STATUSES.find((s) => s === status),
        labelId: label,
      });
    }),
  )
  .post(
    "/projects/:projectId/issues",
    defineHandler(async (event) => {
      const project = requireProject(event);
      const input = await requireBody<NewIssue>(event, ["title"]);
      event.res.status = 201;
      return createIssue(project.id, input);
    }),
  )
  .get(
    "/projects/:projectId/issues/:number",
    defineHandler((event) => requireIssue(event)),
  )
  .patch(
    "/projects/:projectId/issues/:number",
    defineHandler(async (event) => {
      const issue = requireIssue(event);
      const patch = await requireBody<IssuePatch>(event, []);
      return updateIssue(issue, patch);
    }),
  )
  .get(
    "/projects/:projectId/issues/:number/comments",
    defineHandler((event) => listComments(requireIssue(event).id)),
  )
  .post(
    "/projects/:projectId/issues/:number/comments",
    defineHandler(async (event) => {
      const issue = requireIssue(event);
      const input = await requireBody<NewComment>(event, ["author", "body"]);
      event.res.status = 201;
      return createComment(issue.id, input);
    }),
  );
