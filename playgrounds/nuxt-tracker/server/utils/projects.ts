import { useDatabase } from "nitro/database";
import { HTTPError } from "nitro/h3";
import type { H3Event } from "nitro/h3";
import { z } from "zod";

/** The route params of the routes under `/api/projects/:key`. */
export const ProjectParams = z.object({ key: z.string().regex(PROJECT_KEY) });

/** A project as the API answers it. */
export const Project = z.object({
  key: z.string(),
  name: z.string(),
  description: z.string(),
  owner: z.string(),
  openIssues: z.number(),
  createdAt: z.iso.datetime(),
});
type Project = z.infer<typeof Project>;

/** The project of a key, answering `404` when there is none. */
export async function requireProject(key: string): Promise<Project> {
  const { rows } = await useDatabase().sql<{ rows: Project[] }>`
    SELECT key, name, description, owner, openIssues, createdAt FROM projectDetails WHERE key = ${key}
  `;
  const project = rows[0];
  if (!project) throw createProjectNotFoundError(key);

  return project;
}

/** The project of a key, answering `401` without a signed-in session, `404` when there is none and `403` unless the user owns it. */
export async function requireOwnProject(event: H3Event, key: string): Promise<Project> {
  const { user } = await requireUserSession(event);

  const { rows } = await useDatabase().sql<{ rows: (Project & { ownerId: number })[] }>`
    SELECT key, name, description, owner, openIssues, createdAt, ownerId FROM projectDetails
    WHERE key = ${key}
  `;
  const row = rows[0];
  if (!row) throw createProjectNotFoundError(key);

  const { ownerId, ...project } = row;
  if (ownerId !== user.id) {
    throw HTTPError.status(403, "Forbidden", { message: `Only the owner of ${key} can do this` });
  }

  return project;
}

// #region internal

function createProjectNotFoundError(key: string): HTTPError {
  return HTTPError.status(404, "Not Found", { message: `No project ${key}` });
}

// #endregion
