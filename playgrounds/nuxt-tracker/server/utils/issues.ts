import { useDatabase } from "nitro/database";
import { HTTPError } from "nitro/h3";
import { z } from "zod";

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

/** A row of the `issueDetails` view: an issue with the usernames of its assignee and author. */
export interface IssueRow extends Omit<Issue, "labels"> {
  id: number;
  projectId: number;
  assigneeId: number | null;
  authorId: number;
  labels: string;
}

/** The route params of the routes under `/api/projects/:key/issues/:number`. */
export const IssueParams = ProjectParams.extend({ number: z.coerce.number().int().positive() });

/** The fields of an issue a client sets, on create and on edit. */
export const IssueFields = z.object({
  title: z.string().trim().min(1).max(200),
  body: z.string().max(10_000),
  priority: z.enum(ISSUE_PRIORITIES),
  labels: z.array(z.string().trim().min(1).max(30)).max(10),
  /** The username of the assignee, `null` for none. */
  assignee: z.string().nullable(),
});

/** An issue row, its labels parsed. */
export function issueOf(row: IssueRow): Omit<IssueRow, "labels"> & Pick<Issue, "labels"> {
  return { ...row, labels: JSON.parse(row.labels) as string[] };
}

/** The issue of a project by number, answering `404` when there is none. */
export async function requireIssue(key: string, number: number) {
  const { rows } = await useDatabase().sql<{ rows: IssueRow[] }> /* sql */ `
    SELECT issueDetails.* FROM issueDetails JOIN projects ON projects.id = issueDetails.projectId
    WHERE projects.key = ${key} AND issueDetails.number = ${number}
  `;
  if (!rows[0]) throw HTTPError.status(404, "Not Found", { message: `No issue ${key}-${number}` });
  return issueOf(rows[0]);
}

/** The id of the user a username names, `null` for `null`, answering `422` for an unknown one. */
export async function assigneeId(username: string | null): Promise<number | null> {
  if (username === null) return null;
  const { rows } = await useDatabase().sql<{ rows: { id: number }[] }> /* sql */ `
    SELECT id FROM users WHERE username = ${username}
  `;
  if (!rows[0]) {
    throw HTTPError.status(422, "Unprocessable Content", { message: `No user ${username}` });
  }
  return rows[0].id;
}
