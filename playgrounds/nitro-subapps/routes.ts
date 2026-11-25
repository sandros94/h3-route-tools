import type { InferRoutes } from "h3-route-tools";

import type { routes } from "./server/lib/api.ts";

export type Routes = InferRoutes<typeof routes>;
