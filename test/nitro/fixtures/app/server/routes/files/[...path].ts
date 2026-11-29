import { defineEndpoint } from "h3-route-tools";
import * as v from "valibot";

export default defineEndpoint({
  method: "GET",
  validate: { response: v.object({ path: v.string() }) },

  handler: (event) => ({ path: event.context.params?.path ?? "" }),
});
