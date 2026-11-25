import { defineEndpoint } from "h3-route-tools";
import { setResponseHeader } from "nitro/h3";
import { listLabels } from "tracker-store";

import { ProjectParams, requireProject } from "../../schemas.ts";

export default defineEndpoint({
  validate: { params: ProjectParams },
  handler: (event) => {
    const project = requireProject(event.context.validated.params.id);
    setResponseHeader(event, "x-method", event.req.method);
    return { ...project, labels: listLabels(project.id) };
  },
});
