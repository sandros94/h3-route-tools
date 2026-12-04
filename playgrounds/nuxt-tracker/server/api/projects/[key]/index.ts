import { useDatabase } from "nitro/database";
import { noContent } from "nitro/h3";
import { z } from "zod";

/** The fields of a project its owner changes, the ones left out kept. */
const ProjectPatch = z.object({
  name: z.string().trim().min(1).max(100).optional(),
  description: z.string().max(1000).optional(),
});

export default defineEndpoint({
  openapi: { tags: ["projects"] },
  validate: { params: ProjectParams },

  middleware: [signedIn],

  get: {
    openapi: { summary: "A project" },
    validate: { response: { 200: Project, 401: APIError, 404: APIError } },
    handler: (event) => requireProject(getEndpointInput(event).params.key),
  },
  patch: {
    openapi: { summary: "Rename or describe a project, as its owner" },
    validate: {
      body: ProjectPatch,
      response: { 200: Project, 401: APIError, 403: APIError, 404: APIError, 409: APIError },
    },
    handler: async (event) => {
      const { user } = await requireUserSession(event);
      const { params, body } = getEndpointInput(event);

      const project = await tryEditProject(user.id, params.key, await body());
      if (project) return project;

      await requireOwnProject(event, params.key); // failure path only: throws the 404 or the 403
      throw createChangedError(params.key);
    },
  },
  delete: {
    openapi: { summary: "Delete a project and its issues, as its owner" },
    validate: {
      response: { 204: z.null(), 401: APIError, 403: APIError, 404: APIError, 409: APIError },
    },
    handler: async (event) => {
      const { user } = await requireUserSession(event);
      const { key } = getEndpointInput(event).params;

      if (await tryDeleteProject(user.id, key)) return noContent();

      await requireOwnProject(event, key); // failure path only: throws the 404 or the 403
      throw createChangedError(key);
    },
  },
});

/** Writes the fields of a patch over a project of its owner, or returns `undefined` when they own no such project. */
async function tryEditProject(
  ownerId: number,
  key: string,
  { name, description }: z.output<typeof ProjectPatch>,
) {
  const { rows } = await useDatabase().sql<{ rows: z.infer<typeof Project>[] }> /* sql */ `
    UPDATE projects
    SET name = coalesce(${name ?? null}, name), description = coalesce(${description ?? null}, description)
    WHERE key = ${key} AND ownerId = ${ownerId}
    RETURNING key, name, description, createdAt,
      (SELECT username FROM users WHERE id = projects.ownerId) AS owner,
      (SELECT count(*) FROM issues WHERE projectId = projects.id AND status != 'closed') AS openIssues
  `;
  return rows[0];
}

/** Deletes a project of its owner and its issues, resolving to whether they owned such a project. */
async function tryDeleteProject(ownerId: number, key: string): Promise<boolean> {
  const { rows } = await useDatabase().sql<{ rows: { id: number }[] }> /* sql */ `
    DELETE FROM projects WHERE key = ${key} AND ownerId = ${ownerId} RETURNING id
  `;
  return rows.length > 0;
}
