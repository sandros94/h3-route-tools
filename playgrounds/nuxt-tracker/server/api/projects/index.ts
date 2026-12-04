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
      const { rows } = await useDatabase().sql<{ rows: z.infer<typeof Project>[] }> /* sql */ `
        SELECT key, name, description, owner, openIssues, createdAt FROM projectDetails
        ORDER BY createdAt DESC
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
      const fields = await event.req.json();

      const project = await tryAddProject(user.id, fields);
      if (!project) throw HTTPError.status(409, "Conflict", { message: `${fields.key} is taken` });

      event.res.status = 201;

      return { ...project, owner: user.username, openIssues: 0 };
    },
  },
});

/** Adds a project owned by a user, or returns `undefined` when its key is taken. */
async function tryAddProject(
  ownerId: number,
  { key, name, description }: z.output<typeof NewProject>,
) {
  const { rows } = await useDatabase().sql<{
    rows: Omit<z.infer<typeof Project>, "owner" | "openIssues">[];
  }> /* sql */ `
    INSERT INTO projects (key, name, description, ownerId, createdAt)
    VALUES (${key}, ${name}, ${description}, ${ownerId}, ${new Date().toISOString()})
    ON CONFLICT (key) DO NOTHING
    RETURNING key, name, description, createdAt
  `;
  return rows[0];
}
