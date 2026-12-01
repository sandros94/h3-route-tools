import { defineEndpoint, defineEndpoints } from "h3-route-tools";

import { admin, definition } from "./endpoints.ts";

/** A record whose endpoint and nested record the client schemas cannot read, both defined in another file. */
export default defineEndpoints({
  "/item": defineEndpoint(definition),
  "/admin": admin,
});
