import { defineEndpoint } from "h3-route-tools";
import { useDatabase } from "nitro/database";
import { HTTPError, bodyLimit } from "nitro/h3";
import { z } from "zod";

import { ApiError } from "../../../utils/errors.ts";
import { hashPassword } from "../../../utils/password.ts";
import { User, useUserSession } from "../../../utils/session.ts";
import type { UserRow } from "../../../utils/session.ts";

export default defineEndpoint({
  openapi: { tags: ["auth"], summary: "Create an account and sign in" },
  validate: {
    body: z.object({
      username: z.string().regex(/^[a-z0-9_-]{3,20}$/, "3 to 20 lowercase letters, digits, - or _"),
      password: z.string().min(8).max(128),
    }),
    response: { 201: User, 409: ApiError, 413: ApiError },
  },

  middleware: [bodyLimit(1024)],

  handler: async (event) => {
    const { username, password } = await event.req.json();
    const session = await useUserSession(event);
    const passwordHash = await hashPassword(password);
    const { rows } = await useDatabase().sql<{ rows: UserRow[] }> /* sql */ `
      INSERT INTO users (username, passwordHash) VALUES (${username}, ${passwordHash})
      ON CONFLICT (username) DO NOTHING
      RETURNING *
    `;
    const user = rows[0];
    if (!user) throw HTTPError.status(409, "Conflict", { message: `${username} is taken` });
    await session.update({ user: User.parse(user) });
    event.res.status = 201;
    return user;
  },
});
