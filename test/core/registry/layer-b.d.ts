import type { EndpointRoute } from "h3-route-tools";

declare module "h3-route-tools/fetch" {
  interface EndpointRoutes {
    "/api/health": EndpointRoute<typeof import("./endpoints.ts").health, "/api/health">;
  }
}
