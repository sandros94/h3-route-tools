import { HTTPError, defineHandler, getQuery, getRouterParam } from "nitro/h3";
import { getProject, listIssues } from "tracker-store";
import type { IssueStatus } from "tracker-store";

const STATUSES: readonly IssueStatus[] = ["open", "in_progress", "closed"];

export default defineHandler((event) => {
  const project = getProject(getRouterParam(event, "id") ?? "");
  if (!project) throw HTTPError.status(404, "Not Found", { message: "Project not found" });
  const { status, label } = getQuery<{ status?: string; label?: string }>(event);
  return listIssues(project.id, { status: STATUSES.find((s) => s === status), labelId: label });
});
