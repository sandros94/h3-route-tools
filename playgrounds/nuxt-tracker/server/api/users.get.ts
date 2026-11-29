import { useDatabase } from "nitro/database";
import { z } from "zod";

export default defineEndpoint({
  openapi: { tags: ["users"], summary: "Every user, to assign issues to" },
  validate: { response: { 200: z.array(User), 401: ApiError } },

  handler: async (event) => {
    await requireUserSession(event);

    const { rows } = await useDatabase().sql<{ rows: z.infer<typeof User>[] }> /* sql */ `
      SELECT id, username, createdAt FROM users ORDER BY username
    `;
    return rows;
  },
});
