import { defineEndpoint } from "h3-route-tools";

import { ApiError } from "../../utils/errors.ts";
import { User, requireUserSession, signedIn } from "../../utils/session.ts";

export default defineEndpoint({
  openapi: { tags: ["auth"], summary: "The signed-in user" },
  validate: { response: { 200: User, 401: ApiError } },

  middleware: [signedIn],

  handler: async (event) => (await requireUserSession(event)).user,
});
