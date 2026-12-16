import { defineEndpoint, getEndpointInput } from "h3-route-tools";
import { serverFetch } from "nitro";
import * as v from "valibot";

export default defineEndpoint({
  get: {
    validate: { query: v.object({ scope: v.string() }) },
    handler: async (event) => {
      const child = await serverFetch("/subrequest?scope=child", { method: "POST" }, event);
      return [event.validated.query.scope, await child.text()];
    },
  },
  post: {
    middleware: [
      (event) => {
        event.context.scope = getEndpointInput(event).query.scope;
      },
    ],
    handler: (event) => event.context.scope,
  },
});
