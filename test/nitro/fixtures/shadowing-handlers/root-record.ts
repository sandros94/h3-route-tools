import { defineEndpoint, defineEndpoints } from "h3-route-tools";

export default defineEndpoints({
  "/hello": defineEndpoint({ method: "GET", handler: () => "root hello" }),
  "/api/hidden": defineEndpoint({ method: "GET", handler: () => "root hidden" }),
});
