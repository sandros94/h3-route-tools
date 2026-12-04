import { useDatabase } from "nitro/database";
import { HTTPError } from "nitro/h3";
import { z } from "zod";

export default defineEndpoint({
  method: "POST",
  openapi: { tags: ["issues"], summary: "Open an issue for each line of a text file" },
  validate: {
    params: ProjectParams,
    body: {
      "multipart/form-data": z.object({
        file: z
          .file()
          .mime("text/plain", "Choose a .txt file, one issue title per line")
          .max(64 * 1024, "Choose a file of 64 KiB at most"),
      }),
    },
    response: { 201: z.array(Issue), 401: APIError, 404: APIError, 422: APIError },
  },

  middleware: [signedIn],

  handler: async (event) => {
    const { user } = await requireUserSession(event);
    const { params, body } = getEndpointInput(event);
    const { file } = await body();

    const lines = (await file.text()).split(/\r?\n/).filter((line) => line.trim());
    const validation = z.array(IssueFields.shape.title).min(1).max(100).safeParse(lines);

    if (!validation.success) {
      throw HTTPError.status(422, "Unprocessable Content", {
        message: "Write 1 to 100 titles, one per line, of 200 characters at most",
      });
    }

    const issues = await openIssues(params.key, user.id, validation.data);
    if (issues.length === 0) await requireProject(params.key); // failure path only: throws the 404

    event.res.status = 201;

    return issues;
  },
});

/** Opens an issue of each title in the project of a key, numbered in order after its last one, none when there is no such project. */
async function openIssues(key: string, authorId: number, titles: string[]) {
  const { body, priority, labels } = NewIssue.pick({
    body: true,
    priority: true,
    labels: true,
  }).parse({});
  const now = new Date().toISOString();
  const { rows } = await useDatabase().sql<{ rows: IssueRow[] }> /* sql */ `
    INSERT INTO issues (
      projectId, number, title, body, status, priority, labels, assigneeId, authorId, createdAt, updatedAt
    )
    SELECT
      projects.id,
      (SELECT coalesce(max(number), 0) FROM issues WHERE projectId = projects.id) + titles.key + 1,
      titles.value, ${body}, 'open', ${priority}, ${JSON.stringify(labels)}, NULL, ${authorId},
      ${now}, ${now}
    FROM projects, json_each(${JSON.stringify(titles)}) AS titles
    WHERE projects.key = ${key}
    ORDER BY titles.key
    RETURNING number, title, body, status, priority, labels, createdAt, updatedAt,
      NULL AS assignee, (SELECT username FROM users WHERE id = issues.authorId) AS author
  `;
  return rows.map(toIssue).sort((a, b) => a.number - b.number);
}
