import { defineEndpoint } from "h3-route-tools";
import { listProjects } from "tracker-store";

export default defineEndpoint({
  method: "GET",
  handler: () => listProjects(),
});
