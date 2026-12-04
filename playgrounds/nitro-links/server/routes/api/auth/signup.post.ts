import { defineEndpoint } from "h3-route-tools";
import { useDatabase } from "nitro/database";
import { HTTPError } from "nitro/h3";
import { z } from "zod";

import { APIError } from "../../../utils/errors.ts";
import { hashPassword } from "../../../utils/password.ts";
import { User, useUserSession } from "../../../utils/session.ts";

export default defineEndpoint({
  openapi: { tags: ["auth"], summary: "Create an account and sign in" },
  validate: {
    body: z.object({
      username: z.string().regex(/^[a-z0-9_-]{3,20}$/, "3 to 20 lowercase letters, digits, - or _"),
      password: z.string().min(8).max(128),
    }),
    response: { 201: User, 409: APIError },
  },

  handler: async (event) => {
    const { username, password } = await event.req.json();

    // Opened before the insert: a missing session password refuses before the account exists
    const session = await useUserSession(event);

    const user = await tryAddUser(username, await hashPassword(password));
    if (!user) throw HTTPError.status(409, "Conflict", { message: `${username} is taken` });

    await session.update({ user });
    event.res.status = 201;

    return user;
  },
});

/** Adds a user, or returns `undefined` when the username is taken. */
async function tryAddUser(username: string, passwordHash: string) {
  const { rows } = await useDatabase().sql<{ rows: User[] }> /* sql */ `
    INSERT INTO users (username, passwordHash, createdAt)
    VALUES (${username}, ${passwordHash}, ${new Date().toISOString()})
    ON CONFLICT (username) DO NOTHING
    RETURNING id, username, createdAt
  `;
  return rows[0];
}
