import { useDatabase } from "nitro/database";
import { HTTPError } from "nitro/h3";
import { z } from "zod";

export default defineEndpoint({
  openapi: { tags: ["auth"], summary: "Create an account and sign in" },
  validate: {
    // The shared format checks, then the data checks only the server can run
    body: SignUp.extend({
      username: SignUp.shape.username.check(async (ctx) => {
        const { username } = await checkSignUp({ username: ctx.value });
        if (username) ctx.issues.push({ code: "custom", message: username, input: ctx.value });
      }),
    }),
    response: { 201: User, 409: APIError },
  },

  handler: async (event) => {
    const { username, password } = await event.req.json();

    const user = await tryAddUser(username, await hashPassword(password));
    if (!user) throw HTTPError.status(409, "Conflict", { message: `${username} is taken` });

    await setUserSession(event, { user });
    event.res.status = 201;

    return user;
  },
});

/** Adds a user, or returns `undefined` when the username is taken. */
async function tryAddUser(username: string, passwordHash: string) {
  // Two sign-ups can still race for the same username past the body's check
  const { rows } = await useDatabase().sql<{ rows: z.infer<typeof User>[] }> /* sql */ `
    INSERT INTO users (username, passwordHash, createdAt)
    VALUES (${username}, ${passwordHash}, ${new Date().toISOString()})
    ON CONFLICT (username) DO NOTHING
    RETURNING id, username, createdAt
  `;
  return rows[0];
}
