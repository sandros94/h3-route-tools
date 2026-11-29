import { useDatabase } from "nitro/database";
import { HTTPError } from "nitro/h3";
import { z } from "zod";

export default defineEndpoint({
  openapi: { tags: ["auth"], summary: "Sign in" },
  validate: {
    body: z.object({ username: z.string(), password: z.string() }),
    response: { 200: User, 401: ApiError },
  },

  handler: async (event) => {
    const { username, password } = await event.req.json();

    const { rows } = await useDatabase().sql<{
      rows: (z.infer<typeof User> & { passwordHash: string })[];
    }> /* sql */ `
      SELECT * FROM users WHERE username = ${username}
    `;

    const row = rows[0];
    if (!row || !(await verifyPassword(row.passwordHash, password))) {
      throw HTTPError.status(401, "Unauthorized", { message: "Wrong username or password" });
    }

    const user = User.parse(row);
    await setUserSession(event, { user });
    return user;
  },
});
