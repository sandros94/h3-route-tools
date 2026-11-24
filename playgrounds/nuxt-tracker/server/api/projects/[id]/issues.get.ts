import { HTTPError, defineHandler, getQuery, getRouterParam } from "nitro/h3";
import { ISSUE_STATUSES } from "#shared/utils/issues";
import { getProject, listIssues } from "tracker-store";

export default defineHandler((event) => {
  const project = getProject(getRouterParam(event, "id") ?? "");
  if (!project) throw HTTPError.status(404, "Not Found", { message: "Project not found" });
  const { status } = getQuery<{ status?: string }>(event);
  return listIssues(project.id, { status: ISSUE_STATUSES.find((s) => s === status) });
});
