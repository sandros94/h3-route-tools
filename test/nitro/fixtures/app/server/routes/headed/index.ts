import { defineEndpoint } from "h3-route-tools";

export default defineEndpoint({
  get: { handler: () => "headed get" as const },
  head: {
    handler: (event) => {
      event.res.headers.set("x-head", "headed");
    },
  },
});
