import { useDatabase } from "nitro/database";
import { HTTPError, noContent } from "nitro/h3";
import { z } from "zod";

/** The fields of an issue a client changes, its status included, the ones left out kept. */
const IssuePatch = IssueFields.extend({ status: z.enum(ISSUE_STATUSES) }).partial();
type IssuePatch = z.output<typeof IssuePatch>;

/** The fields the author of an issue changes, and the statuses they set to close or reopen it. The owner of the project changes anything. */
const AUTHOR_FIELDS: ReadonlySet<string> = new Set(["title", "body", "status"]);
const AUTHOR_STATUSES: ReadonlySet<string> = new Set(["open", "closed"]);

export default defineEndpoint({
  openapi: { tags: ["issues"] },
  validate: { params: IssueParams },

  middleware: [signedIn],

  get: {
    openapi: { summary: "An issue" },
    validate: { response: { 200: Issue, 401: APIError, 404: APIError } },
    handler: (event) => {
      const { key, number } = getEndpointInput(event).params;
      return requireIssue(key, number);
    },
  },
  patch: {
    openapi: {
      summary: "Edit an issue",
      description:
        "Its author edits its title and body, and closes or reopens it. The owner of the project edits any field.",
    },
    validate: {
      body: IssuePatch,
      response: {
        200: Issue,
        401: APIError,
        403: APIError,
        404: APIError,
        409: APIError,
        422: APIError,
      },
    },
    handler: async (event) => {
      const { user } = await requireUserSession(event);
      const { params, body } = getEndpointInput(event);
      const { key, number } = params;
      const patch = await body();

      const issue = await tryEditIssue(user.id, key, number, patch);
      if (issue) return issue;

      // failure path only: throws the 404, the 403 or the 422
      const { authorId, ownerId, assigneeId } = await requireEditRoles(key, number, patch.assignee);
      if (ownerId !== user.id) {
        if (authorId !== user.id) {
          throw HTTPError.status(403, "Forbidden", {
            message: `Only the author of ${key}-${number} and the owner of ${key} can edit it`,
          });
        }
        if (!isAuthorPatch(patch)) {
          throw HTTPError.status(403, "Forbidden", {
            message: `Only the owner of ${key} can set the priority, labels, assignee or progress of an issue`,
          });
        }
      }
      if (patch.assignee && assigneeId === null) throw createUnknownAssigneeError(patch.assignee);

      throw createChangedError(`${key}-${number}`);
    },
  },
  delete: {
    openapi: { summary: "Delete an issue, as the owner of its project" },
    validate: {
      response: { 204: z.null(), 401: APIError, 403: APIError, 404: APIError, 409: APIError },
    },
    handler: async (event) => {
      const { user } = await requireUserSession(event);
      const { key, number } = getEndpointInput(event).params;

      if (await tryDeleteIssue(user.id, key, number)) return noContent();

      await requireOwnProject(event, key); // failure path only: throws the 404 or the 403
      await requireIssue(key, number); // throws the 404
      throw createChangedError(`${key}-${number}`);
    },
  },
});

/**
 * Writes the fields of a patch over an issue, as its author or the owner of its project, or returns
 * `undefined` when there is no such issue, the user may not make the patch or no user is its assignee.
 */
async function tryEditIssue(userId: number, key: string, number: number, patch: IssuePatch) {
  const { title = null, body = null, status = null, priority = null, labels, assignee } = patch;
  const { rows } = await useDatabase().sql<{ rows: IssueRow[] }> /* sql */ `
    UPDATE issues SET
      title = coalesce(${title}, title),
      body = coalesce(${body}, body),
      status = coalesce(${status}, status),
      priority = coalesce(${priority}, priority),
      labels = coalesce(${labels ? JSON.stringify(labels) : null}, labels),
      assigneeId = CASE
        WHEN ${Number(assignee !== undefined)} THEN (SELECT id FROM users WHERE username = ${assignee ?? null})
        ELSE assigneeId
      END,
      updatedAt = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
    WHERE projectId = (SELECT id FROM projects WHERE key = ${key}) AND number = ${number}
      AND (
        ${userId} = (SELECT ownerId FROM projects WHERE id = issues.projectId)
        OR (${userId} = authorId AND ${Number(isAuthorPatch(patch))})
      )
      AND (${assignee ?? null} IS NULL OR EXISTS (SELECT 1 FROM users WHERE username = ${assignee ?? null}))
    RETURNING number, title, body, status, priority, labels, createdAt, updatedAt,
      (SELECT username FROM users WHERE id = issues.assigneeId) AS assignee,
      (SELECT username FROM users WHERE id = issues.authorId) AS author
  `;
  return rows[0] && toIssue(rows[0]);
}

/** Whether a patch changes only what the author of an issue may change. */
function isAuthorPatch(patch: IssuePatch): boolean {
  const fields = Object.entries(patch).filter(([, value]) => value !== undefined);

  return (
    fields.every(([field]) => AUTHOR_FIELDS.has(field)) &&
    (patch.status === undefined || AUTHOR_STATUSES.has(patch.status))
  );
}

/** The author of an issue, the owner of its project and the id of a username, answering `404` when there is no such issue. */
async function requireEditRoles(key: string, number: number, username: string | null | undefined) {
  const { rows } = await useDatabase().sql<{
    rows: { authorId: number; ownerId: number; assigneeId: number | null }[];
  }> /* sql */ `
    SELECT issues.authorId, projects.ownerId,
      (SELECT id FROM users WHERE username = ${username ?? null}) AS assigneeId
    FROM issues JOIN projects ON projects.id = issues.projectId
    WHERE projects.key = ${key} AND issues.number = ${number}
  `;
  const roles = rows[0];
  if (!roles) throw createIssueNotFoundError(key, number);

  return roles;
}

/** Deletes an issue of a project its owner owns, resolving to whether there was such an issue. */
async function tryDeleteIssue(ownerId: number, key: string, number: number): Promise<boolean> {
  const { rows } = await useDatabase().sql<{ rows: { id: number }[] }> /* sql */ `
    DELETE FROM issues
    WHERE projectId = (SELECT id FROM projects WHERE key = ${key} AND ownerId = ${ownerId})
      AND number = ${number}
    RETURNING id
  `;
  return rows.length > 0;
}
