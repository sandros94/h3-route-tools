import { defineEndpoint } from "h3-route-tools";
import { noContent } from "nitro/h3";
import { z } from "zod";

import { useUserSession } from "../../../utils/session.ts";

export default defineEndpoint({
  openapi: { tags: ["auth"], summary: "Sign out" },
  validate: { response: { 204: z.undefined() } },

  handler: async (event) => {
    const session = await useUserSession(event);
    await session.clear();
    return noContent();
  },
});
