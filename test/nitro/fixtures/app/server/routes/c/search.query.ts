import { defineEndpoint } from "h3-route-tools";

export default defineEndpoint({ method: "QUERY", handler: () => "query" as const });
