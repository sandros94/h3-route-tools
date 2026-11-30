import { useDatabase } from "nitro/database";
import { HTTPError } from "nitro/h3";
import { z } from "zod";

export default defineEndpoint({
  openapi: { tags: ["projects"] },

  get: {
    openapi: { summary: "Every project" },
    validate: { response: { 200: z.array(Project), 401: ApiError } },
    handler: async (event) => {
      await requireUserSession(event);
      const { rows } = await useDatabase().sql<{ rows: ProjectRow[] }> /* sql */ `
        SELECT * FROM projectDetails ORDER BY createdAt DESC
      `;
      return rows;
    },
  },
  post: {
    openapi: { summary: "Create a project owned by the signed-in user" },
    validate: {
      body: z.object({
        key: z.string().regex(PROJECT_KEY, "2 to 10 uppercase letters or digits, a letter first"),
        name: z.string().trim().min(1).max(100),
        description: z.string().max(1000).default(""),
      }),
      response: { 201: Project, 401: ApiError, 409: ApiError },
    },
    handler: async (event) => {
      const { user } = await requireUserSession(event);
      const { key, name, description } = await event.req.json();
      const { changes } = await useDatabase().sql`
        INSERT INTO projects (key, name, description, ownerId)
        VALUES (${key}, ${name}, ${description}, ${user.id})
        ON CONFLICT (key) DO NOTHING
      `;
      if (!changes) throw HTTPError.status(409, "Conflict", { message: `${key} is taken` });
      event.res.status = 201;
      return requireProject(key);
    },
  },
});
