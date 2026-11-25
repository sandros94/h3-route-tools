import { defineEndpoint } from "h3-route-tools";
import { listLabels, listProjects } from "tracker-store";

import { ProjectParams, requireProject } from "./shared.ts";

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

export const projectRoutes = {
  "/projects": projects,
  "/projects/:projectId": project,
};
