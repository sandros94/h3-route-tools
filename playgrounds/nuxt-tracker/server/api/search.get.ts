import { listProjects } from "tracker-store";
import { z } from "zod";

export default defineEndpoint({
  method: "GET",
  validate: {
    query: z.object({
      q: z.string().min(1),
      limit: z.coerce.number().int().positive().max(50).default(10),
    }),
  },
  handler: (event) => {
    const { q, limit } = event.context.validated.query;
    const needle = q.toLowerCase();
    return listProjects()
      .filter((project) => project.name.toLowerCase().includes(needle))
      .slice(0, limit)
      .map(({ id, name }) => ({ id, name }));
  },
});
