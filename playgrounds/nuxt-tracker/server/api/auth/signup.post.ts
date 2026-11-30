import { useDatabase } from "nitro/database";
import { HTTPError } from "nitro/h3";
import { z } from "zod";

export default defineEndpoint({
  openapi: { tags: ["auth"], summary: "Create an account and sign in" },
  validate: {
    body: z.object({
      username: z.string().regex(/^[a-z0-9_-]{3,20}$/, "3 to 20 lowercase letters, digits, - or _"),
      password: z.string().min(8).max(128),
    }),
    response: { 201: User, 409: ApiError },
  },

  handler: async (event) => {
    const { username, password } = await event.req.json();
    const passwordHash = await hashPassword(password);

    const { rows } = await useDatabase().sql<{ rows: z.infer<typeof User>[] }> /* sql */ `
      INSERT INTO users (username, passwordHash) VALUES (${username}, ${passwordHash})
      ON CONFLICT (username) DO NOTHING
      RETURNING id, username, createdAt
    `;
    const user = rows[0];
    if (!user) throw HTTPError.status(409, "Conflict", { message: `${username} is taken` });

    await setUserSession(event, { user });
    event.res.status = 201;
    return user;
  },
});
