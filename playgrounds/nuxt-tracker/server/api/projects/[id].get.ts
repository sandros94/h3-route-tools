import { HTTPError, defineHandler, getRouterParam } from "nitro/h3";
import { getProject, listLabels } from "tracker-store";

export default defineHandler((event) => {
  const project = getProject(getRouterParam(event, "id") ?? "");
  if (!project) throw HTTPError.status(404, "Not Found", { message: "Project not found" });
  return { ...project, labels: listLabels(project.id) };
});
