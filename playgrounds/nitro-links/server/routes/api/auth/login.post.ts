import { defineEndpoint } from "h3-route-tools";
import { useDatabase } from "nitro/database";
import { HTTPError, bodyLimit } from "nitro/h3";
import { z } from "zod";

import { APIError } from "../../../utils/errors.ts";
import { hashPassword, verifyPassword } from "../../../utils/password.ts";
import { User, useUserSession } from "../../../utils/session.ts";
import type { UserRow } from "../../../utils/session.ts";

export default defineEndpoint({
  openapi: { tags: ["auth"], summary: "Sign in" },
  validate: {
    body: z.object({ username: z.string(), password: z.string() }),
    response: { 200: User, 401: APIError, 413: APIError },
  },

  middleware: [bodyLimit(1024)],

  handler: async (event) => {
    const { username, password } = await event.req.json();

    const user = await tryLoadUser(username);
    // An unknown username still hashes the password, so its refusal takes as long as a wrong password's
    const isMatch = user
      ? await verifyPassword(password, user.passwordHash)
      : await hashPassword(password).then(() => false);

    if (!user || !isMatch) {
      throw HTTPError.status(401, "Unauthorized", { message: "Wrong username or password" });
    }

    const session = await useUserSession(event);
    await session.update({ user: User.parse(user) });

    return user;
  },
});

/** Loads a user by username, or returns `undefined` when there is none. */
async function tryLoadUser(username: string) {
  const { rows } = await useDatabase().sql<{ rows: UserRow[] }> /* sql */ `
    SELECT * FROM users WHERE username = ${username}
  `;
  return rows[0];
}
