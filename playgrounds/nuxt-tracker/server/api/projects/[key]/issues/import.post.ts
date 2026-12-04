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
    response: { 201: z.array(Issue), 401: ApiError, 404: ApiError, 422: ApiError },
  },

  middleware: [signedIn],

  handler: async (event) => {
    const { user } = await requireUserSession(event);
    const { params, body } = getEndpointInput(event);
    const project = await requireProject(params.key);
    const { file } = await body();
    const lines = (await file.text()).split(/\r?\n/).filter((line) => line.trim());
    const titles = z.array(IssueFields.shape.title).min(1).max(100).safeParse(lines);
    if (!titles.success) {
      throw HTTPError.status(422, "Unprocessable Content", {
        message: "Write 1 to 100 titles, one per line, of 200 characters at most",
      });
    }
    const numbers: number[] = [];
    for (const title of titles.data) {
      const { rows } = await useDatabase().sql<{ rows: { number: number }[] }> /* sql */ `
        INSERT INTO issues (projectId, number, title, authorId)
        VALUES (
          ${project.id},
          (SELECT coalesce(max(number), 0) + 1 FROM issues WHERE projectId = ${project.id}),
          ${title},
          ${user.id}
        )
        RETURNING number
      `;
      numbers.push(rows[0]!.number);
    }
    event.res.status = 201;
    return Promise.all(numbers.map((number) => requireIssue(project.key, number)));
  },
});
