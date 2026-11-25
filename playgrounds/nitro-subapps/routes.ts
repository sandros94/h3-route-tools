import type { InferRoutes, PrefixRoutes } from "h3-route-tools";

import type api from "./server/lib/api.ts";

export type Routes = PrefixRoutes<"/api", InferRoutes<typeof api>>;
