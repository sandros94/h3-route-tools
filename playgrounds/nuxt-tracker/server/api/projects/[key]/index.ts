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
      response: { 200: Project, 401: APIError, 403: APIError, 404: APIError },
    },
    handler: async (event) => {
      const project = await requireOwnProject(event, getEndpointInput(event).params.key);

      await editProject(project.id, await event.req.json());

      return requireProject(project.key);
    },
  },
  delete: {
    openapi: { summary: "Delete a project and its issues, as its owner" },
    validate: { response: { 204: z.null(), 401: APIError, 403: APIError, 404: APIError } },
    handler: async (event) => {
      const project = await requireOwnProject(event, getEndpointInput(event).params.key);
      await useDatabase().sql`DELETE FROM projects WHERE id = ${project.id}`;

      return noContent();
    },
  },
});

/** Writes the fields of a patch over a project. */
async function editProject(id: number, { name, description }: z.output<typeof ProjectPatch>) {
  await useDatabase().sql`
    UPDATE projects
    SET name = coalesce(${name ?? null}, name), description = coalesce(${description ?? null}, description)
    WHERE id = ${id}
  `;
}
