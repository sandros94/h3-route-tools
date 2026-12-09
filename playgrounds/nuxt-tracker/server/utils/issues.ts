import { useDatabase } from "nitro/database";
import { HTTPError } from "nitro/h3";
import { z } from "zod";

/** The route params of the routes under `/api/projects/:key/issues/:number`. */
export const IssueParams = ProjectParams.extend({ number: z.coerce.number().int().positive() });

/** An issue as the API answers it. */
export const Issue = z.object({
  number: z.number(),
  title: z.string(),
  body: z.string(),
  status: z.enum(ISSUE_STATUSES),
  priority: z.enum(ISSUE_PRIORITIES),
  labels: z.array(z.string()),
  assignee: z.string().nullable(),
  author: z.string(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
type Issue = z.infer<typeof Issue>;

/** An issue as SQLite answers it, its labels a JSON array. */
export type IssueRow = Omit<Issue, "labels"> & { labels: string };

/** The fields of an issue a client sets, on create and on edit. */
export const IssueFields = z.object({
  title: z.string().trim().min(1).max(200),
  body: z.string().max(10_000),
  priority: z.enum(ISSUE_PRIORITIES),
  labels: z.array(z.string().trim().min(1).max(30)).max(10),
  /** The username of the assignee, `null` for none. */
  assignee: z.string().nullable(),
});

/** A new issue: its title, and the other fields, each one defaulted when left out. */
export const NewIssue = IssueFields.extend({
  body: IssueFields.shape.body.default(""),
  priority: IssueFields.shape.priority.default("medium"),
  labels: IssueFields.shape.labels.default([]),
  assignee: IssueFields.shape.assignee.default(null),
});

/** The `404` of an issue number no issue of the project has. */
export function createIssueNotFoundError(key: string, number: number): HTTPError {
  return HTTPError.status(404, "Not Found", { message: `No issue ${key}-${number}` });
}

/** The `422` of an assignee no user is. */
export function createUnknownAssigneeError(username: string): HTTPError {
  return HTTPError.status(422, "Unprocessable Content", { message: `No user ${username}` });
}

/** The issue of a project by number, answering `404` when there is none. */
export async function requireIssue(key: string, number: number): Promise<Issue> {
  const { rows } = await useDatabase().sql<{ rows: IssueRow[] }>`
    SELECT number, title, body, status, priority, labels, assignee, author, createdAt, updatedAt
    FROM issueDetails
    WHERE projectId = (SELECT id FROM projects WHERE key = ${key}) AND number = ${number}
  `;
  const row = rows[0];
  if (!row) throw createIssueNotFoundError(key, number);

  return toIssue(row);
}

/** An issue row, its labels parsed. */
export function toIssue(row: IssueRow): Issue {
  return { ...row, labels: JSON.parse(row.labels) as string[] };
}
