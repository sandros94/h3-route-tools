import { useDatabase } from "nitro/database";
import { noContent } from "nitro/h3";
import { z } from "zod";

export default defineEndpoint({
  openapi: { tags: ["projects"] },
  validate: { params: ProjectParams },

  get: {
    openapi: { summary: "A project" },
    validate: { response: { 200: Project, 401: ApiError, 404: ApiError } },
    handler: async (event) => {
      await requireUserSession(event);
      return requireProject(getEndpointInput(event).params.key);
    },
  },
  patch: {
    openapi: { summary: "Rename or describe a project, as its owner" },
    validate: {
      body: z.object({
        name: z.string().trim().min(1).max(100).optional(),
        description: z.string().max(1000).optional(),
      }),
      response: { 200: Project, 401: ApiError, 403: ApiError, 404: ApiError },
    },
    handler: async (event) => {
      const project = await requireOwnProject(event, getEndpointInput(event).params.key);
      const { name, description } = await event.req.json();
      await useDatabase().sql`
        UPDATE projects
        SET name = coalesce(${name ?? null}, name), description = coalesce(${description ?? null}, description)
        WHERE id = ${project.id}
      `;
      return requireProject(project.key);
    },
  },
  delete: {
    openapi: { summary: "Delete a project and its issues, as its owner" },
    validate: { response: { 204: z.undefined(), 401: ApiError, 403: ApiError, 404: ApiError } },
    handler: async (event) => {
      const project = await requireOwnProject(event, getEndpointInput(event).params.key);
      await useDatabase().sql`DELETE FROM projects WHERE id = ${project.id}`;
      return noContent();
    },
  },
});
