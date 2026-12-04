import { HTTPError, onRequest, useSession } from "nitro/h3";
import type { H3Event } from "nitro/h3";
import { useRuntimeConfig } from "nitro/runtime-config";
import { z } from "zod";

/** A user as the API answers it and the session holds it, the password hash left out. */
export const User = z.object({
  id: z.number(),
  username: z.string(),
  createdAt: z.iso.datetime(),
});
export type User = z.infer<typeof User>;

/** A user as stored. */
export interface UserRow extends User {
  passwordHash: string;
}

/**
 * Answers `401` without a signed-in session, before the endpoint validates its input. The session
 * is unsealed once per request, so a handler's own `requireUserSession` reuses it.
 */
export const signedIn = onRequest(async (event) => {
  await requireUserSession(event);
});

/**
 * The session of the request, sealed with the `sessionPassword` of the runtime config, set by
 * `NITRO_SESSION_PASSWORD`.
 */
export function useUserSession(event: H3Event) {
  const { sessionPassword } = useRuntimeConfig();

  if (typeof sessionPassword !== "string" || sessionPassword.length < 32) {
    throw HTTPError.status(500, "Internal Server Error", {
      message: "Set NITRO_SESSION_PASSWORD to 32 characters or more to sign in",
    });
  }

  return useSession<{ user?: User }>(event, {
    password: sessionPassword,
    maxAge: 60 * 60 * 24 * 7,
  });
}

/** The signed-in session, or answers `401`. The session is unsealed once per request. */
export async function requireUserSession(event: H3Event): Promise<{ user: User }> {
  const { data } = await useUserSession(event);
  if (!data.user) throw HTTPError.status(401, "Unauthorized", { message: "Sign in first" });
  return { user: data.user };
}
