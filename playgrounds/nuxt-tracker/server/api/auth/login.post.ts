import { useDatabase } from "nitro/database";
import { HTTPError } from "nitro/h3";
import { z } from "zod";

export default defineEndpoint({
  openapi: { tags: ["auth"], summary: "Sign in" },
  validate: {
    body: z.object({ username: z.string(), password: z.string().max(128) }),
    response: { 200: User, 401: APIError },
  },

  handler: async (event) => {
    const { username, password } = await event.req.json();

    const account = await tryLoadAccount(username);
    // An unknown username still hashes the password, so its refusal takes as long as a wrong password's
    const isMatch = account
      ? await verifyPassword(account.passwordHash, password)
      : await hashPassword(password).then(() => false);

    if (!account || !isMatch) {
      throw HTTPError.status(401, "Unauthorized", { message: "Wrong username or password" });
    }

    const user = User.parse(account);
    await setUserSession(event, { user });

    return user;
  },
});

/** The user of a username with their password hash, or `undefined` when there is none. */
async function tryLoadAccount(username: string) {
  const { rows } = await useDatabase().sql<{
    rows: (z.infer<typeof User> & { passwordHash: string })[];
  }> /* sql */ `
    SELECT id, username, createdAt, passwordHash FROM users WHERE username = ${username}
  `;
  return rows[0];
}
