import { defineEndpoint } from "h3-route-tools";

import { User, currentUser, requireUser } from "../auth.ts";

export default defineEndpoint({
  method: "GET",
  middleware: [requireUser],
  validate: { response: User },
  handler: (event) => ({ ...currentUser(event), session: "never sent" }),
});
