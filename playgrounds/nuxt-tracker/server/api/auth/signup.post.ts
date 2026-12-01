import { useDatabase } from "nitro/database";
import { HTTPError } from "nitro/h3";
import { z } from "zod";

export default defineEndpoint({
  openapi: { tags: ["auth"], summary: "Create an account and sign in" },
  validate: {
    // The shared format checks, then the data checks only the server can run
    body: SignUp.extend({
      username: SignUp.shape.username.check(async (ctx) => {
        const { username } = await signUpIssues({ username: ctx.value });
        if (username) ctx.issues.push({ code: "custom", message: username, input: ctx.value });
      }),
    }),
    response: { 201: User, 409: ApiError },
  },

  handler: async (event) => {
    const { username, password } = await event.req.json();
    const passwordHash = await hashPassword(password);

    // Two sign-ups can still race for the same username past the check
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
