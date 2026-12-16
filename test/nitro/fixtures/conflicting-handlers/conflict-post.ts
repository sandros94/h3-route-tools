import { defineEndpoint } from "h3-route-tools";

export default defineEndpoint({ method: "POST", handler: () => "second" });
