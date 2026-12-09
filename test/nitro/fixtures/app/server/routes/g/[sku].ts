import { defineEndpoint } from "h3-route-tools";

export default defineEndpoint({ handler: () => ({ any: true as const }) });
