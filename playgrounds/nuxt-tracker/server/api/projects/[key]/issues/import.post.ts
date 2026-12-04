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
    const project = await requireProject(params.key);
    const { file } = await body();

    const lines = (await file.text()).split(/\r?\n/).filter((line) => line.trim());
    const validation = z.array(IssueFields.shape.title).min(1).max(100).safeParse(lines);

    if (!validation.success) {
      throw HTTPError.status(422, "Unprocessable Content", {
        message: "Write 1 to 100 titles, one per line, of 200 characters at most",
      });
    }

    const numbers: number[] = [];
    for (const title of validation.data)
      numbers.push(await openIssue(project.id, user.id, { title }));
    event.res.status = 201;

    return Promise.all(numbers.map((number) => requireIssue(project.key, number)));
  },
});
