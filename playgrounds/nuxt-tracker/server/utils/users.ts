import { useDatabase } from "nitro/database";
import { z } from "zod";

/** The fields of a new account `/api/auth/_check` checks against the data, each one optional. */
export const SignUpCheck = SignUp.pick({ username: true }).partial();

/** What `/api/auth/_check` answers: a message for each field that fails a data check. */
export const SignUpIssues = z.object({ username: z.string().optional() });

/** The data checks of a new account's fields: a message for each one that fails, as `/api/auth/_check` answers them. */
export async function checkSignUp({
  username,
}: z.infer<typeof SignUpCheck>): Promise<z.infer<typeof SignUpIssues>> {
  if (username === undefined) return {};

  // `username` is `COLLATE NOCASE`, so the comparison ignores case as the unique index does
  const { rows } = await useDatabase().sql<{ rows: { taken: number }[] }>`
    SELECT EXISTS (SELECT 1 FROM users WHERE username = ${username}) AS taken
  `;

  return rows[0]?.taken ? { username: `${username} is taken` } : {};
}
