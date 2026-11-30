import { getCookie } from "nitro/h3";

export default defineEndpoint({
  method: "GET",

  handler: (event) => ({
    session: getCookie(event, "session") ?? null,
    network: event.req.ip !== undefined,
  }),
});
