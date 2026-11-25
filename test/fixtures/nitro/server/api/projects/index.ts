import { z } from "zod";

import { defineEndpoint } from "../../../../../../src/index.ts";

const Project = z.object({ id: z.string(), name: z.string(), createdAt: z.date() });

export default defineEndpoint({
  get: {
    validate: {
      query: z.object({ archived: z.stringbool().optional() }),
      response: z.array(Project),
    },
    handler: () => [],
  },
  post: {
    validate: { body: z.object({ name: z.string().min(1) }), response: { 201: Project } },
    handler: () => ({ id: "web", name: "Web", createdAt: new Date() }),
  },
});
