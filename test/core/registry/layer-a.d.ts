import type { InferRoutes } from "h3-route-tools";

import type { issues } from "./endpoints.ts";

declare module "h3-route-tools/fetch" {
  interface EndpointRoutes extends InferRoutes<typeof issues> {}
}
