import { defineEndpoint } from "h3-route-tools";
import { listLabels } from "tracker-store";

import { ProjectParams, requireProject } from "../../schemas.ts";

export default defineEndpoint({
  method: "GET",
  validate: { params: ProjectParams },
  handler: (event) => {
    const project = requireProject(event.context.validated.params.id);
    return { ...project, labels: listLabels(project.id) };
  },
});
