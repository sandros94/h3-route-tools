import { z } from "zod";

/** A user as the API answers it and the session holds it, the password hash left out. */
export const User = z.object({
  id: z.number(),
  username: z.string(),
  createdAt: z.iso.datetime(),
});

/**
 * A new account, as the app and the server both check its format.
 * Each side extends it with the checks only it can run: the server against the database, the app through `/api/auth/_check`.
 * A format check aborts, so those data checks only see a well-formed value.
 */
export const SignUp = z.object({
  username: z.string().regex(/^[a-z0-9_-]{3,20}$/, {
    error: "3 to 20 lowercase letters, digits, - or _",
    abort: true,
  }),
  password: z
    .string()
    .min(8, { error: "8 characters or more", abort: true })
    .max(128, { error: "128 characters at most", abort: true }),
});
