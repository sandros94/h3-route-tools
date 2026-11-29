import { useDatabase } from "nitro/database";
import { HTTPError } from "nitro/h3";
import type { H3Event } from "nitro/h3";
import { z } from "zod";

/** A project as the API answers it. */
export const Project = z.object({
  key: z.string(),
  name: z.string(),
  description: z.string(),
  owner: z.string(),
  openIssues: z.number(),
  createdAt: z.iso.datetime(),
});

/** A row of the `projectDetails` view: a project with its owner's username and open issues. */
export interface ProjectRow extends z.infer<typeof Project> {
  id: number;
  ownerId: number;
}

/** The route params of the routes under `/api/projects/:key`. */
export const ProjectParams = z.object({ key: z.string().regex(PROJECT_KEY) });

/** The project of a key, or `undefined`. */
export async function findProject(key: string): Promise<ProjectRow | undefined> {
  const { rows } = await useDatabase().sql<{ rows: ProjectRow[] }> /* sql */ `
    SELECT * FROM projectDetails WHERE key = ${key}
  `;
  return rows[0];
}

/** The project of a key, answering `404` when there is none. */
export async function requireProject(key: string): Promise<ProjectRow> {
  const project = await findProject(key);
  if (!project) throw HTTPError.status(404, "Not Found", { message: `No project ${key}` });
  return project;
}

/** The columns of a project its owner check reads. */
type OwnedProject = Pick<ProjectRow, "id" | "key" | "ownerId">;

/**
 * The id, key and owner of the project of a key, answering `401` without a signed-in session,
 * `404` when there is none and `403` unless the user owns it.
 */
export async function requireOwnProject(event: H3Event, key: string): Promise<OwnedProject> {
  const { user } = await requireUserSession(event);
  const { rows } = await useDatabase().sql<{ rows: OwnedProject[] }> /* sql */ `
    SELECT id, key, ownerId FROM projects WHERE key = ${key}
  `;
  const project = rows[0];
  if (!project) throw HTTPError.status(404, "Not Found", { message: `No project ${key}` });
  if (project.ownerId !== user.id) {
    throw HTTPError.status(403, "Forbidden", { message: `Only the owner of ${key} can do this` });
  }
  return project;
}
