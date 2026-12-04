import { useDatabase } from "nitro/database";
import { HTTPError } from "nitro/h3";
import { z } from "zod";

/** A new project: its key, name and description. */
const NewProject = z.object({
  key: z.string().regex(PROJECT_KEY, "2 to 10 uppercase letters or digits, a letter first"),
  name: z.string().trim().min(1).max(100),
  description: z.string().max(1000).default(""),
});

export default defineEndpoint({
  openapi: { tags: ["projects"] },

  middleware: [signedIn],

  get: {
    openapi: { summary: "Every project" },
    validate: { response: { 200: z.array(Project), 401: APIError } },
    handler: async () => {
      const { rows } = await useDatabase().sql<{ rows: ProjectRow[] }> /* sql */ `
        SELECT * FROM projectDetails ORDER BY createdAt DESC
      `;

      return rows;
    },
  },
  post: {
    openapi: { summary: "Create a project owned by the signed-in user" },
    validate: {
      body: NewProject,
      response: { 201: Project, 401: APIError, 409: APIError },
    },
    handler: async (event) => {
      const { user } = await requireUserSession(event);
      const project = await event.req.json();

      if (!(await addProject(project, user.id))) {
        throw HTTPError.status(409, "Conflict", { message: `${project.key} is taken` });
      }
      event.res.status = 201;

      return requireProject(project.key);
    },
  },
});

/** Adds a project owned by a user, and returns `false` when its key is taken. */
async function addProject(
  { key, name, description }: z.output<typeof NewProject>,
  ownerId: number,
): Promise<boolean> {
  const { changes } = await useDatabase().sql`
    INSERT INTO projects (key, name, description, ownerId)
    VALUES (${key}, ${name}, ${description}, ${ownerId})
    ON CONFLICT (key) DO NOTHING
  `;

  return Boolean(changes);
}
