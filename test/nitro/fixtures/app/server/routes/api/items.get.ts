import { defineEndpoint } from "h3-route-tools";

export default defineEndpoint({ method: "GET", handler: () => "file items" as const });
