import { HTTPError, defineHandler, getRouterParam, readBody } from "nitro/h3";
import { createIssue, getProject } from "tracker-store";
import type { NewIssue } from "tracker-store";

export default defineHandler(async (event) => {
  const project = getProject(getRouterParam(event, "id") ?? "");
  if (!project) throw HTTPError.status(404, "Not Found", { message: "Project not found" });
  const input = await readBody<Partial<NewIssue>>(event);
  if (typeof input?.title !== "string") {
    throw HTTPError.status(400, "Bad Request", { message: "Missing title" });
  }
  event.res.status = 201;
  return createIssue(project.id, { ...input, title: input.title });
});
