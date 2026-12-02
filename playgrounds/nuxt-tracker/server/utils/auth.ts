import { onRequest } from "nitro/h3";

/**
 * Answers `401` without a signed-in session, before the endpoint validates its input. The session
 * it reads is kept for the request, so a handler's own `requireUserSession` reuses it.
 */
export const signedIn = onRequest(async (event) => {
  await requireUserSession(event);
});
